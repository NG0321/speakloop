/**
 * New-user guide flags persisted on device (localStorage).
 *
 * UI-only state: never a contract field and never sent to the backend.
 * Keys:
 *  - welcomed:      the welcome prompt has been dismissed
 *  - stepsSeen:     the step-by-step feature intro has been finished/skipped
 *  - tourSeen:      the guided home-page tour has been finished/skipped
 *  - privacySeen:   the one-time pre-start notice has been confirmed
 *  - tips:          per-location bubbles already dismissed (key -> true)
 */

const GUIDE_KEY = 'speakloop.guide.v1';

const DEFAULT_GUIDE = Object.freeze({
  welcomed: false,
  stepsSeen: false,
  tourSeen: false,
  privacySeen: false,
  tips: {},
});

function emptyGuide() {
  return { ...DEFAULT_GUIDE, tips: {} };
}

export function readGuide() {
  try {
    const raw = window.localStorage.getItem(GUIDE_KEY);
    if (!raw) return emptyGuide();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyGuide();
    return {
      ...DEFAULT_GUIDE,
      ...parsed,
      tips: parsed.tips && typeof parsed.tips === 'object' ? parsed.tips : {},
    };
  } catch (_) {
    return emptyGuide();
  }
}

export function markGuide(patch) {
  const next = { ...readGuide(), ...(patch || {}) };
  try {
    window.localStorage.setItem(GUIDE_KEY, JSON.stringify(next));
  } catch (_) {
    /* storage unavailable: keep the in-memory flow only */
  }
  return next;
}

export function hasSeenTip(tipKey) {
  const tips = readGuide().tips;
  return Boolean(tips[tipKey]);
}

export function markTipSeen(tipKey) {
  const state = readGuide();
  markGuide({ tips: { ...state.tips, [tipKey]: true } });
}

// Replay from 「我的」: show welcome + steps + home tour again. Tips and the
// one-time pre-start notice stay dismissed so a replay never nags twice.
export function resetGuideForReplay() {
  markGuide({ welcomed: false, stepsSeen: false, tourSeen: false });
}
