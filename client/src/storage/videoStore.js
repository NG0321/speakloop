/**
 * On-device example-video library (IndexedDB, device-wide).
 *
 * Each record belongs to one skill code (e.g. "skill-visual-gaze") and is
 * either a web link the user saved or a local video file kept as a Blob on
 * this device. Nothing is uploaded to the backend. When IndexedDB is
 * unavailable every call degrades to an empty list / false.
 */

import { parseVideoLink } from '../library/videoLinks.js';

const DB_NAME = 'speakloop-library-db';
const DB_VERSION = 1;
const STORE = 'videos';
let dbPromise = null;

export const MAX_LOCAL_VIDEO_BYTES = 120 * 1024 * 1024;

function openDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('INDEXEDDB_UNAVAILABLE'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('bySkill', 'skill', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        reject(request.error || new Error('INDEXEDDB_OPEN_FAILED'));
      };
    });
  }
  return dbPromise;
}

function normalizeUrl(value) {
  const info = parseVideoLink(value);
  return info ? info.url : '';
}

export function isValidVideoUrl(value) {
  return Boolean(normalizeUrl(value));
}

export async function listVideos(skill) {
  if (!skill) return [];
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).index('bySkill').getAll(skill);
      request.onsuccess = () => {
        const rows = Array.isArray(request.result) ? request.result : [];
        resolve(rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
      };
      request.onerror = () => reject(request.error);
    });
  } catch (_) {
    return [];
  }
}

/** All skills' entries, newest first. Used by the in-app video platform. */
export async function listAllVideos() {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAll();
      request.onsuccess = () => {
        const rows = Array.isArray(request.result) ? request.result : [];
        resolve(rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
      };
      request.onerror = () => reject(request.error);
    });
  } catch (_) {
    return [];
  }
}

/**
 * Add one entry. `file` (a File/Blob) takes priority over `url`; when both are
 * missing the promise rejects with a readable English code.
 */
export async function addVideo({ skill, title, note = '', file = null, url = '' }) {
  if (!skill) throw new Error('SKILL_REQUIRED');
  const cleanTitle = String(title || '').trim();
  let record;
  if (file) {
    if (file.size > MAX_LOCAL_VIDEO_BYTES) throw new Error('FILE_TOO_LARGE');
    record = {
      id: `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      skill,
      title: cleanTitle || String(file.name || '本地视频').replace(/\.[^.]+$/, ''),
      note: String(note || '').trim(),
      kind: 'file',
      url: '',
      blob: file,
      fileName: file.name || '',
      mime: file.type || 'video/mp4',
      size: file.size || 0,
      createdAt: Date.now(),
    };
  } else {
    const link = parseVideoLink(url);
    if (!link) throw new Error('INVALID_URL');
    record = {
      id: `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      skill,
      title: cleanTitle || link.titleHint || link.url,
      note: String(note || '').trim(),
      kind: 'link',
      url: link.url,
      // Only the link and its platform/video id are stored; no video file.
      platform: link.platform,
      videoId: link.videoId,
      embedUrl: link.embedUrl,
      blob: null,
      fileName: '',
      mime: '',
      size: 0,
      createdAt: Date.now(),
    };
  }
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('INDEXEDDB_TX_FAILED'));
      tx.onabort = () => reject(tx.error || new Error('INDEXEDDB_TX_ABORTED'));
    });
    return record;
  } catch (error) {
    throw new Error('STORE_FAILED');
  }
}

export async function removeVideo(id) {
  if (!id) return false;
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {
    return false;
  }
}
