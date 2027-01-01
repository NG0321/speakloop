/**
 * On-device speech signal analysis for the shadowing (影子跟读) mode.
 *
 * Pure functions over mono Float32 samples at 16 kHz: WAV parsing, sentence
 * segmentation by pauses, and the numeric acoustic features compared by the
 * backend scorer. Nothing here talks to the network or writes storage, and no
 * raw audio is ever uploaded — only the rounded feature numbers are sent.
 */

export const SHADOW_SAMPLE_RATE = 16000;
export const CONTOUR_POINTS = 24;

const HOP = 160; // 10 ms
const ENERGY_WIN = 320; // 20 ms
const F0_WIN = 640; // 40 ms
const F0_INNER = 320; // 20 ms analysis window inside F0_WIN
const F0_MIN_HZ = 70;
const F0_MAX_HZ = 420;
const VOICED_THRESHOLD = 0.45;
const MIN_PAUSE_SEC = 0.12;
const BRIDGE_GAP_FRAMES = 12; // gaps shorter than 120 ms stay inside one word run
const SPLIT_GAP_FRAMES = 36; // pauses of 360 ms or longer split sentences
const MIN_SENTENCE_SEC = 0.45;
const MAX_SENTENCE_SEC = 12;
const MAX_SENTENCES = 24;

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function median(values) {
  if (!values || values.length === 0) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values, ratio) {
  if (!values || values.length === 0) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const pos = clamp(ratio, 0, 1) * (sorted.length - 1);
  const low = Math.floor(pos);
  const high = Math.min(sorted.length - 1, low + 1);
  const frac = pos - low;
  return sorted[low] * (1 - frac) + sorted[high] * frac;
}

/** Linear-interpolation resampler; returns the input when rates match. */
export function resampleLinear(samples, fromRate, toRate) {
  if (!samples || fromRate === toRate || fromRate <= 0 || toRate <= 0) return samples;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const pos = i * ratio;
    const left = Math.floor(pos);
    const right = Math.min(samples.length - 1, left + 1);
    const frac = pos - left;
    out[i] = samples[left] * (1 - frac) + samples[right] * frac;
  }
  return out;
}

/** Parse our 16-bit PCM WAV bytes (mono or stereo) into mono Float32. */
export function parseWavBytes(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 44) return null;
  const tag = (offset) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let offset = 12;
  let format = 1;
  let channels = 1;
  let sampleRate = SHADOW_SAMPLE_RATE;
  let bits = 16;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= view.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      format = view.getUint16(body, true);
      channels = Math.max(1, view.getUint16(body + 2, true));
      sampleRate = view.getUint32(body + 4, true) || SHADOW_SAMPLE_RATE;
      bits = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = Math.min(size, view.byteLength - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (dataOffset < 0 || format !== 1 || bits !== 16) return null;
  const frames = Math.floor(dataLength / (2 * channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      sum += view.getInt16(dataOffset + (i * channels + channel) * 2, true);
    }
    samples[i] = sum / channels / 32768;
  }
  return { samples, sampleRate };
}

/** Split a pasted script into sentences (text mode). */
export function splitScriptSentences(text) {
  const source = String(text || '').replace(/\r/g, '');
  if (!source.trim()) return [];
  const pieces = [];
  const lines = source.split(/\n+/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Split on English/Chinese sentence punctuation and keep the punctuation.
    const matches = trimmed.match(/[^.!?。！？]+[.!?。！？]*/g) || [];
    for (const match of matches) {
      const sentence = match.trim();
      if (sentence.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').length >= 2) {
        pieces.push(sentence);
      }
    }
  }
  return pieces.slice(0, 60);
}

