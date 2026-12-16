import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SCENARIO_PARAMS,
  describeError,
  logDiagnosisResult,
  postDiagnose,
} from './api/diagnose.js';
import {
  MAX_RECORD_SECONDS,
  MIN_RECORD_SECONDS,
  WavRecorder,
} from './audio/wavRecorder.js';
import ReportPage from './report/ReportPage.jsx';
import { MOCK_DIAGNOSIS_RESULT } from './report/mockDiagnosisResult.js';
import TrainingPage from './training/TrainingPage.jsx';
import {
  MOCK_SKILLS_AFTER,
  MOCK_SUBMIT_DEGRADED,
  MOCK_SUBMIT_PASSED,
  MOCK_TRAINING_DATA,
  MOCK_TRAINING_DATA_LOW,
} from './training/mockTrainingData.js';
import {
  describeTrainingError,
  fetchDrills,
  fetchSkills,
  fetchTrainingToday,
  submitDrill,
} from './api/training.js';
import VisualPanel from './visual/VisualPanel.jsx';
import { useVisualAnalysis } from './visual/useVisualAnalysis.js';
import { DEV_VISUAL_REPORT_RESULT } from './visual/devVisualFixtures.js';

// UI-only helper: upsert one skill_state into a GET /skills items array.
// Replace an existing skill_id, otherwise append. No contract field is
// renamed, added or inferred; the item is stored exactly as the server sent it.
function upsertSkillItem(items, updated) {
  if (!updated) return items;
  const index = items.findIndex((item) => item.skill_id === updated.skill_id);
  return index === -1
    ? [...items, updated]
    : items.map((item) => (item.skill_id === updated.skill_id ? updated : item));
}

// Contract section 9: anonymous placeholder session id, no personal data.
const SESSION_ID = 'sess-0001';
const DEFAULT_REFERENCE_TEXT = 'Good morning. Today I will talk about three small steps.';

const PHASE_LABEL = {
  idle: '待机 · 尚未录音',
  requesting: '正在申请麦克风权限…',
  recording: '录音中',
  stopped: '已停止 · 待上传',
  uploading: '上传中 · 请稍候',
  failed: '上传失败 · 可重试',
  interrupted: '已中断，可重录',
  done: '已完成 · 已拿到后端返回',
};

const MIC_ERROR_TEXT = {
  NotAllowedError: '麦克风权限被拒绝，请在浏览器地址栏允许后重试。',
  NotFoundError: '没有找到可用的麦克风设备。',
  NotReadableError: '麦克风被其他程序占用，请关闭后重试。',
  SecurityError: '当前环境不允许录音，请用 localhost 或 HTTPS 打开。',
};

