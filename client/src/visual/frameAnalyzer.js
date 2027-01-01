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
  extractSampleValues,
  finalizeVisualMetrics,
  median,
} from './visualMetrics.js';
import {
  CameraVideoCapturer,
  MAX_KEEP_VIDEO_SEC,
  planVideoRetention,
} from './videoCapture.js';

const SAMPLE_INTERVAL_MS = 200;
const FRAME_WIDTH = 64;
const FRAME_HEIGHT = 48;
// Each capture is a short local "mini clip": six consecutive frames across
// about one second. Blink frames are outliers inside the clip, so the
// per-clip numbers use the median of the frames instead of a single still.
// Stills stay as JPEG data URLs on the device and are never uploaded; only the
// six whole-session aggregate numbers (plus the framing label) are sent.
const SNAPSHOT_WIDTH = 192;
const SNAPSHOT_HEIGHT = 144;
const SNAPSHOT_JPEG_QUALITY = 0.72;
export const MAX_SNAPSHOTS = 6;
export const CLIP_FRAMES = 6;
export const CLIP_FRAME_INTERVAL_MS = SAMPLE_INTERVAL_MS;
const CLIP_DURATION_MS = CLIP_FRAMES * CLIP_FRAME_INTERVAL_MS;
const DEFAULT_SNAPSHOT_INTERVAL_MS = 2500;
const MIN_SNAPSHOT_INTERVAL_MS = CLIP_DURATION_MS + 100;
const MAX_SNAPSHOT_INTERVAL_MS = 10000;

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

/** Map a getUserMedia rejection to one of the readable VisualAnalysisError codes. */
function classifyCameraError(error) {
  const name = error && error.name ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new VisualAnalysisError('VISUAL_PERMISSION_DENIED', name);
  }
  if (
    name === 'NotFoundError' ||
    name === 'OverconstrainedError' ||
    name === 'NotReadableError'
  ) {
    return new VisualAnalysisError('VISUAL_NO_DEVICE', name);
  }
  return new VisualAnalysisError('VISUAL_UNKNOWN', name || 'getUserMedia failed');
}

/**
 * Ask for camera permission only: opens the stream briefly and releases it
 * at once, so the camera light is not kept on before recording starts.
 */