function computeDbFrames(samples, start, end) {
  const length = Math.max(0, end - start);
  const frameCount = Math.max(1, Math.ceil(length / HOP));
  const db = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f += 1) {
    const from = start + f * HOP;
    const to = Math.min(end, from + ENERGY_WIN);
    let sum = 0;
    let count = 0;
    for (let i = from; i < to; i += 1) {
      const value = samples[i];
      sum += value * value;
      count += 1;
    }
    const mean = count > 0 ? sum / count : 0;
    db[f] = 10 * Math.log10(mean + 1e-10);
  }
  return db;
}

function vadThreshold(db) {
  const noise = percentile(db, 0.2);
  const peak = percentile(db, 0.95);
  const spread = peak - noise;
  if (spread < 6) return peak - 8;
  return Math.max(noise + 0.3 * spread, peak - 25);
}

/**
 * Sentence segmentation: energy VAD, bridge short gaps inside words, then
 * split at pauses of 360 ms or longer. Returns padded sample ranges.
 */
export function detectSentences(inputSamples, sampleRate = SHADOW_SAMPLE_RATE) {
  const samples =
    sampleRate === SHADOW_SAMPLE_RATE
      ? inputSamples
      : resampleLinear(inputSamples, sampleRate, SHADOW_SAMPLE_RATE);
  const sr = SHADOW_SAMPLE_RATE;
  const length = samples.length;
  if (length < Math.floor(MIN_SENTENCE_SEC * sr)) return [];
  const db = computeDbFrames(samples, 0, length);
  const threshold = vadThreshold(db);
  const frameCount = db.length;

  // Step 1: active runs with short-gap bridging.
  const runs = [];
  let runStart = -1;
  let lastActive = -1;
  for (let f = 0; f < frameCount; f += 1) {
    if (db[f] > threshold) {
      if (runStart < 0) {
        runStart = f;
      } else if (f - lastActive > BRIDGE_GAP_FRAMES + 1) {
        runs.push({ start: runStart, end: lastActive });
        runStart = f;
      }
      lastActive = f;
    }
  }
  if (runStart >= 0) runs.push({ start: runStart, end: lastActive });

  // Step 2: merge runs separated by pauses shorter than the split gap.
  const merged = [];
  const maxFrames = Math.floor((MAX_SENTENCE_SEC * sr) / HOP);
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    const gap = prev ? run.start - prev.end - 1 : Infinity;
    if (prev && gap < SPLIT_GAP_FRAMES && run.end - prev.start <= maxFrames) {
      prev.end = run.end;
    } else {
      merged.push({ start: run.start, end: run.end });
    }
  }

  // Step 3: drop blips, split over-long spans at their quietest point.
  const finalRuns = [];
  const splitLong = (start, end, depth = 0) => {
    const span = end - start + 1;
    if (span <= maxFrames || depth > 6) {
      finalRuns.push({ start, end });
      return;
    }
    const searchFrom = start + Math.floor(span * 0.35);
    const searchTo = start + Math.floor(span * 0.65);
    let cut = searchFrom + Math.floor((searchTo - searchFrom) / 2);
    let lowest = Infinity;
    for (let f = searchFrom; f <= searchTo; f += 1) {
      if (db[f] < lowest) {
        lowest = db[f];
        cut = f;
      }
    }
    splitLong(start, cut, depth + 1);
    splitLong(cut + 1, end, depth + 1);
  };
  for (const run of merged) {
    const durationSec = ((run.end - run.start + 1) * HOP) / sr;
    if (durationSec < MIN_SENTENCE_SEC) continue;
    splitLong(run.start, run.end);
  }

  const padding = Math.floor(0.06 * sr);
  const sentences = [];
  for (const run of finalRuns) {
    const startSample = Math.max(0, run.start * HOP - padding);
    const endSample = Math.min(length, run.end * HOP + ENERGY_WIN + padding);
    if ((endSample - startSample) / sr < MIN_SENTENCE_SEC) continue;
    sentences.push({
      startSample,
      endSample,
      startSec: round(startSample / sr, 3),
      endSec: round(endSample / sr, 3),
      durationSec: round((endSample - startSample) / sr, 3),
    });
    if (sentences.length >= MAX_SENTENCES) break;
  }
  return sentences;
}

