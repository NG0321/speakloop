/**
 * Local import of a gallery audio or video file for diagnosis.
 *
 * Everything happens on this device: the file is decoded to 16 kHz mono,
 * re-encoded as a small WAV blob and sent to POST /diagnose exactly like a
 * live recording. For video files, a few sampled frames are checked locally
 * with the same skin-tone estimator used by the live camera sampler, so the
 * backend can tell whether the face was visible in frame. No media leaves the
 * device.
 */

import { decodeToMono16k } from '../shadow/mediaDecode.js';
import { estimateFraming } from '../visual/visualMetrics.js';

export const IMPORT_MAX_BYTES = 300 * 1024 * 1024;
export const IMPORT_MAX_SEC = 300;
export const IMPORT_MIN_SEC = 0.5;

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/** Encode mono float samples as a 16-bit PCM WAV file (ArrayBuffer). */
export function encodeMonoWav(samples, sampleRate) {
  const rate = Number(sampleRate) || 16000;
  const length = samples ? samples.length : 0;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i += 1) {
    const value = Math.max(-1, Math.min(1, Number(samples[i]) || 0));
    view.setInt16(44 + i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return buffer;
}

/**
 * Decode an imported audio/video file into a WAV blob.
 * Rejects with Error codes: TOO_LARGE / TOO_SHORT / TOO_LONG / DECODE_FAILED.
 */
export async function decodeImportedMedia(file) {
  if (!file) throw new Error('DECODE_FAILED');
  if (Number(file.size) > IMPORT_MAX_BYTES) throw new Error('TOO_LARGE');
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (_) {
    throw new Error('DECODE_FAILED');
  }
  if (!buffer || !buffer.byteLength) throw new Error('DECODE_FAILED');
  const decoded = await decodeToMono16k(buffer);
  const duration = Number(decoded && decoded.durationSec) || 0;
  if (duration < IMPORT_MIN_SEC) throw new Error('TOO_SHORT');
  if (duration > IMPORT_MAX_SEC) throw new Error('TOO_LONG');
  const wav = encodeMonoWav(decoded.samples, decoded.sampleRate || 16000);
  return {
    blob: new Blob([wav], { type: 'audio/wav' }),
    durationSec: duration,
  };
}

function seekVideo(video, time) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      window.clearTimeout(timer);
      resolve(ok);
    };
    const onSeeked = () => finish(true);
    const onError = () => finish(false);
    const timer = window.setTimeout(() => finish(false), 3000);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    try {
      video.currentTime = time;
    } catch (_) {
      finish(false);
    }
  });
}

function looksLikeVideo(file) {
  const type = String((file && file.type) || '');
  const name = String((file && file.name) || '');
  return /^video\//i.test(type) || /\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/i.test(name);
}

/**
 * Sample a few frames of an imported video and report how often a face/skin
 * region was visible. Returns null for audio files or when frames cannot be
 * read (diagnosis then simply runs without camera metrics).
 */
export async function sampleImportedVideoFace(file) {
  if (!looksLikeVideo(file) || typeof document === 'undefined') return null;
  let url = '';
  try {
    url = URL.createObjectURL(file);
  } catch (_) {
    return null;
  }
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    video.style.position = 'fixed';
    video.style.left = '-9999px';
    video.style.top = '0';
    video.style.width = '2px';
    video.style.height = '2px';
    video.style.opacity = '0';
    video.setAttribute('aria-hidden', 'true');
    if (document.body) document.body.appendChild(video);
    try {
      const loaded = await new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(ok);
        };
        const timer = window.setTimeout(() => finish(false), 8000);
        video.onloadedmetadata = () => finish(true);
        video.onerror = () => finish(false);
        video.src = url;
      });
      if (!loaded) return null;
      const duration = Number(video.duration);
      if (!Number.isFinite(duration) || duration <= 0) return null;

      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 48;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return null;

      const frames = Math.min(10, Math.max(3, Math.round(duration / 2)));
      let visible = 0;
      let counted = 0;
      for (let i = 0; i < frames; i += 1) {
        const at = Math.min(
          Math.max(0.05, duration - 0.05),
          (duration * (i + 0.5)) / frames,
        );
        const ok = await seekVideo(video, at);
        if (!ok) continue;
        try {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
          const framing = estimateFraming(data, canvas.width, canvas.height);
          counted += 1;
          if (framing) visible += 1;
        } catch (_) {
          /* one unreadable frame is skipped */
        }
      }
      if (!counted) return null;
      return {
        face_visible_ratio: Math.round((visible / counted) * 1000) / 1000,
        frames_sampled: counted,
        duration_sec: Math.round(duration * 1000) / 1000,
        framing: 'half',
      };
    } finally {
      if (video.parentNode) video.parentNode.removeChild(video);
    }
  } catch (_) {
    return null;
  } finally {
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {
        /* already revoked */
      }
    }
  }
}
