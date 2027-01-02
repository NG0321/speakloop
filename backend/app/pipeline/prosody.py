"""Measured prosody and speech-evidence analysis over WAV bytes.

Pure standard library, deterministic and side-effect free. The module listens
to what the learner actually recorded instead of trusting the reference script:
it measures how long real voice activity lasted (VAD), how fast syllables were
produced, how wide the pitch contour moved, how strong stress contrasts were,
how phrases ended and where pauses fell.

Nothing here invents a diagnosis verdict or rewrites contract text; callers
combine these numbers with the local reference corpus to build contract-valid
OIS items.
"""

from __future__ import annotations

import array
import io
import math
import sys
import wave
from dataclasses import asdict, dataclass
from typing import Any, Literal

FRAME_SEC = 0.025
HOP_SEC = 0.010
MIN_PAUSE_SEC = 0.25
BRIDGE_GAP_SEC = 0.15
MIN_RUN_SEC = 0.08
F0_WINDOW_SEC = 0.040
F0_MIN_HZ = 70.0
F0_MAX_HZ = 380.0
F0_STRIDE_SEC = 0.020
F0_MAX_FRAMES = 320
VOICING_THRESHOLD = 0.45
MIN_VOICED_FOR_PITCH = 3
SILENT_SPEECH_SEC = 0.6
SPARSE_MIN_SPEECH_SEC = 2.0
SYLLABLES_PER_WORD = 1.45

Activity = Literal["ok", "sparse", "silent", "unknown"]

PROMPT_SILENT = "请开始朗诵"
PROMPT_SPARSE = "请继续发音"
PROMPT_FACE = "请正视摄像头"
PROMPT_RETRY = "请重新录制"

_EPS = 1e-12


@dataclass(frozen=True, slots=True)
class ProsodyReport:
    """Measured acoustic evidence for one take (numbers only, no raw audio)."""

    available: bool
    duration_sec: float
    speech_sec: float
    voiced_ratio: float
    speech_start_sec: float
    speech_end_sec: float
    peak_dbfs: float
    noise_floor_dbfs: float
    pause_count: int
    pause_total_sec: float
    pause_rate_per_min: float
    max_pause_sec: float
    mean_pause_sec: float
    phrase_count: int
    mean_phrase_sec: float
    syllables: int
    syllables_per_sec: float
    estimated_words: float
    articulation_wpm: float
    speech_rate_wpm: float
    pitched: bool
    f0_median_hz: float
    pitch_range_st: float
    pitch_std_st: float
    pitch_p10_st: float
    pitch_p90_st: float
    declination_st: float
    end_rise_ratio: float
    energy_range_db: float
    stress_contrast_db: float
    stress_peaks_per_sec: float

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        for key, value in list(data.items()):
            if isinstance(value, float):
                data[key] = round(value, 3)
        return data


@dataclass(frozen=True, slots=True)
class EvidenceAssessment:
    """Activity verdict derived from measured prosody (never from the script)."""

    activity: Activity
    prompt: str
    speech_sec: float
    voiced_ratio: float
    expected_sec: float
    heard_words: int | None = None

    @property
    def needs_prompt(self) -> bool:
        return self.activity in ("silent", "sparse")


def _percentile(sorted_values: list[float], ratio: float) -> float:
    if not sorted_values:
        return 0.0
    if len(sorted_values) == 1:
        return float(sorted_values[0])
    pos = max(0.0, min(1.0, ratio)) * (len(sorted_values) - 1)
    low = int(math.floor(pos))
    high = min(len(sorted_values) - 1, low + 1)
    frac = pos - low
    return sorted_values[low] * (1.0 - frac) + sorted_values[high] * frac


def _round(value: float, digits: int = 3) -> float:
    if not math.isfinite(value):
        return 0.0
    return round(value, digits)