// ---------------------------------------------------------------------------
// FFT (radix-2, in-place on Float64Array)
// ---------------------------------------------------------------------------

function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + len / 2] * wRe - im[i + k + len / 2] * wIm;
        const vIm = re[i + k + len / 2] * wIm + im[i + k + len / 2] * wRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextRe;
      }
    }
  }
}

const SPECTRUM_FFT_SIZE = 512;
const SPECTRUM_WIN = 400;
const HANN = (() => {
  const win = new Float64Array(SPECTRUM_WIN);
  for (let i = 0; i < SPECTRUM_WIN; i += 1) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (SPECTRUM_WIN - 1));
  }
  return win;
})();

function analyseSpectrum(samples, frameStart, sampleRate, accumulator) {
  const re = new Float64Array(SPECTRUM_FFT_SIZE);
  const im = new Float64Array(SPECTRUM_FFT_SIZE);
  for (let i = 0; i < SPECTRUM_WIN; i += 1) {
    const idx = frameStart + i;
    re[i] = (idx < samples.length ? samples[idx] : 0) * HANN[i];
  }
  fftInPlace(re, im);
  const binHz = sampleRate / SPECTRUM_FFT_SIZE;
  for (let k = 1; k < SPECTRUM_FFT_SIZE / 2; k += 1) {
    const freq = k * binHz;
    if (freq < 100 || freq > 7500) continue;
    const power = re[k] * re[k] + im[k] * im[k];
    accumulator.total += power;
    accumulator.weightedFreq += power * freq;
    if (freq >= 2000) accumulator.high += power;
  }
  accumulator.frames += 1;
}

// ---------------------------------------------------------------------------
// Pitch (F0) by normalised autocorrelation
// ---------------------------------------------------------------------------

function detectF0(samples, frameStart, sampleRate) {
  const available = samples.length - frameStart;
  if (available < F0_WIN) return { voiced: false, f0: 0, strength: 0 };
  let mean = 0;
  for (let j = 0; j < F0_WIN; j += 1) mean += samples[frameStart + j];
  mean /= F0_WIN;
  // Suffix energy of the first F0_WIN samples (mean removed).
  const prefix = new Float64Array(F0_WIN + 1);
  for (let j = 0; j < F0_WIN; j += 1) {
    const value = samples[frameStart + j] - mean;
    prefix[j + 1] = prefix[j] + value * value;
  }
  const headEnergy = prefix[F0_INNER];
  if (headEnergy <= 1e-9) return { voiced: false, f0: 0, strength: 0 };
  const minLag = Math.floor(sampleRate / F0_MAX_HZ);
  const maxLag = Math.min(F0_WIN - F0_INNER, Math.floor(sampleRate / F0_MIN_HZ));
  let bestLag = minLag;
  let bestScore = -Infinity;
  const scores = new Float64Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let dot = 0;
    for (let j = 0; j < F0_INNER; j += 1) {
      dot +=
        (samples[frameStart + j] - mean) * (samples[frameStart + j + lag] - mean);
    }
    const tailEnergy = prefix[lag + F0_INNER] - prefix[lag];
    const denom = Math.sqrt(headEnergy * Math.max(tailEnergy, 1e-12));
    const score = denom > 1e-9 ? dot / denom : 0;
    scores[lag] = score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (bestScore < VOICED_THRESHOLD) return { voiced: false, f0: 0, strength: 0 };
  // Prefer the first strong local peak to avoid picking a sub-harmonic.
  let chosen = bestLag;
  for (let lag = minLag + 1; lag <= maxLag - 1; lag += 1) {
    const score = scores[lag];
    if (
      score >= bestScore * 0.9 &&
      score >= scores[lag - 1] &&
      score >= scores[lag + 1]
    ) {
      chosen = lag;
      break;
    }
  }
  const f0 = sampleRate / chosen;
  if (f0 < F0_MIN_HZ || f0 > F0_MAX_HZ) {
    return { voiced: false, f0: 0, strength: 0 };
  }
  return { voiced: true, f0, strength: bestScore };
}

