"""Scope a diagnosis to the dimension codes the learner selected.

The "评析维度选择" screen sends ``focus_sub_skills`` with the exact codes
A2, B1-B7, C1-C4 (same codes the report uses for sub_skill mapping). This
module is a presentation-scope helper only:

* the diagnosis algorithms (prosody / corpus / content / visual) are not
  changed;
* every emitted item still goes through ``build_rule_ois_item`` and the single
  forbidden-word table in ``ois_generator``;
* when ``focus`` is empty the item list is returned untouched, so callers that
  do not send a selection keep the previous behaviour.

When ``focus`` is given the report covers exactly the selected codes: items
outside the selection are dropped, and a selected code without a measured
finding gets one supplement item built from the already measured corpus
evaluation or from the reference script text (never fabricated audio data).
"""
from __future__ import annotations

import json
import re
from typing import Any, Iterable, Sequence

from ..schemas import DiagnosisItem
from .ois_generator import build_rule_ois_item
from .speech_corpus import CorpusEvaluation, split_script_sentences

# Canonical order shown by the picker (A -> B -> C, numeric order).
DIMENSION_ORDER: tuple[str, ...] = (
    "A2",
    "B1",
    "B2",
    "B3",
    "B4",
    "B5",
    "B6",
    "B7",
    "C1",
    "C2",
    "C3",
    "C4",
)

DIMENSION_GROUPS: dict[str, tuple[str, ...]] = {
    "A": ("A2",),
    "B": ("B1", "B2", "B3", "B4", "B5", "B6", "B7"),
    "C": ("C1", "C2", "C3", "C4"),
}

# Option copy (must stay character-identical to labels.js SKILL_PLAIN_NAME;
# the picker renders "CODE · name").
DIMENSION_LABELS: dict[str, str] = {
    "A2": "开场第一句怎么写才抓人（钩子句）",
    "B1": "分清容易混的发音（比如 think / sink）",
    "B2": "句子重音：该重读哪个词",
    "B3": "停顿与节奏：在哪停、停多久",
    "B4": "减少口头禅：um、uh 这类填充词",
    "B5": "语速稳定：别忽快忽慢",
    "B6": "语调起伏：别用一个调子从头读到尾",
    "B7": "语气表达：结尾上扬或收沉要有意为之",
    "C1": "开场钩子：第一句要让人想听下去",
    "C2": "结构条理：先说什么、后说什么",
    "C3": "观点支撑：给例子或理由",
    "C4": "少说重复、啰嗦的话",
}

# Contract dimension enum (schemas.py) used when building a supplement item.
CODE_DIMENSION: dict[str, str] = {
    "A2": "content",
    "B1": "pronunciation",
    "B2": "prosody",
    "B3": "fluency",
    "B4": "fluency",
    "B5": "fluency",
    "B6": "prosody",
    "B7": "prosody",
    "C1": "content",
    "C2": "content",
    "C3": "content",
    "C4": "content",
}

# Corpus aspect key backing each prosody-related option code.
ASPECT_BY_CODE: dict[str, str] = {
    "B2": "stress",
    "B3": "phrasing",
    "B5": "pace",
    "B6": "intonation",
    "B7": "tone",
}

# Legacy sub_skill codes that already map onto a picker code.
ITEM_SUBSKILL_ALIASES: dict[str, str] = {
    "skill-0002": "B4",
}

EVIDENCE_SUBSKILL = "skill-evidence-0001"

