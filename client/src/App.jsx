import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SCENARIO_PARAMS,
  describeError,
  logDiagnosisResult,
  postDiagnose,
} from './api/diagnose.js';
import { restartLocalBackend } from './api/config.js';
import { MIN_RECORD_SECONDS, WavRecorder } from './audio/wavRecorder.js';
import {
  IMPORT_MAX_BYTES,
  decodeImportedMedia,
  sampleImportedVideoFace,
} from './audio/importMedia.js';
import { readSettings, saveSettings } from './settings.js';
import { recommendLimitSec } from './record/duration.js';
import { SCENARIO_PRESETS } from './record/scenarios.js';
import ReportPage from './report/ReportPage.jsx';
import { MOCK_DIAGNOSIS_RESULT } from './report/mockDiagnosisResult.js';
import TrainingPage from './training/TrainingPage.jsx';
import PracticePage from './training/PracticePage.jsx';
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
import VideoLibraryPage from './library/VideoLibraryPage.jsx';
import LocalDataPage from './storage/LocalDataPage.jsx';
import ShadowPage from './shadow/ShadowPage.jsx';
import TabBar from './components/TabBar.jsx';
import DimensionPickerPage from './dimensions/DimensionPickerPage.jsx';
import {
  readDimensionSelection,
  saveDimensionSelection,
} from './dimensions/dimensionData.js';
import { useNavStack } from './navigation/useNavStack.js';
import { useVisualAnalysis } from './visual/useVisualAnalysis.js';
import { DEV_VISUAL_REPORT_RESULT } from './visual/devVisualFixtures.js';
import {
  listAccountReports,
  patchAccountReport,
  removeAccountReport,
  saveAccountReport,
} from './storage/accountStore.js';
import WelcomeScreen from './onboarding/WelcomeScreen.jsx';
import StepIntro from './onboarding/StepIntro.jsx';
import TourGuide from './onboarding/TourGuide.jsx';
import PrivacyModal from './onboarding/PrivacyModal.jsx';
import { markGuide, readGuide, resetGuideForReplay } from './onboarding/guideStore.js';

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
// Guests use sess-0001; a signed-in account uses sess-<user_id> so backend
// skill state and history stay per account while the container is alive.
const GUEST_SESSION_ID = 'sess-0001';
const LOCAL_ACCOUNT_KEY = 'local-device';
const AUTH_STORAGE_KEY = 'speakloop.auth.v1';
const DEFAULT_REFERENCE_TEXT = 'Good morning. Today I will talk about three small steps.';
const ROOT_ROUTE = { name: 'record' };
const TAB_ROUTE_NAMES = new Set(['record', 'training', 'reports', 'library', 'me']);

function sessionIdFor(account) {
  return account && account.user_id ? `sess-${account.user_id}` : GUEST_SESSION_ID;
}

function readStoredAuth() {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.token && parsed.user && parsed.user.user_id) return parsed;
  } catch (_) {
    /* corrupted or unavailable storage */
  }
  return null;
}

