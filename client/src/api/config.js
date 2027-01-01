/**
 * Offline backend address resolution.
 *
 * The FastAPI diagnosis service is bundled inside the APK and listens on the
 * Android loopback interface. No external server or override is used.
 */

const LOCAL_API_BASE = 'http://127.0.0.1:8765';
const LEGACY_OVERRIDE_KEY = 'speakloop.apiBase.v1';
const COLD_START_TIMEOUT_MS = 45000;

/** Return the fixed on-device backend root (no trailing slash). */
export function getDefaultApiBase() {
  return LOCAL_API_BASE;
}

export function getApiBase() {
  // Remove any stale remote address saved by an earlier online build.
  try {
    if (window.localStorage.getItem(LEGACY_OVERRIDE_KEY)) {
      window.localStorage.removeItem(LEGACY_OVERRIDE_KEY);
    }
  } catch (_) {
    /* storage unavailable */
  }
  return LOCAL_API_BASE;
}

/** Legacy no-ops kept so unused online-login code still resolves imports. */
export function saveApiBaseOverride() {
  return LOCAL_API_BASE;
}

export function clearApiBaseOverride() {
  return LOCAL_API_BASE;
}

export function getApiBaseOverride() {
  return '';
}

/** Read the native Python engine status exposed by MainActivity. */
export function getBackendStatus() {
  try {
    const bridge = window.SpeakLoopBackend;
    if (bridge && typeof bridge.status === 'function') return String(bridge.status() || '');
  } catch (_) {
    /* bridge unavailable outside the APK */
  }
  return '';
}

/** Ask the native layer to restart the bundled Python engine. */
export function restartLocalBackend() {
  bootPromise = null;
  try {
    const bridge = window.SpeakLoopBackend;
    if (bridge && typeof bridge.restart === 'function') bridge.restart();
  } catch (_) {
    /* bridge unavailable outside the APK */
  }
}

let bootPromise = null;

/**
 * Wait until the bundled Python service accepts requests. Cold start of the
 * interpreter takes a few seconds on first launch; later calls resolve at once.
 * A native startup error is surfaced immediately with its real cause.
 */
export function waitForLocalBackend() {
  if (bootPromise) return bootPromise;
  bootPromise = (async () => {
    const deadline = Date.now() + COLD_START_TIMEOUT_MS;
    let lastError = null;
    while (Date.now() < deadline) {
      const nativeStatus = getBackendStatus();
      if (nativeStatus.startsWith('error:')) {
        throw new Error(`本机评分引擎启动失败：${nativeStatus.slice(6)}`);
      }
      try {
        const response = await fetch(`${LOCAL_API_BASE}/health`, { cache: 'no-store' });
        if (response.ok) return;
        lastError = new Error(`Backend health status ${response.status}`);
      } catch (error) {
        lastError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    bootPromise = null;
    throw lastError || new Error('Local backend did not start in time.');
  })();
  return bootPromise;
}