_WORD_RE = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)?|\d+(?:\.\d+)?%?")
_WEAK_OPENERS: tuple[str, ...] = (
    "today i want to talk about",
    "today i want to",
    "today i will",
    "today i'm going to",
    "i want to talk about",
    "i am going to talk about",
    "my topic is",
    "in this speech",
    "this speech is about",
)
_QUESTION_STARTS: tuple[str, ...] = (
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
_STORY_MARKERS: tuple[str, ...] = (
    "imagine",
    "last year",
    "last week",
    "when i was",
    "i remember",
    "one day",
    "yesterday",
)
_GREETING_STARTS: tuple[str, ...] = (
    "good morning",
    "good afternoon",
    "good evening",
    "hello",
    "hi everyone",
    "hi there",
)
_SIGNAL_WORDS: tuple[str, ...] = (
    "first",
    "firstly",
    "second",
    "secondly",
    "third",
    "finally",
    "next",
    "then",
    "however",
    "therefore",
    "because",
    "for example",
    "for instance",
    "in conclusion",
    "also",
)
_SUPPORT_RE = re.compile(
    r"\b(?:for example|for instance|such as|because|since|research|study|"
    r"according to)\b|\b\d+(?:\.\d+)?%?\b",
    re.IGNORECASE,
)
_WORDY_RE = re.compile(
    r"\b(?:in order to|due to the fact that|a lot of|lots of|"
    r"at the end of the day|in my opinion|basically|actually|literally|"
    r"honestly|very very)\b",
    re.IGNORECASE,
)

# Copy rule for the picker/API: keep supplement text free of forbidden words.
ASR_VERIFIED_NOTE = ""
ASR_DEGRADED_NOTE = "这次未启用语音转写，朗读内容与稿子是否一致没有核对。"


def _words(text: str) -> list[str]:
    return [token.lower() for token in _WORD_RE.findall(text or "") if token.strip()]


def _quote(text: str, limit: int = 44) -> str:
    clean = re.sub(r"\s+", " ", (text or "").strip())
    if len(clean) <= limit:
        return clean
    return clean[:limit].rstrip() + "…"


def _dedupe(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        key = value.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(value)
    return out


def normalize_focus(raw: Any) -> list[str]:
    """Return selected codes in canonical order; unknown values are ignored."""
    if raw is None:
        return []
    if isinstance(raw, str):
        parts: Sequence[Any] = raw.split(",")
    elif isinstance(raw, (list, tuple, set)):
        parts = list(raw)
    else:
        return []
    picked: set[str] = set()
    for part in parts:
        code = str(part).strip().upper()
        if code in DIMENSION_ORDER:
            picked.add(code)
    return [code for code in DIMENSION_ORDER if code in picked]


def parse_focus_field(raw: str | None) -> list[str]:
    """Parse the multipart ``focus_sub_skills`` form field.

    Accepts a JSON array (``["B3","B5"]``) or a comma separated string
    (``B3,B5``). Malformed JSON raises ``ValueError`` so the route can answer
    400 INVALID_REQUEST instead of silently dropping the selection.
    """
    if raw is None:
        return []
    text = str(raw).strip()
    if not text:
        return []
    if text[0] in '[{"':
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ValueError(
                "focus_sub_skills must be a JSON array or comma separated codes."
            ) from exc
    else:
        parsed = text
    if isinstance(parsed, str):
        parsed = parsed.split(",")
    if not isinstance(parsed, (list, tuple)):
        raise ValueError(
            "focus_sub_skills must be a JSON array or comma separated codes."
        )
    return normalize_focus(parsed)


def item_dimension(item: DiagnosisItem) -> str | None:
    """Return the picker code an item belongs to, or None for non-picker items."""
    code = str(getattr(item, "sub_skill", "") or "").strip()
    if code in DIMENSION_ORDER:
        return code
    return ITEM_SUBSKILL_ALIASES.get(code)


def _is_kept_regardless(item: DiagnosisItem) -> bool:
    code = str(getattr(item, "sub_skill", "") or "").strip()
    return code.startswith("skill-visual-") or code == EVIDENCE_SUBSKILL


def _opening_kind(first_sentence: str) -> str:
    lowered = (first_sentence or "").lower().strip()
    if not lowered:
        return "空句子"
    if any(lowered.startswith(opener) for opener in _WEAK_OPENERS):
        return "套话预告"
    if any(lowered.startswith(word) for word in _GREETING_STARTS):
        return "问候语"
    if any(lowered.startswith(marker) for marker in _STORY_MARKERS):
        return "场景或故事"
    first_word = _words(lowered)[0] if _words(lowered) else ""
    if first_word in _QUESTION_STARTS or "?" in first_sentence:
        return "问句"
    if re.search(r"\d", first_sentence):
        return "数字事实"
    return "陈述句"


def _sentence_with(sentences: Sequence[str], pattern: re.Pattern[str]) -> str:
    for sentence in sentences:
        match = pattern.search(sentence)
        if match:
            return sentence
    return ""


def _prosody_supplement(
    code: str,
    evaluation: CorpusEvaluation | None,
    duration_sec: float,
) -> dict[str, Any]:
    aspect_key = ASPECT_BY_CODE[code]
    aspect = evaluation.aspect(aspect_key) if evaluation is not None else None
    if aspect is None:
        return {
            "observation": f"这次没有拿到「{DIMENSION_LABELS[code].split('：')[0]}」的实测数据。",
            "impact": "没有实测数据时，这一项无法给出判断。",
            "suggestion": "用平时说话的音量把参考稿整段朗读并录音，录完提交后由系统给出这一项的实测值。",
            "severity": "medium",
            "level": "L2",
            "fallback_original": "没有拿到这一项的实测数据",
            "fallback_replacement": "整段朗读并录音",
            "fallback_pass": "提交后拿到这一项的实测值",
        }
    if aspect.status == "good":
        return {
            "observation": aspect.observation.rstrip("。") + "；实测数据落在参考库区间内。",
            "impact": aspect.impact,
            "suggestion": aspect.suggestion,
            "severity": "low",
            "level": "L1",
            "fallback_original": f"{aspect.label}实测 {aspect.measured_text}",
            "fallback_replacement": f"{aspect.label}目标 {aspect.target_text}",
            "fallback_pass": f"再录 1 遍后{aspect.label}落在 {aspect.target_text}",
        }
    if aspect.status == "unknown":
        severity, level = "medium", "L2"
    else:
        severity = aspect.severity
        level = "L2" if severity == "medium" else "L1" if severity == "low" else "L3"
    return {
        "observation": aspect.observation,
        "impact": aspect.impact,
        "suggestion": aspect.suggestion,
        "severity": severity,
        "level": level,
        "fallback_original": f"{aspect.label}实测 {aspect.measured_text}",
        "fallback_replacement": f"{aspect.label}目标 {aspect.target_text}",
        "fallback_pass": f"再录 1 遍后{aspect.label}落在 {aspect.target_text}",
    }


def _supplement_copy(
    code: str,
    *,
    script: str,
    asr_verified: bool,
    heard_words: int | None,
    evaluation: CorpusEvaluation | None,
    duration_sec: float,
) -> dict[str, Any]:
    if code in ASPECT_BY_CODE:
        return _prosody_supplement(code, evaluation, duration_sec)

    sentences = split_script_sentences(script)
    note = ASR_VERIFIED_NOTE if asr_verified else ASR_DEGRADED_NOTE

    if code == "A2":
        first = sentences[0] if sentences else (script or "").strip()
        tokens = _words(first)
        opener = next(
            (word for word in _WEAK_OPENERS if first.lower().strip().startswith(word)),
            None,
        )
        quote = _quote(first)
        if opener:
            return {
                "observation": f"参考稿首句「{quote}」共 {len(tokens)} 词，用的是 Today I want to talk about 这类套话开头。{note}",
                "impact": "听众前几秒听到的是预告而不是具体内容，很难马上知道这段演讲跟自己有什么关系。",
                "suggestion": "把首句换成一个具体场景或一个问句，再读 1 遍，确认第一句没有出现 Today I want to talk about 这类套话。",
                "severity": "medium",
                "level": "L2",
                "fallback_original": "参考稿首句用了套话开头",
                "fallback_replacement": "首句改成具体场景或问句",
                "fallback_pass": "再读时首句没有套话开头",
            }
        return {
            "observation": f"参考稿首句「{quote}」共 {len(tokens)} 词，没有用 Today I want to talk about 这类套话开头。{note}",
            "impact": "首句直接给出场景、问题或事实，听众前几秒就能知道这段演讲的主题。",
            "suggestion": "沿用这句开场，再录 1 遍，确认第一句读完停半秒再接第二句。",
            "severity": "low",
            "level": "L1",
            "fallback_original": "参考稿首句没有套话",
            "fallback_replacement": "沿用这句作为开场",
            "fallback_pass": "再读时首句读完停半秒再接第二句",
        }

    if code == "B1":
        return {
            "observation": "这次录音只测量了音量、音高与节奏，没有做逐词音素识别；think / sink 这类易混音没有逐个核对，这一项不计分。",
            "impact": "没有音素识别时，系统无法判断某一个音是否发准，也不能给出对错结论。",
            "suggestion": "对照参考稿里含 th 和 s 的词（比如 think、sink），一个词一个词读清楚，每个词读完停半秒，再录 1 遍。",
            "severity": "low",
            "level": "L1",
            "fallback_original": "未做逐词音素识别",
            "fallback_replacement": "对照参考稿逐词读出 think / sink",
            "fallback_pass": "每个易混音都读清楚",
        }

    if code == "B4":
        if asr_verified:
            return {
                "observation": f"逐词转写共 {heard_words or 0} 词，没有出现 um、uh 这类填充词。",
                "impact": "没有填充词打断，句子之间的意思连得更紧。",
                "suggestion": "沿用这一遍的说法，再录 1 遍，确认整段没有夹进 um、uh。",
                "severity": "low",
                "level": "L1",
                "fallback_original": "逐词转写没有填充词",
                "fallback_replacement": "整段朗读时保持同样的说法",
                "fallback_pass": "再录时整段没有 um / uh",
            }
        return {
            "observation": "这次没有启用语音转写，um、uh 这类填充词没有逐词核对，这一项不计分。",
            "impact": "没有逐词转写时，停顿里夹的填充词听不出来，也无法计入评价。",
            "suggestion": "按参考稿整段朗读并录音，录完提交后由系统逐词核对 um、uh 这类填充词。",
            "severity": "low",
            "level": "L1",
            "fallback_original": "口头禅未逐词核对",
            "fallback_replacement": "整段朗读录音后由系统逐词核对",
            "fallback_pass": "提交后整段没有夹进 um / uh",
        }

    if code == "C1":
        first = sentences[0] if sentences else (script or "").strip()
        kind = _opening_kind(first)
        quote = _quote(first)
        if kind in ("套话预告", "问候语"):
            return {
                "observation": f"参考稿首句「{quote}」属于{kind}。{note}",
                "impact": "开场只有预告或寒暄时，听众前几秒不知道为什么要继续听下去。",
                "suggestion": "在首句后面补一句问题或一个具体场景（Why / How / Imagine 开头），再读 1 遍。",
                "severity": "medium",
                "level": "L2",
                "fallback_original": "参考稿首句只有问候或预告",
                "fallback_replacement": "首句后面补一句问题或场景",
                "fallback_pass": "再读时首句后面紧跟问题或场景",
            }
        return {
            "observation": f"参考稿首句「{quote}」属于{kind}，没有停在问候或预告上。{note}",
            "impact": "开场就抛出了问题、场景或事实，听众会想听你接下来怎么回答。",
            "suggestion": "沿用这句开场，再录 1 遍，确认首句读到句号处收住再进下一句。",
            "severity": "low",
            "level": "L1",
            "fallback_original": "参考稿首句是问句或场景",
            "fallback_replacement": "沿用这句作为开场钩子",
            "fallback_pass": "再读时首句在句号处收住",
        }

    if code == "C2":
        lowered = (script or "").lower()
        hits = [
            word
            for word in _SIGNAL_WORDS
            if re.search(r"\b" + re.escape(word) + r"\b", lowered)
        ]
        sent_count = len(sentences)
        if asr_verified:
            return {
                "observation": f"逐词转写共 {heard_words or 0} 词，没有触发结构条理类的问题规则。",
                "impact": "段落顺序清楚，听众能一路跟上每一段。",
                "suggestion": "沿用这一遍的顺序词，再录 1 遍，确认每段开头都读出了 first / next / finally 这类信号词。",
                "severity": "low",
                "level": "L1",
                "fallback_original": "逐词转写没有结构问题",
                "fallback_replacement": "沿用这一遍的顺序词",
                "fallback_pass": "再录时每段开头都有顺序词",
            }
        if not hits:
            return {
                "observation": f"参考稿共 {sent_count} 句，没有出现 first / next / finally 这类顺序词。{note}",
                "impact": "句子之间没有路标，听众不容易听出先说什么、后说什么。",
                "suggestion": "在第二段和最后一段开头各加一个顺序词（Next / Finally），再读 1 遍。",
                "severity": "medium",
                "level": "L2",
                "fallback_original": "参考稿没有顺序词",
                "fallback_replacement": "第二段和最后一段开头加 Next / Finally",
                "fallback_pass": "再读时每段开头都有顺序词",
            }
        sample = " / ".join(hits[:4])
        return {
            "observation": f"参考稿共 {sent_count} 句，出现 {len(hits)} 类顺序或连接词（{sample}）。{note}",
            "impact": "有了这些路标，听众能听出每一段在整篇里的位置。",
            "suggestion": "按稿子读到 first / next / finally 时停半秒再进下一段，录 1 遍确认顺序词都读出来。",
            "severity": "low",
            "level": "L1",
            "fallback_original": "参考稿已有顺序词",
            "fallback_replacement": "读到顺序词时停半秒再进下一段",
            "fallback_pass": "再录时顺序词都读出来",
        }

    if code == "C3":
        support = _dedupe(match.group(0) for match in _SUPPORT_RE.finditer(script or ""))
        if asr_verified:
            return {
                "observation": f"逐词转写共 {heard_words or 0} 词，没有触发观点支撑类的问题规则。",
                "impact": "观点后面有例子或理由托着，听众更容易相信你说的内容。",
                "suggestion": "沿用这一遍的例子，再录 1 遍，确认例子读完再回到观点句。",
                "severity": "low",
                "level": "L1",
                "fallback_original": "逐词转写没有观点支撑问题",
                "fallback_replacement": "沿用这一遍的例子",
                "fallback_pass": "再录时例子读完再回到观点句",
            }
        if not support:
            return {
                "observation": f"参考稿里没有出现 for example、because 或具体数字这类例子和理由。{note}",
                "impact": "观点后面没有例子或理由托着，听众只能听到结论。",
                "suggestion": "挑一个观点，在后面补一句 For example, … 或写一个具体数字，再把这一句朗读 1 遍。",
                "severity": "medium",
                "level": "L2",
                "fallback_original": "参考稿没有例子或理由",
                "fallback_replacement": "每个观点后面补一句 For example 或数字",
                "fallback_pass": "再读时例子紧跟观点句",
            }
        sample = " / ".join(support[:3])
        example_sentence = _sentence_with(sentences, _SUPPORT_RE)
        quote = _quote(example_sentence)
        return {
            "observation": f"参考稿出现 {len(support)} 处例子或理由标记（{sample}）。{note}",
            "impact": "例子或数字让观点有了落点，听众更容易记住。",
            "suggestion": f"把含例子的那一句「{quote}」单独读 2 遍，读完例子再回到观点句。",
            "severity": "low",
            "level": "L1",
            "fallback_original": "参考稿已有例子或理由",
            "fallback_replacement": "单独朗读含例子的那一句",
            "fallback_pass": "再读时例子读完再回到观点句",
        }

    # C4
    wordy = _dedupe(match.group(0) for match in _WORDY_RE.finditer(script or ""))
    longest = max(sentences, key=lambda sentence: len(_words(sentence)), default="")
    longest_len = len(_words(longest))
    if asr_verified:
        return {
            "observation": f"逐词转写共 {heard_words or 0} 词，没有触发重复啰嗦类的问题规则。",
            "impact": "句子短、意思直，听众容易跟上每一句。",
            "suggestion": "沿用这一遍的说法，再录 1 遍，确认每句一口气读完。",
            "severity": "low",
            "level": "L1",
            "fallback_original": "逐词转写没有重复啰嗦问题",
            "fallback_replacement": "沿用这一遍的说法",
            "fallback_pass": "再录时每句一口气读完",
        }
    if wordy or longest_len > 22:
        if wordy:
            detail = f"检测到 {len(wordy)} 处可精简的写法（{' / '.join(wordy[:3])}）"
            action = f"把「{wordy[0]}」换成更短的说法"
        else:
            detail = "句子用词不啰嗦"
            action = "把最长那句在逗号处拆成两句"
        return {
            "observation": f"参考稿共 {len(sentences)} 句，{detail}，最长一句 {longest_len} 词。{note}",
            "impact": "句子偏长或夹着冗词时，听众要等到后半句才听到重点。",
            "suggestion": f"{action}，把最长那句「{_quote(longest)}」按逗号处拆成两句，再读 1 遍。",
            "severity": "medium" if longest_len > 26 else "low",
            "level": "L2" if longest_len > 26 else "L1",
            "fallback_original": "参考稿有长句或冗词",
            "fallback_replacement": "在逗号处拆成两句",
            "fallback_pass": "再读时每句一口气读完",
        }
    return {
        "observation": f"参考稿共 {len(sentences)} 句，没有检测到冗词或口头词，最长一句 {longest_len} 词。{note}",
        "impact": "句子短、意思直，听众容易跟上。",
        "suggestion": "沿用这份稿子的句子长度，再录 1 遍，确认每句一口气读完。",
        "severity": "low",
        "level": "L1",
        "fallback_original": "参考稿句子简短",
        "fallback_replacement": "沿用这份稿子的句子长度",
        "fallback_pass": "再录时每句一口气读完",
    }


def _build_supplement(
    code: str,
    *,
    index: int,
    duration_sec: float,
    script: str,
    asr_verified: bool,
    heard_words: int | None,
    evaluation: CorpusEvaluation | None,
) -> DiagnosisItem:
    copy = _supplement_copy(
        code,
        script=script,
        asr_verified=asr_verified,
        heard_words=heard_words,
        evaluation=evaluation,
        duration_sec=duration_sec,
    )
    return build_rule_ois_item(
        diagnosis_id=f"diag-{index:04d}",
        dimension=CODE_DIMENSION[code],  # type: ignore[arg-type]
        sub_skill=code,
        time_range=[0.0, max(0.0, float(duration_sec))],
        observation=copy["observation"],
        impact=copy["impact"],
        suggestion=copy["suggestion"],
        evidence_ref=f"audio-ref-{index:04d}",
        severity=copy["severity"],  # type: ignore[arg-type]
        scaffold_level_required=copy["level"],  # type: ignore[arg-type]
        fallback_original_text=copy["fallback_original"],
        fallback_replacement_text=copy["fallback_replacement"],
        fallback_pass_criterion=copy["fallback_pass"],
    )


def scope_items(
    items: Sequence[DiagnosisItem],
    focus: Sequence[str] | None,
    *,
    reference_text: str,
    evaluation: CorpusEvaluation | None = None,
    asr_verified: bool = False,
    duration_sec: float = 0.0,
    heard_words: int | None = None,
) -> list[DiagnosisItem]:
    """Return report items restricted to ``focus`` codes (no-op when empty).

    Visual (camera) items and the evidence-gate prompt are always kept: they
    belong to separate report sections, not to the picker. Every selected code
    appears in the result in picker order; unselected picker codes never do.
    """
    selected = normalize_focus(focus)
    if not selected:
        return list(items)
    selected_set = set(selected)

    by_dimension: dict[str, list[DiagnosisItem]] = {code: [] for code in selected}
    always: list[DiagnosisItem] = []
    for item in items:
        if _is_kept_regardless(item):
            always.append(item)
            continue
        dim = item_dimension(item)
        if dim is not None and dim in selected_set:
            by_dimension[dim].append(item)

    result: list[DiagnosisItem] = []
    next_index = len(items) + 1
    for code in selected:
        existing = by_dimension.get(code) or []
        if existing:
            result.extend(existing)
            continue
        result.append(
            _build_supplement(
                code,
                index=next_index,
                duration_sec=duration_sec,
                script=reference_text,
                asr_verified=asr_verified,
                heard_words=heard_words,
                evaluation=evaluation,
            )
        )
        next_index += 1
    result.extend(always)
    return result


__all__ = [
    "ASPECT_BY_CODE",
    "CODE_DIMENSION",
    "DIMENSION_GROUPS",
    "DIMENSION_LABELS",
    "DIMENSION_ORDER",
    "EVIDENCE_SUBSKILL",
    "ITEM_SUBSKILL_ALIASES",
    "item_dimension",
    "normalize_focus",
    "parse_focus_field",
    "scope_items",
]
