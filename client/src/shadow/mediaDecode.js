/**
 * Decode the imported video's audio track into 16 kHz mono samples for the
 * shadowing mode, and play a single sentence window back.
 *
 * All decoding happens on this device; the video file never leaves the phone
 * and no audio is uploaded anywhere. Only the audio track is decoded, and the
 * buffer is requested at 16 kHz to keep memory small even for long clips.
 */

import { resampleLinear, SHADOW_SAMPLE_RATE, parseWavBytes } from './speechAnalysis.js';
import { nativeVideoSrc } from '../library/localVideo.js';

export const MAX_VIDEO_DECODE_BYTES = 320 * 1024 * 1024;
export const MAX_VIDEO_DECODE_SEC = 300;

function decodeAudioDataCompat(context, arrayBuffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (buffer) => {
      if (settled) return;
      settled = true;
      resolve(buffer);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error('DECODE_FAILED'));
    };
    try {
      const maybe = context.decodeAudioData(arrayBuffer, ok, fail);
      if (maybe && typeof maybe.then === 'function') maybe.then(ok, fail);
    } catch (error) {
      fail(error);
    }
  });
}

/** Fetch binary content; XHR fallback covers older WebView builds. */
export function fetchArrayBuffer(url) {
  if (typeof fetch === 'function') {
    return fetch(url).then((response) => {
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      return response.arrayBuffer();
    });
  }
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('GET', url, true);
    request.responseType = 'arraybuffer';
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve(request.response);
      else reject(new Error(`HTTP_${request.status}`));
    };
    request.onerror = () => reject(new Error('XHR_FAILED'));
    request.send();
  });
}

/** Decode any audio/video file bytes into mono Float32 samples at 16 kHz. */
export async function decodeToMono16k(arrayBuffer) {
  // WAV from our own recorder: parse directly, no decoder needed.
  const wav = parseWavBytes(arrayBuffer);
  if (wav) {
    const samples =
      wav.sampleRate === SHADOW_SAMPLE_RATE
        ? wav.samples
        : resampleLinear(wav.samples, wav.sampleRate, SHADOW_SAMPLE_RATE);
    return {
      samples,
      sampleRate: SHADOW_SAMPLE_RATE,
      sourceSampleRate: wav.sampleRate,
      durationSec: samples.length / SHADOW_SAMPLE_RATE,
    };
  }

  const OfflineClass = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  let context = null;
  let ownContext = false;
  try {
    if (OfflineClass) {
      context = new OfflineClass(1, 1, SHADOW_SAMPLE_RATE);
    } else if (AudioContextClass) {
      context = new AudioContextClass();
      ownContext = true;
    }
  } catch (_) {
    context = null;
  }
  if (!context) throw new Error('DECODE_UNSUPPORTED');

  let audioBuffer;
  try {
    audioBuffer = await decodeAudioDataCompat(context, arrayBuffer.slice(0));
  } catch (error) {
    throw new Error('DECODE_FAILED');
  } finally {
    if (ownContext && typeof context.close === 'function') {
      try {
        context.close();
      } catch (_) {
        /* already closed */
      }
    }
  }
  if (!audioBuffer || !audioBuffer.length) throw new Error('DECODE_FAILED');

  const channels = Math.max(1, audioBuffer.numberOfChannels || 1);
  const length = audioBuffer.length;
  const mono = new Float32Array(length);
  for (let channel = 0; channel < channels; channel += 1) {
    const data = audioBuffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) mono[i] += data[i];
  }
  if (channels > 1) {
    for (let i = 0; i < length; i += 1) mono[i] /= channels;
  }
  const sourceRate = audioBuffer.sampleRate || SHADOW_SAMPLE_RATE;
  const samples =
    sourceRate === SHADOW_SAMPLE_RATE
      ? mono
      : resampleLinear(mono, sourceRate, SHADOW_SAMPLE_RATE);
  return {
    samples,
    sampleRate: SHADOW_SAMPLE_RATE,
    sourceSampleRate: sourceRate,
    durationSec: samples.length / SHADOW_SAMPLE_RATE,
  };
}

/**
 * Load one library video entry (native path or browser blob) as 16 kHz mono
 * samples. Rejects with readable codes: NO_SOURCE / UNSUPPORTED_VIDEO /
 * TOO_LARGE / FETCH_FAILED / DECODE_FAILED.
 */
export async function loadVideoSamples(video) {
  if (!video) throw new Error('NO_SOURCE');
  if (Number(video.size) > MAX_VIDEO_DECODE_BYTES) throw new Error('TOO_LARGE');
  let arrayBuffer;
  if (video.blob && typeof video.blob.arrayBuffer === 'function') {
    arrayBuffer = await video.blob.arrayBuffer();
  } else if (video.path) {
    try {
      arrayBuffer = await fetchArrayBuffer(nativeVideoSrc(video.path));
    } catch (_) {
      throw new Error('FETCH_FAILED');
    }
  } else if (video.url) {
    try {
      arrayBuffer = await fetchArrayBuffer(video.url);
    } catch (_) {
      throw new Error('UNSUPPORTED_VIDEO');
    }
  } else {
    throw new Error('NO_SOURCE');
  }
  if (!arrayBuffer || !arrayBuffer.byteLength) throw new Error('UNSUPPORTED_VIDEO');
  const decoded = await decodeToMono16k(arrayBuffer);
  if (decoded.durationSec > MAX_VIDEO_DECODE_SEC) throw new Error('TOO_LONG');
  return decoded;
}

let playbackContext = null;

function getPlaybackContext() {
  if (playbackContext && playbackContext.state !== 'closed') return playbackContext;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  playbackContext = new AudioContextClass();
  return playbackContext;
}

/**
 * Play a sample window (in seconds) from the decoded reference audio.
 * Returns { stop, finished } where finished resolves when playback ends.
 */
export function playSampleWindow(samples, startSec, durationSec) {
  const context = getPlaybackContext();
  if (!context) return null;
  if (context.state === 'suspended' && typeof context.resume === 'function') {
    context.resume().catch(() => {});
  }
  const sr = SHADOW_SAMPLE_RATE;
  const start = Math.max(0, Math.floor(startSec * sr));
  const end = Math.min(samples.length, Math.floor((startSec + durationSec) * sr));
  if (end - start < 10) return null;
  const buffer = context.createBuffer(1, end - start, sr);
  buffer.copyToChannel(samples.subarray(start, end), 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  let stopped = false;
  let resolveFinished;
  const finished = new Promise((resolve) => {
    resolveFinished = resolve;
  });
  source.onended = () => {
    if (!stopped) {
      stopped = true;
      resolveFinished();
    }
  };
  source.start(0);
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      try {
        source.stop();
      } catch (_) {
        /* already stopped */
      }
      resolveFinished();
    },
    finished,
  };
}
