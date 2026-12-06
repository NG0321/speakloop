"""Audio feature extraction for SpeakLoop.

This module consumes the audio file from POST /diagnose and produces the
internal features used by the diagnosis pipeline. It never persists real
audio: optional Whisper input is written to a temporary file and removed
immediately after transcription.

Word values use ``schemas.Word`` so downstream modules receive contract-
compatible units without re-defining fields.
"""
from __future__ import annotations

import asyncio
import inspect
import io
import logging
import math
import os
import re
import tempfile
import threading
import wave
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from ..schemas import Word

logger = logging.getLogger(__name__)

MAX_AUDIO_SECONDS = 120.0
MIN_AUDIO_SECONDS = 0.5
MAX_AUDIO_BYTES = 50 * 1024 * 1024
LOW_CONFIDENCE_THRESHOLD = 0.6
LONG_PAUSE_SECONDS = 1.2
DEFAULT_LANGUAGE = "en"

# Single tokens that are fillers without extra context.
_SINGLE_WORD_FILLERS = frozenset(
    {"um", "umm", "uh", "uhh", "uhm", "er", "erm", "ah", "ahh", "hmm"}
)
# Two-token fillers are merged into one event so time_range covers both words.
_MULTI_WORD_FILLERS = frozenset({("you", "know"), ("i", "mean")})

_SUFFIX_BY_CONTENT_TYPE = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/vnd.wave": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/m4a": ".m4a",
    "audio/flac": ".flac",
    "audio/x-flac": ".flac",
}

_CONTENT_TYPE_BY_SUFFIX = {
    ".wav": "audio/wav",
    ".wave": "audio/wav",
    ".mp3": "audio/mpeg",
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".flac": "audio/flac",
}

_ASR_DISABLED_VALUES = frozenset(
    {"0", "false", "off", "no", "disable", "disabled"}
)

_whisper_model: Any | None = None
_whisper_import_failed = False
_whisper_lock = threading.Lock()
_transcribe_lock = threading.Lock()


class UploadLike(Protocol):
    """Minimal UploadFile shape used by the extractor."""

    content_type: str | None
    filename: str | None

    async def read(self, size: int = -1) -> bytes:
        ...


class AudioFeatureError(Exception):
    """Base error carrying the unified API error body."""

    code = "PIPELINE_FAILURE"
    http_status = 500

    def __init__(
        self, message: str, *, detail: Mapping[str, Any] | None = None
    ) -> None:
        super().__init__(message)
        self.message = message
        self.detail = dict(detail) if detail else None

    def error_body(self) -> dict[str, Any]:
        """Return the api.md error envelope."""
        return {"code": self.code, "message": self.message, "detail": self.detail}


class UnsupportedAudioTypeError(AudioFeatureError):
    code = "UNSUPPORTED_AUDIO_TYPE"
    http_status = 415


class AudioTooLongError(AudioFeatureError):
    code = "AUDIO_TOO_LONG"
    http_status = 413


class EmptyAudioError(AudioFeatureError):
    code = "EMPTY_REFERENCE_TEXT"
    http_status = 400


class EmptyReferenceTextError(AudioFeatureError):
    code = "EMPTY_REFERENCE_TEXT"
    http_status = 400


class AudioReadError(AudioFeatureError):
    code = "INVALID_REQUEST"
    http_status = 400


class _WhisperUnavailable(RuntimeError):
    """Internal signal that the optional ASR component cannot run."""


@dataclass(frozen=True, slots=True)
class FillerEvent:
    text: str
    start: float
    end: float
    confidence: float
    low_confidence: bool
    evidence_ref: str


@dataclass(frozen=True, slots=True)
class PauseEvent:
    start: float
    end: float
    duration_sec: float


@dataclass(frozen=True, slots=True)
class AudioFeatureSet:
    """Internal features consumed by the diagnosis pipeline."""

    duration_sec: float
    word_count: int
    wpm: float
    words: list[Word]
    full_text: str
    fillers: list[FillerEvent]
    pauses: list[PauseEvent]
    asr_available: bool
    fallback_used: bool


