"""Rule-based content diagnosis for a transcript.

The function is deterministic and reuses word timestamps supplied by the
audio pipeline. It only emits contract-compatible content DiagnosisItems.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Sequence

from ..schemas import DiagnosisItem, Transcript
from .ois_generator import build_rule_ois_item

_SENTENCE_RE = re.compile(r"[^.!?\n]+(?:[.!?]+|$)")
_TOKEN_RE = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)?|\d+(?:\.\d+)?%?")
_DATA_RE = re.compile(r"\b\d+(?:\.\d+)?%?\b")

_WEAK_OPENINGS = (
    "today i will",
    "today i want to",
    "today i'm going to",
    "i want to talk about",
    "i am going to talk about",
    "my topic is",
    "in this speech",
    "this speech is about",
)
_GREETING_STARTS = (
    "good morning",
    "good afternoon",
    "good evening",
    "hello",
    "hi everyone",
)
_STORY_MARKERS = (
    "imagine",
    "last year",
    "last week",
    "when i was",
    "i remember",
    "one day",
    "yesterday",
)
_QUESTION_STARTS = (
    "what",
    "why",
    "how",
    "when",
    "where",
    "who",
    "which",
    "can",
    "could",
    "should",
    "would",
    "do",
    "does",
    "did",
    "is",
    "are",
)
_SIGNAL_PATTERNS = (
    ("first", re.compile(r"^\s*first(?:ly)?\b")),
    ("second", re.compile(r"^\s*second(?:ly)?\b")),
    ("third", re.compile(r"^\s*third(?:ly)?\b")),
    ("next", re.compile(r"^\s*next\b")),
    ("then", re.compile(r"^\s*then\b")),
    ("finally", re.compile(r"^\s*finally\b")),
    ("however", re.compile(r"\bhowever\b")),
    ("therefore", re.compile(r"\btherefore\b")),
    ("for example", re.compile(r"\bfor example\b")),
    ("in conclusion", re.compile(r"\bin conclusion\b")),
)
_CLAIM_RE = re.compile(
    r"\b(?:should|must|need to|needs to|is important|are important|"
    r"helps?|improves?|can|will|effective|the key is)\b"
)
_SUPPORT_RE = re.compile(
    r"\b(?:for example|for instance|such as|because|research|study|"
    r"according to|data|evidence|shows that|found that|in my experience)\b"
    r"|\b\d+(?:\.\d+)?%?\b"
)
_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "because",
        "but",
        "by",
        "can",
        "do",
        "for",
        "from",
        "has",
        "have",
        "i",
        "in",
        "is",
        "it",
        "my",
        "of",
        "on",
        "or",
        "our",
        "so",
        "that",
        "the",
        "their",
        "this",
        "to",
        "we",
        "will",
        "with",
        "you",
        "your",
    }
)


@dataclass(frozen=True, slots=True)
class SentenceSpan:
    """One sentence aligned to the nearest word-timestamp span."""

    index: int
    text: str
    tokens: tuple[str, ...]
    start: float
    end: float
    first_word: int
    last_word: int


def _normalise_token(text: str) -> str:
    return re.sub(r"[^a-z0-9']+", "", text.lower())


def _tokens(text: str) -> tuple[str, ...]:
    return tuple(
        token.lower() for token in _TOKEN_RE.findall(text) if token.strip()
    )


def _split_sentences(text: str) -> list[str]:
    sentences = []
    for match in _SENTENCE_RE.finditer(text):
        sentence = match.group(0).strip()
        if sentence:
            sentences.append(sentence)
    return sentences


def _quote(text: str, limit: int = 80) -> str:
    compact = re.sub(r"\s+", " ", text).strip()
    if len(compact) <= limit:
        return compact
    return f"{compact[: limit - 1].rstrip()}…"


def _word_indices_for_sentence(
    token_count: int,
    cursor: int,
    total_words: int,
    remaining_sentences: int,
) -> tuple[int, int]:
    if total_words <= 0:
        return 0, 0
    if cursor >= total_words:
        return total_words - 1, total_words - 1
    remaining_words = total_words - cursor
    remaining_to_take = max(
        1, min(token_count or 1, remaining_words - remaining_sentences + 1)
    )
    first = cursor
    last = min(total_words - 1, first + remaining_to_take - 1)
    return first, last


def _sentence_spans(transcript: Transcript) -> list[SentenceSpan]:
    sentences = _split_sentences(transcript.full_text)
    if not sentences or not transcript.words:
        return []

    words = transcript.words
    token_counts = [len(_tokens(sentence)) for sentence in sentences]
    total_tokens = sum(token_counts)
    if total_tokens != len(words):
        token_counts = [
            max(1, round(len(words) * count / max(1, total_tokens)))
            for count in token_counts
        ]

    spans: list[SentenceSpan] = []
    cursor = 0
    for index, (sentence, token_count) in enumerate(
        zip(sentences, token_counts)
    ):
        first, last = _word_indices_for_sentence(
            token_count,
            cursor,
            len(words),
            len(sentences) - index - 1,
        )
        spans.append(
            SentenceSpan(
                index=index,
                text=sentence,
                tokens=_tokens(sentence),
                start=round(float(words[first].start), 3),
                end=round(float(words[last].end), 3),
                first_word=first,
                last_word=last,
            )
        )
        cursor = last + 1
    return spans


def _opening_sentence(spans: Sequence[SentenceSpan]) -> SentenceSpan | None:
    for span in spans:
        normalized = span.text.lower().lstrip(" ,.!?")
        if any(normalized.startswith(greeting) for greeting in _GREETING_STARTS):
            continue
        return span
    return spans[0] if spans else None


def _has_recognisable_hook(sentence: str) -> bool:
    normalized = re.sub(r"\s+", " ", sentence.lower()).strip()
    first_word = normalized.split()[0] if normalized.split() else ""
    return bool(
        "?" in sentence
        or first_word in _QUESTION_STARTS
        or _DATA_RE.search(sentence)
        or any(marker in normalized for marker in _STORY_MARKERS)
    )


def _hook_item(span: SentenceSpan) -> DiagnosisItem | None:
    normalized = re.sub(r"\s+", " ", span.text.lower()).strip()
    is_weak = any(marker in normalized for marker in _WEAK_OPENINGS)
    if _has_recognisable_hook(span.text) and not is_weak:
        return None

    quoted = _quote(span.text)
    return build_rule_ois_item(
        diagnosis_id="pending",
        dimension="content",
        sub_skill="C1",
        time_range=[span.start, span.end],
        observation=(
            f"{span.start:.2f}—{span.end:.2f} 秒的开头为“{quoted}”，"
            "未检测到问句、数字事实或故事场景。"
        ),
        impact=(
            "听众进入主题前没有可抓住的信息，需要继续听下一句，"
            "才知道演讲要解决什么问题。"
        ),
        suggestion=(
            "把开场改写为 1 个问题或 1 个具体数字事实，在 10 秒内说完；"
            "连续录 3 遍，每遍保留同一个钩子。"
        ),
        evidence_ref="pending",
        severity="medium",
        scaffold_level_required="L2",
        fallback_original_text=quoted,
        fallback_replacement_text="1 个问题或 1 个具体数字事实",
        fallback_pass_criterion="每遍 10 秒内说完且只保留 1 个钩子",
    )


def _structure_item(spans: Sequence[SentenceSpan]) -> DiagnosisItem | None:
    if len(spans) < 3:
        return None

    hits: list[tuple[str, int]] = []
    for span in spans:
        normalized = span.text.lower()
        for label, pattern in _SIGNAL_PATTERNS:
            if pattern.search(normalized):
                hits.append((label, span.index + 1))
    if len(hits) >= 2:
        return None

    second = spans[1]
    last = spans[-1]
    return build_rule_ois_item(
        diagnosis_id="pending",
        dimension="content",
        sub_skill="C2",
        time_range=[second.start, last.end],
        observation=(
            f"全文共 {len(spans)} 句，检测到 {len(hits)} 个结构信号词；"
            f"第 2 句从 {second.start:.2f} 秒开始，末句在 {last.end:.2f} 秒结束。"
        ),
        impact=(
            "听众需要自行判断各段关系，多个要点容易连成一段，"
            "不容易听出先后和结论。"
        ),
        suggestion=(
            "在第 2 句开头加入 first，在最后一段开头加入 finally；"
            "用 60 秒录 2 遍，每遍保留这两个信号词。"
        ),
        evidence_ref="pending",
        severity="medium",
        scaffold_level_required="L2",
        fallback_original_text=second.text,
        fallback_replacement_text="first 引导第 2 句，finally 引导末句",
        fallback_pass_criterion="每遍都有 first 和 finally 两个信号词",
    )


def _support_nearby(spans: Sequence[SentenceSpan], index: int) -> bool:
    start = max(0, index - 1)
    end = min(len(spans), index + 2)
    return any(_SUPPORT_RE.search(span.text.lower()) for span in spans[start:end])


def _claim_items(spans: Sequence[SentenceSpan]) -> list[DiagnosisItem]:
    items: list[DiagnosisItem] = []
    for index, span in enumerate(spans[1:], start=1):
        if not _CLAIM_RE.search(span.text.lower()):
            continue
        if _support_nearby(spans, index):
            continue
        quoted = _quote(span.text)
        items.append(
            build_rule_ois_item(
                diagnosis_id="pending",
                dimension="content",
                sub_skill="C3",
                time_range=[span.start, span.end],
                observation=(
                    f"第 {index + 1} 句在 {span.start:.2f}—{span.end:.2f} 秒"
                    f"提出“{quoted}”，相邻句没有例子、数字或原因信号。"
                ),
                impact=(
                    "听众听到结论后拿不到依据，无法判断这个主张为什么成立。"
                ),
                suggestion=(
                    "在该句后补 1 个真实例子，以 for example 开头，"
                    "并用 45 秒录 2 遍；每遍让例子紧跟主张。"
                ),
                evidence_ref="pending",
                severity="medium",
                scaffold_level_required="L3",
                fallback_original_text=quoted,
                fallback_replacement_text="主张后紧跟 1 个 for example 真实例子",
                fallback_pass_criterion="每遍例子都紧跟主张且包含 1 个具体场景",
            )
        )
        if len(items) == 2:
            break
    return items


def _candidate_phrases(
    spans: Sequence[SentenceSpan],
) -> list[tuple[str, list[tuple[int, int, int]]]]:
    candidates: list[tuple[str, list[tuple[int, int, int]]]] = []
    for size in (3, 2):
        occurrences: dict[str, list[tuple[int, int, int]]] = {}
        for span in spans:
            for offset in range(0, len(span.tokens) - size + 1):
                phrase_tokens = span.tokens[offset : offset + size]
                if not any(token not in _STOPWORDS for token in phrase_tokens):
                    continue
                phrase = " ".join(phrase_tokens)
                occurrences.setdefault(phrase, []).append(
                    (
                        span.first_word + offset,
                        span.index,
                        span.first_word + offset + size - 1,
                    )
                )
        for phrase, positions in occurrences.items():
            if len(positions) >= 2:
                candidates.append((phrase, positions))
    return candidates


def _redundancy_item(
    transcript: Transcript, spans: Sequence[SentenceSpan]
) -> DiagnosisItem | None:
    candidates = _candidate_phrases(spans)
    if not candidates:
        return None

    phrase, positions = max(
        candidates,
        key=lambda item: (len(item[0].split()), len(item[1])),
    )
    starts = [transcript.words[first].start for first, _, _ in positions]
    ends = [transcript.words[last].end for _, _, last in positions]
    first_start = round(float(starts[0]), 3)
    last_end = round(float(ends[-1]), 3)
    sentence_labels = [str(sentence_index + 1) for _, sentence_index, _ in positions]
    occurrence_times = "、".join(f"{start:.2f}" for start in starts)

    return build_rule_ois_item(
        diagnosis_id="pending",
        dimension="content",
        sub_skill="C4",
        time_range=[first_start, last_end],
        observation=(
            f"短语“{phrase}”在 {occurrence_times} 秒重复 {len(positions)} 次，"
            f"涉及第 {'、'.join(sentence_labels)} 句。"
        ),
        impact=(
            "相同信息占用了多个句位，后续要点进入更晚，"
            "听众接收新信息的节奏变慢。"
        ),
        suggestion=(
            f"保留第一次出现的“{phrase}”，把后面的重复处改成 1 个新例子；"
            "用 45 秒录 2 遍，每遍只保留 1 次该短语。"
        ),
        evidence_ref="pending",
        severity="low",
        scaffold_level_required="L2",
        fallback_original_text=phrase,
        fallback_replacement_text="1 个新例子",
        fallback_pass_criterion="每遍只保留 1 次该短语",
    )


def _assign_contract_ids(items: Sequence[DiagnosisItem]) -> list[DiagnosisItem]:
    assigned: list[DiagnosisItem] = []
    for index, item in enumerate(items, start=1):
        data = item.model_dump()
        data["id"] = f"diag-{index:04d}"
        data["evidence_ref"] = f"audio-ref-{index:04d}"
        assigned.append(DiagnosisItem.model_validate(data))
    return assigned


def diagnose_content(transcript: Transcript) -> list[DiagnosisItem]:
    """Return deterministic content issues located by word timestamps."""
    if not transcript.full_text.strip() or not transcript.words:
        return []

    spans = _sentence_spans(transcript)
    if not spans:
        return []

    items: list[DiagnosisItem] = []
    opening = _opening_sentence(spans)
    if opening is not None:
        hook = _hook_item(opening)
        if hook is not None:
            items.append(hook)

    structure = _structure_item(spans)
    if structure is not None:
        items.append(structure)

    items.extend(_claim_items(spans))
    redundancy = _redundancy_item(transcript, spans)
    if redundancy is not None:
        items.append(redundancy)

    ordered = sorted(
        items,
        key=lambda item: (
            item.time_range[0],
            item.time_range[1],
            item.sub_skill,
        ),
    )
    return _assign_contract_ids(ordered)


# ASR degradation marker appended to content/standard-sample observations when
# no real transcription is available. Exported so the HTTP layer shares one text.
ASR_DEGRADED_MARKER = "（降级模式：未启用语音转写，未核验实际朗读内容）"
_CONTENT_COVERAGE_LIMIT = 0.6


def is_content_verified(
    full_text: str,
    reference_text: str,
    words: Sequence,
    *,
    asr_available: bool,
    fallback_used: bool,
) -> bool:
    """True only when a real transcript exists and is not the reference echo."""
    # A real transcript is certified by the ASR flags and word timestamps.
    # A learner who reads the reference verbatim can yield full_text == reference
    # with genuine ASR, so text equality alone must not be treated as fallback.
    if not asr_available or fallback_used or not words:
        return False
    return bool((full_text or "").strip())


def annotate_asr_degraded(item: DiagnosisItem) -> DiagnosisItem:
    """Append the ASR marker to one observation; the OIS stays complete."""
    if ASR_DEGRADED_MARKER in item.observation:
        return item
    return item.model_copy(
        update={"observation": item.observation.rstrip() + ASR_DEGRADED_MARKER}
    )


def annotate_items_asr_degraded(
    items: Sequence[DiagnosisItem],
) -> list[DiagnosisItem]:
    """Annotate every item in a content/standard-sample item list."""
    return [annotate_asr_degraded(item) for item in items]


def diagnose_reading_consistency(
    reference_text: str,
    transcript_text: str,
    duration_sec: float,
) -> DiagnosisItem | None:
    """Emit a content item when a real transcript omits key reference words."""
    reference_words = {
        token
        for token in _tokens(reference_text)
        if token not in _STOPWORDS and len(token) > 1
    }
    if not reference_words:
        return None
    heard_words = set(_tokens(transcript_text))
    coverage = len(reference_words & heard_words) / len(reference_words)
    if coverage >= _CONTENT_COVERAGE_LIMIT:
        return None
    missing = sorted(reference_words - heard_words)[:4]
    missing_preview = "、".join(missing) if missing else "参考稿关键实词"
    end = round(max(0.0, float(duration_sec)), 3)
    return build_rule_ois_item(
        diagnosis_id="diag-0001",
        dimension="content",
        sub_skill="C5",
        time_range=[0.0, end],
        observation=(
            f"0.00—{end:.2f} 秒的语音转写与参考稿不一致：关键实词覆盖率 "
            f"{coverage:.0%}，缺失 {missing_preview}。"
        ),
        impact="听众听到的内容与参考稿要点不同，无法确认本次练习是否按稿完成。",
        suggestion=(
            "对照参考稿逐句核对缺失实词，重录 2 遍；"
            "每遍录完回看逐字稿，确认关键实词齐全。"
        ),
        evidence_ref="audio-ref-0001",
        severity="medium",
        scaffold_level_required="L2",
        fallback_original_text=missing_preview,
        fallback_replacement_text="参考稿中的对应关键实词",
        fallback_pass_criterion="逐字稿关键实词覆盖率达到 60% 以上",
    )


__all__ = [
    "ASR_DEGRADED_MARKER",
    "SentenceSpan",
    "annotate_asr_degraded",
    "annotate_items_asr_degraded",
    "diagnose_content",
    "diagnose_reading_consistency",
    "is_content_verified",
]
