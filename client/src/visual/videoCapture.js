/**
 * Local camera video capture (MediaRecorder, on-device only).
 *
 * Retention rule asked for by the product:
 *  - a recording of 2 minutes or less is kept in full;
 *  - anything longer keeps only 2 minutes in total, cut into randomly placed
 *    clips of at least 30 seconds each.
 *
 * The planner below is pure (testable with a seeded random). The capturer
 * records the already-open camera stream into WebM/MP4 blobs; the blobs are
 * stored in this device's IndexedDB with the report and are never uploaded.
 */

export const MAX_KEEP_VIDEO_SEC = 120;
export const MIN_KEEP_SEGMENT_SEC = 30;
export const VIDEO_BITS_PER_SECOND = 200000;

function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Plan which parts of a recording are kept as local video.
 * Returns [{ startSec, endSec }] sorted by startSec.
 */
export function planVideoRetention(totalSec, options = {}) {
  const maxSec =
    Number(options.maxSec) > 0 ? Number(options.maxSec) : MAX_KEEP_VIDEO_SEC;
  const minSeg =
    Number(options.minSec) > 0 ? Number(options.minSec) : MIN_KEEP_SEGMENT_SEC;
  const random = typeof options.random === 'function' ? options.random : Math.random;
  const total = Number(totalSec);
  if (!Number.isFinite(total) || total <= 0) return [];
  const totalTenths = Math.round(total * 10);
  const budgetTenths = Math.round(maxSec * 10);
  if (totalTenths <= budgetTenths) {
    return [{ startSec: 0, endSec: round1(totalTenths / 10) }];
  }

  const minLen = Math.round(minSeg * 10);
  const maxSegs = Math.max(1, Math.floor(budgetTenths / minLen));
  const minSegs = Math.min(2, maxSegs);
  const count = minSegs + Math.floor(random() * (maxSegs - minSegs + 1));

  // Split the total budget into `count` clips, each at least minSeg long.
  const lengths = new Array(count).fill(minLen);
  let spare = budgetTenths - count * minLen;
  while (spare > 0) {
    const index = Math.min(count - 1, Math.floor(random() * count));
    lengths[index] += 1;
    spare -= 1;
  }

  // Randomly distribute the remaining time as gaps before / between / after.
  const free = Math.max(0, totalTenths - budgetTenths);
  const gaps = new Array(count + 1).fill(0);
  if (free > 0) {
    const weights = gaps.map(() => -Math.log(Math.max(1e-9, random())));
    const weightSum = weights.reduce((sum, value) => sum + value, 0) || 1;
    let assigned = 0;
    for (let i = 0; i < gaps.length; i += 1) {
      if (i === gaps.length - 1) {
        gaps[i] = free - assigned;
      } else {
        gaps[i] = Math.floor((free * weights[i]) / weightSum);
        assigned += gaps[i];
      }
    }
  }

  const segments = [];
  let cursor = gaps[0];
  for (let i = 0; i < count; i += 1) {
    segments.push({
      startSec: round1(cursor / 10),
      endSec: round1((cursor + lengths[i]) / 10),
    });
    cursor += lengths[i] + (gaps[i + 1] || 0);
  }
  return segments;
}

/** First MediaRecorder mime type this WebView can actually record. */
export function pickVideoMime() {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') {
    return '';
  }
  const candidates = [
    'video/webm;codecs=vp8',
    'video/webm;codecs=vp9',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    try {
      if (
        typeof window.MediaRecorder.isTypeSupported !== 'function' ||
        window.MediaRecorder.isTypeSupported(mime)
      ) {
        return mime;
      }
    } catch (_) {
      /* try the next candidate */
    }
  }
  return '';
}

/**
 * Records the camera stream into one or more short local clips. Each planned
 * segment gets its own MediaRecorder so clips stay independently playable.
 */
export class CameraVideoCapturer {
  constructor(stream) {
    this.stream = stream;
    this.mime = pickVideoMime();
    this.supported = Boolean(this.mime && this.stream);
    this.plan = [];
    this.slots = [];
    this.segments = [];
    this.current = null;
    this.startedAtMs = 0;
    this.finished = false;
  }

  start(plan) {
    this.plan = (Array.isArray(plan) ? plan : [])
      .map((segment) => ({
        startSec: Math.max(0, Number(segment.startSec) || 0),
        endSec: Math.max(0, Number(segment.endSec) || 0),
        started: false,
      }))
      .filter((segment) => segment.endSec > segment.startSec + 0.05);
    if (!this.supported || this.plan.length === 0) return false;
    this.startedAtMs = Date.now();
    this.tick(0);
    return true;
  }