@dataclass(frozen=True, slots=True)
class _Transcription:
    full_text: str
    words: list[Word]
    duration_hint: float | None
    word_timings_estimated: bool


def _normalise_content_type(value: str | None) -> str:
    return (value or "").split(";", 1)[0].strip().lower()


def _resolve_audio_suffix(content_type: str | None, filename: str | None) -> str:
    normalized = _normalise_content_type(content_type)
    suffix = _SUFFIX_BY_CONTENT_TYPE.get(normalized)
    if suffix is not None:
        return suffix
    file_suffix = Path(filename or "").suffix.lower()
    if file_suffix in _CONTENT_TYPE_BY_SUFFIX:
        return file_suffix
    raise UnsupportedAudioTypeError(
        "Unsupported audio type; upload WAV, MP3, WebM, OGG, M4A or FLAC.",
        detail={"content_type": normalized or None},
    )


def _safe_float(value: Any, default: float | None = 0.0) -> float | None:
    if value is None:
        return default
    try:
        result = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(result):
        return default
    return result


def _clamp(value: float, minimum: float, maximum: float) -> float:
    return min(maximum, max(minimum, value))


def _validate_duration(duration_sec: float) -> None:
    if not math.isfinite(duration_sec) or duration_sec < MIN_AUDIO_SECONDS:
        raise EmptyAudioError(
            "Audio duration is too short; upload audio of at least 0.5 seconds.",
            detail={"duration_sec": round(max(0.0, duration_sec), 3)},
        )
    if duration_sec > MAX_AUDIO_SECONDS:
        raise AudioTooLongError(
            "Audio duration exceeds the 120 second limit.",
            detail={
                "duration_sec": round(duration_sec, 3),
                "max_seconds": MAX_AUDIO_SECONDS,
            },
        )


def _make_word(text: str, start: float, end: float, confidence: float) -> Word:
    safe_start = max(0.0, float(start))
    safe_end = max(safe_start, float(end))
    safe_confidence = _clamp(float(confidence), 0.0, 1.0)
    rounded_confidence = round(safe_confidence, 4)
    return Word(
        text=text,
        start=round(safe_start, 3),
        end=round(safe_end, 3),
        confidence=rounded_confidence,
        low_confidence=rounded_confidence < LOW_CONFIDENCE_THRESHOLD,
    )


def _normalise_token(text: str) -> str:
    return re.sub(r"[^a-z0-9']+", "", text.lower())


def _is_meaningful_word(text: str) -> bool:
    """Drop Whisper non-speech markers such as [Music] or (silence)."""
    stripped = text.strip()
    if not stripped:
        return False
    if stripped.startswith("[") and stripped.endswith("]"):
        return False
    if stripped.startswith("(") and stripped.endswith(")"):
        return False
    return any(character.isalnum() for character in stripped)


def _reference_word_count(text: str) -> int:
    return sum(1 for token in text.split() if _is_meaningful_word(token))


def _compute_wpm(word_count: int, duration_sec: float) -> float:
    if word_count <= 0 or duration_sec <= 0:
        return 0.0
    return round(word_count / duration_sec * 60.0, 1)


def _ordered_words(words: Iterable[Word]) -> list[Word]:
    return sorted(words, key=lambda word: (word.start, word.end))


def _find_fillers(words: Sequence[Word]) -> list[FillerEvent]:
    events: list[FillerEvent] = []
    index = 0
    while index < len(words):
        first = words[index]
        first_token = _normalise_token(first.text)
        if index + 1 < len(words):
            second = words[index + 1]
            second_token = _normalise_token(second.text)
            if (first_token, second_token) in _MULTI_WORD_FILLERS:
                events.append(
                    FillerEvent(
                        text=f"{first_token} {second_token}",
                        start=first.start,
                        end=second.end,
                        confidence=min(first.confidence, second.confidence),
                        low_confidence=(
                            first.low_confidence or second.low_confidence
                        ),
                        evidence_ref=f"audio-ref-{len(events) + 1:04d}",
                    )
                )
                index += 2
                continue
        if first_token in _SINGLE_WORD_FILLERS:
            events.append(
                FillerEvent(
                    text=first_token,
                    start=first.start,
                    end=first.end,
                    confidence=first.confidence,
                    low_confidence=first.low_confidence,
                    evidence_ref=f"audio-ref-{len(events) + 1:04d}",
                )
            )
        index += 1
    return events


