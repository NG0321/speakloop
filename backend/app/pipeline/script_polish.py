"""Rule-based, targeted speech-script polishing (offline, deterministic).

The polisher rewrites a learner's script sentence by sentence with concrete,
traceable edits: splitting long sentences, trimming wordy phrases and spoken
fillers, marking stress words and phrase breaks, and flagging weak openings.
When measured prosody numbers are supplied, the delivery notes cite them next
to the local corpus bands so advice stays specific instead of generic.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

from .speech_corpus import (
    CorpusEntry,
    corpus_band,
    infer_level,
    infer_style,
    load_corpus,
    select_references,
    split_script_sentences,
)

MAX_SENTENCE_WORDS = 22
SPLIT_TARGET_WORDS = 18
MAX_SCRIPT_CHARS = 12000

_WORD_RE = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)?|\d+(?:\.\d+)?%?")
_STOPWORDS = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "because", "but", "by",
        "can", "could", "did", "do", "does", "for", "from", "had", "has",
        "have", "i", "if", "in", "is", "it", "its", "let", "me", "my", "of",
        "on", "or", "our", "so", "that", "the", "their", "them", "then",
        "there", "these", "they", "this", "to", "us", "was", "we", "were",
        "what", "when", "where", "which", "who", "why", "will", "with",
        "would", "you", "your", "about", "into", "over", "after", "before",
        "under", "between", "through", "during", "without", "within",
        "against", "toward", "towards", "upon", "while", "than", "too",
        "very", "also", "just", "up", "out", "off", "here", "now",
    }
)
_FILLER_TOKENS = frozenset(
    {"basically", "literally", "honestly", "actually", "um", "uh", "erm", "uhm"}
)
_CONTRAST_WORDS = frozenset(
    {
        "not", "never", "only", "every", "first", "last", "most", "best",
        "must", "can", "but", "because", "all", "none", "still", "yet",
    }
)

_WORDY_RULES: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (re.compile(r"\bin order to\b", re.I), "to", "in order to → to"),
    (re.compile(r"\bdue to the fact that\b", re.I), "because", "due to the fact that → because"),
    (re.compile(r"\bin spite of the fact that\b", re.I), "although", "in spite of the fact that → although"),
    (re.compile(r"\bat this point in time\b", re.I), "now", "at this point in time → now"),
    (re.compile(r"\bat the present time\b", re.I), "now", "at the present time → now"),
    (re.compile(r"\bin the event that\b", re.I), "if", "in the event that → if"),
    (re.compile(r"\bfor the purpose of\b", re.I), "to", "for the purpose of → to"),
    (re.compile(r"\bthe reason why is that\b", re.I), "because", "the reason why is that → because"),
    (re.compile(r"\bhas the ability to\b", re.I), "can", "has the ability to → can"),
    (re.compile(r"\bis able to\b", re.I), "can", "is able to → can"),
    (re.compile(r"\bmake a decision\b", re.I), "decide", "make a decision → decide"),
    (re.compile(r"\ba lot of\b", re.I), "many", "a lot of → many"),
)
_FILLER_RE = re.compile(
    r"\b(?:um+|uh+|erm+|uhm+|you know|i mean|sort of|kind of|basically|literally|honestly)\b[,\s]*",
    re.I,
)
_LEADING_FILLER_RE = re.compile(r"^(?:actually|well|so)\b[,\s]+", re.I)
_WEAK_OPENERS: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(
            r"^(?:today|now)[,\s]+i(?:\s+(?:want|would like|plan|hope))?\s*(?:to|will|'m going to|am going to)\s+(?:talk|speak)\s+about\s+(.+?)[.!?]?$",
            re.I,
        ),
        "「Today I want to talk about」",
    ),
    (
        re.compile(r"^my topic is\s+(.+?)[.!?]?$", re.I),
        "「My topic is」",
    ),
    (
        re.compile(
            r"^in this (?:speech|talk|presentation),?\s*i(?:\s+am|'m)?\s*(?:going to|will)?\s*(?:talk|speak)\s+about\s+(.+?)[.!?]?$",
            re.I,
        ),
        "「In this speech I am going to talk about」",
    ),
)
_SPLIT_MARKERS: tuple[tuple[str, str], ...] = (
    (", which ", "which"),
    (", because ", "because"),
    (", while ", "while"),
    (", although ", "although"),
    (", but ", "but"),
    (", so ", "so"),
    (", and ", "and"),
    ("; ", "semicolon"),
    (" and then ", "and then"),
    (" because ", "because"),
    (" but ", "but"),
    (" so ", "so"),
)


@dataclass(frozen=True, slots=True)
class _RewriteResult:
    original: str
    revised: str
    changed: bool
    issues: tuple[str, ...]
    actions: tuple[str, ...]


def _word_count(text: str) -> int:
    return len(_WORD_RE.findall(text))


def _cap(text: str) -> str:
    text = text.lstrip()
    if not text:
        return text
    return text[:1].upper() + text[1:]


def _content_words(text: str) -> list[str]:
    return [
        token
        for token in (match.group(0).lower() for match in _WORD_RE.finditer(text or ""))
        if len(token) > 2 and token not in _STOPWORDS
    ]


def _apply_wordy(text: str) -> tuple[str, list[str]]:
    actions: list[str] = []
    result = text
    for pattern, replacement, label in _WORDY_RULES:
        if pattern.search(result):
            result = pattern.sub(replacement, result)
            actions.append(label)
    result = re.sub(r"\s{2,}", " ", result).strip()
    return _cap(result), actions


def _apply_fillers(text: str) -> tuple[str, list[str]]:
    found = sorted({match.group(0).strip(" ,").lower() for match in _FILLER_RE.finditer(text)})
    lead_match = _LEADING_FILLER_RE.match(text)
    if lead_match:
        found.append(lead_match.group(0).strip(" ,").lower())
    if not found:
        return text, []
    result = _FILLER_RE.sub("", text)
    result = _LEADING_FILLER_RE.sub("", result)
    result = re.sub(r"\s{2,}", " ", result).strip()
    result = re.sub(r"\s+([,.!?;:])", r"\1", result)
    result = _cap(result)
    deduped = []
    for token in found:
        if token and token not in deduped:
            deduped.append(token)
    return result, [f"删掉口头词「{'、'.join(deduped[:3])}」"]


def _split_once(sentence: str) -> tuple[str, str, str] | None:
    """Split one long sentence at the most balanced clause boundary."""
    lowered = sentence.lower().strip()
    best: tuple[int, int, str, str, str] | None = None
    for marker, kind in _SPLIT_MARKERS:
        start = 0
        while True:
            index = lowered.find(marker, start)
            if index <= 0:
                break
            left = sentence[:index].rstrip(" ,;")
            right = sentence[index + len(marker):].strip()
            left_words = _word_count(left)
            right_words = _word_count(right)
            if left_words >= 4 and right_words >= 4:
                balance = min(left_words, right_words)
                if best is None or balance > best[0]:
                    best = (balance, index, marker, left, right)
                break
            start = index + 1
    if best is None:
        return None
    _, index, marker, left, right = best
    if marker == ", which ":
        right = "This " + right
    elif marker == ", because ":
        right = "That is because " + right
    elif marker == ", while ":
        right = "Meanwhile, " + right
    elif marker == ", although ":
        right = "Still, " + right
    left_sentence = _cap(left.rstrip(" ,;.!"))
    right_sentence = _cap(right)
    tail = sentence.rstrip()[-1] if sentence.rstrip() else "."
    if right_sentence and right_sentence[-1] not in ".!?":
        right_sentence = right_sentence.rstrip(",;:") + (tail if tail in ".!?" else ".")
    if left_sentence and left_sentence[-1] not in ".!?":
        left_sentence += "."
    return left_sentence, right_sentence, marker.strip(" ,;")


def _split_long_sentence(sentence: str) -> tuple[list[str], list[str]]:
    """Split a long sentence into 2-4 readable parts; report split markers."""
    parts = [sentence.strip()]
    split_marks: list[str] = []
    for _ in range(3):
        changed = False
        next_parts: list[str] = []
        for part in parts:
            if _word_count(part) > MAX_SENTENCE_WORDS:
                split = _split_once(part)
                if split is not None:
                    left, right, marker = split
                    next_parts.extend([left, right])
                    split_marks.append(marker)
                    changed = True
                    continue
            next_parts.append(part)
        parts = next_parts
        if not changed:
            break
    return parts, split_marks


def _stress_words(sentence: str, keywords: Sequence[str]) -> list[str]:
    words = [match.group(0) for match in _WORD_RE.finditer(sentence)]
    picked: list[str] = []
    keyword_set = {word.lower() for word in keywords}
    for position, word in enumerate(words):
        lowered = word.lower().strip(".,!?;:")
        if not lowered:
            continue
        is_number = any(ch.isdigit() for ch in word)
        is_proper = position > 0 and word[:1].isupper() and lowered not in _STOPWORDS
        is_contrast = lowered in _CONTRAST_WORDS
        is_keyword = lowered in keyword_set
        if is_number or is_proper or is_contrast or is_keyword:
            cleaned = word.strip(".,!?;:")
            if cleaned and cleaned not in picked:
                picked.append(cleaned)
        if len(picked) >= 3:
            break
    if not picked:
        for word in words:
            cleaned = word.strip(".,!?;:")
            lowered = cleaned.lower()
            if len(lowered) >= 4 and lowered not in _STOPWORDS:
                picked.append(cleaned)
            if len(picked) >= 2:
                break
    return picked


def _phrase_chunks(sentence: str) -> list[str]:
    chunks: list[str] = []
    for one in split_script_sentences(sentence):
        raw = re.split(r"[,;:]|\s+—\s+|\s+-\s+", one)
        pieces = [chunk.strip(" .!?") for chunk in raw if chunk and chunk.strip(" .!?")]
        if len(pieces) <= 1:
            for marker in (" because ", " when ", " if ", " so ", " but ", " which "):
                index = one.lower().find(marker)
                if 10 < index < len(one) - 8:
                    pieces = [
                        one[:index].strip(" .!?"),
                        one[index + len(marker):].strip(" .!?"),
                    ]
                    break
        chunks.extend(pieces or [one.strip()])
    if len(chunks) > 4:
        chunks = chunks[:3] + [" ".join(chunks[3:])]
    return chunks


def _rewrite_sentence(
    sentence: str,
    *,
    is_first: bool,
    index: int,
    keywords: Sequence[str],
) -> tuple[_RewriteResult, int, int]:
    original = sentence.strip()
    issues: list[str] = []
    actions: list[str] = []
    text = original

    # 1) Weak opener (first sentence only) — flagged with concrete rewrite action.
    if is_first:
        for pattern, label in _WEAK_OPENERS:
            match = pattern.match(original.rstrip())
            if match:
                topic = match.group(1).strip(" .!?")
                issues.append(f"第 1 句用{label}开头，前 3 秒没有给听众继续听的理由")
                actions.append(
                    f"删掉{label}，把「{topic[:60]}」直接写成第一句：可以给一个数字或抛一个问题，"
                    "让听众在第 1 句就知道你要讲什么"
                )
                break

    # 2) Wordy phrases and filler words.
    text, wordy_actions = _apply_wordy(text)
    actions.extend(wordy_actions)
    text, filler_actions = _apply_fillers(text)
    actions.extend(filler_actions)

    # 3) Split overlong sentence at clause boundaries.
    words_before = _word_count(text)
    parts, split_marks = _split_long_sentence(text)
    if split_marks:
        issues.append(
            f"原句 {words_before} 词，超过一口气舒适长度（约 {MAX_SENTENCE_WORDS} 词），读到后半句容易赶"
        )
        marker_text = "、".join(f"「{mark}」" for mark in split_marks[:3])
        actions.append(f"在{marker_text}处拆成 {len(parts)} 句：" + " ".join(parts))
    revised = " ".join(parts).strip()
    revised = re.sub(r"\s{2,}", " ", revised)
    if revised and revised[-1] not in ".!?":
        revised += original.rstrip()[-1] if original.rstrip() and original.rstrip()[-1] in ".!?" else "."
    changed = revised != original
    if changed and not actions:
        actions.append("精简句子，保留原意")
    if not changed and not issues:
        actions.append(f"第 {index} 句句子长度和用词都合适，保留原句")

    result = _RewriteResult(
        original=original,
        revised=revised,
        changed=changed,
        issues=tuple(issues),
        actions=tuple(actions),
    )
    return result, len(split_marks), len(wordy_actions) + len(filler_actions)


def _delivery_notes(
    measured: Mapping[str, Any] | None,
    style: str,
    style_label: str,
    corpus: Sequence[CorpusEntry],
    *,
    words_before: int,
    words_after: int,
) -> list[str]:
    notes: list[str] = []
    data = measured if isinstance(measured, Mapping) else {}

    def _num(key: str) -> float | None:
        value = data.get(key)
        if isinstance(value, bool) or value is None:
            return None
        try:
            parsed = float(value)
        except (TypeError, ValueError):
            return None
        return parsed if parsed == parsed else None

    wpm = _num("articulation_wpm")
    low_wpm, high_wpm, _ = corpus_band(corpus, style, "target_wpm")
    if wpm is not None and wpm > 0:
        target_sec_after = (words_after / max(low_wpm, 1.0)) * 60.0 if words_after else 0.0
        if wpm < low_wpm:
            notes.append(
                f"语速：实测 {wpm:.0f} 词/分，低于{style_label}类参考区间 {low_wpm:.0f}—{high_wpm:.0f} 词/分。"
                f"按改写后的 {words_after} 词读完约需 {target_sec_after:.0f} 秒（原稿 {words_before} 词）；"
                "拆句后每句更短，先把每句的前半句连着读，减少句中犹豫。"
            )
        elif wpm > high_wpm:
            notes.append(
                f"语速：实测 {wpm:.0f} 词/分，高于{style_label}类参考区间 {low_wpm:.0f}—{high_wpm:.0f} 词/分。"
                f"改写稿把长句拆开后共 {words_after} 词，按区间上限读约需 "
                f"{(words_after / max(high_wpm, 1.0)) * 60.0:.0f} 秒，在句号处停半秒再进下一句。"
            )
        else:
            notes.append(
                f"语速：实测 {wpm:.0f} 词/分，落在{style_label}类参考区间 {low_wpm:.0f}—{high_wpm:.0f} 词/分；"
                f"改写后 {words_after} 词，保持同一节奏读完约 {target_sec_after:.0f} 秒。"
            )

    pitch = _num("pitch_range_st")
    low_p, high_p, _ = corpus_band(corpus, style, "pitch_range_st")
    if pitch is not None and pitch > 0:
        if pitch < low_p:
            notes.append(
                f"语调：实测起伏 {pitch:.1f} 个半音，低于参考区间 {low_p:.1f}—{high_p:.1f} 个半音；"
                "改写稿里每句最多标 3 个重读词，读到这些词时把音高抬一点，句尾落下来。"
            )
        elif pitch > high_p * 1.3:
            notes.append(
                f"语调：实测起伏 {pitch:.1f} 个半音，高于参考区间 {low_p:.1f}—{high_p:.1f} 个半音；"
                "每句只留 1 个高点，其余重读词用音量区分，不再抬音高。"
            )
        else:
            notes.append(
                f"语调：实测起伏 {pitch:.1f} 个半音，落在参考区间 {low_p:.1f}—{high_p:.1f} 个半音内。"
            )

    stress = _num("stress_contrast_db")
    low_s, high_s, _ = corpus_band(corpus, style, "stress_contrast_db")
    if stress is not None:
        if stress < low_s:
            notes.append(
                f"轻重音：实测轻重差 {stress:.1f} dB，低于参考区间 {low_s:.1f}—{high_s:.1f} dB；"
                "每句只重读标出的信息词，其余词用七成音量读，让重读词自己浮出来。"
            )
        elif stress > high_s * 1.35:
            notes.append(
                f"轻重音：实测轻重差 {stress:.1f} dB，高于参考区间 {low_s:.1f}—{high_s:.1f} dB；"
                "把每句重读词收在 1—2 个，其他词回到正常音量。"
            )

    rise = _num("end_rise_ratio")
    low_r, high_r, _ = corpus_band(corpus, style, "end_rise_ratio")
    if rise is not None:
        if rise > high_r + 0.15:
            notes.append(
                f"语气：实测句尾上扬比例 {rise:.0%}，高于参考区间 {low_r:.0%}—{high_r:.0%}；"
                "陈述句最后一个词往下落，只有问句才抬起来；改写稿的句号处都是落点。"
            )
        elif rise < max(0.0, low_r - 0.12):
            notes.append(
                f"语气：实测句尾上扬比例 {rise:.0%}，低于参考区间 {low_r:.0%}—{high_r:.0%}；"
                "问句和悬念句的最后一个词要抬起来，别让它们听起来像普通陈述。"
            )

    phrase = _num("mean_phrase_sec")
    low_ph, high_ph, _ = corpus_band(corpus, style, "mean_phrase_sec")
    if phrase is not None and phrase > 0:
        if phrase > high_ph:
            notes.append(
                f"断句：实测平均每口气 {phrase:.1f} 秒，长于参考区间 {low_ph:.1f}—{high_ph:.1f} 秒；"
                "改写稿拆开长句后，按每句的「/」标记换气。"
            )
        elif phrase < low_ph:
            notes.append(
                f"断句：实测平均每口气 {phrase:.1f} 秒，短于参考区间 {low_ph:.1f}—{high_ph:.1f} 秒；"
                "把同一句内的 slash 分开的两小段连着读，只在句号处停 0.4 秒。"
            )

    if not notes:
        notes.append(
            f"文稿：改写后共 {words_after} 词；没有实测节奏数据时，先按参考库「{style_label}」类的提示练习："
            "每句一个重点，句间停半秒，重读每句的信息词。"
        )
    return notes


def polish_script(
    script: str,
    *,
    measured: Mapping[str, Any] | None = None,
    style: str | None = None,
    corpus: Sequence[CorpusEntry] | None = None,
) -> dict[str, Any]:
    """Rewrite a speech script with traceable, sentence-level edits."""
    clean = re.sub(r"[ \t]+", " ", (script or "").strip())[:MAX_SCRIPT_CHARS]
    if not clean:
        raise ValueError("script must not be empty")
    entries = list(corpus if corpus is not None else load_corpus())
    target_style = style or infer_style(clean)
    level = infer_level(clean)
    refs = select_references(clean, style=target_style, level=level, limit=3, corpus=entries)
    style_label = refs[0].style_label if refs else target_style

    sentences = split_script_sentences(clean)
    all_keywords = [
        word for word in _content_words(clean) if word not in _FILLER_TOKENS
    ]
    frequency: dict[str, int] = {}
    for word in all_keywords:
        frequency[word] = frequency.get(word, 0) + 1
    keywords = sorted(frequency, key=lambda word: (-frequency[word], word))[:12]

    output_sentences: list[dict[str, Any]] = []
    total_splits = 0
    total_trims = 0
    changed_count = 0
    for index, sentence in enumerate(sentences, start=1):
        result, splits, trims = _rewrite_sentence(
            sentence, is_first=index == 1, index=index, keywords=keywords
        )
        total_splits += splits
        total_trims += trims
        if result.changed:
            changed_count += 1
        output_sentences.append(
            {
                "index": index,
                "original": result.original,
                "revised": result.revised,
                "changed": result.changed,
                "issues": list(result.issues),
                "actions": list(result.actions),
                "phrases": _phrase_chunks(result.revised),
                "stress_words": _stress_words(result.revised, keywords),
            }
        )

    full_rewrite = " ".join(item["revised"] for item in output_sentences).strip()
    words_before = _word_count(clean)
    words_after = _word_count(full_rewrite) if full_rewrite else words_before
    long_count = sum(1 for item in output_sentences if _word_count(item["original"]) > MAX_SENTENCE_WORDS)
    avg_words = round(words_before / max(1, len(sentences)), 1)
    weak_opener = bool(
        output_sentences
        and any("开头" in issue for issue in output_sentences[0]["issues"])
    )
    if refs:
        first_ref = refs[0]
        summary_parts = [
            f"共 {len(sentences)} 句、{words_before} 词，平均每句 {avg_words} 词",
            f"改写 {changed_count} 句：拆句 {total_splits} 处、精简用词/口头词 {total_trims} 处",
        ]
        if long_count:
            summary_parts.append(f"原稿有 {long_count} 句超过 {MAX_SENTENCE_WORDS} 词")
        if weak_opener:
            summary_parts.append("第 1 句开头偏套话，已给出改写动作")
        summary = "；".join(summary_parts) + f"。参照本地参考库{style_label}类「{first_ref.title}」。"
    else:
        summary = f"共 {len(sentences)} 句、{words_before} 词；改写 {changed_count} 句。"

    notes = _delivery_notes(
        measured,
        target_style,
        style_label,
        entries,
        words_before=words_before,
        words_after=words_after,
    )
    references = [
        {
            "id": entry.id,
            "title": entry.title,
            "style": entry.style,
            "style_label": entry.style_label,
            "delivery_hint": entry.delivery_hint,
        }
        for entry in refs
    ]
    return {
        "script": clean,
        "style": target_style,
        "style_label": style_label,
        "summary": summary,
        "sentences": output_sentences,
        "full_rewrite": full_rewrite,
        "delivery_notes": notes,
        "references": references,
        "stats": {
            "sentence_count": len(sentences),
            "word_count_before": words_before,
            "word_count_after": words_after,
            "average_sentence_words": avg_words,
            "long_sentence_count": long_count,
            "changed_count": changed_count,
            "split_count": total_splits,
            "trim_count": total_trims,
            "weak_opener": weak_opener,
        },
    }


__all__ = ["MAX_SENTENCE_WORDS", "polish_script"]