  /** Called from the analyzer's sample loop with seconds since start. */
  tick(elapsedSec) {
    if (!this.supported || this.finished) return;
    const t = Number.isFinite(elapsedSec) ? elapsedSec : 0;
    if (this.current && t >= this.current.segment.endSec - 0.05) {
      this._stopCurrent(this.current.segment.endSec);
    }
    if (!this.current) {
      const next = this.plan.find(
        (segment) =>
          !segment.started && t >= segment.startSec - 0.05 && t < segment.endSec - 0.3,
      );
      if (next) this._startSegment(next);
    }
  }

  _startSegment(segment) {
    segment.started = true;
    try {
      const recorder = new window.MediaRecorder(this.stream, {
        mimeType: this.mime,
        videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
      });
      const slot = {
        segment,
        recorder,
        chunks: [],
        startedAtMs: Date.now(),
        startSec: segment.startSec,
        endSec: null,
        done: false,
      };
      recorder.ondataavailable = (event) => {
        if (event && event.data && event.data.size > 0) slot.chunks.push(event.data);
      };
      recorder.onstop = () => this._finalizeSlot(slot);
      recorder.onerror = () => this._finalizeSlot(slot);
      recorder.start(1000);
      this.current = slot;
      this.slots.push(slot);
    } catch (_) {
      this.supported = false;
    }
  }

  _stopCurrent(endSec) {
    const slot = this.current;
    this.current = null;
    if (!slot) return;
    slot.endSec = Math.max(slot.startSec + 0.1, endSec);
    try {
      if (slot.recorder.state !== 'inactive') slot.recorder.stop();
      else this._finalizeSlot(slot);
    } catch (_) {
      this._finalizeSlot(slot);
    }
  }

  _finalizeSlot(slot) {
    if (!slot || slot.done) return;
    slot.done = true;
    if (!slot.chunks.length) return;
    let blob = null;
    try {
      blob = new Blob(slot.chunks, { type: this.mime });
    } catch (_) {
      blob = null;
    }
    if (!blob || blob.size === 0) return;
    const wallSec = Math.max(0.1, (Date.now() - slot.startedAtMs) / 1000);
    const startSec = Math.max(0, slot.startSec);
    const endSec = slot.endSec != null ? slot.endSec : startSec + wallSec;
    this.segments.push({
      id: `cam-${this.segments.length + 1}`,
      blob,
      mime: this.mime,
      startSec: round1(startSec),
      endSec: round1(endSec),
      durationSec: round1(Math.max(0.2, Math.min(endSec - startSec, Math.max(wallSec, 0.2)))),
      size: blob.size,
      createdAt: Date.now(),
    });
  }

  /** Abandon the current take without producing clips. */
  cancel() {
    this.finished = true;
    const slot = this.current;
    this.current = null;
    if (slot) {
      slot.done = true;
      try {
        if (slot.recorder.state !== 'inactive') slot.recorder.stop();
      } catch (_) {
        /* ignore */
      }
    }
    this.slots.forEach((item) => {
      item.done = true;
    });
    this.segments = [];
  }

  /**
   * Finish recording and resolve with the kept clips. Always resolves (never
   * rejects) so camera capture can never block the audio upload.
   */
  finish(totalElapsedSec) {
    const elapsed =
      Number.isFinite(totalElapsedSec) && totalElapsedSec > 0
        ? totalElapsedSec
        : (Date.now() - this.startedAtMs) / 1000;
    this.finished = true;
    if (this.current) this._stopCurrent(elapsed);
    const slots = this.slots.slice();
    if (slots.length === 0) return Promise.resolve([]);
    return new Promise((resolve) => {
      const done = () => {
        this.segments.forEach((item, index) => {
          if (!item.id || !item.id.startsWith('cam-')) item.id = `cam-${index + 1}`;
        });
        resolve(this.segments.slice().sort((a, b) => a.startSec - b.startSec));
      };
      if (slots.every((slot) => slot.done)) {
        done();
        return;
      }
      const startedAt = Date.now();
      const timer = window.setInterval(() => {
        if (slots.every((slot) => slot.done) || Date.now() - startedAt > 1500) {
          window.clearInterval(timer);
          slots.forEach((slot) => this._finalizeSlot(slot));
          done();
        }
      }, 40);
    });
  }
}
