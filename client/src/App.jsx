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
    [referenceText, scenarioParams, anxietyBefore],
  );

  const finalizeRecording = useCallback(
    (reason) => {
      clearTimer();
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
      setPendingBlob(blob);
      setPhase('stopped');
      setMessage(
        reason === 'limit'
          ? '已达到 120 秒上限，自动停止，正在一次性上传…'
          : '录音完成，正在一次性上传…',
      );
      upload(blob);
    },
    [clearTimer, upload],
  );

  const handleTrackEnded = useCallback(() => {
    clearTimer();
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
  }, [clearTimer]);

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
    setPendingBlob(null);
    setPendingDurationSec(0);
    setLastResult(null);
    setElapsedSec(0);
    setRetryCount(0);
    setShowJson(false);
    setMessage('');
    setPhase('requesting');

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
  }, [referenceText, clearTimer, startTimer]);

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

  useEffect(
    () => () => {
      clearTimer();
      if (abortRef.current) abortRef.current.abort();
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
    },
    [clearTimer],
  );

  const isRecording = phase === 'recording';
  const isBusy = phase === 'requesting' || phase === 'uploading';
  const canUpload = Boolean(pendingBlob) && !isRecording && !isBusy;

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
            <p className="hint">完整 JSON 已同时打印到浏览器控制台（F12）。本页不渲染报告页卡片。</p>
          </>
        ) : (
          <p className="hint">还没有拿到后端返回。录一段音并上传后，这里会显示返回编号。</p>
        )}
      </section>
    </main>
  );
}
