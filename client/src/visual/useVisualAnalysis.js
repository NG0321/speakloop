import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeVisualFailure,
  LocalVisualAnalyzer,
  requestCameraPermission,
} from './frameAnalyzer.js';
import { DEV_VISUAL_METRICS } from './devVisualFixtures.js';
import { readSettings, saveSettings } from '../settings.js';

/**
 * Local UI state for the optional camera-assisted analysis.
 *
 * Camera sits on equal footing with the microphone: the device setting
 * `cameraEnabled` defaults to ON, so every test captures camera metrics and
 * stills unless the user switches it off in 「我的 → 软件设置」. Permission is
 * still only requested when needed; the stream is never kept open while idle.
 *
 * Flow:
 *  - toggle ON -> ask camera permission only (stream is released at once)
 *    and move to "armed"; no camera light stays on while idle.
 *  - recording starts -> start({durationHintSec}) opens the camera, samples
 *    aggregate numbers and captures a few small local stills (snapshots).
 *  - recording ends -> stop() releases the camera and hands the aggregate
 *    numbers plus the stills to the caller.
 *
 * Only the six aggregated numbers are ever sent to the backend. Stills stay
 * on the device in memory and are attached to the local report entry.
 */

const STATUS_LABEL = Object.freeze({
  off: '未开启',
  requesting: '正在申请摄像头权限…',
  armed: '已开启：开始录音时自动采集',
  running: '本地采样中，画面不上传',
  degraded: '已降级，不影响录音',
});

const RUNNING_MESSAGE =
  '本地采样中：画面只在本机处理、不上传，只把几个百分比数字和取景范围发给后端生成建议；录像（最多 2 分钟）和抓拍会显示在报告里，可随时删除。';
const ARMED_MESSAGE =
  '摄像头已开启：开始录音时会自动采集，并在报告里生成镜头表现、录像（最多 2 分钟）与抓拍。可在「我的 → 软件设置」里关闭。';