function writeStoredAuth(auth) {
  try {
    if (auth) window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
    else window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch (_) {
    /* ignore */
  }
}

// Shape persisted in IndexedDB for one account report (local media included).
function recordFromEntry(entry, userKey) {
  return {
    id: entry.id,
    userKey,
    createdAt: entry.createdAt,
    referenceText: entry.referenceText || '',
    data: entry.data,
    plan: entry.plan || null,
    planError: entry.planError || '',
    audioBlob: entry.audioBlob || null,
    frames: Array.isArray(entry.frames) ? entry.frames : [],
    videos: Array.isArray(entry.videos) ? entry.videos : [],
    visualMetrics: entry.visualMetrics || null,
    visualError: entry.visualError || '',
  };
}

function entryFromRecord(record) {
  let audioUrl = null;
  if (record.audioBlob) {
    try {
      audioUrl = URL.createObjectURL(record.audioBlob);
    } catch (_) {
      audioUrl = null;
    }
  }
  return {
    id: record.id,
    createdAt: record.createdAt,
    data: record.data,
    referenceText: record.referenceText || '',
    audioBlob: record.audioBlob || null,
    audioUrl,
    frames: Array.isArray(record.frames) ? record.frames : [],
    videos: Array.isArray(record.videos) ? record.videos : [],
    visualMetrics: record.visualMetrics || null,
    visualError: record.visualError || '',
    plan: record.plan || null,
    planError: record.planError || '',
    isDemo: false,
    persisted: true,
  };
}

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
  // Camera framing asked in the consent sheet after tapping 「开始演讲测试」:
  // 'half' (half/full body, gestures judged) or 'head' (head only, no gesture).
  const [cameraFraming, setCameraFraming] = useState(() =>
    readSettings().cameraFraming === 'head' ? 'head' : 'half',
  );
  const cameraFramingRef = useRef(cameraFraming);
  cameraFramingRef.current = cameraFraming;
  // Picker codes (A2, B1-B7, C1-C4) the learner chose for the next report;
  // persisted on this device and sent as focus_sub_skills with /diagnose.
  const [focusCodes, setFocusCodes] = useState(() => readDimensionSelection());
  const focusRef = useRef(focusCodes);
  focusRef.current = focusCodes;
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
  const [accountLoading, setAccountLoading] = useState(false);
  // Skill filter used when the video platform is opened from a drill card.
  const [librarySkill, setLibrarySkill] = useState(null);
  // Drill currently open in the dedicated reading-and-recording practice page.
  const [practiceDrill, setPracticeDrill] = useState(null);

  // ---- Contract section 9: anonymous session id; no login required.
  const sessionId = GUEST_SESSION_ID;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  // ---- In-app navigation stack (pushed into browser history so the Android
  // hardware back button walks back through pages instead of exiting the app).
  const { stack, route, navigate, back } = useNavStack(ROOT_ROUTE);
  const routeRef = useRef(route);
  routeRef.current = route;
  const stackRef = useRef(stack);
  stackRef.current = stack;
  // Incremented whenever the home tab is re-entered from another page so the
  // home page remounts fresh (as if it appeared for the first time).
  const [homeKey, setHomeKey] = useState(0);
  // Bottom toast shown on the home page after the first back press.
  const [exitHint, setExitHint] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  // ---- First-run guide: ① welcome -> ② step intro -> ⑤ home tour, plus the
  // one-time ④ pre-start notice. All flags stay on this device.
  const [guidePhase, setGuidePhase] = useState(() => {
    const guide = readGuide();
    if (!guide.welcomed) return 'welcome';
    if (!guide.stepsSeen) return 'steps';
    if (!guide.tourSeen) return 'tour';
    return 'off';
  });
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const guidePhaseRef = useRef(guidePhase);
  guidePhaseRef.current = guidePhase;
  const privacyOpenRef = useRef(privacyOpen);
  privacyOpenRef.current = privacyOpen;

  const finishWelcome = useCallback(() => {
    markGuide({ welcomed: true });
    setGuidePhase('steps');
  }, []);

  const skipGuide = useCallback(() => {
    markGuide({ welcomed: true, stepsSeen: true, tourSeen: true });
    setGuidePhase('off');
  }, []);

  const finishSteps = useCallback(() => {
    markGuide({ welcomed: true, stepsSeen: true });
    if (readGuide().tourSeen) {
      setGuidePhase('off');
      return;
    }
    // The tour points at the home page controls, so make sure it is on screen
    // first (matters when the guide is replayed from 「我的」).
    if (routeRef.current && routeRef.current.name !== 'record') {
      navigate({ name: 'record' });
    }
    setGuidePhase('tour');
  }, [navigate]);

  const finishTour = useCallback(() => {
    markGuide({ tourSeen: true });
    setGuidePhase('off');
  }, []);

  const replayGuide = useCallback(() => {
    resetGuideForReplay();
    setPrivacyOpen(false);
    setGuidePhase('welcome');
  }, []);

  const guideBackRef = useRef(null);
  guideBackRef.current = () => {
    if (privacyOpenRef.current) {
      setPrivacyOpen(false);
      return true;
    }
    const currentPhase = guidePhaseRef.current;
    if (currentPhase === 'welcome' || currentPhase === 'steps') {
      skipGuide();
      return true;
    }
    if (currentPhase === 'tour') {
      finishTour();
      return true;
    }
    return false;
  };

  // P1 optional camera-assisted analysis. Switch defaults to OFF; failures
  // degrade to a readable hint and never block the audio recording flow.
  const visual = useVisualAnalysis();
  const {
    enabled: visualEnabled,
    status: visualStatus,
    start: startVisual,
    stop: stopVisual,
    getUploadMetrics,
    getUploadSnapshots,
    getUploadVideos,
  } = visual;
  // Latest visual state for callbacks that run after the render that created them.
  const visualStateRef = useRef(visual);
  visualStateRef.current = visual;

  // Which layout the user picked in the consent sheet ('fullscreen' | 'direct').
  // Recording only starts after the explicit 「开始录音」 tap, never on consent.
  const startModeRef = useRef('direct');
  // Framing captured when leaving the consent sheet, forwarded to the camera
  // sampler when the actual recording starts.
  const startFramingRef = useRef('half');
  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const abortRef = useRef(null);
  const trackEndedRef = useRef(() => {});
  const limitReachedRef = useRef(() => {});
  // Cap (seconds) that was active for the current/last recording; used only
  // for the readable "reached the limit" hint.
  const activeLimitRef = useRef(recordLimitSec);
  // Local object URL for the latest real recording. Used only by ReportPage's
  // replay control; it is never sent to the backend as a URL.
  const audioUrlRef = useRef(null);
  // Visual metrics + local stills captured for the in-flight upload, kept so a
  // failed upload retry sends the same aggregate numbers and stores the same
  // snapshots with the report.
  const pendingVisualRef = useRef(null);
  const reportsRef = useRef(reports);
  reportsRef.current = reports;

  // ---- Hardware back: driven by the in-app navigation stack, not by the raw
  // WebView history. MainActivity forwards every back press to this function:
  //   "back" -> leave the current page (one step back in the stack),
  //   "hint" -> on the 演讲测试 home page: show "再按一次退出软件",
  //   "exit" -> second quick press on the home page: close the app.
  useEffect(() => {
    const state = { armedAt: 0, timer: null };
    const onBackPressed = () => {
      // An open guide overlay or the one-time notice consumes the back press
      // itself: "handled" makes MainActivity leave both the page and the app
      // untouched.
      if (guideBackRef.current && guideBackRef.current()) return 'handled';
      const current = routeRef.current || {};
      const atHome = current.name === 'record' && !current.consent;
      if (!atHome) {
        if (stackRef.current && stackRef.current.length > 1) return 'back';
        // A detail page with no history behind it can only happen on a stale
        // entry; fall back to the same double-press guard instead of exiting.
      }
      const now = Date.now();
      if (state.armedAt && now - state.armedAt <= 2000) {
        state.armedAt = 0;
        if (state.timer) window.clearTimeout(state.timer);
        state.timer = null;
        setExitHint(false);
        return 'exit';
      }
      state.armedAt = now;
      setExitHint(true);
      if (state.timer) window.clearTimeout(state.timer);
      state.timer = window.setTimeout(() => {
        state.timer = null;
        state.armedAt = 0;
        setExitHint(false);
      }, 2000);
      return 'hint';
    };
    window.__speakloopBackPressed = onBackPressed;
    return () => {
      if (window.__speakloopBackPressed === onBackPressed) delete window.__speakloopBackPressed;
      if (state.timer) window.clearTimeout(state.timer);
    };
  }, []);

  // ---- Coming back to the home tab from any other page refreshes it.
  // Resets the form to its first-open defaults (the reference script text is
  // kept so an in-progress draft is never lost) and remounts RecordPage.
  const prevRouteNameRef = useRef(route.name);
  useEffect(() => {
    const previousName = prevRouteNameRef.current;
    prevRouteNameRef.current = route.name;
    if (route.name !== 'record' || previousName === 'record') return;
    const activePhase = phaseRef.current;
    if (activePhase === 'recording' || activePhase === 'requesting' || activePhase === 'uploading') {
      return;
    }
    setPhase('idle');
    setMessage('');
    setPaused(false);
    setElapsedSec(0);
    setPendingBlob(null);
    pendingVisualRef.current = null;
    setScenarioParams({ ...DEFAULT_SCENARIO_PARAMS });
    setAnxietyBefore(3);
    setLimitPickedByUser(false);
    setHomeKey((key) => key + 1);
    try {
      window.scrollTo(0, 0);
    } catch (_) {
      /* scroll unavailable */
    }
  }, [route]);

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

  // ---- On-device storage: every report, audio blob and captured frame is
  // saved in IndexedDB under one fixed local key; no account is required.

  // Jump to the on-device data explanation page.
  const openStorage = useCallback(() => {
    if (routeRef.current && routeRef.current.name === 'storage') return;
    navigate({ name: 'storage' });
  }, [navigate]);

  // Open the in-app video platform, optionally pre-filtered to one skill.
  const openLibrary = useCallback(
    (skill) => {
      setLibrarySkill(skill || null);
      if (routeRef.current && routeRef.current.name === 'library') return;
      navigate({ name: 'library' });
    },
    [navigate],
  );

  // Open the shadowing (影子跟读) page for one saved library video.
  const openShadow = useCallback(
    (videoId) => {
      if (!videoId) return;
      navigate({ name: 'shadow', videoId });
    },
    [navigate],
  );

  const applyReportPatch = useCallback((reportId, patch) => {
    setReports((prev) =>
      prev.map((item) => (item.id === reportId ? { ...item, ...patch } : item)),
    );
    void patchAccountReport(reportId, patch);
  }, []);

  // Delete the recorded camera video of one report (blob removed from this
  // device only; metrics and OIS text stay intact).
  const handleDeleteVideo = useCallback((reportId) => {
    if (!reportId) return;
    setReports((prev) =>
      prev.map((item) => (item.id === reportId ? { ...item, videos: [] } : item)),
    );
    void patchAccountReport(reportId, { videos: [] });
  }, []);

  // Delete one whole report from memory + this device's IndexedDB, together
  // with its audio recording and camera video.
  const handleDeleteReport = useCallback(
    async (reportId) => {
      if (!reportId || reportId === 'demo-report') return;
      const target = reportsRef.current.find((item) => item.id === reportId);
      if (target && target.audioUrl) {
        try {
          URL.revokeObjectURL(target.audioUrl);
        } catch (_) {
          /* already revoked */
        }
      }
      await removeAccountReport(reportId);
      setReports((prev) => prev.filter((item) => item.id !== reportId));
      const current = routeRef.current;
      if (current && current.name === 'report' && current.reportId === reportId) {
        if (stackRef.current.length > 1) back();
        else navigate({ name: 'reports' }, { replace: true });
      }
    },
    [back, navigate],
  );

  // ---- Fetch the backend's next-step plan after a successful diagnosis.
  // plan values are stored read-only on the report entry; nothing is computed.
  const fetchPlanForReport = useCallback(
    (reportId, anxiety) => {
      fetchTrainingToday({ sessionId: sessionIdRef.current, anxietyBefore: anxiety })
        .then((plan) => applyReportPatch(reportId, { plan }))
        .catch((error) => applyReportPatch(reportId, { planError: describeTrainingError(error) }));
    },
    [applyReportPatch],
  );

  const loadAccountReports = useCallback(async (userKey, mergeWith = []) => {
    const stored = await listAccountReports(userKey);
    const storedIds = new Set(stored.map((item) => item.id));
    // Memory-only reports from this session move into local persistence.
    const toMigrate = (mergeWith || []).filter(
      (item) => item && !item.isDemo && !item.persisted && !storedIds.has(item.id),
    );
    for (const entry of toMigrate) {
      await saveAccountReport(recordFromEntry(entry, userKey));
    }
    const persisted = stored.map(entryFromRecord);
    const migrated = toMigrate.map((entry) => ({ ...entry, persisted: true }));
    return [...persisted, ...migrated].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, []);

  useEffect(() => {
    // Clear any stale remote-login credentials from an earlier build.
    writeStoredAuth(null);
    let cancelled = false;
    setAccountLoading(true);
    (async () => {
      try {
        const entries = await loadAccountReports(LOCAL_ACCOUNT_KEY, reportsRef.current);
        if (cancelled) return;
        const keepUrls = new Set(entries.map((item) => item.audioUrl).filter(Boolean));
        for (const old of reportsRef.current) {
          if (old && old.audioUrl && !keepUrls.has(old.audioUrl)) {
            try {
              URL.revokeObjectURL(old.audioUrl);
            } catch (_) {
              /* already revoked */
            }
          }
        }
        setReports(entries);
      } finally {
        if (!cancelled) setAccountLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadAccountReports]);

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
      const visualInfo = pendingVisualRef.current || { metrics: null, frames: [], videos: [], error: '' };
      try {
        const payload = await postDiagnose({
          blob,
          sessionId: sessionIdRef.current,
          referenceText: referenceText.trim(),
          scenarioParams,
          anxietyBefore,
          // P1: optional aggregated numbers only (never frames or video), or
          // undefined when camera analysis was not enabled for this recording.
          visualMetrics: visualInfo.metrics || undefined,
          // Picker selection: the exact option codes (A2, B1-B7, C1-C4) so the
          // report covers only the dimensions chosen on the picker page.
          focusSubSkills: focusRef.current,
          signal: controller.signal,
        });
        logDiagnosisResult(payload);

        const reportId = `report-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const entry = {
          id: reportId,
          createdAt: Date.now(),
          data: payload,
          referenceText: referenceText.trim(),
          audioBlob: blob,
          audioUrl: audioUrlRef.current || null,
          frames: Array.isArray(visualInfo.frames) ? visualInfo.frames : [],
          videos: Array.isArray(visualInfo.videos) ? visualInfo.videos : [],
          visualMetrics: visualInfo.metrics || null,
          visualError: visualInfo.error || '',
          plan: null,
          planError: '',
          isDemo: false,
          persisted: true,
        };
        // Saved on this device in IndexedDB (audio, frames and report).
        void saveAccountReport(recordFromEntry(entry, LOCAL_ACCOUNT_KEY));
        setReports((prev) => [entry, ...prev]);
        setPendingBlob(null);
        pendingVisualRef.current = null;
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
      navigate,
      fetchPlanForReport,
    ],
  );

  // 「从相册导入」: decode a gallery audio/video file on this device, sample a
  // few video frames for the face-visible metric, then run the same upload /
  // diagnosis path as a live recording. Nothing is uploaded except the WAV
  // audio and the aggregated numbers.
  const handleImportMedia = useCallback(
    async (file) => {
      if (!file) return;
      if (!referenceText.trim()) {
        setPhase('stopped');
        setMessage('参考稿不能为空，请先填好英文稿子，再导入文件分析。');
        return;
      }
      if (Number(file.size) > IMPORT_MAX_BYTES) {
        setPhase('stopped');
        setMessage('导入的文件太大（上限 300 MB），请换一个短一点的片段。');
        return;
      }
      setPhase('uploading');
      setMessage('');
      try {
        const decoded = await decodeImportedMedia(file);
        const faceMetrics = await sampleImportedVideoFace(file);
        if (audioUrlRef.current) {
          try {
            URL.revokeObjectURL(audioUrlRef.current);
          } catch (_) {
            /* already revoked */
          }
        }
        audioUrlRef.current = URL.createObjectURL(decoded.blob);
        pendingVisualRef.current = faceMetrics
          ? { metrics: faceMetrics, frames: [], videos: [], error: '' }
          : { metrics: null, frames: [], videos: [], error: '' };
        setPendingBlob(decoded.blob);
        setElapsedSec(decoded.durationSec);
        setPaused(false);
        await upload(decoded.blob);
      } catch (error) {
        setPhase('stopped');
        pendingVisualRef.current = null;
        const code = error && error.message ? error.message : '';
        const text =
          code === 'TOO_SHORT'
            ? '导入的音频太短（需至少 0.5 秒），请换一段再试。'
            : code === 'TOO_LONG'
              ? '导入的文件超过 5 分钟，请选短一点的片段再试。'
              : code === 'TOO_LARGE'
                ? '导入的文件太大（上限 300 MB），请换一个短一点的片段。'
                : '无法读取这个文件：请确认它是音频或视频（mp3 / m4a / wav / mp4 / mov 等）。';
        setMessage(text);
      }
    },
    [referenceText, upload],
  );

  const finalizeRecording = useCallback(
    async (reason) => {
      clearTimer();
      // Finish local sampling before the upload. The backend only receives the
      // aggregate numbers; the small local stills stay on this device and are
      // attached to the local report entry for the report page.
      stopVisual();
      const visualMetrics = getUploadMetrics();
      const visualFrames = getUploadSnapshots();
      const visualVideos = await getUploadVideos();
      const vs = visualStateRef.current;
      let visualError = '';
      if (vs && vs.enabled && !visualMetrics) {
        visualError =
          vs.status === 'degraded' && vs.message
            ? vs.message
            : '摄像头未采集到有效画面，本次没有镜头数据。';
      }
      pendingVisualRef.current = {
        metrics: visualMetrics || null,
        frames: Array.isArray(visualFrames) ? visualFrames : [],
        videos: Array.isArray(visualVideos) ? visualVideos : [],
        error: visualError,
      };
      setPaused(false);
      const recorder = recorderRef.current;
      if (!recorder) return;
      recorderRef.current = null;
      const { blob, durationSec, reason: stopReason } = await recorder.stop({ allowSilent: true });
      setElapsedSec(durationSec);

      if (!blob || durationSec < MIN_RECORD_SECONDS) {
        setPendingBlob(null);
        setPhase('stopped');
        setMessage(
          stopReason === 'silent' || stopReason === 'empty' || stopReason === 'decode'
            ? '没有录到声音，请检查麦克风是否被其他应用占用或静音，然后再录一遍。'
            : reason === 'limit'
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
    [clearTimer, upload, stopVisual, getUploadMetrics, getUploadSnapshots, getUploadVideos],
  );

  const handleTrackEnded = useCallback(async () => {
    clearTimer();
    stopVisual();
    pendingVisualRef.current = null;
    setPaused(false);
    const recorder = recorderRef.current;
    if (recorder) {
      recorderRef.current = null;
      const { blob, durationSec } = await recorder.stop();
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
      pendingVisualRef.current = null;
      setElapsedSec(0);
      setPaused(false);
      setMessage('');
      setPhase('requesting');

      // P1: open the camera when recording actually starts. Any unsupported /
      // denied / model failure degrades inside the hook and never blocks the
      // microphone or the upload. The chosen duration limit tells the sampler
      // how to space the local stills across the recording.
      if (visualEnabled) {
        await startVisual({
          durationHintSec: recordLimitSec,
          framing: startFramingRef.current,
        });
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
        if (fullscreen && routeRef.current.name !== 'teleprompter') {
          navigate({ name: 'teleprompter' });
        }
      } catch (error) {
        stopVisual();
        pendingVisualRef.current = null;
        recorder.cancel();
        recorderRef.current = null;
        setPhase('idle');
        const name = error && error.name ? error.name : '';
        setMessage(MIC_ERROR_TEXT[name] || '无法开始录音，请检查麦克风权限后重试。');
        // Errors are shown on the recording home page, so leave the
        // teleprompter if the user was standing by there.
        if (routeRef.current && routeRef.current.name === 'teleprompter') {
          navigate({ name: 'record' }, { replace: true });
        }
      }
    },
    [
      referenceText,
      recordLimitSec,
      clearTimer,
      startTimer,
      visualEnabled,
      startVisual,
      stopVisual,
      navigate,
    ],
  );

  const handleLimitChange = useCallback((seconds) => {
    setLimitPickedByUser(true);
    setRecordLimitSec(seconds);
  }, []);

  const openConsentSheet = useCallback(() => {
    if (!referenceText.trim()) {
      setMessage('请先填写英文参考稿，再开始测试。');
      return;
    }
    navigate({ name: 'record', consent: true });
  }, [referenceText, navigate]);

  // ④ 弹窗提示 (used once): before the very first test, confirm what the mic
  // and camera are used for and that everything stays on this device. Later
  // tests go straight to the consent sheet.
  const handleRequestStart = useCallback(() => {
    if (!referenceText.trim()) {
      setMessage('请先填写英文参考稿，再开始测试。');
      return;
    }
    navigate({ name: 'dimensions' });
  }, [referenceText, navigate]);

  // Confirm on the picker page: remember the exact codes on this device, then
  // continue with the existing first-run privacy notice / consent sheet flow.
  const handleDimensionsConfirm = useCallback(
    (codes) => {
      const saved = saveDimensionSelection(codes);
      const next = saved.length > 0 ? saved : readDimensionSelection();
      focusRef.current = next;
      setFocusCodes(next);
      if (!readGuide().privacySeen) {
        navigate({ name: 'record' }, { replace: true });
        setPrivacyOpen(true);
        return;
      }
      navigate({ name: 'record', consent: true }, { replace: true });
    },
    [navigate],
  );

  const handlePrivacyConfirm = useCallback(() => {
    markGuide({ privacySeen: true });
    setPrivacyOpen(false);
    openConsentSheet();
  }, [openConsentSheet]);

  // Step 1 after 「开始演讲测试」 + consent choice: enter a ready state only.
  // The microphone/camera stay closed until the user taps 「开始录音」.
  const prepareRecording = useCallback(
    ({ fullscreen = false } = {}) => {
      if (!referenceText.trim()) {
        setMessage('请先填写英文参考稿，再开始测试。');
        return;
      }
      startModeRef.current = fullscreen ? 'fullscreen' : 'direct';
      startFramingRef.current = cameraFramingRef.current === 'head' ? 'head' : 'half';
      clearTimer();
      setPendingBlob(null);
      setElapsedSec(0);
      setPaused(false);
      setMessage('');
      setPhase('ready');
      // Replace the consent-sheet history entry so back never reopens it.
      if (fullscreen) {
        navigate({ name: 'teleprompter' }, { replace: true });
      } else {
        navigate({ name: 'record' }, { replace: true });
      }
    },
    [referenceText, clearTimer, navigate],
  );

  // Step 2: explicit 「开始录音」 tap actually starts mic + camera sampling.
  const handleStartNow = useCallback(() => {
    void beginRecording({ fullscreen: startModeRef.current === 'fullscreen' });
  }, [beginRecording]);

  // Framing choice from the consent sheet: saved on device for next time.
  const handleFramingChange = useCallback((next) => {
    const value = next === 'head' ? 'head' : 'half';
    cameraFramingRef.current = value;
    setCameraFraming(value);
    saveSettings({ cameraFraming: value });
  }, []);

  const handleCancelReady = useCallback(() => {
    setPhase('idle');
    setMessage('');
  }, []);

  const handleTeleprompterBack = useCallback(() => {
    // Leaving the teleprompter while only standing by cancels the ready state;
    // an in-progress recording keeps running in the background as before.
    if (phase === 'ready') setPhase('idle');
    back();
  }, [phase, back]);

  // 「开始前确认」sheet: one 「开始录音」 button starts mic + camera right away
  // with the chosen framing and reading layout (no extra stand-by step).
  const handleConsentStart = useCallback(
    (mode) => {
      const fullscreen = mode === 'fullscreen';
      startModeRef.current = fullscreen ? 'fullscreen' : 'direct';
      startFramingRef.current = cameraFramingRef.current === 'head' ? 'head' : 'half';
      void beginRecording({ fullscreen });
    },
    [beginRecording],
  );

  const handleConsentCancel = useCallback(() => {
    back();
  }, [back]);

  const handleStop = useCallback(() => {
    finalizeRecording('manual');
  }, [finalizeRecording]);

  const handleRetry = useCallback(() => {
    if (pendingBlob) upload(pendingBlob);
  }, [pendingBlob, upload]);

  // Discard the current take completely: cancel any in-flight upload, throw
  // away the recorded audio and local stills, and return to the form.
  const handleDeleteRecording = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    const recorder = recorderRef.current;
    if (recorder) {
      recorder.cancel();
      recorderRef.current = null;
    }
    stopVisual();
    pendingVisualRef.current = null;
    clearTimer();
    if (audioUrlRef.current) {
      try {
        URL.revokeObjectURL(audioUrlRef.current);
      } catch (_) {
        /* already revoked */
      }
      audioUrlRef.current = null;
    }
    setPendingBlob(null);
    setElapsedSec(0);
    setPaused(false);
    setPhase('idle');
    setMessage('已删除本次录音，可以重新录制。');
    const current = routeRef.current;
    if (current && (current.name === 'teleprompter' || current.consent)) {
      navigate({ name: 'record' }, { replace: true });
    }
  }, [clearTimer, stopVisual, navigate]);

  const handleRestartEngine = useCallback(() => {
    restartLocalBackend();
    setMessage('已重启本机评分引擎，稍等片刻后点「重试上传」。');
  }, []);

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

  // Scenario presets only fill the five frozen ScenarioParams values.
  const applyScenarioPreset = useCallback((presetId) => {
    const preset = SCENARIO_PRESETS.find((item) => item.id === presetId);
    if (preset) setScenarioParams({ ...preset.params });
  }, []);

  // Saved / default scenario values: also only the five frozen fields.
  const applyScenarioParams = useCallback((params) => {
    if (!params || typeof params !== 'object') return;
    setScenarioParams({
      time_pressure: params.time_pressure,
      audience_size: params.audience_size,
      noise_level: params.noise_level,
      interruption: Boolean(params.interruption),
      qa_pressure: Boolean(params.qa_pressure),
    });
  }, []);

  // ---- Training tab ---------------------------------------------------------
  const loadLiveTraining = useCallback(async () => {
    setTrainingLoading(true);
    setTrainingError('');
    try {
      const [skills, drills, today] = await Promise.all([
        fetchSkills(sessionId),
        fetchDrills(),
        fetchTrainingToday({ sessionId, anxietyBefore }),
      ]);
      setTrainingData({ skills, drills, today });
      setTrainingIsDemo(false);
      setPreviousSkills(null);
    } catch (error) {
      setTrainingError(describeTrainingError(error));
    } finally {
      setTrainingLoading(false);
    }
  }, [anxietyBefore, sessionId]);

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
      if (tab === 'library' && routeRef.current.name !== 'library') {
        setLibrarySkill(null);
      }
      if (routeRef.current.name === tab) return;
      navigate({ name: tab });
    },
    [navigate, loadLiveTraining, trainingIsDemo],
  );

  // Visible back buttons on tab pages: walk the in-app stack when there is a
  // previous page, otherwise fall back to the speech-test home tab.
  const goBackSmart = useCallback(() => {
    if (stackRef.current.length > 1) back();
    else navigate({ name: 'record' });
  }, [back, navigate]);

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
        fresh = await fetchSkills(sessionId);
      } catch (error) {
        throw new Error(describeTrainingError(error));
      }
    }
    setPreviousSkills(current);
    setTrainingData((bundle) => (bundle ? { ...bundle, skills: fresh } : bundle));
  }, [trainingData, trainingIsDemo, sessionId]);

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
          response = await submitDrill({ drillId, sessionId, passed });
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
          const fresh = await fetchSkills(sessionId);
          setPreviousSkills(before);
          setTrainingData((bundle) => (bundle ? { ...bundle, skills: fresh } : bundle));
        } catch (error) {
          // Non-fatal: the returned skill_state upsert already refreshed the cell.
        }
      }

      return response;
    },
    [trainingIsDemo, trainingData, sessionId],
  );

  const openPractice = useCallback(
    (drill) => {
      if (!drill) return;
      setPracticeDrill(drill);
      navigate({ name: 'practice' });
    },
    [navigate],
  );

  // Apply the backend's drill submit response to the in-memory skill matrix.
  const handlePracticeResult = useCallback(
    async (submission) => {
      const before =
        trainingData && trainingData.skills && Array.isArray(trainingData.skills.items)
          ? trainingData.skills.items
          : [];
      const updated = submission && submission.skill_state;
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
          const fresh = await fetchSkills(sessionId);
          setPreviousSkills(before);
          setTrainingData((bundle) => (bundle ? { ...bundle, skills: fresh } : bundle));
        } catch (_) {
          // Non-fatal: the returned skill_state upsert already refreshed the cell.
        }
      }
    },
    [trainingData, trainingIsDemo, sessionId],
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
        {route.name === 'dimensions' ? (
          <DimensionPickerPage
            initialSelected={focusCodes}
            onBack={back}
            onConfirm={handleDimensionsConfirm}
          />
        ) : null}

        {route.name === 'record' ? (
          <RecordPage
            key={homeKey}
            referenceText={referenceText}
            onReferenceChange={setReferenceText}
            anxietyBefore={anxietyBefore}
            onAnxietyChange={setAnxietyBefore}
            scenarioParams={scenarioParams}
            onScenarioChange={updateScenario}
            onScenarioPreset={applyScenarioPreset}
            onScenarioApply={applyScenarioParams}
            onOpenSettings={() => goTab('me')}
            visual={visual}
            cameraFraming={cameraFraming}
            onFramingChange={handleFramingChange}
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
            onConsentStart={handleConsentStart}
            onConsentCancel={handleConsentCancel}
            onStartNow={handleStartNow}
            onCancelReady={handleCancelReady}
            onStop={handleStop}
            onDeleteRecording={handleDeleteRecording}
            onPauseToggle={handlePauseToggle}
            onEnterTeleprompter={() => navigate({ name: 'teleprompter' })}
            onRetry={handleRetry}
            onRestartEngine={handleRestartEngine}
            onRestart={handleRequestStart}
            onViewLatest={() => reports[0] && openReportById(reports[0].id)}
            onImportMedia={handleImportMedia}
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
            onBack={handleTeleprompterBack}
            onStartNow={handleStartNow}
            onPauseToggle={handlePauseToggle}
            onSubmit={handleStop}
            onDeleteRecording={handleDeleteRecording}
            onRetry={handleRetry}
            onRestartEngine={handleRestartEngine}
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
                onOpenLibrary={openLibrary}
                onStartPractice={openPractice}
                previousSkills={previousSkills}
              />
            </>
          ) : (
            <main className="tab-page">
              <header className="tab-head">
                <h1>专业培训</h1>
                <p>今天练什么、练到哪了。</p>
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

        {route.name === 'practice' && practiceDrill ? (
          <PracticePage
            drill={practiceDrill}
            sessionId={sessionId}
            visual={visual}
            onBack={back}
            onResult={handlePracticeResult}
            onOpenLibrary={openLibrary}
          />
        ) : null}

        {route.name === 'reports' ? (
          <ReportsTab
            reports={reports}
            loggedIn
            onOpen={openReportById}
            onDeleteReport={handleDeleteReport}
            onStartTest={() => goTab('record')}
            onOpenStorage={openStorage}
          />
        ) : null}

        {route.name === 'library' ? (
          <VideoLibraryPage
            initialSkill={librarySkill}
            onGoTraining={() => goTab('training')}
            onOpenStorage={openStorage}
            onOpenShadow={openShadow}
            onBack={goBackSmart}
          />
        ) : null}

        {route.name === 'shadow' ? (
          <ShadowPage
            key={route.videoId || 'shadow'}
            videoId={route.videoId}
            onBack={back}
            onOpenLibrary={() => goTab('library')}
          />
        ) : null}

        {route.name === 'storage' ? (
          <LocalDataPage
            reports={reports}
            loggedIn
            onBack={goBackSmart}
            onOpenReport={openReportById}
            onOpenLibrary={() => goTab('library')}
            onDeleteReport={handleDeleteReport}
          />
        ) : null}

        {route.name === 'me' ? (
          <MePage
            reportCount={reports.length}
            latestOverall={
              reports[0] && reports[0].data ? reports[0].data.overall_scaffold_level : null
            }
            cameraEnabled={visualEnabled}
            onCameraToggle={(value) => visual.setCameraPreference(value)}
            onOpenDemoReport={() => openDemoReport(MOCK_DIAGNOSIS_RESULT)}
            onOpenDemoVisual={() => openDemoReport(DEV_VISUAL_REPORT_RESULT)}
            onOpenDemoTraining={() => openTrainingDemo(MOCK_TRAINING_DATA)}
            onOpenDemoTrainingLow={() => openTrainingDemo(MOCK_TRAINING_DATA_LOW)}
            onOpenStorage={openStorage}
            onOpenLibrary={() => openLibrary(null)}
            onReplayGuide={replayGuide}
            onBack={goBackSmart}
            userKey={LOCAL_ACCOUNT_KEY}
          />
        ) : null}

        {route.name === 'report' ? (
          activeReport ? (
            <ReportPage
              data={activeReport.data}
              referenceText={activeReport.referenceText || ''}
              isDemo={Boolean(activeReport.isDemo)}
              audioUrl={activeReport.audioUrl || null}
              plan={activeReport.plan}
              planError={activeReport.planError || ''}
              visualMetrics={activeReport.visualMetrics || null}
              visualFrames={activeReport.frames || []}
              visualVideos={activeReport.videos || []}
              visualError={activeReport.visualError || ''}
              savedToAccount={Boolean(activeReport.persisted)}
              loggedIn
              createdAt={activeReport.createdAt || null}
              onOpenStorage={openStorage}
              onBack={back}
              onGoTraining={() => goTab('training')}
              onDeleteVideo={activeReport.id ? () => handleDeleteVideo(activeReport.id) : null}
              onDeleteReport={activeReport.id ? () => handleDeleteReport(activeReport.id) : null}
            />
          ) : accountLoading ? (
            <main className="tab-page">
              <div className="state-card" role="status">
                <span className="spinner" aria-hidden="true" />
                <strong>正在载入本机报告…</strong>
              </div>
            </main>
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

      {exitHint ? (
        <div className="exit-toast" role="status" aria-live="polite">
          再按一次退出软件
        </div>
      ) : null}

      {guidePhase === 'welcome' ? (
        <WelcomeScreen onStart={finishWelcome} onSkip={skipGuide} />
      ) : null}
      {guidePhase === 'steps' ? (
        <StepIntro onFinish={finishSteps} onSkip={skipGuide} />
      ) : null}
      {guidePhase === 'tour' && route.name === 'record' ? (
        <TourGuide onDone={finishTour} onSkip={finishTour} />
      ) : null}
      {privacyOpen ? (
        <PrivacyModal
          onConfirm={handlePrivacyConfirm}
          onCancel={() => setPrivacyOpen(false)}
        />
      ) : null}
    </div>
  );
}
