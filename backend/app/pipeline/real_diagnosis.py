"""Local real diagnosis: Whisper transcription plus contract-safe OIS cards.

Whisper is imported lazily so the API still starts when it is not installed.
Every generated suggestion uses the contract 5.3 fallback template verbatim;
no banned-word list is duplicated here.
"""

from __future__ import annotations

import logging
import os
import re
import tempfile
from pathlib import Path
from typing import Any

from ..schemas import Transcript

log = logging.getLogger(__name__)

_FILLERS = {"um", "uh", "erm", "er", "ah", "hmm"}
_STOPWORDS = {
    "a", "an", "the", "and", "or", "but", "to", "of", "in", "on", "for",
    "with", "is", "are", "was", "were", "be", "i", "we", "you", "it",
    "this", "that", "we", "should", "think", "can", "will", "do", "not",
}


def _token(text: str) -> str:
    """Normalize one word for comparison."""
    return re.sub(r"[^a-z]", "", (text or "").lower())


def _keywords(text: str) -> set[str]:
    """Extract content keywords from a sentence."""
    return {word for word in (_token(w) for w in text.split()) if word and word not in _STOPWORDS}


def _template_suggestion(start: float, original: str, replacement: str, standard: str) -> str:
    """Contract 5.3 fallback template, filled with concrete values."""
    return (
        f"在 {start:.1f} 秒处，把 {original} 改写为 {replacement}，"
        f"并朗读 3 遍达到 {standard}。"
    )


def transcribe_with_whisper(
    audio_bytes: bytes,
    filename: str | None = None,
) -> tuple[str, list[dict[str, Any]], float]:
    """Transcribe audio locally with openai-whisper.

    Returns (full_text, words, duration_sec). Raises ImportError when Whisper
    is not installed so the caller can log it and fall back to the template.
    """
    try:
        import whisper
    except ImportError as exc:  # pragma: no cover - depends on local install
        raise ImportError(
            "openai-whisper is not installed. Run: pip install openai-whisper"
        ) from exc

    suffix = Path(filename or "audio-ref-0001.wav").suffix or ".wav"
    if suffix.lower() not in {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".webm"}:
        suffix = ".wav"

    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name

    try:
        model_name = os.getenv("SPEAKLOOP_WHISPER_MODEL", "tiny")
        model = whisper.load_model(model_name)
        result = model.transcribe(tmp_path, word_timestamps=True, fp16=False)
        audio = whisper.load_audio(tmp_path)
        duration_sec = float(len(audio)) / 16000.0

        words: list[dict[str, Any]] = []
        for segment in result.get("segments", []):
            segment_words = segment.get("words") or []
            if segment_words:
                for item in segment_words:
                    confidence = float(item.get("probability", 1.0))
                    words.append(
                        {
                            "text": str(item.get("word", "")).strip(),
                            "start": float(item.get("start", 0.0)),
                            "end": float(item.get("end", 0.0)),
                            "confidence": confidence,
                            "low_confidence": confidence < 0.6,
                        }
                    )
            else:
                confidence = float(segment.get("avg_logprob", 0.0))
                confidence = min(1.0, max(0.0, 1.0 + confidence))
                words.append(
                    {
                        "text": str(segment.get("text", "")).strip(),
                        "start": float(segment.get("start", 0.0)),
                        "end": float(segment.get("end", 0.0)),
                        "confidence": confidence,
                        "low_confidence": confidence < 0.6,
                    }
                )

        words = [w for w in words if w["text"]]
        words.sort(key=lambda w: w["start"])
        return str(result.get("text", "")).strip(), words, duration_sec
    finally:
        Path(tmp_path).unlink(missing_ok=True)


def build_diagnosis_items(
    transcript: Transcript,
    reference_text: str,
    duration_sec: float,
) -> list[dict[str, Any]]:
    """Build 1-2 contract-valid OIS cards from real transcript evidence."""
    words = transcript.words
    cards: list[dict[str, Any]] = []

    fillers = [w for w in words if _token(w.text) in _FILLERS]
    if fillers:
        word = fillers[0]
        start, end = float(word.start), float(word.end)
        cards.append(
            {
                "id": "diag-0001",
                "dimension": "fluency",
                "sub_skill": "skill-0002",
                "time_range": [start, max(start, end)],
                "observation": (
                    f"（模板生成）The filler word '{word.text}' occurs at {start:.1f}s "
                    "in the transcript."
                ),
                "impact": (
                    f"At {start:.1f}s the listener hears one extra sound before the next clause."
                ),
                "suggestion": _template_suggestion(
                    start,
                    f"'{word.text}'",
                    "a one-second pause",
                    "three recorded retries with no filler word",
                ),
                "evidence_ref": "audio-ref-0001",
                "severity": "low",
                "scaffold_level_required": "L4",
            }
        )

    missing = sorted(_keywords(reference_text) - _keywords(transcript.full_text))
    if missing and duration_sec > 0:
        cards.append(
            {
                "id": f"diag-{len(cards) + 1:04d}",
                "dimension": "content",
                "sub_skill": "skill-0004",
                "time_range": [0.0, float(duration_sec)],
                "observation": (
                    f"（模板生成）The reference keyword '{missing[0]}' is absent "
                    "from the transcript."
                ),
                "impact": (
                    f"Without '{missing[0]}' the listener cannot confirm that key point."
                ),
                "suggestion": _template_suggestion(
                    0.0,
                    f"the missing keyword '{missing[0]}'",
                    f"a sentence containing '{missing[0]}'",
                    "all reference keywords present in the retry",
                ),
                "evidence_ref": "audio-ref-0001",
                "severity": "medium",
                "scaffold_level_required": "L4",
            }
        )

    if not cards:
        snippet = " ".join(w.text for w in words[:8]) or transcript.full_text[:60] or "the opening sentence"
        cards.append(
            {
                "id": "diag-0001",
                "dimension": "content",
                "sub_skill": "skill-0004",
                "time_range": [0.0, max(0.0, float(duration_sec))],
                "observation": (
                    "（模板生成）No filler word or reference keyword gap was detected "
                    "in the transcript."
                ),
                "impact": "The listener can follow the key points without extra sounds.",
                "suggestion": _template_suggestion(
                    0.0,
                    snippet,
                    "the same key points in three short sentences",
                    "each sentence within twelve words",
                ),
                "evidence_ref": "audio-ref-0001",
                "severity": "low",
                "scaffold_level_required": "L4",
            }
        )

    if len(cards) > 2:
        cards = cards[:2]
    log.info("Generated %d local diagnosis cards", len(cards))
    return cards