export function useVisualAnalysis() {
  const [enabled, setEnabledState] = useState(() => readSettings().cameraEnabled !== false);
  const [status, setStatus] = useState(() => (readSettings().cameraEnabled !== false ? 'armed' : 'off'));
  const [message, setMessage] = useState(() =>
    readSettings().cameraEnabled !== false ? ARMED_MESSAGE : '',
  );
  const [metrics, setMetrics] = useState(null);
  const [snapshots, setSnapshots] = useState([]);
  const [videos, setVideos] = useState([]);
  const [devInjected, setDevInjected] = useState(false);
  const analyzerRef = useRef(null);
  const uploadMetricsRef = useRef(null);
  const snapshotsRef = useRef([]);
  const videosRef = useRef([]);
  const pendingVideosRef = useRef(Promise.resolve([]));
  const enabledRef = useRef(readSettings().cameraEnabled !== false);
  const devInjectedRef = useRef(false);

  const stop = useCallback(() => {
    const analyzer = analyzerRef.current;
    analyzerRef.current = null;
    if (!analyzer) return null;
    let result = null;
    let snaps = [];
    try {
      result = analyzer.stop();
    } catch (error) {
      // Cleanup failures are non-fatal and never block the audio upload.
    }
    try {
      snaps = analyzer.getSnapshots();
    } catch (error) {
      snaps = [];
    }
    if (snaps.length > 0) {
      snapshotsRef.current = snaps;
      setSnapshots(snaps);
    }
    // Camera video clips finish slightly after metrics (MediaRecorder flush).
    const pendingVideos =
      typeof analyzer.getVideoDone === 'function'
        ? analyzer.getVideoDone()
        : Promise.resolve([]);
    pendingVideosRef.current = pendingVideos;
    videosRef.current = [];
    setVideos([]);
    pendingVideos
      .then((clips) => {
        const list = Array.isArray(clips) ? clips : [];
        videosRef.current = list;
        setVideos(list);
      })
      .catch(() => {
        videosRef.current = [];
        setVideos([]);
      });
    if (result) {
      uploadMetricsRef.current = result;
      setMetrics(result);
      setDevInjected(false);
      devInjectedRef.current = false;
    }
    if (enabledRef.current) {
      setStatus('armed');
      setMessage('本轮采集已结束，镜头录像、抓拍与镜头指标会显示在诊断报告里，可在报告里删除。');
    } else {
      setStatus('off');
    }
    return result;
  }, []);

  const start = useCallback(async (options = {}) => {
    videosRef.current = [];
    setVideos([]);
    pendingVideosRef.current = Promise.resolve([]);
    if (analyzerRef.current) {
      analyzerRef.current.resetSession(options);
      if (!devInjectedRef.current) {
        uploadMetricsRef.current = null;
        setMetrics(null);
      }
      snapshotsRef.current = [];
      setSnapshots([]);
      setStatus('running');
      setMessage(RUNNING_MESSAGE);
      return true;
    }
    setStatus('requesting');
    setMessage('正在申请摄像头权限…');
    try {
      const analyzer = new LocalVisualAnalyzer();
      const info = await analyzer.start(options);
      analyzerRef.current = analyzer;
      if (!devInjectedRef.current) {
        uploadMetricsRef.current = null;
        setMetrics(null);
      }
      snapshotsRef.current = [];
      setSnapshots([]);
      setStatus('running');
      setMessage(
        info && info.modelFailed
          ? describeVisualFailure({ code: 'VISUAL_MODEL_FAILED' })
          : RUNNING_MESSAGE,
      );
      return true;
    } catch (error) {
      setStatus(enabledRef.current ? 'degraded' : 'off');
      setMessage(describeVisualFailure(error));
      return false;
    }
  }, []);

  /** Ask camera permission only (toggle ON or retry after a denial). */
  const retry = useCallback(async () => {
    if (!enabledRef.current) return false;
    setStatus('requesting');
    setMessage('正在申请摄像头权限…');
    try {
      await requestCameraPermission();
      setStatus('armed');
      setMessage(ARMED_MESSAGE);
      return true;
    } catch (error) {
      setStatus('degraded');
      setMessage(describeVisualFailure(error));
      return false;
    }
  }, []);

  const toggle = useCallback(
    async (next) => {
      const value = Boolean(next);
      enabledRef.current = value;
      setEnabledState(value);
      saveSettings({ cameraEnabled: value });
      if (value) {
        await retry();
        return;
      }
      stop();
      uploadMetricsRef.current = null;
      snapshotsRef.current = [];
      videosRef.current = [];
      pendingVideosRef.current = Promise.resolve([]);
      setMetrics(null);
      setSnapshots([]);
      setVideos([]);
      setDevInjected(false);
      devInjectedRef.current = false;
      setStatus('off');
      setMessage('');
    },
    [retry, stop],
  );

  /**
   * Persist the camera preference from 「我的 → 软件设置」. Turning it off
   * releases any active sampler; turning it on only arms the next recording
   * (permission is requested at recording time if the OS still needs it).
   */
  const setCameraPreference = useCallback(
    (next) => {
      const value = Boolean(next);
      saveSettings({ cameraEnabled: value });
      enabledRef.current = value;
      setEnabledState(value);
      if (!value) {
        stop();
        uploadMetricsRef.current = null;
        snapshotsRef.current = [];
        videosRef.current = [];
        pendingVideosRef.current = Promise.resolve([]);
        setMetrics(null);
        setSnapshots([]);
        setVideos([]);
        setDevInjected(false);
        devInjectedRef.current = false;
        setStatus('off');
        setMessage('');
        return;
      }
      if (!analyzerRef.current) {
        setStatus('armed');
        setMessage(ARMED_MESSAGE);
      }
    },
    [stop],
  );

  /** DEV-ONLY explicit injection; requires the switch to be ON. */
  const injectDevMetrics = useCallback(() => {
    if (!enabledRef.current) return;
    const injected = { ...DEV_VISUAL_METRICS };
    uploadMetricsRef.current = injected;
    devInjectedRef.current = true;
    setMetrics(injected);
    setDevInjected(true);
    setMessage('已手动注入演示指标（DEV-ONLY），下次上传会带上 visual_metrics。');
  }, []);

  const getUploadMetrics = useCallback(() => uploadMetricsRef.current, []);
  const getUploadSnapshots = useCallback(() => snapshotsRef.current, []);
  const getUploadVideos = useCallback(async () => {
    try {
      const clips = await pendingVideosRef.current;
      return Array.isArray(clips) ? clips : [];
    } catch (_) {
      return [];
    }
  }, []);

  useEffect(
    () => () => {
      if (analyzerRef.current) {
        try {
          analyzerRef.current.stop();
        } catch (error) {
          // Ignore cleanup failure on unmount.
        }
        analyzerRef.current = null;
      }
    },
    [],
  );

  return {
    enabled,
    status,
    statusLabel: STATUS_LABEL[status] || STATUS_LABEL.off,
    message,
    metrics,
    snapshots,
    videos,
    devInjected,
    start,
    retry,
    stop,
    toggle,
    setCameraPreference,
    injectDevMetrics,
    getUploadMetrics,
    getUploadSnapshots,
    getUploadVideos,
  };
}
