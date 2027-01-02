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

export const FRAMING_VALUES = Object.freeze(['head', 'half', 'full']);

export const FRAMING_LABEL = Object.freeze({
  head: '只拍头部',
  half: '半身',
  full: '全身',
});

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
    face: 0,
    landmark_frames: 0,
    framing_head: 0,
    framing_half: 0,
    framing_full: 0,
  };
}

/**
 * Local framing estimate from raw RGBA pixels (64x48 sample frame).
 *
 * Heuristic only: skin-tone pixels form the face/arms region. A face that
 * fills most of the frame width/height means a head-only close-up; skin in
 * the lower half of the frame means shoulders/hands are visible (half or
 * full body). Returns 'head' | 'half' | 'full' | null when uncertain.
 * No image leaves this function.
 */
export function estimateFraming(data, width, height) {
  if (!data || !width || !height) return null;
  const total = width * height;
  const rowSkin = new Uint16Array(height);
  let totalSkin = 0;
  let lowerSkin = 0;
  let bottomSkin = 0;
  // Every lower-half/upper-half split uses the same 55% face-zone line.
  const lowerStart = Math.floor(height * 0.55);
  const bottomStart = Math.floor(height * 0.78);

  for (let y = 0; y < height; y += 1) {
    let rowCount = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const r = data[offset];
      const g = data[offset + 1];
      const b = data[offset + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const isSkin =
        r > 95 &&
        g > 40 &&
        b > 20 &&
        max - min > 15 &&
        Math.abs(r - g) > 15 &&
        r > g &&
        r > b;
      if (isSkin) {
        rowCount += 1;
        if (y >= lowerStart) lowerSkin += 1;
        if (y >= bottomStart) bottomSkin += 1;
      }
    }
    rowSkin[y] = rowCount;
    totalSkin += rowCount;
  }

  if (totalSkin < total * 0.015) return null;

  // Skin bounding box in the upper 55% of the frame (head / face region).
  // Shoulders and hands live in the lower 45% and must not widen the face box.
  const faceZoneEnd = Math.max(1, Math.floor(height * 0.55));
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < faceZoneEnd; y += 1) {
    if (rowSkin[y] < Math.max(1, Math.floor(width * 0.04))) continue;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const r = data[offset];
      const g = data[offset + 1];
      const b = data[offset + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (
        r > 95 &&
        g > 40 &&
        b > 20 &&
        max - min > 15 &&
        Math.abs(r - g) > 15 &&
        r > g &&
        r > b
      ) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  if (maxX < 0 || maxY < 0) return null;

  const faceWFrac = (maxX - minX + 1) / width;
  const faceHFrac = (maxY - minY + 1) / height;
  const lowerRows = Math.max(1, height - faceZoneEnd);
  const lowerSkinRatio = lowerSkin / (lowerRows * width);
  const bottomRows = Math.max(1, height - bottomStart);
  const bottomSkinRatio = bottomSkin / (bottomRows * width);

  // Face fills most of the frame -> head-only close-up.
  if (faceWFrac >= 0.42 || faceHFrac >= 0.5) return 'head';
  if (lowerSkinRatio >= 0.05) {
    // Small face with skin in the bottom band -> someone standing further away.
    if (faceWFrac <= 0.2 && (bottomSkinRatio >= 0.08 || lowerSkinRatio >= 0.12)) {
      return 'full';
    }
    return 'half';
  }
  return 'head';
}

function framingKey(framing) {
  if (framing === 'head') return 'framing_head';
  if (framing === 'full') return 'framing_full';
  if (framing === 'half') return 'framing_half';
  return null;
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

  const framing = estimateFraming(data, width, height);

  return {
    gray,
    motion: size ? motion / size : 0,
    centerMotion: centerCount ? center / centerCount : 0,
    lowerMotion: lowerCount ? lower / lowerCount : 0,
    upperMotion: upperCount ? upper / upperCount : 0,
    framing,
    // A face/skin region was found in the upper frame zone: the face is in
    // view. When the frame shows no skin region at all (ceiling, wall, lens
    // covered) this is 0 and the backend can prompt the user to face the camera.
    faceVisible: framing ? 1 : 0,
  };
}

/**
 * Four per-frame estimates (0-1). Kept as a pure helper so both the whole
 * session and each short clip can aggregate frames independently.
 */
export function extractSampleValues(stats, landmarks) {
  const frameFace =
    stats && Number.isFinite(stats.faceVisible) ? clamp01(stats.faceVisible) : 1;
  if (landmarks) {
    return {
      eye: clamp01(landmarks.eyeContact),
      head: clamp01(landmarks.headDown),
      gesture: clamp01(landmarks.gesture),
      expression: clamp01(landmarks.expression),
      face:
        landmarks.faceVisible !== undefined && landmarks.faceVisible !== null
          ? clamp01(landmarks.faceVisible)
          : 1,
      landmark: true,
    };
  }
  return {
    eye: clamp01(1 - Math.min(1, stats.centerMotion * 6)),
    head: clamp01(Math.min(1, stats.lowerMotion * 4)),
    gesture: clamp01(Math.min(1, stats.motion * 5)),
    expression: clamp01(
      Math.min(1, Math.abs(stats.upperMotion - stats.centerMotion) * 4),
    ),
    face: frameFace,
    landmark: false,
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
  const values = extractSampleValues(stats, landmarks);
  if (values.landmark) accumulator.landmark_frames += 1;
  accumulator.eye += values.eye;
  accumulator.head += values.head;
  accumulator.gesture += values.gesture;
  accumulator.expression += values.expression;
  accumulator.face = (Number.isFinite(accumulator.face) ? accumulator.face : 0) + values.face;
  const key = framingKey(stats.framing);
  if (key) accumulator[key] += 1;
  return accumulator;
}

/** Median of a numeric list; robust to one or two blink / motion outliers. */
export function median(values) {
  const list = Array.isArray(values)
    ? values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
    : [];
  if (list.length === 0) return 0;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 === 1 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

/** Produce the aggregated numbers plus the locally detected framing. */
export function finalizeVisualMetrics(accumulator, durationSec) {
  const frames = accumulator ? accumulator.frames_sampled : 0;
  if (!frames) return null;
  const faceSum = Number.isFinite(accumulator.face) ? accumulator.face : frames;
  const metrics = {
    eye_contact_ratio: round3(clamp01(accumulator.eye / frames)),
    head_down_ratio: round3(clamp01(accumulator.head / frames)),
    gesture_activity: round3(clamp01(accumulator.gesture / frames)),
    expression_variety: round3(clamp01(accumulator.expression / frames)),
    face_visible_ratio: round3(clamp01(faceSum / frames)),
    frames_sampled: frames,
    duration_sec: round3(Math.max(0, Number(durationSec) || 0)),
  };
  const votes = {
    head: accumulator.framing_head || 0,
    half: accumulator.framing_half || 0,
    full: accumulator.framing_full || 0,
  };
  const totalVotes = votes.head + votes.half + votes.full;
  if (totalVotes > 0) {
    // Plain majority; an exact tie keeps the earlier (more conservative) key,
    // so 'head' wins ties and fewer claims are made.
    const entries = [
      ['head', votes.head],
      ['half', votes.half],
      ['full', votes.full],
    ];
    let best = entries[0];
    for (const entry of entries) {
      if (entry[1] > best[1]) best = entry;
    }
    if (best[1] > 0) metrics.framing_detected = best[0];
  }
  return metrics;
}

/** The optional multipart field carries this JSON string, never raw media. */
export function serializeVisualMetrics(metrics) {
  return JSON.stringify(metrics);
}
