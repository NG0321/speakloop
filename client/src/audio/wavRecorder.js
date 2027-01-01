/**
 * 16 kHz mono PCM capture + RIFF/WAVE encoding for POST /diagnose.
 *
 * The backend (backend/app/pipeline/audio_features.py) sniffs RIFF/WAVE bytes
 * directly, so a real WAV payload keeps duration_sec accurate even when Whisper
 * is unavailable. No streaming analysis happens here: one local capture is
 * uploaded once after the user stops (api.md section 2, contract 3.2).
 */

export const SAMPLE_RATE = 16000;
export const MAX_RECORD_SECONDS = 120;
export const MIN_RECORD_SECONDS = 0.5;

const PROCESSOR_BUFFER_SIZE = 4096;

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

export class WavRecorder {
  constructor() {
    this.context = null;
    this.stream = null;
    this.source = null;
    this.processor = null;
    this.silentGain = null;
    this.chunks = [];
    this.frames = 0;
    this.actualSampleRate = SAMPLE_RATE;
    this.track = null;
    this.onTrackEnded = null;
    this.onLimitReached = null;
    this.limitNotified = false;
    // Recording cap chosen by the user before starting (seconds). Never above
    // the backend limit MAX_RECORD_SECONDS; defaults to it when not supplied.
    this.maxSeconds = MAX_RECORD_SECONDS;
    // Local-only UI control: while paused the processor ignores incoming
    // samples, so elapsedSec (frames / sampleRate) freezes and the cap only
    // counts recorded audio.
    this.paused = false;
  }

  get elapsedSec() {
    return this.frames / this.actualSampleRate;
  }

  pause() {
    this.paused = true;
  }

  resume() {
    this.paused = false;
  }

  async start({ onTrackEnded, onLimitReached, maxSeconds } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const error = new Error('MIC_UNSUPPORTED');
      error.code = 'MIC_UNSUPPORTED';
      throw error;
    }

    this.chunks = [];
    this.frames = 0;
    this.limitNotified = false;
    this.paused = false;
    const requested = Number(maxSeconds);
    this.maxSeconds = Number.isFinite(requested) && requested > 0
      ? Math.min(requested, MAX_RECORD_SECONDS)
      : MAX_RECORD_SECONDS;
    this.onTrackEnded = onTrackEnded || null;
    this.onLimitReached = onLimitReached || null;

    // Request 16 kHz mono. Device-level DSP is disabled so the captured signal
    // matches the frozen pipeline (numpy conservative trim, no denoising).
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: SAMPLE_RATE,
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      this.teardown();
      const error = new Error('AUDIO_CONTEXT_UNSUPPORTED');
      error.code = 'AUDIO_CONTEXT_UNSUPPORTED';
      throw error;
    }

    // Force the graph to 16 kHz where supported; otherwise resample on stop.
    try {
      this.context = new AudioContextClass({ sampleRate: SAMPLE_RATE });
    } catch (_) {
      this.context = new AudioContextClass();
    }
    this.actualSampleRate = this.context.sampleRate || SAMPLE_RATE;
    await this.context.resume();

    // ScriptProcessorNode is deprecated but needs no extra worklet asset and
    // works on every desktop browser; it keeps this page to a single unit.
    this.source = this.context.createMediaStreamSource(this.stream);
    this.processor = this.context.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
    this.processor.onaudioprocess = (event) => {
      if (this.paused) return;
      const channel = event.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(channel));
      this.frames += channel.length;
      if (!this.limitNotified && this.frames / this.actualSampleRate >= this.maxSeconds) {
        this.limitNotified = true;
        if (this.onLimitReached) this.onLimitReached();
      }
    };

    // The node must be connected to the destination to be driven. A zero-gain
    // sink avoids playing the microphone back to the speaker.
    this.silentGain = this.context.createGain();
    this.silentGain.gain.value = 0;
    this.source.connect(this.processor);
    this.processor.connect(this.silentGain);
    this.silentGain.connect(this.context.destination);

    this.track = this.stream.getAudioTracks()[0] || null;
    if (this.track) {
      this.track.addEventListener('ended', () => {
        if (this.onTrackEnded) this.onTrackEnded();
      });
    }
  }

  stop() {
    const blob = this.frames > 0
      ? encodeWav(this.chunks, this.frames, this.actualSampleRate, SAMPLE_RATE)
      : null;
    const durationSec = this.frames / this.actualSampleRate;
    this.teardown();
    return { blob, durationSec };
  }

  cancel() {
    this.teardown();
  }

  teardown() {
    // Clear callbacks first: stopping a track must not look like an interruption.
    this.onTrackEnded = null;
    this.onLimitReached = null;

    if (this.processor) {
      this.processor.onaudioprocess = null;
      try { this.processor.disconnect(); } catch (_) { /* already disconnected */ }
    }
    if (this.source) {
      try { this.source.disconnect(); } catch (_) { /* already disconnected */ }
    }
    if (this.silentGain) {
      try { this.silentGain.disconnect(); } catch (_) { /* already disconnected */ }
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
    this.processor = null;
    this.source = null;
    this.silentGain = null;
  }
}
