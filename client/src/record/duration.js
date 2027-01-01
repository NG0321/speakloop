import { MAX_RECORD_SECONDS } from '../audio/wavRecorder.js';

/**
 * Pre-recording duration estimate for the reference script.
 *
 * A learner reading an English script aloud averages roughly 120 words per
 * minute. The estimate is only a UI hint used to pre-select a recording cap;
 * the backend still enforces its own 120 second limit.
 */

export const DURATION_OPTIONS = Object.freeze([30, 45, 60, 90, 120]);
const WORDS_PER_MINUTE = 120;
const SAFETY_FACTOR = 1.15;
const SAFETY_SECONDS = 5;

/** Count English words; tokens with at least one letter or digit. */
export function countWords(text) {
  if (!text || typeof text !== 'string') return 0;
  const tokens = text.trim().split(/\s+/).filter((token) => /[A-Za-z0-9]/.test(token));
  return tokens.length;
}

/** Estimated speaking seconds rounded to the nearest second. */
export function estimateSpeechSeconds(text) {
  const words = countWords(text);
  if (words === 0) return 0;
  return Math.round((words / WORDS_PER_MINUTE) * 60);
}

/** Smallest preset cap that covers the estimate plus a safety margin. */
export function recommendLimitSec(text) {
  const estimate = estimateSpeechSeconds(text);
  if (estimate <= 0) return DURATION_OPTIONS[0];
  const needed = Math.ceil((estimate * SAFETY_FACTOR + SAFETY_SECONDS) / 15) * 15;
  const option = DURATION_OPTIONS.find((value) => value >= needed);
  return option || MAX_RECORD_SECONDS;
}

/** True when the estimate (plus margin) exceeds the backend 120s limit. */
export function isScriptTooLong(text) {
  const estimate = estimateSpeechSeconds(text);
  return estimate > 0 && estimate * SAFETY_FACTOR > MAX_RECORD_SECONDS;
}