def _find_pauses(words: Sequence[Word], duration_sec: float) -> list[PauseEvent]:
    if not words:
        return []
    ordered = sorted(words, key=lambda word: (word.start, word.end))
    pauses: list[PauseEvent] = []

    first = ordered[0]
    if first.start > LONG_PAUSE_SECONDS:
        pauses.append(
            PauseEvent(
                start=0.0,
                end=round(first.start, 3),
                duration_sec=round(first.start, 3),
            )
        )

    for previous, current in zip(ordered, ordered[1:]):
        gap = current.start - previous.end
        if gap > LONG_PAUSE_SECONDS:
            pauses.append(
                PauseEvent(
                    start=round(previous.end, 3),
                    end=round(current.start, 3),
                    duration_sec=round(gap, 3),
                )
            )

    last = ordered[-1]
    if duration_sec > 0:
        trailing = duration_sec - last.end
        if trailing > LONG_PAUSE_SECONDS:
            pauses.append(
                PauseEvent(
                    start=round(last.end, 3),
                    end=round(duration_sec, 3),
                    duration_sec=round(trailing, 3),
                )
            )
    return pauses


def _asr_enabled() -> bool:
    value = os.getenv("SPEAKLOOP_ASR", "on").strip().lower()
    return value not in _ASR_DISABLED_VALUES


def _load_whisper_model() -> Any:
    global _whisper_model, _whisper_import_failed

    if _whisper_model is not None:
        return _whisper_model

    with _whisper_lock:
        if _whisper_model is not None:
            return _whisper_model
        if _whisper_import_failed:
            raise _WhisperUnavailable(
                "Whisper is not available in this process."
            )
        try:
            import whisper  # type: ignore[import-not-found]
        except Exception as exc:  # ImportError and broken optional installs.
            _whisper_import_failed = True
            raise _WhisperUnavailable("Whisper is not installed.") from exc

        model_name = os.getenv("SPEAKLOOP_WHISPER_MODEL", "base").strip() or "base"
        try:
            _whisper_model = whisper.load_model(model_name)
        except Exception as exc:
            _whisper_import_failed = True
            raise _WhisperUnavailable(
                f"Whisper model '{model_name}' could not be loaded."
            ) from exc
        return _whisper_model


def _segment_confidence(segment: Mapping[str, Any]) -> float:
    avg_logprob = _safe_float(segment.get("avg_logprob"), None)
    if avg_logprob is None:
        return 1.0
    # avg_logprob is normally <= 0; clamp it so a malformed result cannot overflow.
    return _clamp(math.exp(min(0.0, avg_logprob)), 0.0, 1.0)


def _words_from_segments(
    segments: Sequence[Mapping[str, Any]],
) -> tuple[list[Word], float | None, bool]:
    words: list[Word] = []
    duration_hint = 0.0
    saw_segment = False
    estimated = False

    for segment in segments:
        if not isinstance(segment, Mapping):
            continue
        saw_segment = True

        raw_start = _safe_float(segment.get("start"), 0.0)
        segment_start = max(0.0, raw_start if raw_start is not None else 0.0)
        raw_end = _safe_float(segment.get("end"), segment_start)
        segment_end = max(
            segment_start, raw_end if raw_end is not None else segment_start
        )
        duration_hint = max(duration_hint, segment_end)

        before = len(words)
        segment_words = segment.get("words") or []
        if isinstance(segment_words, Sequence) and not isinstance(
            segment_words, (str, bytes)
        ):
            for item in segment_words:
                if not isinstance(item, Mapping):
                    continue
                text = str(item.get("word", "")).strip()
                if not _is_meaningful_word(text):
                    continue
                word_start = _safe_float(item.get("start"), segment_start)
                word_end = _safe_float(item.get("end"), word_start)
                confidence = _safe_float(
                    item.get("probability"), _segment_confidence(segment)
                )
                if (
                    word_start is None
                    or word_end is None
                    or confidence is None
                ):
                    continue
                words.append(_make_word(text, word_start, word_end, confidence))

        # Some Whisper builds return segment text without word timestamps.
        # Distribute the segment span evenly so filler ranges remain usable.
        if len(words) == before:
            text = str(segment.get("text", "")).strip()
            tokens = [
                token for token in text.split() if _is_meaningful_word(token)
            ]
            if tokens:
                estimated = True
                confidence = _segment_confidence(segment)
                span = max(0.0, segment_end - segment_start)
                step = span / len(tokens)
                for index, token in enumerate(tokens):
                    token_start = segment_start + step * index
                    token_end = (
                        segment_end
                        if index == len(tokens) - 1
                        else segment_start + step * (index + 1)
                    )
                    words.append(
                        _make_word(token, token_start, token_end, confidence)
                    )

    return words, (duration_hint if saw_segment else None), estimated


