"""Pure rule-first auto judging against anonymous speech benchmarks.

The judge consumes numeric features produced by ``audio_features`` (never raw
audio) plus one benchmark definition from ``data/benchmarks.json``. It is
deterministic and side-effect free. Every comparison suggestion is routed
through ``ois_generator`` so the single forbidden-word list and the contract
5.3 fallback template stay authoritative; this module never restates them.
"""
from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

from ..schemas import DiagnosisItem
from .ois_generator import build_rule_ois_item

# backend/app/pipeline/auto_judge.py -> parents[3] is the project root.
BENCHMARKS_PATH = Path(__file__).resolve().parents[3] / "data" / "benchmarks.json"

# Map a micro-drill sub_skill to the closest benchmark category.
CATEGORY_BY_SUB_SKILL = {
    "B1": "pronunciation",
    "B2": "prosody",
    "B3": "prosody",
    "B4": "fluency",
    "B5": "fluency",
    "A2": "content",
}
DEFAULT_CATEGORY = "baseline"

_TOKEN_RE = re.compile(r"[a-z0-9']+")
_STOPWORDS = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "but", "by", "can",
        "do", "for", "from", "i", "in", "is", "it", "my", "of", "on",
        "or", "our", "so", "that", "the", "their", "this", "to", "we",
        "will", "with", "you", "your",
    }
)
_LOW_CONFIDENCE_LIMIT = 0.3
_COVERAGE_LIMIT = 0.7
_WPM_WINDOW_RATIO = 0.2

_PENALTY = {
    "wpm": 0.2,
    "filler": 0.2,
    "pause": 0.2,
    "low_confidence": 0.15,
    "coverage": 0.25,
}


@dataclass(frozen=True, slots=True)
class Benchmark:
    """Internal view of one entry in data/benchmarks.json."""

    benchmark_id: str
    category: str
    target_wpm: float
    max_filler_density: float
    max_pause_sec: float
    ideal_duration_sec: float
    min_score: float


@dataclass(frozen=True, slots=True)
class JudgeVerdict:
    """Primitive judge output; no contract field is redefined here."""

    passed: bool
    score: float
    reasons: tuple[str, ...]
    benchmark_id: str


class BenchmarkError(ValueError):
    """Raised when benchmarks.json is missing or malformed."""


def _tokens(text: str) -> set[str]:
    return {token for token in _TOKEN_RE.findall((text or "").lower()) if token}


def _coverage(reference_text: str, transcript_text: str) -> float:
    """Fraction of reference word types present in the transcript."""
    reference = _tokens(reference_text) - _STOPWORDS
    if not reference:
        return 1.0
    heard = _tokens(transcript_text)
    return round(len(reference & heard) / len(reference), 4)


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError):
        return default
    return result if math.isfinite(result) else default


