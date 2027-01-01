/**
 * Device-level app settings persisted in localStorage.
 *
 * Only client-side preferences live here (never contract fields). Current keys:
 *  - cameraEnabled: camera runs alongside the microphone by default on every
 *    test; the user can switch it off in 「我的 → 软件设置」.
 *  - cameraFraming: what the user wants the camera to show during a speech
 *    test: 'half' (half/full body, gestures judged) or 'head' (head only,
 *    gestures not judged). Asked in the sheet after tapping 开始演讲测试.
 */

const SETTINGS_KEY = 'speakloop.settings.v1';

const DEFAULT_SETTINGS = Object.freeze({
  cameraEnabled: true,
  cameraFraming: 'half',
});

export function readSettings() {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch) {
  const next = { ...readSettings(), ...(patch || {}) };
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch (_) {
    /* storage unavailable: keep the in-memory value only */
  }
  return next;
}
