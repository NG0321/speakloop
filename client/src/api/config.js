/**
 * Backend base address resolution.
 *
 * Priority: in-app override (saved in localStorage from the login page) ->
 * build-time VITE_API_BASE_URL (root URL without trailing /api) -> '/api'
 * dev proxy. The address must have no trailing slash.
 */

const OVERRIDE_KEY = 'speakloop.apiBase.v1';

function normalizeBase(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

export function getDefaultApiBase() {
  return normalizeBase(import.meta.env.VITE_API_BASE_URL || '/api');
}

export function getApiBase() {
  try {
    const override = normalizeBase(window.localStorage.getItem(OVERRIDE_KEY));
    if (/^https?:\/\//i.test(override)) return override;
  } catch (_) {
    /* storage unavailable */
  }
  return getDefaultApiBase();
}

/** Save a new server root address; empty input restores the build default. */
export function saveApiBaseOverride(value) {
  const next = normalizeBase(value);
  if (!next) {
    try {
      window.localStorage.removeItem(OVERRIDE_KEY);
    } catch (_) {
      /* ignore */
    }
    return getDefaultApiBase();
  }
  if (!/^https?:\/\/[^\s/]+/i.test(next)) {
    throw new Error('服务器地址需要以 http:// 或 https:// 开头');
  }
  try {
    window.localStorage.setItem(OVERRIDE_KEY, next);
  } catch (_) {
    /* ignore */
  }
  return next;
}

export function clearApiBaseOverride() {
  try {
    window.localStorage.removeItem(OVERRIDE_KEY);
  } catch (_) {
    /* ignore */
  }
  return getDefaultApiBase();
}

export function getApiBaseOverride() {
  try {
    return normalizeBase(window.localStorage.getItem(OVERRIDE_KEY));
  } catch (_) {
    return '';
  }
}