def _transcribe_with_whisper(audio_bytes: bytes, suffix: str) -> _Transcription:
    model = _load_whisper_model()
    temp_path: str | None = None
    result: Any | None = None
    try:
        with tempfile.NamedTemporaryFile(
            prefix="speakloop-", suffix=suffix, delete=False
        ) as handle:
            handle.write(audio_bytes)
            temp_path = handle.name
        try:
            with _transcribe_lock:
                result = model.transcribe(
                    temp_path,
                    language=DEFAULT_LANGUAGE,
                    word_timestamps=True,
                    fp16=False,
                    verbose=False,
                    condition_on_previous_text=False,
                )
        except Exception as exc:
            raise _WhisperUnavailable("Whisper transcription failed.") from exc
    finally:
        if temp_path is not None:
            try:
                os.unlink(temp_path)
            except OSError:
                logger.debug(
                    "Temporary ASR file could not be removed.", exc_info=True
                )

    if not isinstance(result, Mapping):
        raise _WhisperUnavailable("Whisper returned an unexpected result.")

    full_text = str(result.get("text", "")).strip()
    segments = result.get("segments") or []
    if not isinstance(segments, Sequence) or isinstance(segments, (str, bytes)):
        segments = []
    words, duration_hint, estimated = _words_from_segments(segments)
    return _Transcription(
        full_text=full_text,
        words=words,
        duration_hint=duration_hint,
        word_timings_estimated=estimated,
    )


def _wav_duration_sec(audio_bytes: bytes) -> float | None:
    if (
        len(audio_bytes) < 12
        or audio_bytes[:4] != b"RIFF"
        or audio_bytes[8:12] != b"WAVE"
    ):
        return None
    try:
        with wave.open(io.BytesIO(audio_bytes), "rb") as wav_file:
            frame_rate = wav_file.getframerate()
            frame_count = wav_file.getnframes()
    except (wave.Error, EOFError, OSError):
        return None
    if frame_rate <= 0:
        return None
    return frame_count / float(frame_rate)


async def _read_upload(upload: UploadLike) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        try:
            result = upload.read(1024 * 1024)
            chunk = await result if inspect.isawaitable(result) else result
        except AudioFeatureError:
            raise
        except Exception as exc:
            raise AudioReadError("Failed to read the uploaded audio.") from exc

        if not chunk:
            break
        if isinstance(chunk, memoryview):
            chunk = chunk.tobytes()
        if not isinstance(chunk, (bytes, bytearray)):
            raise AudioReadError(
                "Uploaded audio stream returned non-binary data."
            )
        chunk_bytes = bytes(chunk)
        total += len(chunk_bytes)
        if total > MAX_AUDIO_BYTES:
            raise AudioTooLongError(
                "Audio upload exceeds the maximum allowed size.",
                detail={"max_bytes": MAX_AUDIO_BYTES},
            )
        chunks.append(chunk_bytes)
    return b"".join(chunks)


