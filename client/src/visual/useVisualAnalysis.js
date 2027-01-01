import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeVisualFailure,
  LocalVisualAnalyzer,
  requestCameraPermission,
} from './frameAnalyzer.js';
import { DEV_VISUAL_METRICS } from './devVisualFixtures.js';

/**
 * Local UI state for the optional camera-assisted analysis.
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
  '本地采样中：画面只在本机处理、不上传，只把几个百分比数字发给后端生成建议；抓拍会显示在报告里。';
const ARMED_MESSAGE =
  '摄像头权限已就绪：开始录音时会自动采集，并在报告里生成镜头表现与抓拍。';

export function useVisualAnalysis() {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState('off');
  const [message, setMessage] = useState('');
  const [metrics, setMetrics] = useState(null);
  const [snapshots, setSnapshots] = useState([]);
  const [devInjected, setDevInjected] = useState(false);
  const analyzerRef = useRef(null);
  const uploadMetricsRef = useRef(null);
  const snapshotsRef = useRef([]);
  const enabledRef = useRef(false);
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
    if (result) {
      uploadMetricsRef.current = result;
      setMetrics(result);
      setDevInjected(false);
      devInjectedRef.current = false;
    }
    if (enabledRef.current) {
      setStatus('armed');
      setMessage('本轮采集已结束，抓拍与镜头指标会显示在诊断报告里。');
    } else {
      setStatus('off');
    }
    return result;
  }, []);

  const start = useCallback(async (options = {}) => {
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
      setEnabled(value);
      if (value) {
        await retry();
        return;
      }
      stop();
      uploadMetricsRef.current = null;
      snapshotsRef.current = [];
      setMetrics(null);
      setSnapshots([]);
      setDevInjected(false);
      devInjectedRef.current = false;
      setStatus('off');
      setMessage('');
    },
    [retry, stop],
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
    devInjected,
    start,
    retry,
    stop,
    toggle,
    injectDevMetrics,
    getUploadMetrics,
    getUploadSnapshots,
  };
}
