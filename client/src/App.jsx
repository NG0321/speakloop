import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SCENARIO_PARAMS,
  describeError,
  logDiagnosisResult,
  postDiagnose,
} from './api/diagnose.js';
import { MIN_RECORD_SECONDS, WavRecorder } from './audio/wavRecorder.js';
import { recommendLimitSec } from './record/duration.js';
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
import RecordPage from './record/RecordPage.jsx';
import TeleprompterPage from './record/TeleprompterPage.jsx';
import ReportsTab from './reports/ReportsTab.jsx';
import MePage from './me/MePage.jsx';
import TabBar from './components/TabBar.jsx';
import { useNavStack } from './navigation/useNavStack.js';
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
const ROOT_ROUTE = { name: 'record' };
const TAB_ROUTE_NAMES = new Set(['record', 'training', 'reports', 'me']);

const MIC_ERROR_TEXT = {
  NotAllowedError: '麦克风权限被拒绝，请在浏览器地址栏允许后重试。',
  NotFoundError: '没有找到可用的麦克风设备。',
  NotReadableError: '麦克风被其他程序占用，请关闭后重试。',
  SecurityError: '当前环境不允许录音，请用 localhost 或 HTTPS 打开。',
};

export default function App() {
  // ---- Recording form + session state (UI-only names, never contract fields)
  const [phase, setPhase] = useState('idle');
  const [paused, setPaused] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [referenceText, setReferenceText] = useState(DEFAULT_REFERENCE_TEXT);
  const [anxietyBefore, setAnxietyBefore] = useState(3);
  // Recording cap chosen before start; defaults to the script-based estimate
  // until the user picks a chip manually.
  const [recordLimitSec, setRecordLimitSec] = useState(() =>
    recommendLimitSec(DEFAULT_REFERENCE_TEXT),
  );
  const [limitPickedByUser, setLimitPickedByUser] = useState(false);
  const recommendedLimitSec = useMemo(() => recommendLimitSec(referenceText), [referenceText]);
  useEffect(() => {
    if (!limitPickedByUser) setRecordLimitSec(recommendedLimitSec);
  }, [recommendedLimitSec, limitPickedByUser]);
  const [scenarioParams, setScenarioParams] = useState({ ...DEFAULT_SCENARIO_PARAMS });
  const [message, setMessage] = useState('');
  const [pendingBlob, setPendingBlob] = useState(null);

  // ---- In-memory session state for reports / training / demo fixtures
  const [reports, setReports] = useState([]);
  const [demoReport, setDemoReport] = useState(null);
  const [trainingData, setTrainingData] = useState(null);
  const [trainingIsDemo, setTrainingIsDemo] = useState(false);
  const [trainingLoading, setTrainingLoading] = useState(false);
  const [trainingError, setTrainingError] = useState('');
  const [previousSkills, setPreviousSkills] = useState(null);

  // ---- In-app navigation stack (pushed into browser history so the Android
  // hardware back button walks back through pages instead of exiting the app).
  const { route, navigate, back } = useNavStack(ROOT_ROUTE);
  const routeRef = useRef(route);
  routeRef.current = route;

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

  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const abortRef = useRef(null);
  const trackEndedRef = useRef(() => {});
  const limitReachedRef = useRef(() => {});
  // Cap (seconds) that was active for the current/last recording; used only
  // for the readable "reached the limit" hint.
  const activeLimitRef = useRef(recordLimitSec);
  // Local object URL for the latest real recording. Used only by ReportPage's
  // replay control; it is never sent to the backend or persisted.
  const audioUrlRef = useRef(null);
  const reportsRef = useRef(reports);
  reportsRef.current = reports;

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

  // ---- Fetch the backend's next-step plan after a successful diagnosis.
  // plan values are stored read-only on the report entry; nothing is computed.
  const fetchPlanForReport = useCallback((reportId, anxiety) => {
    fetchTrainingToday({ sessionId: SESSION_ID, anxietyBefore: anxiety })
      .then((plan) => {
        setReports((prev) =>
          prev.map((item) => (item.id === reportId ? { ...item, plan } : item)),
        );
      })
      .catch((error) => {
        const text = describeTrainingError(error);
        setReports((prev) =>
          prev.map((item) => (item.id === reportId ? { ...item, planError: text } : item)),
        );
      });
  }, []);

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
      setMessage('');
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

        const reportId = `report-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const entry = {
          id: reportId,
          createdAt: Date.now(),
          data: payload,
          audioUrl: audioUrlRef.current || null,
          plan: null,
          planError: '',
          isDemo: false,
        };
        setReports((prev) => [entry, ...prev]);
        setPendingBlob(null);
        setPhase('done');
        setMessage('');

        const reportRoute = { name: 'report', reportId };
        if (routeRef.current && routeRef.current.name === 'teleprompter') {
          // Teleprompter -> report replaces the teleprompter entry so back
          // returns to the recording home instead of an empty teleprompter.
          navigate(reportRoute, { replace: true });
        } else {
          navigate(reportRoute);
        }
        fetchPlanForReport(reportId, anxietyBefore);
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        setPhase('failed');
        const detail = error && error.message ? `（${error.message}）` : '';
        setMessage(describeError(error) + detail);
      } finally {
        abortRef.current = null;
      }
    },
    [
      referenceText,
      scenarioParams,
      anxietyBefore,
      getUploadMetrics,
      navigate,
      fetchPlanForReport,
    ],
  );

  const finalizeRecording = useCallback(
    (reason) => {
      clearTimer();
      // Finish local sampling before the upload; only aggregated numbers are
      // kept. No frame, video or photo is ever sent to the backend.
      stopVisual();
      setPaused(false);
      const recorder = recorderRef.current;
      if (!recorder) return;
      const { blob, durationSec } = recorder.stop();
      recorderRef.current = null;
      setElapsedSec(durationSec);

      if (!blob || durationSec < MIN_RECORD_SECONDS) {
        setPendingBlob(null);
        setPhase('stopped');
        setMessage(
          reason === 'limit'
            ? `已达到 ${activeLimitRef.current} 秒上限，自动停止；本次录音过短，请重录。`
            : '录音太短（需至少 0.5 秒），请重录后再上传。',
        );
        return;
      }

      // Keep the local recording for replay/retry; never sent as a URL.
      audioUrlRef.current = URL.createObjectURL(blob);
      setPendingBlob(blob);
      upload(blob);
    },
    [clearTimer, upload, stopVisual],
  );

  const handleTrackEnded = useCallback(() => {
    clearTimer();
    stopVisual();
    setPaused(false);
    const recorder = recorderRef.current;
    if (recorder) {
      const { blob, durationSec } = recorder.stop();
      recorderRef.current = null;
      setElapsedSec(durationSec);
      setPendingBlob(blob && durationSec >= MIN_RECORD_SECONDS ? blob : null);
    }
    setPhase('interrupted');
    setMessage('已中断，可重录。');
  }, [clearTimer, stopVisual]);

  const handleLimitReached = useCallback(() => {
    finalizeRecording('limit');
  }, [finalizeRecording]);

  // Latest callbacks are read through refs so a long recording never captures
  // stale form values in its event handlers.
  trackEndedRef.current = handleTrackEnded;
  limitReachedRef.current = handleLimitReached;

  const beginRecording = useCallback(
    async ({ fullscreen = false } = {}) => {
      if (!referenceText.trim()) {
        setMessage('请先填写英文参考稿，再开始测试。');
        return;
      }
      // Close the consent-sheet history entry before asking for the mic.
      if (routeRef.current && routeRef.current.name === 'record' && routeRef.current.consent) {
        navigate({ name: 'record' }, { replace: true });
      }
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      clearTimer();
      setPendingBlob(null);
      setElapsedSec(0);
      setPaused(false);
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
      activeLimitRef.current = recordLimitSec;
      try {
        await recorder.start({
          onTrackEnded: () => trackEndedRef.current(),
          onLimitReached: () => limitReachedRef.current(),
          maxSeconds: recordLimitSec,
        });
        setPhase('recording');
        startTimer();
        if (fullscreen) navigate({ name: 'teleprompter' });
      } catch (error) {
        recorder.cancel();
        recorderRef.current = null;
        setPhase('idle');
        const name = error && error.name ? error.name : '';
        setMessage(MIC_ERROR_TEXT[name] || '无法开始录音，请检查麦克风权限后重试。');
      }
    },
    [
      referenceText,
      recordLimitSec,
      clearTimer,
      startTimer,
      visualEnabled,
      visualStatus,
      startVisual,
      navigate,
    ],
  );

  const handleLimitChange = useCallback((seconds) => {
    setLimitPickedByUser(true);
    setRecordLimitSec(seconds);
  }, []);

  const handleRequestStart = useCallback(() => {
    if (!referenceText.trim()) {
      setMessage('请先填写英文参考稿，再开始测试。');
      return;
    }
    navigate({ name: 'record', consent: true });
  }, [referenceText, navigate]);

  const handleConsentFullscreen = useCallback(() => {
    void beginRecording({ fullscreen: true });
  }, [beginRecording]);

  const handleConsentDirect = useCallback(() => {
    void beginRecording({ fullscreen: false });
  }, [beginRecording]);

  const handleConsentCancel = useCallback(() => {
    back();
  }, [back]);

  const handleStop = useCallback(() => {
    finalizeRecording('manual');
  }, [finalizeRecording]);

  const handleRetry = useCallback(() => {
    if (pendingBlob) upload(pendingBlob);
  }, [pendingBlob, upload]);

  const handlePauseToggle = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.paused) {
      recorder.resume();
      setPaused(false);
    } else {
      recorder.pause();
      setPaused(true);
    }
  }, []);

  const updateScenario = useCallback((key, value) => {
    setScenarioParams((current) => ({ ...current, [key]: value }));
  }, []);

  // ---- Training tab ---------------------------------------------------------
  const loadLiveTraining = useCallback(async () => {
    setTrainingLoading(true);
    setTrainingError('');
    try {
      const [skills, drills, today] = await Promise.all([
        fetchSkills(),
        fetchDrills(),
        fetchTrainingToday({ sessionId: SESSION_ID, anxietyBefore }),
      ]);
      setTrainingData({ skills, drills, today });
      setTrainingIsDemo(false);
      setPreviousSkills(null);
    } catch (error) {
      setTrainingError(describeTrainingError(error));
    } finally {
      setTrainingLoading(false);
    }
  }, [anxietyBefore]);

  const goTab = useCallback(
    (tab) => {
      if (tab === 'record') {
        if (routeRef.current.name !== 'record') navigate({ name: 'record' });
        return;
      }
      if (tab === 'training') {
        if (routeRef.current.name === 'training') {
          if (trainingIsDemo) void loadLiveTraining();
          return;
        }
        navigate({ name: 'training' });
        void loadLiveTraining();
        return;
      }
      if (routeRef.current.name === tab) return;
      navigate({ name: tab });
    },
    [navigate, loadLiveTraining, trainingIsDemo],
  );

  const openTrainingDemo = useCallback(
    (bundle) => {
      setTrainingData(bundle);
      setTrainingIsDemo(true);
      setTrainingError('');
      setTrainingLoading(false);
      setPreviousSkills(null);
      navigate({ name: 'training' });
    },
    [navigate],
  );

  // D4: a second GET /skills read. The old items are kept as a read-only UI
  // snapshot; no score is computed, compared or turned into a conclusion.
  const refreshTrainingSkills = useCallback(async () => {
    const current =
      trainingData && trainingData.skills && Array.isArray(trainingData.skills.items)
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
      const before =
        trainingData && trainingData.skills && Array.isArray(trainingData.skills.items)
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

      const updated = response && response.skill_state;
      if (updated) {
        setPreviousSkills(before);
        setTrainingData((bundle) => {
          if (!bundle) return bundle;
          const current =
            bundle.skills && Array.isArray(bundle.skills.items) ? bundle.skills.items : [];
          return {
            ...bundle,
            skills: { ...bundle.skills, items: upsertSkillItem(current, updated) },
          };
        });
      }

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

  // ---- Report history / demo report entries --------------------------------
  const openReportById = useCallback(
    (reportId) => {
      navigate({ name: 'report', reportId });
    },
    [navigate],
  );

  const openDemoReport = useCallback(
    (payload) => {
      setDemoReport({
        id: 'demo-report',
        createdAt: Date.now(),
        data: payload,
        audioUrl: null,
        plan: null,
        planError: '',
        isDemo: true,
      });
      navigate({ name: 'report', reportId: 'demo-report' });
    },
    [navigate],
  );

  const activeReport =
    route.name === 'report'
      ? route.reportId === 'demo-report'
        ? demoReport
        : reports.find((item) => item.id === route.reportId) || null
      : null;

  useEffect(
    () => () => {
      clearTimer();
      if (abortRef.current) abortRef.current.abort();
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      const urls = new Set();
      if (audioUrlRef.current) urls.add(audioUrlRef.current);
      for (const item of reportsRef.current) {
        if (item.audioUrl) urls.add(item.audioUrl);
      }
      for (const url of urls) {
        try {
          URL.revokeObjectURL(url);
        } catch (_) {
          /* already revoked */
        }
      }
    },
    [clearTimer],
  );

  const showTabBar = TAB_ROUTE_NAMES.has(route.name);

  return (
    <div className={`app-shell${showTabBar ? ' has-tabbar' : ''}`}>
      <div className="app-content">
        {route.name === 'record' ? (
          <RecordPage
            referenceText={referenceText}
            onReferenceChange={setReferenceText}
            anxietyBefore={anxietyBefore}
            onAnxietyChange={setAnxietyBefore}
            scenarioParams={scenarioParams}
            onScenarioChange={updateScenario}
            visual={visual}
            limitSec={recordLimitSec}
            recommendedLimitSec={recommendedLimitSec}
            onLimitChange={handleLimitChange}
            phase={phase}
            paused={paused}
            elapsedSec={elapsedSec}
            message={message}
            consentOpen={Boolean(route.consent)}
            canRetry={Boolean(pendingBlob)}
            latestReportId={reports.length > 0 ? reports[0].id : null}
            onRequestStart={handleRequestStart}
            onConsentFullscreen={handleConsentFullscreen}
            onConsentDirect={handleConsentDirect}
            onConsentCancel={handleConsentCancel}
            onStop={handleStop}
            onPauseToggle={handlePauseToggle}
            onEnterTeleprompter={() => navigate({ name: 'teleprompter' })}
            onRetry={handleRetry}
            onRestart={handleRequestStart}
            onViewLatest={() => reports[0] && openReportById(reports[0].id)}
          />
        ) : null}

        {route.name === 'teleprompter' ? (
          <TeleprompterPage
            referenceText={referenceText}
            elapsedSec={elapsedSec}
            limitSec={recordLimitSec}
            phase={phase}
            paused={paused}
            message={message}
            onBack={back}
            onPauseToggle={handlePauseToggle}
            onSubmit={handleStop}
            onRetry={handleRetry}
          />
        ) : null}

        {route.name === 'training' ? (
          trainingData ? (
            <>
              {trainingLoading || trainingError ? (
                <p className={`tab-toast${trainingError ? ' is-error' : ''}`} role="status">
                  {trainingError ? `训练数据刷新失败：${trainingError}` : '正在刷新训练数据…'}
                </p>
              ) : null}
              <TrainingPage
                data={trainingData}
                isDemo={trainingIsDemo}
                onSubmit={handleSubmitDrill}
                onRefresh={refreshTrainingSkills}
                previousSkills={previousSkills}
              />
            </>
          ) : (
            <main className="tab-page">
              <header className="tab-head">
                <h1>专业培训</h1>
                <p>微练习 · 掌握进度 · 今日训练计划</p>
              </header>
              {trainingLoading ? (
                <div className="state-card" role="status">
                  <span className="spinner" aria-hidden="true" />
                  <strong>正在读取训练数据…</strong>
                </div>
              ) : null}
              {!trainingLoading && trainingError ? (
                <div className="state-card state-error" role="alert">
                  <strong>训练数据读取失败</strong>
                  <span>{trainingError}</span>
                  <button type="button" className="btn btn-primary" onClick={loadLiveTraining}>
                    重试
                  </button>
                </div>
              ) : null}
            </main>
          )
        ) : null}

        {route.name === 'reports' ? (
          <ReportsTab
            reports={reports}
            onOpen={openReportById}
            onStartTest={() => goTab('record')}
          />
        ) : null}

        {route.name === 'me' ? (
          <MePage
            reportCount={reports.length}
            latestOverall={
              reports[0] && reports[0].data ? reports[0].data.overall_scaffold_level : null
            }
            onOpenDemoReport={() => openDemoReport(MOCK_DIAGNOSIS_RESULT)}
            onOpenDemoVisual={() => openDemoReport(DEV_VISUAL_REPORT_RESULT)}
            onOpenDemoTraining={() => openTrainingDemo(MOCK_TRAINING_DATA)}
            onOpenDemoTrainingLow={() => openTrainingDemo(MOCK_TRAINING_DATA_LOW)}
          />
        ) : null}

        {route.name === 'report' ? (
          activeReport ? (
            <ReportPage
              data={activeReport.data}
              isDemo={Boolean(activeReport.isDemo)}
              audioUrl={activeReport.audioUrl || null}
              plan={activeReport.plan}
              planError={activeReport.planError || ''}
              onBack={back}
              onGoTraining={() => goTab('training')}
            />
          ) : (
            <main className="tab-page">
              <div className="state-card state-error" role="alert">
                <strong>报告不存在或已失效</strong>
                <button type="button" className="btn btn-primary" onClick={back}>
                  返回上一页
                </button>
              </div>
            </main>
          )
        ) : null}
      </div>

      {showTabBar ? <TabBar active={route.name} onChange={goTab} /> : null}
    </div>
  );
}