async def _rewind_upload(upload: UploadLike) -> None:
    """Reset an UploadFile when the HTTP layer already consumed part of it."""
    seek = getattr(upload, "seek", None)
    if seek is None:
        return
    try:
        result = seek(0)
        if inspect.isawaitable(result):
            await result
    except Exception:
        logger.debug("Upload stream could not be rewound.", exc_info=True)


def extract_audio_features_from_bytes(
    audio_bytes: bytes,
    *,
    content_type: str | None,
    filename: str | None = None,
    reference_text: str,
) -> AudioFeatureSet:
    """Extract features from raw bytes without a FastAPI upload object.

    This entry point keeps unit tests and offline checks independent from the
    HTTP layer. ``reference_text`` is required by the POST /diagnose contract.
    """
    clean_reference = (reference_text or "").strip()
    if not clean_reference:
        raise EmptyReferenceTextError(
            "reference_text must not be empty or whitespace."
        )
    if not audio_bytes:
        raise EmptyAudioError(
            "Audio upload is empty; duration_sec is 0.0.",
            detail={"duration_sec": 0.0},
        )

    wav_duration = _wav_duration_sec(audio_bytes)
    # Sniffing RIFF/WAVE first lets valid WAV bytes work without a filename.
    suffix = ".wav" if wav_duration is not None else _resolve_audio_suffix(
        content_type, filename
    )
    if wav_duration is not None:
        _validate_duration(wav_duration)

    asr_available = False
    word_timings_estimated = False
    full_text = ""
    words: list[Word] = []
    duration_sec: float | None = wav_duration

    if _asr_enabled():
        try:
            transcription = _transcribe_with_whisper(audio_bytes, suffix)
        except Exception as exc:  # Optional ASR must not break the request.
            logger.info(
                "ASR unavailable; using reference-text fallback: %s", exc
            )
        else:
            asr_available = True
            full_text = transcription.full_text
            words = transcription.words
            word_timings_estimated = transcription.word_timings_estimated
            if duration_sec is None and transcription.duration_hint is not None:
                duration_sec = transcription.duration_hint
                _validate_duration(duration_sec)

    words = _ordered_words(words)
    if duration_sec is None and words:
        duration_sec = max(word.end for word in words)
        _validate_duration(duration_sec)
    if duration_sec is None:
        duration_sec = 0.0

    if asr_available:
        if not full_text and words:
            full_text = " ".join(word.text for word in words).strip()
        if not full_text:
            full_text = clean_reference
        word_count = len(words) if words else _reference_word_count(full_text)
    else:
        # ASR is optional; reference text keeps WPM available as a manual metric.
        full_text = clean_reference
        word_count = _reference_word_count(clean_reference)

    fallback_used = (not asr_available) or word_timings_estimated or not words
    fillers = _find_fillers(words)
    pauses = _find_pauses(words, duration_sec)

    return AudioFeatureSet(
        duration_sec=round(max(0.0, duration_sec), 3),
        word_count=word_count,
        wpm=_compute_wpm(word_count, duration_sec),
        words=words,
        full_text=full_text,
        fillers=fillers,
        pauses=pauses,
        asr_available=asr_available,
        fallback_used=fallback_used,
    )


async def extract_audio_features(
    file: UploadLike, reference_text: str
) -> AudioFeatureSet:
    """Read an upload and extract duration, WPM, words, fillers and pauses."""
    if not (reference_text or "").strip():
        raise EmptyReferenceTextError(
            "reference_text must not be empty or whitespace."
        )
    await _rewind_upload(file)
    audio_bytes = await _read_upload(file)
    return await asyncio.to_thread(
        extract_audio_features_from_bytes,
        audio_bytes,
        content_type=getattr(file, "content_type", None),
        filename=getattr(file, "filename", None),
        reference_text=reference_text,
    )


__all__ = [
    "AudioFeatureError",
    "AudioFeatureSet",
    "AudioReadError",
    "AudioTooLongError",
    "EmptyAudioError",
    "EmptyReferenceTextError",
    "FillerEvent",
    "PauseEvent",
    "UnsupportedAudioTypeError",
    "extract_audio_features",
    "extract_audio_features_from_bytes",
]
