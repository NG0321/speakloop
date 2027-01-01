/**
 * Browser-local camera sampler. Zero dependency, offline capable.
 *
 * Design: getUserMedia -> hidden <video> -> tiny <canvas> -> getImageData ->
 * aggregate numbers only. No frame, image, video or face photo leaves this
 * module: the small grayscale buffer is overwritten each sample and released
 * on stop. A MediaPipe-compatible landmark source may be injected by the host
 * (window.__SPEAKLOOP_VISION_LANDMARKER__) as an optional accuracy upgrade;
 * when it is missing or fails, the equivalent Canvas estimator keeps working.
 */

import {
  accumulateVisualSample,
  computeFrameStats,
  createVisualAccumulator,
  finalizeVisualMetrics,
} from './visualMetrics.js';

const SAMPLE_INTERVAL_MS = 200;
const FRAME_WIDTH = 64;
const FRAME_HEIGHT = 48;

export class VisualAnalysisError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'VisualAnalysisError';
    this.code = code;
  }
}

const FAILURE_HINTS = Object.freeze({
  VISUAL_UNSUPPORTED: '当前浏览器不支持摄像头采集或本地画布分析，已自动降级，录音仍可继续。',
  VISUAL_PERMISSION_DENIED:
    '摄像头权限还没打开：请在弹窗里点「允许」。如果之前点过拒绝，请到 手机设置 → 应用 → SpeakLoop → 权限 里打开摄像头，再回来点「重新申请摄像头权限」。',
  VISUAL_NO_DEVICE: '没有找到可用摄像头，已自动降级，录音仍可继续。',
  VISUAL_MODEL_FAILED: '本地模型或 wasm 不可用，已改用等价本地数值抽样，录音仍可继续。',
  VISUAL_UNKNOWN: '本地视觉分析未能启动，已自动降级，录音仍可继续。',
});

export function describeVisualFailure(error) {
  const code = error && error.code ? error.code : 'VISUAL_UNKNOWN';
  return FAILURE_HINTS[code] || FAILURE_HINTS.VISUAL_UNKNOWN;
}

/** Optional host-injected MediaPipe-compatible landmark source. Never required. */
function resolveLandmarkSource() {
  if (typeof window === 'undefined') return null;
  const source = window.__SPEAKLOOP_VISION_LANDMARKER__;
  if (!source || typeof source.detect !== 'function') return null;
  return source;
}

export class LocalVisualAnalyzer {
  constructor() {
    this.video = null;
    this.canvas = null;
    this.context = null;
    this.stream = null;
    this.timer = null;
    this.accumulator = null;
    this.startedAt = 0;
    this.lastGray = null;
    this.landmarkSource = null;
    this.modelFailed = false;
  }

  /** Start sampling. Throws VisualAnalysisError on unsupported / denied paths. */
  async start() {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof document === 'undefined'
    ) {
      throw new VisualAnalysisError('VISUAL_UNSUPPORTED', 'mediaDevices unavailable');
    }

    this.landmarkSource = resolveLandmarkSource();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240 },
        audio: false,
      });
    } catch (error) {
      const name = error && error.name ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new VisualAnalysisError('VISUAL_PERMISSION_DENIED', name);
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') {
        throw new VisualAnalysisError('VISUAL_NO_DEVICE', name);
      }
      throw new VisualAnalysisError('VISUAL_UNKNOWN', name || 'getUserMedia failed');
    }

    try {
      this.video = document.createElement('video');
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.srcObject = this.stream;
      // A rejected play() is non-fatal: readyState guards sampling.
      await this.video.play().catch(() => {});
      this.canvas = document.createElement('canvas');
      this.canvas.width = FRAME_WIDTH;
      this.canvas.height = FRAME_HEIGHT;
      this.context = this.canvas.getContext('2d', { willReadFrequently: true });
      if (!this.context) {
        throw new VisualAnalysisError('VISUAL_UNSUPPORTED', '2d context unavailable');
      }
      // Warm up an optional landmark source once; failure only downgrades.
      if (this.landmarkSource && typeof this.landmarkSource.prepare === 'function') {
        try {
          await this.landmarkSource.prepare();
        } catch (error) {
          this.modelFailed = true;
          this.landmarkSource = null;
        }
      }
    } catch (error) {
      this.stop();
      if (error instanceof VisualAnalysisError) throw error;
      throw new VisualAnalysisError('VISUAL_UNKNOWN', 'setup failed');
    }

    this.accumulator = createVisualAccumulator();
    this.startedAt = Date.now();
    this.timer = window.setInterval(() => this.sample(), SAMPLE_INTERVAL_MS);
    this.sample();
    return { modelFailed: this.modelFailed };
  }

  sample() {
    if (!this.context || !this.video || this.video.readyState < 2) return;
    try {
      this.context.drawImage(this.video, 0, 0, FRAME_WIDTH, FRAME_HEIGHT);
      const data = this.context.getImageData(0, 0, FRAME_WIDTH, FRAME_HEIGHT).data;
      const stats = computeFrameStats(data, this.lastGray, FRAME_WIDTH, FRAME_HEIGHT);
      this.lastGray = stats.gray;
      let landmarks = null;
      if (this.landmarkSource) {
        try {
          landmarks = this.landmarkSource.detect(this.video) || null;
        } catch (error) {
          // A model / wasm failure downgrades this session, never crashes it.
          this.modelFailed = true;
          this.landmarkSource = null;
        }
      }
      accumulateVisualSample(this.accumulator, stats, landmarks);
    } catch (error) {
      // One unreadable frame is ignored; recording continues.
    }
  }

  /** Stop tracks, release buffers and return the six aggregated numbers. */
  stop() {
    if (this.timer) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    this.canvas = null;
    this.context = null;
    this.lastGray = null;
    this.landmarkSource = null;
    const durationSec = this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0;
    const metrics = finalizeVisualMetrics(this.accumulator, durationSec);
    this.accumulator = null;
    this.startedAt = 0;
    return metrics;
  }
}