def load_benchmarks() -> list[Benchmark]:
    """Read and validate all benchmark definitions from the data file."""
    if not BENCHMARKS_PATH.is_file():
        raise BenchmarkError("data/benchmarks.json is missing.")
    try:
        raw = json.loads(BENCHMARKS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise BenchmarkError("Failed to read data/benchmarks.json.") from exc
    if not isinstance(raw, list) or not raw:
        raise BenchmarkError("data/benchmarks.json must be a non-empty array.")

    required = (
        "benchmark_id", "category", "target_wpm", "max_filler_density",
        "max_pause_sec", "ideal_duration_sec", "min_score",
    )
    benchmarks: list[Benchmark] = []
    for index, entry in enumerate(raw):
        if not isinstance(entry, dict) or any(key not in entry for key in required):
            raise BenchmarkError(f"Benchmark entry {index} is missing required fields.")
        min_score = _safe_float(entry["min_score"], -1.0)
        if not 0.0 <= min_score <= 1.0:
            raise BenchmarkError(f"Benchmark entry {index} has invalid min_score.")
        benchmarks.append(
            Benchmark(
                benchmark_id=str(entry["benchmark_id"]),
                category=str(entry["category"]),
                target_wpm=_safe_float(entry["target_wpm"]),
                max_filler_density=_safe_float(entry["max_filler_density"]),
                max_pause_sec=_safe_float(entry["max_pause_sec"]),
                ideal_duration_sec=_safe_float(entry["ideal_duration_sec"]),
                min_score=min_score,
            )
        )
    return benchmarks


def select_benchmark(
    benchmarks: Sequence[Benchmark],
    *,
    category: str | None = None,
    benchmark_id: str | None = None,
) -> Benchmark:
    """Pick one benchmark by id or category, falling back to the baseline."""
    if benchmark_id:
        for item in benchmarks:
            if item.benchmark_id == benchmark_id:
                return item
    if category:
        for item in benchmarks:
            if item.category == category:
                return item
    for item in benchmarks:
        if item.category == DEFAULT_CATEGORY:
            return item
    return benchmarks[0]


def compute_metrics(features: Any, reference_text: str) -> dict[str, float]:
    """Derive judge metrics from an AudioFeatureSet without keeping audio."""
    duration = max(0.0, _safe_float(getattr(features, "duration_sec", 0.0)))
    words = list(getattr(features, "words", None) or [])
    fillers = list(getattr(features, "fillers", None) or [])
    pauses = list(getattr(features, "pauses", None) or [])
    wpm = max(0.0, _safe_float(getattr(features, "wpm", 0.0)))
    filler_density = (len(fillers) / duration * 60.0) if duration > 0 else 0.0
    max_pause = max(
        (_safe_float(getattr(pause, "duration_sec", 0.0)) for pause in pauses),
        default=0.0,
    )
    low_confidence = (
        sum(1 for word in words if getattr(word, "low_confidence", False)) / len(words)
        if words else 0.0
    )
    transcript_text = str(getattr(features, "full_text", "") or "")
    return {
        "duration_sec": round(duration, 3),
        "wpm": round(wpm, 1),
        "filler_density": round(filler_density, 2),
        "max_pause_sec": round(max_pause, 3),
        "low_confidence_ratio": round(low_confidence, 4),
        "coverage": _coverage(reference_text, transcript_text),
    }


def judge(metrics: Mapping[str, float], benchmark: Benchmark) -> JudgeVerdict:
    """Compare metrics with one benchmark and return passed/score/reasons."""
    reasons: list[str] = []
    penalty = 0.0

    target = benchmark.target_wpm
    low_wpm = round(target * (1.0 - _WPM_WINDOW_RATIO), 1)
    high_wpm = round(target * (1.0 + _WPM_WINDOW_RATIO), 1)
    wpm = _safe_float(metrics.get("wpm"))
    if wpm < low_wpm or wpm > high_wpm:
        penalty += _PENALTY["wpm"]
        # Direction wording must be accurate: below the window needs a raise,
        # above it needs a reduction. "升到"/"降到" avoid contract 5.2 banwords.
        direction = "升到" if wpm < low_wpm else "降到"
        reasons.append(
            f"你的语速 {wpm:.0f} WPM，标准目标 {target:.0f} WPM；"
            f"请对照标准样例跟读 3 遍，把语速{direction} {low_wpm:.0f}—{high_wpm:.0f} WPM。"
        )

    density = _safe_float(metrics.get("filler_density"))
    if density > benchmark.max_filler_density:
        penalty += _PENALTY["filler"]
        reasons.append(
            f"填充词密度 {density:.1f} 次/分钟，标准上限 {benchmark.max_filler_density:.1f} 次/分钟；"
            "请在停顿处替换填充词，录 2 遍确认每遍填充词数为 0。"
        )

    pause_sec = _safe_float(metrics.get("max_pause_sec"))
    if pause_sec > benchmark.max_pause_sec:
        penalty += _PENALTY["pause"]
        reasons.append(
            f"最长停顿 {pause_sec:.1f} 秒，标准上限 {benchmark.max_pause_sec:.1f} 秒；"
            f"请把停顿收短到 {benchmark.max_pause_sec:.1f} 秒以内，录 2 遍确认。"
        )

    low_conf = _safe_float(metrics.get("low_confidence_ratio"))
    if low_conf > _LOW_CONFIDENCE_LIMIT:
        penalty += _PENALTY["low_confidence"]
        reasons.append(
            f"低置信词占比 {low_conf:.0%}，标准上限 {_LOW_CONFIDENCE_LIMIT:.0%}；"
            "请逐词跟读不清楚的片段，录 2 遍确认发音可辨。"
        )

    coverage = _safe_float(metrics.get("coverage"), 1.0)
    if coverage < _COVERAGE_LIMIT:
        penalty += _PENALTY["coverage"]
        reasons.append(
            f"内容覆盖 {coverage:.0%}，标准下限 {_COVERAGE_LIMIT:.0%}；"
            "请按参考稿补齐缺失要点，录 2 遍确认全部要点齐全。"
        )

    if not reasons:
        reasons.append(
            f"各项指标落入标准样例区间，语速 {wpm:.0f} WPM，目标 {target:.0f} WPM；"
            "保持本次节奏，再录 1 遍固定这个状态。"
        )

    score = round(max(0.0, 1.0 - penalty), 4)
    return JudgeVerdict(
        passed=score >= benchmark.min_score,
        score=score,
        reasons=tuple(reasons),
        benchmark_id=benchmark.benchmark_id,
    )


def build_comparison_item(
    verdict: JudgeVerdict,
    metrics: Mapping[str, float],
    benchmark: Benchmark,
    *,
    sub_skill: str,
) -> DiagnosisItem:
    """Wrap the standard-sample comparison in a contract-valid OIS item.

    ``build_rule_ois_item`` performs the single forbidden-word scan and the
    contract 5.3 fallback (L4 + template marker) when a suggestion is unsafe.
    """
    duration = max(0.0, _safe_float(metrics.get("duration_sec")))
    suggestion = " ".join(verdict.reasons)
    severity = "high" if verdict.score < 0.5 else "medium" if verdict.score < 0.7 else "low"
    return build_rule_ois_item(
        diagnosis_id="diag-0001",
        dimension="fluency",
        sub_skill=sub_skill or "skill-0002",
        time_range=[0.0, round(duration, 3)],
        observation=(
            f"标准样例对比：语速 {_safe_float(metrics.get('wpm')):.0f} WPM"
            f"（目标 {benchmark.target_wpm:.0f}），"
            f"填充词密度 {_safe_float(metrics.get('filler_density')):.1f} 次/分"
            f"（上限 {benchmark.max_filler_density:.1f}），"
            f"最长停顿 {_safe_float(metrics.get('max_pause_sec')):.1f} 秒"
            f"（上限 {benchmark.max_pause_sec:.1f}），"
            f"内容覆盖 {_safe_float(metrics.get('coverage'), 1.0):.0%}。"
        ),
        impact=(
            "以上指标与标准样例的差距决定本次判定；听众据此确认要点是否清楚。"
        ),
        suggestion=suggestion,
        evidence_ref="audio-ref-0001",
        severity=severity,  # type: ignore[arg-type]
        scaffold_level_required="L2",
        fallback_original_text="本次录音指标",
        fallback_replacement_text="标准样例指标",
        fallback_pass_criterion="跟读 3 遍后指标落入标准区间",
    )


def build_praise_item(
    verdict: JudgeVerdict,
    metrics: Mapping[str, float],
    benchmark: Benchmark,
    *,
    sub_skill: str,
) -> DiagnosisItem | None:
    """Build one plain-language praise item when the verdict passed.

    Uses the same contract-valid OIS builder and forbidden-word fallback as
    every other diagnosis item; never invents a new contract field.
    """
    if not verdict.passed:
        return None
    target = benchmark.target_wpm
    low_wpm = round(target * (1.0 - _WPM_WINDOW_RATIO), 1)
    high_wpm = round(target * (1.0 + _WPM_WINDOW_RATIO), 1)
    duration = max(0.0, _safe_float(metrics.get("duration_sec")))
    wpm = _safe_float(metrics.get("wpm"))
    density = _safe_float(metrics.get("filler_density"))
    coverage = _safe_float(metrics.get("coverage"), 1.0)
    facts = ["本次朗读已经按参考稿完成"]
    if low_wpm <= wpm <= high_wpm:
        facts.append(f"语速 {wpm:.0f} WPM 落在 {low_wpm:.0f}—{high_wpm:.0f} WPM 区间")
    else:
        facts.append(f"整体得分 {verdict.score:.2f} 达到 {benchmark.min_score:.2f} 的过关线")
    if density <= benchmark.max_filler_density:
        facts.append(f"填充词密度 {density:.1f} 次/分未超过 {benchmark.max_filler_density:.1f} 次/分")
    if coverage >= _COVERAGE_LIMIT:
        facts.append(f"参考稿要点覆盖 {coverage:.0%}")
    return build_rule_ois_item(
        diagnosis_id="diag-0001",
        dimension="content",
        sub_skill=sub_skill or "skill-0002",
        time_range=[0.0, round(duration, 3)],
        observation="，".join(facts) + "。",
        impact="听众更容易跟上你的节奏，要点句听起来更清楚，开口时也更从容。",
        suggestion="把这一遍读得顺的片段记下来，录下一段时沿用同一节奏。",
        evidence_ref="audio-ref-0001",
        severity="low",
        scaffold_level_required="L1",
        fallback_original_text="本次朗读指标",
        fallback_replacement_text="参考稿标准区间",
        fallback_pass_criterion="沿用这一遍的语速与停顿再录 1 遍",
    )


__all__ = [
    "Benchmark",
    "BenchmarkError",
    "JudgeVerdict",
    "CATEGORY_BY_SUB_SKILL",
    "DEFAULT_CATEGORY",
    "build_comparison_item",
    "build_praise_item",
    "compute_metrics",
    "judge",
    "load_benchmarks",
    "select_benchmark",
]
