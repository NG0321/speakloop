/**
 * On-device per-account report store (IndexedDB).
 *
 * Each saved record keeps the backend DiagnosisResult plus the local media
 * that belongs to the account: the WAV recording blob, camera snapshots
 * (small JPEG data URLs) and the aggregated visual metrics. Nothing here is
 * uploaded; records are keyed by the hashed account user_id so switching
 * accounts on the same device never mixes data. When IndexedDB is unavailable
 * every call degrades to an in-memory no-op (reports stay in React state only).
 */

const DB_NAME = 'speakloop-account-db';
const DB_VERSION = 1;
const STORE = 'reports';
let dbPromise = null;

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
          store.createIndex('byUser', 'userKey', { unique: false });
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

function awaitTransaction(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('INDEXEDDB_TX_FAILED'));
    tx.onabort = () => reject(tx.error || new Error('INDEXEDDB_TX_ABORTED'));
  });
}

export async function listAccountReports(userKey) {
  if (!userKey) return [];
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).index('byUser').getAll(userKey);
      request.onsuccess = () => {
        const rows = Array.isArray(request.result) ? request.result : [];
        resolve(rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
      };
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    return [];
  }
}

/** Insert or replace one persisted record. Resolves false on any failure. */
export async function saveAccountReport(record) {
  if (!record || !record.id || !record.userKey) return false;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    await awaitTransaction(tx);
    return true;
  } catch (error) {
    return false;
  }
}

/** Merge a small patch (plan / planError / visual error) into a stored record. */
export async function patchAccountReport(id, patch) {
  if (!id || !patch) return false;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const request = store.get(id);
    request.onsuccess = () => {
      const current = request.result;
      if (current) store.put({ ...current, ...patch });
    };
    await awaitTransaction(tx);
    return true;
  } catch (error) {
    return false;
  }
}

export async function removeAccountReport(id) {
  if (!id) return false;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    await awaitTransaction(tx);
    return true;
  } catch (error) {
    return false;
  }
}
