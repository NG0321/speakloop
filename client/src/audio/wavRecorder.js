/**
 * Microphone capture + 16 kHz mono WAV encoding for POST /diagnose.
 *
 * The backend (backend/app/pipeline/audio_features.py) sniffs RIFF/WAVE bytes
 * directly, so a real WAV payload keeps duration_sec accurate even when Whisper
 * is unavailable. No streaming analysis happens here: one local capture is
 * uploaded once after the user stops (api.md section 2, contract 3.2).
 *
 * Capture strategy (Android WebView first):
 *   1. MediaRecorder records the microphone stream natively and the finished
 *      blob is decoded with decodeAudioData, then re-encoded as 16 kHz WAV.
 *      This does not depend on a WebAudio render graph, which is unreliable in
 *      some Android WebViews (ScriptProcessorNode never fires, leaving the
 *      timer stuck at 0.0 s and no audio captured).
 *   2. If MediaRecorder is missing or refuses to start, fall back to WebAudio
 *      (AudioWorklet when available, ScriptProcessorNode otherwise) using the
 *      device's default sample rate, then resample to 16 kHz on stop.
 *
 * Wall-clock elapsedSec drives the UI timer and the duration cap, so the
 * timer keeps moving even before audio frames arrive, and pause freezes it.
 */

export const SAMPLE_RATE = 16000;
export const MAX_RECORD_SECONDS = 120;
export const MIN_RECORD_SECONDS = 0.5;

const PROCESSOR_BUFFER_SIZE = 4096;
const LIMIT_POLL_MS = 100;
// Peak amplitude below this is treated as "no microphone signal at all"
// (roughly -80 dBFS). Real speech or ambient room noise is far above it.
const SILENCE_PEAK = 0.0001;
const MEDIA_RECORDER_MIMES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

const WORKLET_SOURCE = [
  'class SpeakLoopCaptureProcessor extends AudioWorkletProcessor {',
  '  process(inputs) {',
  '    const input = inputs[0];',
  '    const channel = input && input[0];',
  '    if (channel && channel.length) {',
  '      this.port.postMessage(channel.slice(0));',
  '    }',
  '    return true;',
  '  }',
  '}',
  "registerProcessor('speakloop-capture', SpeakLoopCaptureProcessor);",
].join('\n');

function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function writeAscii(view, offset, text) {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

function writePcmSample(view, position, value) {
  const clamped = Math.max(-1, Math.min(1, value));
  view.setInt16(position, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
}

function encodeWav(chunks, sourceFrames, sourceRate, targetRate) {
  const source = new Float32Array(sourceFrames);
  let cursor = 0;
  for (const chunk of chunks) {
    source.set(chunk, cursor);
    cursor += chunk.length;
  }

  // Linear resampling keeps the WAV header honest when the device cannot run
  // an AudioContext at exactly 16 kHz (common on some browsers).
  const targetFrames =
    sourceRate === targetRate
      ? sourceFrames
      : Math.floor((sourceFrames * targetRate) / sourceRate);
  const dataBytes = targetFrames * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  let position = 44;
  if (sourceRate === targetRate) {
    for (let index = 0; index < targetFrames; index += 1) {
      writePcmSample(view, position, source[index]);
      position += 2;
    }
  } else {
    const ratio = sourceRate / targetRate;
    for (let index = 0; index < targetFrames; index += 1) {
      const sourcePosition = index * ratio;
      const left = Math.floor(sourcePosition);
      const right = Math.min(sourceFrames - 1, left + 1);
      const fraction = sourcePosition - left;
      const value = source[left] * (1 - fraction) + source[right] * fraction;
      writePcmSample(view, position, value);
      position += 2;
    }
  }

  return new Blob([view], { type: 'audio/wav' });
}

function peakOf(chunks) {
  let peak = 0;
  for (const chunk of chunks) {
    for (let index = 0; index < chunk.length; index += 1) {
      const value = chunk[index] < 0 ? -chunk[index] : chunk[index];
      if (value > peak) peak = value;
    }
  }
  return peak;
}

function mixToMono(audioBuffer) {
  const count = Math.max(1, audioBuffer.numberOfChannels || 1);
  const length = audioBuffer.length;
  const mono = new Float32Array(length);
  for (let channel = 0; channel < count; channel += 1) {
    const data = audioBuffer.getChannelData(channel);
    for (let index = 0; index < length; index += 1) {
      mono[index] += data[index];
    }
  }
  if (count > 1) {
    for (let index = 0; index < length; index += 1) mono[index] /= count;
  }
  return mono;
}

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
    let maybePromise;
    try {
      maybePromise = context.decodeAudioData(arrayBuffer, ok, fail);
    } catch (error) {
      fail(error);
      return;
    }
    if (maybePromise && typeof maybePromise.then === 'function') {
      maybePromise.then(ok, fail);
    }
  });
}

