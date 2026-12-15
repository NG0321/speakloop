/**
 * Pure numeric aggregation for the P1 local visual analysis.
 *
 * No DOM, no network, no model and no dependency here. Only aggregated numbers
 * are produced; frames, images, videos and face photos are never stored or
 * exported. Field names are the ones required by the P1 task spec exactly.
 */

export const VISUAL_METRIC_KEYS = Object.freeze([
  'eye_contact_ratio',
  'head_down_ratio',
  'gesture_activity',
  'expression_variety',
  'frames_sampled',
  'duration_sec',
]);

function clamp01(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

/** Mutable accumulator owned by one analysis session. */
export function createVisualAccumulator() {
  return {
    frames_sampled: 0,
    eye: 0,
    head: 0,
    gesture: 0,
    expression: 0,
    landmark_frames: 0,
  };
}

/**
 * Reduce one RGBA frame to a few aggregate numbers plus a small grayscale
 * buffer used for the next frame's difference. The returned grayscale array
 * is overwritten on every sample and released when the session stops; it is
 * never serialized, uploaded or persisted.
 */
export function computeFrameStats(data, previousGray, width, height) {
  const size = width * height;
  const gray = new Uint8Array(size);
  let motion = 0;
  let center = 0;
  let lower = 0;
  let upper = 0;
  let centerCount = 0;
  let lowerCount = 0;
  let upperCount = 0;

  for (let index = 0; index < size; index += 1) {
    const offset = index * 4;
    const luminance =
      (data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114) | 0;
    gray[index] = luminance;
    const diff = previousGray ? Math.abs(luminance - previousGray[index]) / 255 : 0;
    motion += diff;
    const x = index % width;
    const y = (index / width) | 0;
    if (y < height / 2) {
      upper += diff;
      upperCount += 1;
    } else {
      lower += diff;
      lowerCount += 1;
    }
    if (x >= width * 0.25 && x < width * 0.75 && y >= height * 0.2 && y < height * 0.8) {
      center += diff;
      centerCount += 1;
    }
  }

  return {
    gray,
    motion: size ? motion / size : 0,
    centerMotion: centerCount ? center / centerCount : 0,
    lowerMotion: lowerCount ? lower / lowerCount : 0,
    upperMotion: upperCount ? upper / upperCount : 0,
  };
}

/**
 * Accumulate one sample. `landmarks` is optional: when a MediaPipe-compatible
 * landmark source is available its four values are used verbatim; otherwise an
 * equivalent local estimate is derived from frame differences only. Neither
 * path infers an OIS status or a diagnosis verdict.
 */
export function accumulateVisualSample(accumulator, stats, landmarks) {
  if (!accumulator || !stats) return accumulator;
  accumulator.frames_sampled += 1;
  if (landmarks) {
    accumulator.landmark_frames += 1;
    accumulator.eye += clamp01(landmarks.eyeContact);
    accumulator.head += clamp01(landmarks.headDown);
    accumulator.gesture += clamp01(landmarks.gesture);
    accumulator.expression += clamp01(landmarks.expression);
  } else {
    accumulator.eye += clamp01(1 - Math.min(1, stats.centerMotion * 6));
    accumulator.head += clamp01(Math.min(1, stats.lowerMotion * 4));
    accumulator.gesture += clamp01(Math.min(1, stats.motion * 5));
    accumulator.expression += clamp01(
      Math.min(1, Math.abs(stats.upperMotion - stats.centerMotion) * 4),
    );
  }
  return accumulator;
}

/** Produce the six aggregated numbers. Returns null when nothing was sampled. */
export function finalizeVisualMetrics(accumulator, durationSec) {
  const frames = accumulator ? accumulator.frames_sampled : 0;
  if (!frames) return null;
  return {
    eye_contact_ratio: round3(clamp01(accumulator.eye / frames)),
    head_down_ratio: round3(clamp01(accumulator.head / frames)),
    gesture_activity: round3(clamp01(accumulator.gesture / frames)),
    expression_variety: round3(clamp01(accumulator.expression / frames)),
    frames_sampled: frames,
    duration_sec: round3(Math.max(0, Number(durationSec) || 0)),
  };
}

/** The optional multipart field carries this JSON string, never raw media. */
export function serializeVisualMetrics(metrics) {
  return JSON.stringify(metrics);
}