function resampleContour(values, points) {
  const out = new Array(points);
  const n = values.length;
  if (n === 0) return new Array(points).fill(0);
  for (let i = 0; i < points; i += 1) {
    const pos = n === 1 ? 0 : (i / (points - 1)) * (n - 1);
    const low = Math.floor(pos);
    const high = Math.min(n - 1, low + 1);
    const frac = pos - low;
    out[i] = values[low] * (1 - frac) + values[high] * frac;
  }
  return out;
}

function zNormalize(values) {
  const mean = values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);
  const variance =
    values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) /
    Math.max(1, values.length);
  const std = Math.sqrt(variance);
  if (std < 0.05) return values.map(() => 0);
  return values.map((v) => clamp((v - mean) / std, -3, 3));
}

function binFill(times, values, spanStart, spanEnd, points) {
  const sums = new Array(points).fill(0);
  const counts = new Array(points).fill(0);
  const span = Math.max(spanEnd - spanStart, 1e-6);
  for (let i = 0; i < times.length; i += 1) {
    const bin = clamp(Math.floor(((times[i] - spanStart) / span) * points), 0, points - 1);
    sums[bin] += values[i];
    counts[bin] += 1;
  }
  const out = new Array(points).fill(null);
  for (let b = 0; b < points; b += 1) {
    if (counts[b] > 0) out[b] = sums[b] / counts[b];
  }
  // Linear interpolation between filled bins, nearest edge value outside.
  let firstFilled = -1;
  for (let b = 0; b < points; b += 1) {
    if (out[b] !== null) {
      firstFilled = b;
      break;
    }
  }
  if (firstFilled < 0) return new Array(points).fill(0);
  for (let b = 0; b < firstFilled; b += 1) out[b] = out[firstFilled];
  let previous = firstFilled;
  for (let b = firstFilled + 1; b < points; b += 1) {
    if (out[b] !== null) {
      const gap = b - previous;
      for (let k = 1; k < gap; k += 1) {
        out[previous + k] =
          out[previous] + ((out[b] - out[previous]) * k) / gap;
      }
      previous = b;
    }
  }
  for (let b = previous + 1; b < points; b += 1) out[b] = out[previous];
  return out;
}

function emptyContour(points, value = 0) {
  return new Array(points).fill(value);
}

/**
 * Extract the numeric features consumed by POST /shadow/score.
 * Returns the exact JSON shape of ShadowFeatures in shadow_scoring.py.
 */