export async function requestCameraPermission() {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    !navigator.mediaDevices.getUserMedia
  ) {
    throw new VisualAnalysisError('VISUAL_UNSUPPORTED', 'mediaDevices unavailable');
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 320, height: 240 },
      audio: false,
    });
    stream.getTracks().forEach((track) => track.stop());
  } catch (error) {
    throw classifyCameraError(error);
  }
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
    this.snapshots = [];
    this.lastSnapshotAt = 0;
    this.lastSnapshotAcc = null;
    this.clip = null;
    this.framingRequest = 'half';
    this.lastSampleValues = null;
    this.snapshotIntervalMs = DEFAULT_SNAPSHOT_INTERVAL_MS;
    this.snapshotCanvas = null;
    this.snapshotContext = null;
    // Local camera video capture (MediaRecorder) kept with the report.
    this.videoCapturer = null;
    this.videoDone = Promise.resolve([]);
  }

  /** Prepare local camera video capture for a new take, if supported. */
  setupVideo(options = {}) {
    if (this.videoCapturer) {
      this.videoCapturer.cancel();
      this.videoCapturer = null;
    }
    this.videoDone = Promise.resolve([]);
    if (options && options.captureVideo === false) return;
    try {
      const capturer = new CameraVideoCapturer(this.stream);
      if (!capturer.supported) return;
      const hintRaw = Number(options && options.durationHintSec);
      const hint =
        Number.isFinite(hintRaw) && hintRaw > 0
          ? Math.min(hintRaw, MAX_KEEP_VIDEO_SEC)
          : MAX_KEEP_VIDEO_SEC;
      const plan = planVideoRetention(hint);
      if (capturer.start(plan)) this.videoCapturer = capturer;
    } catch (_) {
      this.videoCapturer = null;
    }
  }

  /** Promise of the locally kept camera clips for the take that just ended. */
  getVideoDone() {
    return this.videoDone || Promise.resolve([]);
  }

  /** Release camera stream and hidden video element once recording is over. */
  releaseStream() {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (_) {
          /* already stopped */
        }
      });
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      if (this.video.parentNode) this.video.parentNode.removeChild(this.video);
      this.video = null;
    }
  }

  configureSnapshots(options = {}) {
    // What the user asked the camera to frame: 'head' (no gesture judgment)
    // or 'half' (half/full body, gestures visible). Auto-detection can still
    // downgrade a 'half' request to head when only the face is in frame.
    this.framingRequest = options && options.framing === 'head' ? 'head' : 'half';
    const hint = Number(options && options.durationHintSec);
    if (Number.isFinite(hint) && hint > 0) {
      const spaced = Math.round((hint * 1000) / MAX_SNAPSHOTS);
      this.snapshotIntervalMs = Math.max(
        MIN_SNAPSHOT_INTERVAL_MS,
        Math.min(MAX_SNAPSHOT_INTERVAL_MS, spaced),
      );
    } else {
      this.snapshotIntervalMs = DEFAULT_SNAPSHOT_INTERVAL_MS;
    }
  }

  /** Start sampling. Throws VisualAnalysisError on unsupported / denied paths. */
  async start(options = {}) {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof document === 'undefined'
    ) {
      throw new VisualAnalysisError('VISUAL_UNSUPPORTED', 'mediaDevices unavailable');
    }

    this.configureSnapshots(options);
    this.snapshots = [];
    this.lastSnapshotAt = 0;
    this.lastSnapshotAcc = null;
    this.clip = null;
    this.lastSampleValues = null;
    this.landmarkSource = resolveLandmarkSource();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240 },
        audio: false,
      });
    } catch (error) {
      throw classifyCameraError(error);
    }

    try {
      this.video = document.createElement('video');
      this.video.muted = true;
      this.video.defaultMuted = true;
      this.video.autoplay = true;
      this.video.playsInline = true;
      this.video.setAttribute('playsinline', '');
      // Some Android WebViews only decode frames for a video element that is
      // part of the document; keep it attached but visually hidden.
      this.video.style.position = 'fixed';
      this.video.style.left = '-9999px';
      this.video.style.top = '0';
      this.video.style.width = '2px';
      this.video.style.height = '2px';
      this.video.style.opacity = '0';
      this.video.setAttribute('aria-hidden', 'true');
      if (document.body) document.body.appendChild(this.video);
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
    this.setupVideo(options);
    this.timer = window.setInterval(() => this.sample(), SAMPLE_INTERVAL_MS);
    this.sample();
    return { modelFailed: this.modelFailed, videoSupported: Boolean(this.videoCapturer) };
  }

  /** Fresh counters and snapshot list on an already running analyzer. */
  resetSession(options = {}) {
    this.configureSnapshots(options);
    this.accumulator = createVisualAccumulator();
    this.startedAt = Date.now();
    this.lastGray = null;
    this.snapshots = [];
    this.lastSnapshotAt = 0;
    this.lastSnapshotAcc = null;
    this.clip = null;
    this.lastSampleValues = null;
    this.setupVideo(options);
  }

  /** Read-only copy of the local mini clips captured so far. */
  getSnapshots() {
    return this.snapshots.map((item) => ({
      ...item,
      frames: Array.isArray(item.frames) ? item.frames.slice() : [],
    }));
  }

  /** Start a new ~1s clip or add one frame to the open clip. */
  maybeSnapshot() {
    if (!this.video || this.video.readyState < 2) return;
    const now = Date.now();
    if (!this.clip) {
      if (this.snapshots.length >= MAX_SNAPSHOTS) return;
      if (this.snapshots.length > 0 && now - this.lastSnapshotAt < this.snapshotIntervalMs) {
        return;
      }
      this.clip = { startedAt: now, covers: [], samples: [] };
    }
    if (this.clip.covers.length < CLIP_FRAMES) {
      try {
        if (!this.snapshotContext) {
          this.snapshotCanvas = document.createElement('canvas');
          this.snapshotCanvas.width = SNAPSHOT_WIDTH;
          this.snapshotCanvas.height = SNAPSHOT_HEIGHT;
          this.snapshotContext = this.snapshotCanvas.getContext('2d');
        }
        if (!this.snapshotContext) return;
        this.snapshotContext.drawImage(this.video, 0, 0, SNAPSHOT_WIDTH, SNAPSHOT_HEIGHT);
        const dataUrl = this.snapshotCanvas.toDataURL('image/jpeg', SNAPSHOT_JPEG_QUALITY);
        if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image')) {
          this.clip.covers.push({ dataUrl, tMs: now - this.clip.startedAt });
          if (this.lastSampleValues) {
            this.clip.samples.push({ ...this.lastSampleValues });
          }
        }
      } catch (error) {
        // A snapshot failure is non-fatal; sampling and recording continue.
      }
    }
    if (this.clip.covers.length >= CLIP_FRAMES) {
      this.finalizeClip(now);
      this.lastSnapshotAt = now;
    }
  }

  /** Turn the open clip into a persisted mini-clip snapshot. */
  finalizeClip(now = Date.now()) {
    const clip = this.clip;
    this.clip = null;
    if (!clip || clip.covers.length === 0) return;
    const covers = clip.covers;
    const samples = clip.samples;

    let values = null;
    if (samples.length > 0) {
      const med = {
        eye: median(samples.map((s) => s.eye)),
        head: median(samples.map((s) => s.head)),
        gesture: median(samples.map((s) => s.gesture)),
        expression: median(samples.map((s) => s.expression)),
      };
      // Cover = frame closest to the clip median (representative, not a blink).
      let bestIndex = 0;
      let bestDistance = Infinity;
      samples.forEach((sample, index) => {
        const distance =
          Math.abs(sample.eye - med.eye) + Math.abs(sample.expression - med.expression);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      values = {
        eye: Math.round(Math.max(0, Math.min(1, med.eye)) * 1000) / 1000,
        head: Math.round(Math.max(0, Math.min(1, med.head)) * 1000) / 1000,
        gesture: Math.round(Math.max(0, Math.min(1, med.gesture)) * 1000) / 1000,
        expression: Math.round(Math.max(0, Math.min(1, med.expression)) * 1000) / 1000,
        coverIndex: Math.min(bestIndex, covers.length - 1),
      };
    } else {
      // No per-frame samples captured: fall back to accumulator delta.
      const acc = this.accumulator;
      const prev = this.lastSnapshotAcc || createVisualAccumulator();
      const segFrames = Math.max(1, acc.frames_sampled - prev.frames_sampled);
      const ratio = (key) => {
        const value = (acc[key] - prev[key]) / segFrames;
        return Math.round(Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 1000) / 1000;
      };
      values = {
        eye: ratio('eye'),
        head: ratio('head'),
        gesture: ratio('gesture'),
        expression: ratio('expression'),
        coverIndex: Math.floor(covers.length / 2),
      };
    }

    // Per-clip framing vote (majority over this clip's samples).
    const clipFraming = this.framingRequest === 'head' ? 'head' : null;
    this.lastSnapshotAcc = this.accumulator ? { ...this.accumulator } : this.lastSnapshotAcc;

    const cover = covers[values.coverIndex] || covers[0];
    this.snapshots.push({
      // dataUrl kept for older views: the representative frame of the clip.
      dataUrl: cover.dataUrl,
      // Mini-clip frames (local only) played back in a loop in the report.
      frames: covers.map((coverFrame) => coverFrame.dataUrl),
      clipMs: Math.max(0, now - clip.startedAt),
      atSec: Math.round(((clip.startedAt - this.startedAt) / 1000) * 10) / 10,
      framing: clipFraming,
      segment: {
        eye_contact_ratio: values.eye,
        head_down_ratio: values.head,
        gesture_activity: values.gesture,
        expression_variety: values.expression,
        frames_sampled: Math.max(1, samples.length || covers.length),
      },
    });
  }

  sample() {
    if (this.videoCapturer) {
      try {
        this.videoCapturer.tick((Date.now() - this.startedAt) / 1000);
      } catch (_) {
        /* video capture failures never stop metric sampling */
      }
    }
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
      this.lastSampleValues = extractSampleValues(stats, landmarks);
      accumulateVisualSample(this.accumulator, stats, landmarks);
      this.maybeSnapshot();
    } catch (error) {
      // One unreadable frame is ignored; recording continues.
    }
  }

  /** Stop sampling, release buffers and return the aggregated numbers. */
  stop() {
    if (this.timer) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    // Keep the tail of an in-flight mini clip (at least two frames).
    if (this.clip && this.clip.covers.length >= 2) {
      this.finalizeClip(Date.now());
    }
    this.clip = null;
    this.canvas = null;
    this.context = null;
    this.lastGray = null;
    this.landmarkSource = null;
    this.snapshotCanvas = null;
    this.snapshotContext = null;
    this.lastSampleValues = null;
    const durationSec = this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0;
    const metrics = finalizeVisualMetrics(this.accumulator, durationSec);
    this.accumulator = null;
    this.startedAt = 0;
    if (metrics) {
      // Effective framing: an explicit head-only request always wins (no
      // gesture judgment); otherwise the locally detected framing is used and
      // falls back to 'half' when detection was unavailable.
      metrics.framing =
        this.framingRequest === 'head' ? 'head' : metrics.framing_detected || 'half';
    }
    // Finalize the camera video while the stream is still alive, then release
    // the camera once the recorder has flushed its last chunk.
    const capturer = this.videoCapturer;
    this.videoCapturer = null;
    if (capturer) {
      this.videoDone = capturer
        .finish(durationSec)
        .catch(() => [])
        .then((clips) => {
          this.releaseStream();
          return clips;
        });
    } else {
      this.videoDone = Promise.resolve([]);
      this.releaseStream();
    }
    return metrics;
  }
}
