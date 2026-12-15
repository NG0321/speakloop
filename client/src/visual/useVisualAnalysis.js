import { useCallback, useEffect, useRef, useState } from 'react';
import { describeVisualFailure, LocalVisualAnalyzer } from './frameAnalyzer.js';
import { DEV_VISUAL_METRICS } from './devVisualFixtures.js';

/**
 * Local UI state for the optional camera-assisted analysis.
 *
 * The switch defaults to OFF. When the camera, model, wasm or browser feature
 * is unavailable the hook degrades to a readable message and never throws into
 * the recording flow. Only aggregated numbers are ever handed to the caller;
 * no frame, video, image or photo is stored or passed on.
 */

const STATUS_LABEL = Object.freeze({
  off: '未开启',
  requesting: '正在申请摄像头权限…',
  running: '本地分析中，不上传画面',
  degraded: '已降级，不影响录音',
});

export function useVisualAnalysis() {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState('off');
  const [message, setMessage] = useState('');
  const [metrics, setMetrics] = useState(null);
  const [devInjected, setDevInjected] = useState(false);
  const analyzerRef = useRef(null);
  const uploadMetricsRef = useRef(null);

  const stop = useCallback(() => {
    const analyzer = analyzerRef.current;
    analyzerRef.current = null;
    if (!analyzer) return null;
    let result = null;
    try {
      result = analyzer.stop();
    } catch (error) {
      // Cleanup failures are non-fatal and never block the audio upload.
    }
    if (result) {
      uploadMetricsRef.current = result;
      setMetrics(result);
      setDevInjected(false);
    }
    return result;
  }, []);

  const start = useCallback(async () => {
    if (analyzerRef.current) return true;
    setStatus('requesting');
    setMessage('正在申请摄像头权限…');
    try {
      const analyzer = new LocalVisualAnalyzer();
      const info = await analyzer.start();
      analyzerRef.current = analyzer;
      // A new analysis session invalidates any earlier aggregate.
      uploadMetricsRef.current = null;
      setMetrics(null);
      setDevInjected(false);
      setStatus('running');
      setMessage(
        info && info.modelFailed
          ? describeVisualFailure({ code: 'VISUAL_MODEL_FAILED' })
          : '本地分析中，不上传画面；只在浏览器本地汇总数值。',
      );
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
      setEnabled(value);
      if (value) {
        await start();
        return;
      }
      stop();
      uploadMetricsRef.current = null;
      setMetrics(null);
      setDevInjected(false);
      setStatus('off');
      setMessage('');
    },
    [start, stop],
  );

  /** DEV-ONLY explicit injection; requires the switch to be ON. */
  const injectDevMetrics = useCallback(() => {
    if (!enabled) return;
    const injected = { ...DEV_VISUAL_METRICS };
    uploadMetricsRef.current = injected;
    setMetrics(injected);
    setDevInjected(true);
    setMessage('已手动注入演示指标（DEV-ONLY），下次上传会带上 visual_metrics。');
  }, [enabled]);

  const getUploadMetrics = useCallback(() => uploadMetricsRef.current, []);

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
    devInjected,
    start,
    stop,
    toggle,
    injectDevMetrics,
    getUploadMetrics,
  };
}
