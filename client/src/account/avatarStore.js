/**
 * On-device avatar store (localStorage, per account).
 *
 * The cropped JPEG data URL is kept only on this phone under a key derived
 * from the account's hashed user_id. It is never sent to the backend.
 */

const PREFIX = 'speakloop.avatar.v1.';

function keyFor(userKey) {
  return PREFIX + (userKey || 'guest');
}

export function getAvatar(userKey) {
  try {
    return window.localStorage.getItem(keyFor(userKey)) || null;
  } catch (_) {
    return null;
  }
}

export function setAvatar(userKey, dataUrl) {
  try {
    if (!dataUrl || typeof dataUrl !== 'string') return false;
    window.localStorage.setItem(keyFor(userKey), dataUrl);
    return true;
  } catch (_) {
    return false;
  }
}

export function removeAvatar(userKey) {
  try {
    window.localStorage.removeItem(keyFor(userKey));
    return true;
  } catch (_) {
    return false;
  }
}