function createDecodeContext() {
  const OfflineClass = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (OfflineClass) {
    try {
      return new OfflineClass(1, 1, 44100);
    } catch (_) {
      /* fall through to realtime context */
    }
  }
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  try {
    return new AudioContextClass();
  } catch (_) {
    return null;
  }
}

export class WavRecorder {
  constructor() {
    this.mode = null; // 'media' | 'worklet' | 'processor'
    this.reset();
  }

  reset() {
    this.stream = null;
    this.track = null;
    this.trackEndedListener = null;
    this.context = null;
    this.source = null;
    this.processor = null;
    this.workletNode = null;
    this.silentGain = null;
    this.chunks = [];
    this.frames = 0;
    this.actualSampleRate = SAMPLE_RATE;
    this.mediaRecorder = null;
    this.mediaMime = '';
    this.mediaParts = [];
    this.mediaError = '';
    this.onTrackEnded = null;
    this.onLimitReached = null;
    this.limitNotified = false;
    this.limitTimer = null;
    // Recording cap chosen by the user before starting (seconds). Never above
    // the backend limit MAX_RECORD_SECONDS; defaults to it when not supplied.
    this.maxSeconds = MAX_RECORD_SECONDS;
    // Local-only UI control: while paused the wall clock freezes (and
    // MediaRecorder pauses), so elapsedSec and the cap ignore paused time.
    this.paused = false;
    this.started = false;
    this.finished = false;
    this.activeMs = 0;
    this.segmentStart = null;
    this.finalElapsedSec = 0;
    this.stoppingPromise = null;
  }

  get elapsedSec() {
    if (this.finished) return this.finalElapsedSec;
    if (!this.started) return 0;
    let ms = this.activeMs;
    if (!this.paused && this.segmentStart !== null) ms += nowMs() - this.segmentStart;
    return Math.max(0, ms / 1000);
  }

  pause() {
    if (!this.started || this.finished || this.paused) return;
    if (this.segmentStart !== null) this.activeMs += nowMs() - this.segmentStart;
    this.segmentStart = null;
    this.paused = true;
    const recorder = this.mediaRecorder;
    if (recorder && recorder.state === 'recording') {
      try { recorder.pause(); } catch (_) { /* not pausable */ }
    }
  }

  resume() {
    if (!this.started || this.finished || !this.paused) return;
    this.paused = false;
    this.segmentStart = nowMs();
    const recorder = this.mediaRecorder;
    if (recorder && recorder.state === 'paused') {
      try { recorder.resume(); } catch (_) { /* not resumable */ }
    }
  }

  async start({ onTrackEnded, onLimitReached, maxSeconds } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const error = new Error('MIC_UNSUPPORTED');
      error.code = 'MIC_UNSUPPORTED';
      throw error;
    }

