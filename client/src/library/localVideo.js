/**
 * Local example-video helper shared by the video library pages.
 *
 * Inside the Android app the native bridge (window.SpeakLoopVideo) opens the
 * system video picker, copies the chosen video into the app's own folder and
 * returns { ok, path, name, size, mime }. The page keeps only that path in
 * IndexedDB and plays the file through Capacitor's /_capacitor_file_/ route,
 * so large gallery videos save without a size limit or an IndexedDB blob copy.
 *
 * In a plain browser (dev preview) the bridge is absent and the pages fall
 * back to <input type="file"> with a Blob stored in IndexedDB.
 */

export function hasNativeVideoPicker() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.SpeakLoopVideo) &&
    typeof window.SpeakLoopVideo.pick === 'function'
  );
}

let pendingResolve = null;

/** Ask the native side for a video. Resolves once the copy finished or failed. */
export function pickNativeVideo() {
  if (!hasNativeVideoPicker()) {
    return Promise.resolve({ ok: false, error: 'unavailable' });
  }
  if (pendingResolve) {
    return Promise.resolve({ ok: false, error: 'busy' });
  }
  return new Promise((resolve) => {
    pendingResolve = resolve;
    window.__speakloopVideoPicked = (result) => {
      const done = pendingResolve;
      pendingResolve = null;
      try {
        delete window.__speakloopVideoPicked;
      } catch (_) {
        window.__speakloopVideoPicked = undefined;
      }
      if (done) done(result || { ok: false, error: 'empty' });
    };
    try {
      window.SpeakLoopVideo.pick();
    } catch (_) {
      pendingResolve = null;
      try {
        delete window.__speakloopVideoPicked;
      } catch (_e) {
        window.__speakloopVideoPicked = undefined;
      }
      resolve({ ok: false, error: 'pick_failed' });
    }
  });
}

/** Delete a native video copy that is no longer referenced. */
export function removeNativeVideo(path) {
  if (!path || typeof window === 'undefined') return;
  const bridge = window.SpeakLoopVideo;
  if (!bridge || typeof bridge.remove !== 'function') return;
  try {
    bridge.remove(path);
  } catch (_) {
    /* the file is already gone if the folder was cleared */
  }
}

/** Playable source for a local native file path. */
export function nativeVideoSrc(path) {
  if (!path) return '';
  const cap = typeof window !== 'undefined' ? window.Capacitor : null;
  if (cap && typeof cap.convertFileSrc === 'function') {
    try {
      return cap.convertFileSrc(path);
    } catch (_) {
      /* fall through to the default local route */
    }
  }
  return `https://localhost/_capacitor_file_${path}`;
}
