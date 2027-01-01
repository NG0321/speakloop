/**
 * On-device shadowing practice records (per library video).
 *
 * Stores only numeric scores returned by the backend plus the pasted script
 * text for text mode — never audio. IndexedDB-independent: a small JSON blob
 * in localStorage is enough for a handful of sentences per video.
 */

const KEY_PREFIX = 'speakloop.shadow.v1.';
const MAX_SENTENCE_ENTRIES = 80;

function keyFor(videoId) {
  return `${KEY_PREFIX}${videoId || 'unknown'}`;
}

function emptyRecord() {
  return { attempts: {}, scriptText: '' };
}

export function readShadowRecord(videoId) {
  if (!videoId) return emptyRecord();
  try {
    const raw = window.localStorage.getItem(keyFor(videoId));
    if (!raw) return emptyRecord();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyRecord();
    const attempts =
      parsed.attempts && typeof parsed.attempts === 'object' ? parsed.attempts : {};
    return {
      attempts,
      scriptText: typeof parsed.scriptText === 'string' ? parsed.scriptText : '',
    };
  } catch (_) {
    return emptyRecord();
  }
}

function writeRecord(videoId, record) {
  if (!videoId) return;
  try {
    window.localStorage.setItem(keyFor(videoId), JSON.stringify(record));
  } catch (_) {
    /* storage unavailable */
  }
}

/** Trim a score response to the fields needed for restoring the UI. */
function compactResult(result) {
  return {
    sentence_index: result.sentence_index,
    mode: result.mode,
    total: result.total,
    passed: result.passed,
    pass_score: result.pass_score,
    summary_line: result.summary_line,
    gaps: Array.isArray(result.gaps) ? result.gaps : [],
    dimensions: Array.isArray(result.dimensions) ? result.dimensions : [],
    items: Array.isArray(result.items) ? result.items : [],
    at: Date.now(),
  };
}

export function saveShadowAttempt(videoId, result) {
  if (!videoId || !result) return;
  const record = readShadowRecord(videoId);
  record.attempts[String(result.sentence_index)] = compactResult(result);
  const keys = Object.keys(record.attempts);
  if (keys.length > MAX_SENTENCE_ENTRIES) {
    keys
      .sort((a, b) => (record.attempts[a].at || 0) - (record.attempts[b].at || 0))
      .slice(0, keys.length - MAX_SENTENCE_ENTRIES)
      .forEach((key) => delete record.attempts[key]);
  }
  writeRecord(videoId, record);
}

export function saveShadowScript(videoId, scriptText) {
  if (!videoId) return;
  const record = readShadowRecord(videoId);
  record.scriptText = String(scriptText || '').slice(0, 6000);
  writeRecord(videoId, record);
}

export function clearShadowRecord(videoId) {
  if (!videoId) return;
  try {
    window.localStorage.removeItem(keyFor(videoId));
  } catch (_) {
    /* storage unavailable */
  }
}