    this.reset();
    const requested = Number(maxSeconds);
    this.maxSeconds = Number.isFinite(requested) && requested > 0
      ? Math.min(requested, MAX_RECORD_SECONDS)
      : MAX_RECORD_SECONDS;
    this.onTrackEnded = onTrackEnded || null;
    this.onLimitReached = onLimitReached || null;

    // Never pin a sample rate here: asking Android WebView for a fixed
    // capture rate can yield a silent stream. Resampling happens on stop.
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
    } catch (error) {
      const name = error && error.name ? error.name : '';
      if (name !== 'OverconstrainedError' && name !== 'TypeError') throw error;
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    }

    this.track = this.stream.getAudioTracks()[0] || null;
    this.trackEndedListener = () => {
      if (this.finished) return;
      if (this.onTrackEnded) this.onTrackEnded();
    };
    if (this.track) {
      this.track.addEventListener('ended', this.trackEndedListener);
    }

    let mediaReady = false;
    if (typeof window.MediaRecorder !== 'undefined') {
      try {
        this.startMediaRecorder();
        mediaReady = true;
      } catch (_) {
        this.abortMediaRecorder();
        mediaReady = false;
      }
    }

    if (!mediaReady) {
      try {
        await this.startWebAudio();
      } catch (error) {
        this.teardown();
        throw error;
      }
    }

    this.started = true;
    this.finished = false;
    this.paused = false;
    this.segmentStart = nowMs();

    this.limitTimer = window.setInterval(() => {
      if (this.finished || this.limitNotified) return;
      if (this.elapsedSec >= this.maxSeconds) {
        this.limitNotified = true;
        if (this.onLimitReached) this.onLimitReached();
      }
    }, LIMIT_POLL_MS);
  }

  startMediaRecorder() {
    const Recorder = window.MediaRecorder;
    let options = null;
    this.mediaMime = '';
    if (typeof Recorder.isTypeSupported === 'function') {
      for (const mime of MEDIA_RECORDER_MIMES) {
        if (Recorder.isTypeSupported(mime)) {
          options = { mimeType: mime, audioBitsPerSecond: 64000 };
          this.mediaMime = mime;
          break;
        }
      }
    }
    let recorder;
    try {
      recorder = options ? new Recorder(this.stream, options) : new Recorder(this.stream);
    } catch (_) {
      recorder = new Recorder(this.stream);
    }
    if (!this.mediaMime) this.mediaMime = recorder.mimeType || 'audio/webm';
    this.mediaParts = [];
    this.mediaError = '';
    recorder.ondataavailable = (event) => {
      if (event && event.data && event.data.size > 0) {
        this.mediaParts.push(event.data);
      }
    };
    recorder.onerror = (event) => {
      const inner = event && event.error ? event.error.name : '';
      this.mediaError = inner || 'MEDIA_RECORDER_ERROR';
    };
    recorder.start(250);
    this.mediaRecorder = recorder;
    this.mode = 'media';
  }

  abortMediaRecorder() {
    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;
    if (!recorder) return;
    recorder.ondataavailable = null;
    recorder.onerror = null;
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch (_) {
      /* already stopped */
    }
  }

  async startWebAudio() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      const error = new Error('AUDIO_CONTEXT_UNSUPPORTED');
      error.code = 'AUDIO_CONTEXT_UNSUPPORTED';
      throw error;
    }

    // Use the device's default sample rate; a fixed 16 kHz context is not
    // honoured on every Android WebView and can stall the render graph.
    this.context = new AudioContextClass();
    this.actualSampleRate = this.context.sampleRate || SAMPLE_RATE;
    if (this.context.state === 'suspended' && typeof this.context.resume === 'function') {
      try { await this.context.resume(); } catch (_) { /* keep going; graph may still run */ }
    }

    this.source = this.context.createMediaStreamSource(this.stream);
    this.chunks = [];
    this.frames = 0;

    let node = null;
    if (this.context.audioWorklet && typeof window.AudioWorkletNode !== 'undefined') {
      let moduleUrl = '';
      try {
        moduleUrl = URL.createObjectURL(
          new Blob([WORKLET_SOURCE], { type: 'application/javascript' }),
        );
        await this.context.audioWorklet.addModule(moduleUrl);
        const worklet = new AudioWorkletNode(this.context, 'speakloop-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
          channelCountMode: 'explicit',
        });
        worklet.port.onmessage = (event) => {
          if (this.paused || this.finished) return;
          const block = event.data;
          if (block && block.length) {
            this.chunks.push(block);
            this.frames += block.length;
          }
        };
        node = worklet;
        this.workletNode = worklet;
        this.mode = 'worklet';
      } catch (_) {
        this.workletNode = null;
        node = null;
      } finally {
        if (moduleUrl) {
          try { URL.revokeObjectURL(moduleUrl); } catch (_) { /* ignore */ }
        }
      }
    }

    if (!node) {
      const processor = this.context.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
      processor.onaudioprocess = (event) => {
        if (this.paused || this.finished) return;
        const channel = event.inputBuffer.getChannelData(0);
        this.chunks.push(new Float32Array(channel));
        this.frames += channel.length;
      };
      this.processor = processor;
      node = processor;
      this.mode = 'processor';
    }

    // The sink must be connected to the destination to be pulled by the
    // render graph. Zero gain avoids playing the microphone back.
    this.silentGain = this.context.createGain();
    this.silentGain.gain.value = 0;
    this.source.connect(node);
    node.connect(this.silentGain);
    this.silentGain.connect(this.context.destination);
  }

  /**
   * Finish the take. Always resolves to { blob, durationSec, reason }:
   *   reason ''        -> blob holds a non-silent 16 kHz mono WAV
   *   reason 'silent'  -> recording ran but the microphone delivered silence
   *   reason 'empty' | 'decode' -> capture or decoding failed
   *
   * With `{ allowSilent: true }` a silent take still returns its WAV blob so
   * the backend can measure it and answer with 「请开始朗诵」 instead of the
   * client blocking it. Without the flag silent takes keep returning null.
   */
  stop(options = {}) {
    this.allowSilent = Boolean(options && options.allowSilent);
    if (this.stoppingPromise) return this.stoppingPromise;
    this.stoppingPromise = this.finishStop().catch(() => ({
      blob: null,
      durationSec: this.finalElapsedSec,
      reason: 'decode',
    }));
    return this.stoppingPromise;
  }

  async finishStop() {
    const elapsed = this.freezeClock();
    this.stopLimitTimer();

    if (this.mode === 'media') {
      return this.finishMedia(elapsed);
    }
    return this.finishWebAudio(elapsed);
  }

  freezeClock() {
    if (this.finished) return this.finalElapsedSec;
    let ms = this.activeMs;
    if (!this.paused && this.segmentStart !== null) ms += nowMs() - this.segmentStart;
    this.finalElapsedSec = Math.max(0, ms / 1000);
    this.finished = true;
    this.paused = false;
    this.segmentStart = null;
    return this.finalElapsedSec;
  }

  stopLimitTimer() {
    if (this.limitTimer) {
      window.clearInterval(this.limitTimer);
      this.limitTimer = null;
    }
  }

  finishWebAudio(elapsed) {
    const chunks = this.chunks;
    const frames = this.frames;
    const rate = this.actualSampleRate;
    this.teardown();
    if (!frames || chunks.length === 0) {
      return { blob: null, durationSec: elapsed, reason: 'empty' };
    }
    if (peakOf(chunks) < SILENCE_PEAK) {
      return {
        blob: this.allowSilent ? encodeWav(chunks, frames, rate, SAMPLE_RATE) : null,
        durationSec: frames / rate,
        reason: 'silent',
      };
    }
    return {
      blob: encodeWav(chunks, frames, rate, SAMPLE_RATE),
      durationSec: frames / rate,
      reason: '',
    };
  }

  async finishMedia(elapsed) {
    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;
    if (recorder) {
      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        try {
          if (recorder.state !== 'inactive') {
            recorder.addEventListener('stop', done, { once: true });
            recorder.addEventListener('error', done, { once: true });
            recorder.stop();
          } else {
            done();
          }
        } catch (_) {
          done();
        }
        window.setTimeout(done, 1500);
      });
      recorder.ondataavailable = null;
      recorder.onerror = null;
    }

    const parts = this.mediaParts;
    this.mediaParts = [];
    const mime = this.mediaMime || 'audio/webm';
    this.teardown();

    if (!parts.length) {
      return { blob: null, durationSec: elapsed, reason: 'empty' };
    }
    const recorded = new Blob(parts, { type: mime });
    if (!recorded.size) {
      return { blob: null, durationSec: elapsed, reason: 'empty' };
    }

    const arrayBuffer = await recorded.arrayBuffer();
    const context = createDecodeContext();
    let audioBuffer = null;
    if (context) {
      try {
        audioBuffer = await decodeAudioDataCompat(context, arrayBuffer);
      } catch (_) {
        audioBuffer = null;
      } finally {
        if (typeof context.close === 'function') {
          try { context.close(); } catch (_) { /* already closed */ }
        }
      }
    }
    if (!audioBuffer || !audioBuffer.length) {
      return { blob: null, durationSec: elapsed, reason: 'decode' };
    }

    const sourceRate = audioBuffer.sampleRate || 44100;
    const mono = mixToMono(audioBuffer);
    const seconds = audioBuffer.duration || mono.length / sourceRate;
    if (peakOf([mono]) < SILENCE_PEAK) {
      return {
        blob: this.allowSilent ? encodeWav([mono], mono.length, sourceRate, SAMPLE_RATE) : null,
        durationSec: seconds,
        reason: 'silent',
      };
    }
    return {
      blob: encodeWav([mono], mono.length, sourceRate, SAMPLE_RATE),
      durationSec: seconds,
      reason: '',
    };
  }

  cancel() {
    this.freezeClock();
    this.stopLimitTimer();
    if (this.mode === 'media') {
      const recorder = this.mediaRecorder;
      this.mediaRecorder = null;
      this.mediaParts = [];
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onerror = null;
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch (_) { /* already stopped */ }
      }
    }
    this.teardown();
  }

  teardown() {
    this.stopLimitTimer();
    // Clear callbacks first: stopping a track must not look like an interruption.
    this.onTrackEnded = null;
    this.onLimitReached = null;

    if (this.track && this.trackEndedListener) {
      try { this.track.removeEventListener('ended', this.trackEndedListener); } catch (_) { /* ignore */ }
    }
    this.trackEndedListener = null;

    if (this.workletNode) {
      try { this.workletNode.port.onmessage = null; } catch (_) { /* ignore */ }
      try { this.workletNode.port.close(); } catch (_) { /* ignore */ }
      try { this.workletNode.disconnect(); } catch (_) { /* already disconnected */ }
      this.workletNode = null;
    }
    if (this.processor) {
      this.processor.onaudioprocess = null;
      try { this.processor.disconnect(); } catch (_) { /* already disconnected */ }
      this.processor = null;
    }
    if (this.source) {
      try { this.source.disconnect(); } catch (_) { /* already disconnected */ }
      this.source = null;
    }
    if (this.silentGain) {
      try { this.silentGain.disconnect(); } catch (_) { /* already disconnected */ }
      this.silentGain = null;
    }

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try { track.stop(); } catch (_) { /* already stopped */ }
      }
    }
    this.stream = null;
    this.track = null;

    if (this.context) {
      const closing = this.context.close();
      if (closing && typeof closing.catch === 'function') closing.catch(() => {});
    }
    this.context = null;
  }
}