function formatClock(seconds) {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`;
}

export default function App() {
  // Local UI state only. These names never collide with contract fields
  // (client_field_map.md section 3.4).
  const [phase, setPhase] = useState('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [referenceText, setReferenceText] = useState(DEFAULT_REFERENCE_TEXT);
  const [anxietyBefore, setAnxietyBefore] = useState(3);
  const [scenarioParams, setScenarioParams] = useState({ ...DEFAULT_SCENARIO_PARAMS });
  const [showScenario, setShowScenario] = useState(false);
  const [message, setMessage] = useState('');
  const [pendingBlob, setPendingBlob] = useState(null);
  const [pendingDurationSec, setPendingDurationSec] = useState(0);
  const [retryCount, setRetryCount] = useState(0);
  const [successCount, setSuccessCount] = useState(0);
  const [lastResult, setLastResult] = useState(null);
  const [showJson, setShowJson] = useState(false);
  // Minimal two-view switch. No router dependency is added; these are local UI
  // state only, never written into any request or response.
  const [view, setView] = useState('record');
  const [reportData, setReportData] = useState(null);
  const [reportIsDemo, setReportIsDemo] = useState(false);
  const [trainingData, setTrainingData] = useState(null);
  const [trainingIsDemo, setTrainingIsDemo] = useState(false);
  // Local UI snapshot of the previous GET /skills read (D4 read-only compare).
  const [previousSkills, setPreviousSkills] = useState(null);

  // P1 optional camera-assisted analysis. Switch defaults to OFF; failures
  // degrade to a readable hint and never block the audio recording flow.
  const visual = useVisualAnalysis();
  const {
    enabled: visualEnabled,
    status: visualStatus,
    start: startVisual,
    stop: stopVisual,
    getUploadMetrics,
  } = visual;

  // Local object URL for the last real recording. Used only by ReportPage's
  // replay control; it is never sent to the backend or persisted.
  const audioUrlRef = useRef(null);

  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const abortRef = useRef(null);
  const trackEndedRef = useRef(() => {});
  const limitReachedRef = useRef(() => {});

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    clearTimer();
    timerRef.current = window.setInterval(() => {
      if (recorderRef.current) setElapsedSec(recorderRef.current.elapsedSec);
    }, 100);
  }, [clearTimer]);

  const upload = useCallback(
    async (blob) => {
      if (!blob) return;
      if (!referenceText.trim()) {
        setPhase('stopped');
        setMessage('参考稿不能为空，请补一句英文再上传。');
        return;
      }
      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setPhase('uploading');
      setMessage('正在把这一整段录音一次性上传到 POST /diagnose…');
      try {
        const payload = await postDiagnose({
          blob,
          sessionId: SESSION_ID,
          referenceText: referenceText.trim(),
          scenarioParams,
          anxietyBefore,
          // P1: optional JSON string of aggregated numbers, or undefined when
          // camera analysis was never enabled (original request unchanged).
          visualMetrics: getUploadMetrics(),
          signal: controller.signal,
        });
        logDiagnosisResult(payload);
        setLastResult(payload);
        setSuccessCount((count) => count + 1);
        setPhase('done');
        const returnedId =
          payload && payload.session_meta ? payload.session_meta.session_id : SESSION_ID;
        setMessage(`已拿到后端返回，返回编号 ${returnedId}`);
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        setPhase('failed');
        const detail = error && error.message ? `（${error.message}）` : '';
        setMessage(describeError(error) + detail);
      } finally {
        abortRef.current = null;
      }
    },
    [referenceText, scenarioParams, anxietyBefore, getUploadMetrics],
  );

  const finalizeRecording = useCallback(
    (reason) => {
      clearTimer();
      // Finish local sampling before the upload; only aggregated numbers are
      // kept. No frame, video or photo is ever sent to the backend.
      stopVisual();
      const recorder = recorderRef.current;
      if (!recorder) return;
      const { blob, durationSec } = recorder.stop();
      recorderRef.current = null;
      setElapsedSec(durationSec);
      setPendingDurationSec(durationSec);

      if (!blob || durationSec < MIN_RECORD_SECONDS) {
        setPendingBlob(null);
        setPhase('stopped');
        setMessage(
          reason === 'limit'
            ? '已达到 120 秒上限，自动停止；本次录音过短，请重录。'
            : '录音太短（需至少 0.5 秒），请重录后再上传。',
        );
        return;
      }

      // Keep the local recording for retries; never clear it on failure.
      // Build a local playback URL for the report page; revoke the previous one.
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = URL.createObjectURL(blob);
      setPendingBlob(blob);
      setPhase('stopped');
      setMessage(
        reason === 'limit'
          ? '已达到 120 秒上限，自动停止，正在一次性上传…'
          : '录音完成，正在一次性上传…',
      );
      upload(blob);
    },
    [clearTimer, upload, stopVisual],
  );

  const handleTrackEnded = useCallback(() => {
    clearTimer();
    stopVisual();
    const recorder = recorderRef.current;
    if (recorder) {
      const { blob, durationSec } = recorder.stop();
      recorderRef.current = null;
      setElapsedSec(durationSec);
      setPendingDurationSec(durationSec);
      setPendingBlob(blob && durationSec >= MIN_RECORD_SECONDS ? blob : null);
    }
    setPhase('interrupted');
    setMessage('已中断，可重录（已录片段仍保留在页面，不用重新录一遍）。');
  }, [clearTimer, stopVisual]);

  const handleLimitReached = useCallback(() => {
    finalizeRecording('limit');
  }, [finalizeRecording]);

  // Latest callbacks are read through refs so a long recording never captures
  // stale form values in its event handlers.
  trackEndedRef.current = handleTrackEnded;
  limitReachedRef.current = handleLimitReached;

  const handleStart = useCallback(async () => {
    if (!referenceText.trim()) {
      setMessage('请先填写英文参考稿。');
      return;
    }
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    clearTimer();
    // A new attempt invalidates the previous local playback URL.
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPendingBlob(null);
    setPendingDurationSec(0);
    setLastResult(null);
    setElapsedSec(0);
    setRetryCount(0);
    setShowJson(false);
    setMessage('');
    setPhase('requesting');

    // P1: start local camera sampling alongside the audio recording. Any
    // unsupported / denied / model failure degrades inside the hook and never
    // blocks the microphone or the upload.
    if (visualEnabled && visualStatus !== 'running') {
      void startVisual();
    }

    const recorder = new WavRecorder();
    recorderRef.current = recorder;
    try {
      await recorder.start({
        onTrackEnded: () => trackEndedRef.current(),
        onLimitReached: () => limitReachedRef.current(),
      });
      setPhase('recording');
      startTimer();
    } catch (error) {
      recorder.cancel();
      recorderRef.current = null;
      setPhase('idle');
      const name = error && error.name ? error.name : '';
      setMessage(MIC_ERROR_TEXT[name] || '无法开始录音，请检查麦克风权限后重试。');
    }
  }, [referenceText, clearTimer, startTimer, visualEnabled, visualStatus, startVisual]);

  const handleStop = useCallback(() => {
    finalizeRecording('manual');
  }, [finalizeRecording]);

  const handleUpload = useCallback(() => {
    if (pendingBlob) upload(pendingBlob);
  }, [pendingBlob, upload]);

  const handleRetry = useCallback(() => {
    if (!pendingBlob) return;
    setRetryCount((count) => count + 1);
    upload(pendingBlob);
  }, [pendingBlob, upload]);

  const handleReRecord = useCallback(() => {
    handleStart();
  }, [handleStart]);

  const updateScenario = useCallback((key, value) => {
    setScenarioParams((current) => ({ ...current, [key]: value }));
  }, []);

  // The report page reads the backend payload verbatim. The demo entry is an
  // explicit, labelled DEV-ONLY fixture - it never replaces a real response.
  const openReport = useCallback((payload, isDemo) => {
    setReportData(payload);
    setReportIsDemo(Boolean(isDemo));
    setView('report');
  }, []);

  const backToRecorder = useCallback(() => {
    setView('record');
  }, []);

  // Training page uses the same zero-dependency view switch.
  const openTraining = useCallback((bundle, isDemo) => {
    setTrainingData(bundle);
    setTrainingIsDemo(Boolean(isDemo));
    setPreviousSkills(null);
    setView('training');
  }, []);

  // Live path: read the three GET endpoints; no field is renamed or filled in.
  const openLiveTraining = useCallback(async () => {
    setMessage('正在读取 /skills、/drills 与 /training/today…');
    try {
      const [skills, drills, today] = await Promise.all([
        fetchSkills(),
        fetchDrills(),
        fetchTrainingToday({ sessionId: SESSION_ID, anxietyBefore }),
      ]);
      setTrainingData({ skills, drills, today });
      setTrainingIsDemo(false);
      setPreviousSkills(null);
      setView('training');
      setMessage('已读取训练页真实数据。');
    } catch (error) {
      setMessage(
        `训练页读取失败：${describeTrainingError(error)}（真实接口不可用时可用演示数据预览）`,
      );
    }
  }, [anxietyBefore]);

  // D4: a second GET /skills read. The old items are kept as a read-only UI
  // snapshot; no score is computed, compared or turned into a conclusion.
  const refreshTrainingSkills = useCallback(async () => {
    const current = trainingData && trainingData.skills && Array.isArray(trainingData.skills.items)
      ? trainingData.skills.items
      : [];
    let fresh;
    if (trainingIsDemo) {
      fresh = MOCK_SKILLS_AFTER;
    } else {
      try {
        fresh = await fetchSkills();
      } catch (error) {
        throw new Error(describeTrainingError(error));
      }
    }
    setPreviousSkills(current);
    setTrainingData((bundle) => (bundle ? { ...bundle, skills: fresh } : bundle));
  }, [trainingData, trainingIsDemo]);

  const handleSubmitDrill = useCallback(
    async (drillId, passed) => {
      // Snapshot the pre-submit /skills items as the D4 read-only baseline.
      // Nothing is computed or turned into a conclusion here.
      const before = trainingData && trainingData.skills && Array.isArray(trainingData.skills.items)
        ? trainingData.skills.items
        : [];

      let response;
      if (trainingIsDemo) {
        // Explicit static fixtures; the state machine stays on the backend.
        response = passed ? MOCK_SUBMIT_PASSED : MOCK_SUBMIT_DEGRADED;
      } else {
        try {
          response = await submitDrill({ drillId, sessionId: SESSION_ID, passed });
        } catch (error) {
          throw new Error(describeTrainingError(error));
        }
      }

      // Immediate update: fold the returned skill_state into the matrix so a
      // skill that was missing from an initially empty /skills now appears.
      // data prop change re-seeds TrainingPage even if the refresh below fails.
      const updated = response && response.skill_state;
      if (updated) {
        setPreviousSkills(before);
        setTrainingData((bundle) => {
          if (!bundle) return bundle;
          const current = bundle.skills && Array.isArray(bundle.skills.items)
            ? bundle.skills.items
            : [];
          return {
            ...bundle,
            skills: { ...bundle.skills, items: upsertSkillItem(current, updated) },
          };
        });
      }

      // Authoritative refresh: re-read GET /skills after a successful submit so
      // the whole matrix reflects the backend list. Keep the pre-submit items
      // as the comparison baseline. A failed refresh is non-fatal because the
      // upsert above already updated the matrix from the submit response.
      if (!trainingIsDemo) {
        try {
          const fresh = await fetchSkills();
          setPreviousSkills(before);
          setTrainingData((bundle) => (bundle ? { ...bundle, skills: fresh } : bundle));
        } catch (error) {
          // Non-fatal: the returned skill_state upsert already refreshed the cell.
        }
      }

      return response;
    },
    [trainingIsDemo, trainingData],
  );

  useEffect(
    () => () => {
      clearTimer();
      if (abortRef.current) abortRef.current.abort();
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    },
    [clearTimer],
  );

  const isRecording = phase === 'recording';
  const isBusy = phase === 'requesting' || phase === 'uploading';
  const canUpload = Boolean(pendingBlob) && !isRecording && !isBusy;

  // All hooks are declared above, so these early returns stay hook-safe.
  if (view === 'training' && trainingData) {
    return (
      <TrainingPage
        data={trainingData}
        isDemo={trainingIsDemo}
        onBack={backToRecorder}
        onSubmit={handleSubmitDrill}
        onRefresh={refreshTrainingSkills}
        previousSkills={previousSkills}
      />
    );
  }

  if (view === 'report' && reportData) {
    return (
      <ReportPage
        data={reportData}
        isDemo={reportIsDemo}
        onBack={backToRecorder}
        audioUrl={reportIsDemo ? null : audioUrlRef.current}
      />
    );
  }

  return (
    <main className="page">
      <header className="hero">
        <h1>SpeakLoop · 录音页</h1>
        <p>A-2 / 16kHz 单声道 · 录完一次性上传，不做实时分析</p>
      </header>

      <section className="card">
        <div className={`status status-${phase}`}>
          <span className="dot" aria-hidden="true" />
          <span>{PHASE_LABEL[phase]}</span>
        </div>

        <div className="clock" aria-label="录音计时">
          <strong>{formatClock(elapsedSec)}</strong>
          <span> / {MAX_RECORD_SECONDS} 秒</span>
        </div>

        <div className="buttons">
          <button type="button" onClick={handleStart} disabled={isRecording || isBusy}>
            {phase === 'interrupted' ? '重录' : '开始录音'}
          </button>
          <button type="button" onClick={handleStop} disabled={!isRecording}>
            停止录音
          </button>
        </div>

        <div className="buttons">
          <button type="button" className="secondary" onClick={handleUpload} disabled={!canUpload}>
            上传到 /diagnose
          </button>
          <button type="button" className="secondary" onClick={handleRetry} disabled={!canUpload}>
            重试{retryCount > 0 ? `（已重试 ${retryCount} 次）` : ''}
          </button>
        </div>

        <VisualPanel
          enabled={visual.enabled}
          status={visual.status}
          statusLabel={visual.statusLabel}
          message={visual.message}
          metrics={visual.metrics}
          devInjected={visual.devInjected}
          onToggle={visual.toggle}
          onInjectDev={visual.injectDevMetrics}
        />

        {message ? (
          <p className="notice" role="status">{message}</p>
        ) : null}

        {pendingBlob ? (
          <p className="hint">
            本地录音已保留：{pendingDurationSec.toFixed(1)} 秒。失败后可直接点「重试」，不用重新录。
          </p>
        ) : null}

        <label className="field">
          <span>英文参考稿（必填）</span>
          <textarea
            rows={3}
            value={referenceText}
            onChange={(event) => setReferenceText(event.target.value)}
          />
        </label>

        <fieldset className="field">
          <legend>练习前紧张自评 anxiety_before（1—5，必填）</legend>
          <div className="range">
            {[1, 2, 3, 4, 5].map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="anxiety_before"
                  value={value}
                  checked={anxietyBefore === value}
                  onChange={() => setAnxietyBefore(value)}
                />
                {value}
              </label>
            ))}
          </div>
        </fieldset>

        <button type="button" className="link" onClick={() => setShowScenario((value) => !value)}>
          {showScenario ? '收起场景设置' : '展开场景设置'}
        </button>

        {showScenario ? (
          <div className="scenario">
            <label>
              限时秒数 time_pressure（≥ 0，单位秒）
              <input
                type="number"
                min="0"
                step="0.5"
                value={scenarioParams.time_pressure}
                onChange={(event) =>
                  updateScenario('time_pressure', Math.max(0, Number(event.target.value) || 0))
                }
              />
            </label>
            <label>
              观众人数 audience_size（≥ 0）
              <input
                type="number"
                min="0"
                step="1"
                value={scenarioParams.audience_size}
                onChange={(event) =>
                  updateScenario('audience_size', Math.max(0, Math.floor(Number(event.target.value) || 0)))
                }
              />
            </label>
            <label>
              环境噪声 noise_level（仅三值）
              <select
                value={scenarioParams.noise_level}
                onChange={(event) => updateScenario('noise_level', event.target.value)}
              >
                <option value="quiet">quiet</option>
                <option value="moderate">moderate</option>
                <option value="noisy">noisy</option>
              </select>
            </label>
            <label className="inline">
              <input
                type="checkbox"
                checked={scenarioParams.interruption}
                onChange={(event) => updateScenario('interruption', event.target.checked)}
              />
              interruption
            </label>
            <label className="inline">
              <input
                type="checkbox"
                checked={scenarioParams.qa_pressure}
                onChange={(event) => updateScenario('qa_pressure', event.target.checked)}
              />
              qa_pressure
            </label>
            <p className="hint">仅以上五字段；v1 不含 reaction_style。</p>
          </div>
        ) : null}
      </section>

      <section className="card">
        <h2>后端返回（本页只打印 JSON）</h2>
        <p className="metric">连续拿到后端返回：<strong>{successCount}</strong> 次</p>
        <div className="buttons">
          <button
            type="button"
            className="secondary"
            onClick={() => openReport(lastResult, false)}
            disabled={!lastResult}
          >
            查看诊断报告
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => openReport(MOCK_DIAGNOSIS_RESULT, true)}
          >
            用演示数据预览报告
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => openReport(DEV_VISUAL_REPORT_RESULT, true)}
          >
            用演示数据预览视觉建议
          </button>
        </div>
        <p className="hint">「演示数据」是写死的开发夹具，仅用于预览报告页渲染，不会代替后端真实返回；「视觉建议」同样为显式 DEV-ONLY 夹具。</p>
        {lastResult ? (
          <>
            <p className="metric">
              返回编号：<code>{lastResult.session_meta ? lastResult.session_meta.session_id : SESSION_ID}</code>
            </p>
            <button type="button" className="link" onClick={() => setShowJson((value) => !value)}>
              {showJson ? '收起 JSON' : '查看 JSON'}
            </button>
            {showJson ? (
              <pre className="json">{JSON.stringify(lastResult, null, 2)}</pre>
            ) : null}
            <p className="hint">完整 JSON 已同时打印到浏览器控制台（F12）。OIS 卡片由报告页单独渲染，本页只打印 JSON。</p>
          </>
        ) : (
          <p className="hint">还没有拿到后端返回。录一段音并上传后，这里会显示返回编号。</p>
        )}
      </section>

      <section className="card">
        <h2>训练页</h2>
        <div className="buttons">
          <button type="button" className="secondary" onClick={openLiveTraining}>
            用真实接口打开训练页
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => openTraining(MOCK_TRAINING_DATA, true)}
          >
            用演示数据预览训练页
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => openTraining(MOCK_TRAINING_DATA_LOW, true)}
          >
            演示数据（低焦虑对照）
          </button>
        </div>
        <p className="hint">
          「真实接口」读取 GET /skills、GET /drills、GET /training/today；
          /training/today 的 anxiety_before 取本页上方已采集的自评值。三个「演示」入口均写死并标注 DEV-ONLY。
        </p>
      </section>
    </main>
  );
}