def _decode_pcm16_mono(audio_bytes: bytes) -> tuple[array.array, int, int] | None:
    """Return (mono int16 samples, sample_rate, nframes); None when unusable."""
    if not audio_bytes or len(audio_bytes) < 44:
        return None
    try:
        with wave.open(io.BytesIO(audio_bytes), "rb") as wav:
            channels = wav.getnchannels()
            width = wav.getsampwidth()
            rate = wav.getframerate()
            frames = wav.getnframes()
            if channels not in (1, 2) or width != 2 or rate < 4000 or frames <= 0:
                return None
            raw = wav.readframes(frames)
    except (wave.Error, EOFError, OSError):
        return None

    samples = array.array("h")
    samples.frombytes(raw[: (len(raw) // 2) * 2])
    if sys.byteorder != "little":
        samples.byteswap()
    usable_frames = min(frames, len(samples) // channels)
    if usable_frames <= 0:
        return None
    if channels == 1:
        return samples[:usable_frames], rate, usable_frames
    mono = array.array("h", [0]) * usable_frames
    for index in range(usable_frames):
        left = samples[index * 2]
        right = samples[index * 2 + 1]
        mono[index] = int((left + right) / 2)
    return mono, rate, usable_frames


def _frame_energies(
    mono: array.array, rate: int, frames: int
) -> tuple[list[float], int, int]:
    """Return per-frame dBFS values plus hop/window sizes in samples."""
    hop = max(1, int(round(rate * HOP_SEC)))
    win = max(hop + 1, int(round(rate * FRAME_SEC)))
    if frames < win:
        return [], hop, win
    scale = 1.0 / (32768.0 * 32768.0)
    energies: list[float] = []
    for start in range(0, frames - win + 1, hop):
        total = 0.0
        for index in range(start, start + win):
            value = mono[index]
            total += value * value
        mean_square = total / win * scale
        energies.append(10.0 * math.log10(mean_square + 1e-12))
    return energies, hop, win


def _active_runs(energies: list[float]) -> tuple[list[tuple[int, int]], float, float, float]:
    """Return speech run ranges [start, end) in frame indices plus levels."""
    if not energies:
        return [], -120.0, -120.0, 0.0
    ordered = sorted(energies)
    floor_db = _percentile(ordered, 0.10)
    peak_db = _percentile(ordered, 0.95)
    if peak_db < -60.0 or (peak_db - floor_db) < 5.5:
        return [], peak_db, floor_db, 0.0
    threshold = max(floor_db + 8.0, peak_db - 26.0, -58.0)
    hop_sec = HOP_SEC
    bridge_frames = max(1, int(round(BRIDGE_GAP_SEC / hop_sec)))
    min_run_frames = max(1, int(round(MIN_RUN_SEC / hop_sec)))

    raw_runs: list[tuple[int, int]] = []
    start: int | None = None
    for index, value in enumerate(energies):
        if value >= threshold:
            if start is None:
                start = index
        elif start is not None:
            raw_runs.append((start, index))
            start = None
    if start is not None:
        raw_runs.append((start, len(energies)))

    merged: list[list[int]] = []
    for run_start, run_end in raw_runs:
        if merged and run_start - merged[-1][1] <= bridge_frames:
            merged[-1][1] = run_end
        else:
            merged.append([run_start, run_end])
    runs = [(a, b) for a, b in merged if (b - a) >= min_run_frames]
    return runs, peak_db, floor_db, threshold


def _detect_f0(
    mono: array.array, rate: int, center: int, energy_db: float, threshold_db: float
) -> float:
    """Autocorrelation pitch estimate in Hz; 0.0 when unvoiced."""
    if energy_db < threshold_db:
        return 0.0
    factor = max(1, int(round(rate / 8000.0)))
    low_rate = rate / factor
    win_len = max(32, int(round(F0_WINDOW_SEC * low_rate)))
    start = center - win_len // 2
    if start < 0 or start + win_len * factor >= len(mono):
        return 0.0
    values = [mono[start + i * factor] / 32768.0 for i in range(win_len)]
    mean = sum(values) / win_len
    values = [v - mean for v in values]
    energy0 = sum(v * v for v in values)
    if energy0 <= _EPS:
        return 0.0

    lag_min = max(2, int(low_rate / F0_MAX_HZ))
    lag_max = min(win_len // 2, int(low_rate / F0_MIN_HZ))
    if lag_max <= lag_min + 2:
        return 0.0

    def _corr(lag: int) -> float:
        limit = win_len - lag
        if limit <= 0:
            return 0.0
        numerator = 0.0
        for index in range(limit):
            numerator += values[index] * values[index + lag]
        # Biased normalisation keeps long lags from winning by chance.
        return numerator / (energy0 * (1.0 - lag / win_len) + _EPS)

    best_lag = 0
    best_score = 0.0
    for lag in range(lag_min, lag_max + 1, 2):
        score = _corr(lag)
        if score > best_score:
            best_score = score
            best_lag = lag
    if best_lag == 0 or best_score < VOICING_THRESHOLD:
        return 0.0
    # Prefer a shorter lag when it is nearly as strong (avoids octave jumps).
    for candidate in range(max(lag_min, best_lag - 6), best_lag - 1):
        score = _corr(candidate)
        if score >= best_score * 0.9:
            best_lag = candidate
            best_score = score
            break
    # Local refine around the coarse choice.
    refined = best_lag
    for lag in (best_lag - 1, best_lag + 1):
        if lag_min <= lag <= lag_max and _corr(lag) > best_score:
            best_score = _corr(lag)
            refined = lag
    f0 = low_rate / refined
    if f0 < F0_MIN_HZ or f0 > F0_MAX_HZ:
        return 0.0
    return float(f0)


def _pitch_track(
    mono: array.array,
    rate: int,
    energies: list[float],
    runs: list[tuple[int, int]],
    threshold_db: float,
    hop: int,
) -> list[tuple[int, float, float]]:
    """Return (run_index, time_sec, f0_hz) for voiced analysis windows."""
    if not runs:
        return []
    candidates: list[tuple[int, float, float]] = []
    stride_frames = max(1, int(round(F0_STRIDE_SEC / HOP_SEC)))
    for run_index, (run_start, run_end) in enumerate(runs):
        for frame_index in range(run_start, run_end, stride_frames):
            level = energies[frame_index]
            candidates.append((run_index, frame_index * HOP_SEC, level))
    if not candidates:
        return []
    if len(candidates) > F0_MAX_FRAMES:
        step = len(candidates) / F0_MAX_FRAMES
        candidates = [candidates[int(i * step)] for i in range(F0_MAX_FRAMES)]
    track: list[tuple[int, float, float]] = []
    for run_index, time_sec, level in candidates:
        frame_index = int(round(time_sec / HOP_SEC))
        center = int(round((frame_index + 0.5) * hop))
        f0 = _detect_f0(mono, rate, center, level, threshold_db)
        if f0 > 0.0:
            track.append((run_index, time_sec, f0))
    return track


def _count_syllable_peaks(
    energies: list[float],
    runs: list[tuple[int, int]],
    threshold_db: float,
) -> tuple[int, float]:
    """Count prominent energy peaks (rough syllable nuclei) and stress rate."""
    total = len(energies)
    if total == 0 or not runs:
        return 0, 0.0
    smooth: list[float] = []
    for index in range(total):
        lo = max(0, index - 1)
        hi = min(total, index + 2)
        window = energies[lo:hi]
        smooth.append(sum(window) / len(window))
    peaks: list[int] = []
    last_peak = -10_000
    for run_start, run_end in runs:
        for index in range(run_start + 1, run_end - 1):
            value = smooth[index]
            if value < threshold_db:
                continue
            if not (value >= smooth[index - 1] and value > smooth[index + 1]):
                continue
            lo = max(0, index - 10)
            hi = min(total, index + 11)
            local_min = min(smooth[lo:hi])
            if value - local_min < 2.0:
                continue
            if index - last_peak < 12:
                continue
            peaks.append(index)
            last_peak = index
    return len(peaks), float(len(peaks))


def analyze_prosody(audio_bytes: bytes) -> ProsodyReport | None:
    """Analyze WAV bytes and return measured prosody; None for non-WAV data."""
    decoded = _decode_pcm16_mono(audio_bytes)
    if decoded is None:
        return None
    mono, rate, frame_count = decoded
    duration_sec = frame_count / float(rate)
    energies, hop, _win = _frame_energies(mono, rate, frame_count)
    if not energies:
        return ProsodyReport(
            available=True,
            duration_sec=_round(duration_sec),
            speech_sec=0.0,
            voiced_ratio=0.0,
            speech_start_sec=0.0,
            speech_end_sec=0.0,
            peak_dbfs=-120.0,
            noise_floor_dbfs=-120.0,
            pause_count=0,
            pause_total_sec=0.0,
            pause_rate_per_min=0.0,
            max_pause_sec=0.0,
            mean_pause_sec=0.0,
            phrase_count=0,
            mean_phrase_sec=0.0,
            syllables=0,
            syllables_per_sec=0.0,
            estimated_words=0.0,
            articulation_wpm=0.0,
            speech_rate_wpm=0.0,
            pitched=False,
            f0_median_hz=0.0,
            pitch_range_st=0.0,
            pitch_std_st=0.0,
            pitch_p10_st=0.0,
            pitch_p90_st=0.0,
            declination_st=0.0,
            end_rise_ratio=0.0,
            energy_range_db=0.0,
            stress_contrast_db=0.0,
            stress_peaks_per_sec=0.0,
        )

    runs, peak_db, floor_db, threshold_db = _active_runs(energies)
    frame_sec = HOP_SEC
    speech_start_sec = runs[0][0] * frame_sec if runs else 0.0
    speech_end_sec = min(duration_sec, runs[-1][1] * frame_sec + FRAME_SEC) if runs else 0.0
    runs_sec = [
        (start * frame_sec, min(duration_sec, end * frame_sec + FRAME_SEC))
        for start, end in runs
    ]
    speech_sec = sum(max(0.0, end - start) for start, end in runs_sec)
    voiced_ratio = speech_sec / duration_sec if duration_sec > 0 else 0.0

    # Pauses: silent gaps between speech runs of at least MIN_PAUSE_SEC.
    pauses: list[float] = []
    for previous, current in zip(runs_sec, runs_sec[1:]):
        gap = current[0] - previous[1]
        if gap >= MIN_PAUSE_SEC:
            pauses.append(gap)
    pause_count = len(pauses)
    pause_total = sum(pauses)
    mean_pause = (pause_total / pause_count) if pause_count else 0.0
    max_pause = max(pauses) if pauses else 0.0
    phrase_count = (pause_count + 1) if speech_sec > 0 else 0
    mean_phrase_sec = (speech_sec / phrase_count) if phrase_count else 0.0
    span_min = max(speech_sec, 1e-6) / 60.0
    pause_rate = pause_count / span_min if speech_sec > 0 else 0.0

    # Active-frame energy statistics.
    active_db: list[float] = []
    for run_start, run_end in runs:
        active_db.extend(energies[run_start:run_end])
    ordered_active = sorted(active_db) if active_db else []
    if ordered_active:
        p10 = _percentile(ordered_active, 0.10)
        p50 = _percentile(ordered_active, 0.50)
        p90 = _percentile(ordered_active, 0.90)
        p95 = _percentile(ordered_active, 0.95)
        energy_range_db = max(0.0, p95 - p10)
        stress_contrast_db = max(0.0, p90 - p50)
    else:
        energy_range_db = 0.0
        stress_contrast_db = 0.0

    # Pitch track and contour statistics.
    track = _pitch_track(mono, rate, energies, runs, threshold_db, hop)
    pitched = len(track) >= MIN_VOICED_FOR_PITCH
    f0_median_hz = 0.0
    pitch_range_st = 0.0
    pitch_std_st = 0.0
    pitch_p10_st = 0.0
    pitch_p90_st = 0.0
    declination_st = 0.0
    end_rise_ratio = 0.0
    if pitched:
        f0_values = sorted(item[2] for item in track)
        f0_median_hz = _percentile(f0_values, 0.5)
        semitones = [12.0 * math.log2(max(f0, 1.0) / f0_median_hz) for f0 in f0_values]
        semitones.sort()
        pitch_p10_st = _percentile(semitones, 0.10)
        pitch_p90_st = _percentile(semitones, 0.90)
        pitch_range_st = max(0.0, pitch_p90_st - pitch_p10_st)
        mean_st = sum(semitones) / len(semitones)
        variance = sum((value - mean_st) ** 2 for value in semitones) / len(semitones)
        pitch_std_st = math.sqrt(max(0.0, variance))

        by_run: dict[int, list[float]] = {}
        for run_index, _time_sec, f0 in track:
            by_run.setdefault(run_index, []).append(
                12.0 * math.log2(max(f0, 1.0) / f0_median_hz)
            )
        deltas: list[float] = []
        rising = 0
        voiced_runs = 0
        for values in by_run.values():
            if len(values) < 2:
                continue
            voiced_runs += 1
            delta = values[-1] - (sum(values) / len(values))
            deltas.append(values[-1] - values[0])
            if delta >= 1.2:
                rising += 1
        if deltas:
            declination_st = sum(deltas) / len(deltas)
        if voiced_runs:
            end_rise_ratio = rising / voiced_runs

    syllables, _ = _count_syllable_peaks(energies, runs, threshold_db)
    syllables_per_sec = (syllables / speech_sec) if speech_sec > 0 else 0.0
    estimated_words = syllables / SYLLABLES_PER_WORD if syllables else 0.0
    articulation_wpm = (
        estimated_words / (speech_sec / 60.0) if speech_sec > 0 else 0.0
    )
    speech_rate_wpm = (
        estimated_words / (duration_sec / 60.0) if duration_sec > 0 else 0.0
    )
    stress_peaks_per_sec = (
        syllables / speech_sec if speech_sec > 0 else 0.0
    )

    return ProsodyReport(
        available=True,
        duration_sec=_round(duration_sec),
        speech_sec=_round(speech_sec),
        voiced_ratio=_round(voiced_ratio, 4),
        speech_start_sec=_round(speech_start_sec),
        speech_end_sec=_round(speech_end_sec),
        peak_dbfs=_round(peak_db, 1),
        noise_floor_dbfs=_round(floor_db, 1),
        pause_count=pause_count,
        pause_total_sec=_round(pause_total),
        pause_rate_per_min=_round(pause_rate, 2),
        max_pause_sec=_round(max_pause),
        mean_pause_sec=_round(mean_pause),
        phrase_count=phrase_count,
        mean_phrase_sec=_round(mean_phrase_sec),
        syllables=syllables,
        syllables_per_sec=_round(syllables_per_sec, 2),
        estimated_words=_round(estimated_words, 1),
        articulation_wpm=_round(articulation_wpm, 1),
        speech_rate_wpm=_round(speech_rate_wpm, 1),
        pitched=pitched,
        f0_median_hz=_round(f0_median_hz, 1),
        pitch_range_st=_round(pitch_range_st, 2),
        pitch_std_st=_round(pitch_std_st, 2),
        pitch_p10_st=_round(pitch_p10_st, 2),
        pitch_p90_st=_round(pitch_p90_st, 2),
        declination_st=_round(declination_st, 2),
        end_rise_ratio=_round(end_rise_ratio, 3),
        energy_range_db=_round(energy_range_db, 2),
        stress_contrast_db=_round(stress_contrast_db, 2),
        stress_peaks_per_sec=_round(stress_peaks_per_sec, 2),
    )


def count_reference_words(reference_text: str) -> int:
    """Rough English word count for the expected reading length."""
    tokens = [token for token in (reference_text or "").split() if any(ch.isalpha() or ch.isdigit() for ch in token)]
    return len(tokens)


def assess_evidence(
    prosody: ProsodyReport | None,
    reference_text: str,
    duration_sec: float,
    *,
    heard_words: int | None = None,
) -> EvidenceAssessment:
    """Classify what the take actually contains: ok / sparse / silent / unknown.

    The reference script only sets the *expected* length; the verdict comes from
    measured speech time and (when available) real ASR word count.
    """
    reference_words = max(1, count_reference_words(reference_text))
    expected_sec = max(1.2, reference_words / 2.2)  # ~132 wpm reference pacing
    duration = max(0.0, float(duration_sec or 0.0))

    if prosody is None:
        if heard_words is not None:
            if heard_words <= 0:
                return EvidenceAssessment("silent", PROMPT_SILENT, 0.0, 0.0, expected_sec, 0)
            if heard_words < max(2, int(round(reference_words * 0.25))):
                return EvidenceAssessment(
                    "sparse", PROMPT_SPARSE, 0.0, 0.0, expected_sec, heard_words
                )
            return EvidenceAssessment("ok", "", 0.0, 0.0, expected_sec, heard_words)
        if duration <= 0.0:
            return EvidenceAssessment(
                "silent", PROMPT_SILENT, 0.0, 0.0, expected_sec, heard_words
            )
        return EvidenceAssessment("unknown", "", 0.0, 0.0, expected_sec, heard_words)

    speech_sec = max(0.0, prosody.speech_sec)
    voiced_ratio = max(0.0, prosody.voiced_ratio)
    if speech_sec < SILENT_SPEECH_SEC:
        return EvidenceAssessment(
            "silent", PROMPT_SILENT, speech_sec, voiced_ratio, expected_sec, heard_words
        )
    sparse_limit = max(1.2, min(expected_sec * 0.35, 6.0))
    if speech_sec < max(SPARSE_MIN_SPEECH_SEC, sparse_limit) and voiced_ratio < 0.45:
        return EvidenceAssessment(
            "sparse", PROMPT_SPARSE, speech_sec, voiced_ratio, expected_sec, heard_words
        )
    if heard_words is not None and heard_words < max(2, int(round(reference_words * 0.2))):
        return EvidenceAssessment(
            "sparse", PROMPT_SPARSE, speech_sec, voiced_ratio, expected_sec, heard_words
        )
    return EvidenceAssessment("ok", "", speech_sec, voiced_ratio, expected_sec, heard_words)


__all__ = [
    "Activity",
    "EvidenceAssessment",
    "PROMPT_FACE",
    "PROMPT_RETRY",
    "PROMPT_SILENT",
    "PROMPT_SPARSE",
    "ProsodyReport",
    "analyze_prosody",
    "assess_evidence",
    "count_reference_words",
]