export function extractFeatures(inputSamples, inputRate = SHADOW_SAMPLE_RATE, options = {}) {
  const sr = SHADOW_SAMPLE_RATE;
  const samples =
    inputRate === sr ? inputSamples : resampleLinear(inputSamples, inputRate, sr);
  const length = samples.length;
  const wordCount = Math.max(0, Math.floor(Number(options.wordCount) || 0));
  const durationSec = round(length / sr, 3);
  const defaultContour = () => emptyContour(CONTOUR_POINTS, 0);
  const empty = {
    duration_sec: durationSec,
    speech_sec: 0,
    active_sec: 0,
    voiced_ratio: 0,
    f0_median_hz: 0,
    pitch_range_st: 0,
    pitch_contour: defaultContour(),
    end_slope_st: 0,
    energy_contour: defaultContour(),
    energy_dynamics_db: 0,
    hf_ratio: 0,
    centroid_hz: 0,
    harmonicity: 0,
    pause_ratio: 0,
    max_pause_sec: 0,
    pause_count: 0,
    syllable_rate: 0,
    word_count: wordCount,
  };
  if (length < Math.floor(0.12 * sr)) return empty;

  const db = computeDbFrames(samples, 0, length);
  const threshold = vadThreshold(db);
  const frameCount = db.length;
  let firstActive = -1;
  let lastActive = -1;
  let activeFrames = 0;
  const activeFlags = new Uint8Array(frameCount);
  for (let f = 0; f < frameCount; f += 1) {
    if (db[f] > threshold) {
      activeFlags[f] = 1;
      activeFrames += 1;
      if (firstActive < 0) firstActive = f;
      lastActive = f;
    }
  }
  if (firstActive < 0 || activeFrames < 3) return empty;

  const speechStartFrame = firstActive;
  const speechEndFrame = lastActive;
  const speechSec = ((speechEndFrame - speechStartFrame + 1) * HOP) / sr;
  const activeSec = (activeFrames * HOP) / sr;

  // Internal pauses (inactive runs of at least MIN_PAUSE_SEC inside speech).
  let pauseCount = 0;
  let totalPauseSec = 0;
  let maxPauseSec = 0;
  let run = 0;
  for (let f = speechStartFrame; f <= speechEndFrame; f += 1) {
    if (!activeFlags[f]) {
      run += 1;
    } else {
      if (run > 0) {
        const pauseSec = (run * HOP) / sr;
        if (pauseSec >= MIN_PAUSE_SEC) {
          pauseCount += 1;
          totalPauseSec += pauseSec;
          if (pauseSec > maxPauseSec) maxPauseSec = pauseSec;
        }
      }
      run = 0;
    }
  }
  const pauseRatio = clamp(totalPauseSec / Math.max(speechSec, 0.01), 0, 1);

  // Pitch track over active frames.
  const f0Times = [];
  const f0Values = [];
  let voicedCount = 0;
  let strengthSum = 0;
  let analysedFrames = 0;
  for (let f = speechStartFrame; f <= speechEndFrame; f += 1) {
    if (!activeFlags[f]) continue;
    analysedFrames += 1;
    const result = detectF0(samples, f * HOP, sr);
    if (result.voiced) {
      voicedCount += 1;
      strengthSum += result.strength;
      f0Times.push((f * HOP) / sr);
      f0Values.push(result.f0);
    }
  }
  const voicedRatio = analysedFrames > 0 ? voicedCount / analysedFrames : 0;
  const harmonicity = voicedCount > 0 ? clamp(strengthSum / voicedCount, 0, 1) : 0;
  const f0Median = voicedCount > 0 ? median(f0Values) : 0;

  let pitchContour = defaultContour();
  let pitchRangeSt = 0;
  let endSlopeSt = 0;
  const speechStartSec = (speechStartFrame * HOP) / sr;
  const speechEndSec = (speechEndFrame * HOP + ENERGY_WIN) / sr;
  if (voicedCount >= 2 && f0Median > 0) {
    const stTimes = [];
    const stValues = [];
    for (let i = 0; i < f0Values.length; i += 1) {
      stValues.push(clamp(12 * Math.log2(f0Values[i] / f0Median), -12, 12));
      stTimes.push(f0Times[i]);
    }
    pitchRangeSt = clamp(
      percentile(stValues, 0.9) - percentile(stValues, 0.1),
      0,
      40,
    );
    const span = Math.max(speechEndSec - speechStartSec, 1e-6);
    const tailStart = speechStartSec + span * 0.82;
    const windowStart = speechStartSec + span * 0.3;
    const windowEnd = speechStartSec + span * 0.65;
    const tail = [];
    const middle = [];
    for (let i = 0; i < stTimes.length; i += 1) {
      if (stTimes[i] >= tailStart) tail.push(stValues[i]);
      else if (stTimes[i] >= windowStart && stTimes[i] <= windowEnd) {
        middle.push(stValues[i]);
      }
    }
    if (tail.length > 0 && middle.length > 0) {
      const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
      endSlopeSt = clamp(mean(tail) - mean(middle), -12, 12);
    }
    const raw = binFill(stTimes, stValues, speechStartSec, speechEndSec, CONTOUR_POINTS);
    pitchContour = raw.map((v) => round(clamp(v, -12, 12), 3));
  }

  // Energy contour (z-normalised) over the same speech span.
  const energyTimes = [];
  const energyValues = [];
  for (let f = speechStartFrame; f <= speechEndFrame; f += 1) {
    energyTimes.push((f * HOP) / sr);
    energyValues.push(db[f]);
  }
  const energyRaw = binFill(
    energyTimes,
    energyValues,
    speechStartSec,
    speechEndSec,
    CONTOUR_POINTS,
  );
  const energyContour = zNormalize(energyRaw).map((v) => round(v, 3));
  const activeDb = [];
  for (let f = speechStartFrame; f <= speechEndFrame; f += 1) {
    if (activeFlags[f]) activeDb.push(db[f]);
  }
  const energyDynamicsDb = clamp(
    percentile(activeDb, 0.9) - percentile(activeDb, 0.1),
    0,
    60,
  );

  // Spectral clarity proxies on active frames (every other frame).
  const accumulator = { total: 0, high: 0, weightedFreq: 0, frames: 0 };
  for (let f = speechStartFrame; f <= speechEndFrame; f += 2) {
    if (!activeFlags[f]) continue;
    analyseSpectrum(samples, f * HOP, sr, accumulator);
  }
  const hfRatio =
    accumulator.total > 1e-12
      ? clamp(accumulator.high / accumulator.total, 0, 1)
      : 0;
  const centroidHz =
    accumulator.total > 1e-12
      ? clamp(accumulator.weightedFreq / accumulator.total, 0, 8000)
      : 0;

  // Rough syllable nuclei: prominent energy peaks at least 120 ms apart.
  const minPeakDistance = 12;
  let peakCount = 0;
  let lastPeak = -minPeakDistance;
  for (let f = speechStartFrame + 1; f < speechEndFrame; f += 1) {
    if (!activeFlags[f]) continue;
    if (db[f] < threshold + 3) continue;
    const isPeak = db[f] >= db[f - 1] && db[f] > db[f + 1];
    if (!isPeak) continue;
    if (f - lastPeak < minPeakDistance) {
      // Keep the stronger peak when two candidates are too close.
      if (db[f] > db[lastPeak]) lastPeak = f;
      continue;
    }
    peakCount += 1;
    lastPeak = f;
  }
  const syllableRate = clamp(peakCount / Math.max(activeSec, 0.2), 0, 15);

  return {
    duration_sec: durationSec,
    speech_sec: round(speechSec, 3),
    active_sec: round(activeSec, 3),
    voiced_ratio: round(clamp(voicedRatio, 0, 1), 4),
    f0_median_hz: round(clamp(f0Median, 0, 500), 2),
    pitch_range_st: round(pitchRangeSt, 3),
    pitch_contour: pitchContour,
    end_slope_st: round(endSlopeSt, 3),
    energy_contour: energyContour,
    energy_dynamics_db: round(energyDynamicsDb, 3),
    hf_ratio: round(hfRatio, 4),
    centroid_hz: round(centroidHz, 1),
    harmonicity: round(harmonicity, 4),
    pause_ratio: round(pauseRatio, 4),
    max_pause_sec: round(clamp(maxPauseSec, 0, 60), 3),
    pause_count: pauseCount,
    syllable_rate: round(syllableRate, 3),
    word_count: wordCount,
  };
}

/** Basic sanity check used before calling the backend. */
export function isUsableUserFeatures(features) {
  return Boolean(
    features &&
      features.active_sec >= 0.3 &&
      features.speech_sec >= 0.3 &&
      features.duration_sec >= 0.3,
  );
}
