"""Shadowing (影子跟读) scoring: compare one learner sentence reading with the
original speaker.

The client measures numeric acoustic features on-device (pitch contour, energy
contour, pauses, clarity proxies) and posts only numbers here; raw audio never
leaves the phone. This module is rule-first and deterministic: it turns the
feature pairs plus a user-defined rubric (weights + pass line) into dimension
scores, plain-language gaps vs the original speaker, contract-valid OIS items
and a per-session experience summary.

Contract compliance: every suggestion goes through ``build_rule_ois_item`` so
the single forbidden-word list (PROJECT_CONTRACT.md 5.2) and the 5.3 template
fallback stay authoritative; no contract field or enum is added or renamed.
"""
from __future__ import annotations

import math
from typing import Any, Literal, Mapping, Sequence

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from ..schemas import DiagnosisItem
from .ois_generator import build_rule_ois_item

# ---------------------------------------------------------------------------
# Dimension metadata (display labels are HTTP-layer only, contract untouched)
# ---------------------------------------------------------------------------

DIMENSION_ORDER: tuple[str, ...] = (
    "intonation",
    "pronunciation",
    "rhythm",
    "fluency",
    "completeness",
)
DIMENSION_LABEL: dict[str, str] = {
    "intonation": "语调",
    "pronunciation": "发音清晰",
    "rhythm": "节奏",
    "fluency": "流利",
    "completeness": "完整度",
}
# Contract 4.3 allows exactly four dimension values for DiagnosisItem.
DIMENSION_CONTRACT: dict[str, str] = {
    "intonation": "prosody",
    "pronunciation": "pronunciation",
    "rhythm": "prosody",
    "fluency": "fluency",
    "completeness": "content",
}
# Existing micro-drill sub-skill codes (data/micro_drills.json) so the report
# and training matrix stay readable without inventing new skill ids.
DIMENSION_SUB_SKILL: dict[str, str] = {
    "intonation": "B2",
    "pronunciation": "B1",
    "rhythm": "B3",
    "fluency": "B5",
    "completeness": "C5",
}

DEFAULT_PASS_SCORE = 0.70
PASS_SCORE_MIN = 0.30
PASS_SCORE_MAX = 0.95
MAX_CONTOUR_POINTS = 48

# Reference targets used when there is no original-speaker audio (text mode).
TEXT_TARGET_HF_RATIO = 0.10
TEXT_TARGET_CENTROID_HZ = 1600.0
TEXT_TARGET_SYLLABLE_RATE = 4.2
TEXT_TARGET_WPM = 135.0

CONTOUR_DIMENSION_KEYS = ("intonation", "pronunciation", "rhythm", "fluency", "completeness")


# ---------------------------------------------------------------------------
# HTTP-layer models (request / response envelopes)
# ---------------------------------------------------------------------------


class _ShadowModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _finite(value: float, label: str) -> float:
    if not math.isfinite(value):
        raise ValueError(f"{label} must be finite")
    return value


class ShadowWeights(_ShadowModel):
    """User-defined scoring weights; zero disables one dimension."""

    intonation: float = Field(default=1.0, ge=0.0, le=5.0)
    pronunciation: float = Field(default=1.0, ge=0.0, le=5.0)
    rhythm: float = Field(default=1.0, ge=0.0, le=5.0)
    fluency: float = Field(default=1.0, ge=0.0, le=5.0)
    completeness: float = Field(default=1.0, ge=0.0, le=5.0)

    @model_validator(mode="after")
    def check_positive_sum(self) -> "ShadowWeights":
        if sum(self.as_dict().values()) <= 0:
            raise ValueError("at least one dimension weight must be greater than 0")
        return self

    def as_dict(self) -> dict[str, float]:
        return {key: float(getattr(self, key)) for key in DIMENSION_ORDER}


class ShadowRubric(_ShadowModel):
    weights: ShadowWeights = Field(default_factory=ShadowWeights)
    pass_score: float = Field(default=DEFAULT_PASS_SCORE, ge=PASS_SCORE_MIN, le=PASS_SCORE_MAX)


class ShadowFeatures(_ShadowModel):
    """Numeric acoustic features of one spoken sentence."""

    duration_sec: float = Field(ge=0.0, le=120.0)
    speech_sec: float = Field(ge=0.0, le=120.0)
    active_sec: float = Field(ge=0.0, le=120.0)
    voiced_ratio: float = Field(ge=0.0, le=1.0)
    f0_median_hz: float = Field(ge=0.0, le=500.0)
    pitch_range_st: float = Field(ge=0.0, le=40.0)
    pitch_contour: list[float] = Field(min_length=8, max_length=MAX_CONTOUR_POINTS)
    end_slope_st: float = Field(ge=-24.0, le=24.0)
    energy_contour: list[float] = Field(min_length=8, max_length=MAX_CONTOUR_POINTS)
    energy_dynamics_db: float = Field(ge=0.0, le=80.0)
    hf_ratio: float = Field(ge=0.0, le=1.0)
    centroid_hz: float = Field(ge=0.0, le=8000.0)
    harmonicity: float = Field(ge=0.0, le=1.0)
    pause_ratio: float = Field(ge=0.0, le=1.0)
    max_pause_sec: float = Field(ge=0.0, le=60.0)
    pause_count: int = Field(ge=0, le=80)
    syllable_rate: float = Field(ge=0.0, le=15.0)
    word_count: int = Field(default=0, ge=0, le=400)

    @field_validator("pitch_contour")
    @classmethod
    def check_pitch_contour(cls, value: list[float]) -> list[float]:
        for item in value:
            if not math.isfinite(item) or abs(item) > 30:
                raise ValueError("pitch_contour values must be finite and within [-30, 30]")
        return value

    @field_validator("energy_contour")
    @classmethod
    def check_energy_contour(cls, value: list[float]) -> list[float]:
        for item in value:
            if not math.isfinite(item) or abs(item) > 10:
                raise ValueError("energy_contour values must be finite and within [-10, 10]")
        return value


class ShadowScoreRequest(_ShadowModel):
    session_id: str = Field(min_length=1)
    sentence_index: int = Field(ge=0)
    sentence_text: str = Field(default="", max_length=500)
    mode: Literal["audio", "text"] = "audio"
    rubric: ShadowRubric = Field(default_factory=ShadowRubric)
    reference: ShadowFeatures | None = None
    user: ShadowFeatures


class ShadowDimensionScore(_ShadowModel):
    key: str
    label: str
    score: float = Field(ge=0.0, le=1.0)
    weight: float = Field(ge=0.0, le=5.0)
    used: bool
    detail: str


class ShadowScoreResponse(_ShadowModel):
    sentence_index: int
    mode: Literal["audio", "text"]
    total: float = Field(ge=0.0, le=1.0)
    passed: bool
    pass_score: float = Field(ge=PASS_SCORE_MIN, le=PASS_SCORE_MAX)
    dimensions: list[ShadowDimensionScore]
    gaps: list[str]
    items: list[DiagnosisItem]
    summary_line: str


class ShadowResultEntry(_ShadowModel):
    sentence_index: int = Field(ge=0)
    total: float = Field(ge=0.0, le=1.0)
    passed: bool
    dimensions: dict[str, float] = Field(default_factory=dict)
    mode: Literal["audio", "text"] = "audio"

    @field_validator("dimensions")
    @classmethod
    def check_dimensions(cls, value: dict[str, float]) -> dict[str, float]:
        for key, score in value.items():
            if key not in DIMENSION_ORDER:
                raise ValueError(f"unknown dimension key: {key}")
            if not math.isfinite(score) or not 0.0 <= score <= 1.0:
                raise ValueError("dimension scores must be within [0, 1]")
        return value


class ShadowSummaryRequest(_ShadowModel):
    session_id: str = Field(min_length=1)
    results: list[ShadowResultEntry] = Field(min_length=1, max_length=300)


class ShadowSummaryResponse(_ShadowModel):
    sentences_practiced: int
    sentences_passed: int
    average_total: float = Field(ge=0.0, le=1.0)
    dimensions: list[ShadowDimensionScore]
    strongest: str | None
    weakest: str | None
    summary: str
    next_steps: list[str]
    items: list[DiagnosisItem]


# ---------------------------------------------------------------------------
# Numeric helpers
# ---------------------------------------------------------------------------


def _clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def _clampf(value: Any, default: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if math.isfinite(number) else default


def _pearson(first: Sequence[float], second: Sequence[float]) -> float:
    """Pearson correlation of two equal-length contours; 0 when degenerate."""
    size = min(len(first), len(second))
    if size < 2:
        return 0.0
    xs = [float(value) for value in first[:size]]
    ys = [float(value) for value in second[:size]]
    mean_x = sum(xs) / size
    mean_y = sum(ys) / size
    cov = 0.0
    var_x = 0.0
    var_y = 0.0
    for x, y in zip(xs, ys):
        dx = x - mean_x
        dy = y - mean_y
        cov += dx * dy
        var_x += dx * dx
        var_y += dy * dy
    if var_x <= 1e-9 or var_y <= 1e-9:
        return 0.0
    return _clamp(cov / math.sqrt(var_x * var_y), -1.0, 1.0)


def _corr_score(correlation: float) -> float:
    """Map a correlation to 0..1: 0.15 or worse -> 0, 0.90 or better -> 1."""
    return _clamp((correlation - 0.15) / 0.75)


def _ratio_score(user_value: float, reference_value: float, tolerance: float) -> float:
    """Log2 closeness of two positive quantities; tolerance in octaves."""
    if reference_value <= 1e-6 or user_value <= 1e-6:
        return 0.0
    distance = abs(math.log2(user_value / reference_value))
    return _clamp(1.0 - distance / max(tolerance, 1e-6))


def _falloff_score(value: float, target: float, tolerance: float) -> float:
    """Closeness to an absolute target in octaves (text mode only)."""
    if value <= 1e-6:
        return 0.0
    distance = abs(math.log2(value / target))
    return _clamp(1.0 - distance / max(tolerance, 1e-6))


def _pct(value: float) -> str:
    return f"{round(_clamp(value) * 100)}%"


def _end_direction(slope: float) -> str:
    if slope <= -1.0:
        return "明显下降"
    if slope < -0.3:
        return "略降"
    if slope <= 0.3:
        return "较平"
    if slope < 1.0:
        return "略升"
    return "明显上升"


def _has_pitch(features: ShadowFeatures) -> bool:
    return features.f0_median_hz > 0 and features.voiced_ratio >= 0.05


# ---------------------------------------------------------------------------
# Dimension scoring
# ---------------------------------------------------------------------------


def _score_intonation(user: ShadowFeatures, ref: ShadowFeatures | None) -> tuple[float, str, bool]:
    if ref is None:
        return 0.0, "文稿模式没有原声录音，语调不参与评分。", False
    if not _has_pitch(ref) or not _has_pitch(user):
        return 0.0, "原句或跟读中未提取到稳定的音高走向，语调本项不计入。", False

    if ref.pitch_range_st < 0.8:
        contour = 1.0 if user.pitch_range_st < 1.8 else 0.4
    else:
        contour = _corr_score(_pearson(user.pitch_contour, ref.pitch_contour))

    range_score = _ratio_score(
        max(user.pitch_range_st, 0.4), max(ref.pitch_range_st, 0.8), 0.8
    )

    ref_slope = ref.end_slope_st
    user_slope = user.end_slope_st
    if abs(ref_slope) < 0.4:
        end_score = 1.0 if abs(user_slope) < 0.8 else 0.45
    elif ref_slope * user_slope <= 0:
        end_score = 0.2
    else:
        end_score = _clamp(
            1.0 - abs(user_slope - ref_slope) / max(abs(ref_slope), 2.0)
        )

    score = _clamp(0.5 * contour + 0.25 * range_score + 0.25 * end_score)
    detail = (
        f"音高起伏与原声走向贴合度 {_pct(contour)}；音高范围 {user.pitch_range_st:.1f} 半音"
        f"（原声 {ref.pitch_range_st:.1f} 半音）；句尾{_end_direction(user_slope)}"
        f"（原声{_end_direction(ref_slope)}）。"
    )
    return score, detail, True


def _score_pronunciation(user: ShadowFeatures, ref: ShadowFeatures | None) -> tuple[float, str, bool]:
    harmonic = _clamp((user.harmonicity - 0.30) / 0.55)
    if ref is not None:
        hf_score = _ratio_score(
            max(user.hf_ratio, 0.005), max(ref.hf_ratio, 0.02), 0.75
        )
        centroid_score = _ratio_score(
            max(user.centroid_hz, 150.0), max(ref.centroid_hz, 400.0), 0.6
        )
        harmonic_ref = max(ref.harmonicity, 0.55)
        harmonic_score = _clamp(user.harmonicity / harmonic_ref)
        score = _clamp(0.4 * hf_score + 0.3 * centroid_score + 0.3 * harmonic_score)
        detail = (
            f"高频能量占比 {_pct(user.hf_ratio)}（原声 {_pct(ref.hf_ratio)}）；"
            f"声音明亮度 {user.centroid_hz:.0f} Hz（原声 {ref.centroid_hz:.0f} Hz）；"
            f"嗓音稳定度 {user.harmonicity:.2f}（原声 {ref.harmonicity:.2f}）。"
        )
        return score, detail, True

    hf_score = _falloff_score(max(user.hf_ratio, 0.005), TEXT_TARGET_HF_RATIO, 1.2)
    centroid_score = _falloff_score(
        max(user.centroid_hz, 150.0), TEXT_TARGET_CENTROID_HZ, 1.2
    )
    score = _clamp(0.4 * harmonic + 0.3 * hf_score + 0.3 * centroid_score)
    detail = (
        f"文稿模式（未对比原声）：高频能量占比 {_pct(user.hf_ratio)}；"
        f"声音明亮度 {user.centroid_hz:.0f} Hz；嗓音稳定度 {user.harmonicity:.2f}。"
    )
    return score, detail, True


def _score_rhythm(user: ShadowFeatures, ref: ShadowFeatures | None) -> tuple[float, str, bool]:
    if ref is not None:
        duration_score = _ratio_score(
            max(user.active_sec, 0.2), max(ref.active_sec, 0.2), 0.35
        )
        energy_score = _corr_score(_pearson(user.energy_contour, ref.energy_contour))
        rate_score = _ratio_score(
            max(user.syllable_rate, 0.5), max(ref.syllable_rate, 0.5), 0.45
        )
        score = _clamp(0.4 * duration_score + 0.35 * energy_score + 0.25 * rate_score)
        detail = (
            f"有效发声 {user.active_sec:.1f} 秒（原声 {ref.active_sec:.1f} 秒）；"
            f"重音起伏贴合度 {_pct(energy_score)}；"
            f"音节速率 {user.syllable_rate:.1f} 个/秒（原声 {ref.syllable_rate:.1f} 个/秒）。"
        )
        return score, detail, True

    if user.word_count > 0:
        wpm = user.word_count / max(user.active_sec, 0.5) * 60.0
        rate_score = _falloff_score(max(wpm, 20.0), TEXT_TARGET_WPM, 0.45)
        rate_text = f"语速约 {wpm:.0f} 词/分钟（目标 {TEXT_TARGET_WPM:.0f} 词/分钟）"
    else:
        rate_score = _falloff_score(
            max(user.syllable_rate, 0.5), TEXT_TARGET_SYLLABLE_RATE, 0.6
        )
        rate_text = (
            f"音节速率 {user.syllable_rate:.1f} 个/秒"
            f"（目标 {TEXT_TARGET_SYLLABLE_RATE:.1f} 个/秒）"
        )
    dynamics_score = _clamp((user.energy_dynamics_db - 2.0) / 9.0)
    score = _clamp(0.7 * rate_score + 0.3 * dynamics_score)
    detail = (
        f"文稿模式（未对比原声）：有效发声 {user.active_sec:.1f} 秒；{rate_text}；"
        f"响度起伏 {user.energy_dynamics_db:.1f} dB。"
    )
    return score, detail, True


def _score_fluency(user: ShadowFeatures, ref: ShadowFeatures | None) -> tuple[float, str, bool]:
    pause_score = 1.0 - _clamp((user.pause_ratio - 0.10) / 0.30)
    longest_score = 1.0 - _clamp((user.max_pause_sec - 0.30) / 0.90)
    score = _clamp(0.6 * pause_score + 0.4 * longest_score)
    ref_part = f"（原声停顿占比 {_pct(ref.pause_ratio)}）" if ref is not None else ""
    detail = (
        f"停顿占比 {_pct(user.pause_ratio)}{ref_part}；"
        f"最长停顿 {user.max_pause_sec:.2f} 秒；句内停顿 {user.pause_count} 处。"
    )
    return score, detail, True


def _coverage_ratio(user: ShadowFeatures, ref: ShadowFeatures | None) -> float:
    if ref is not None and ref.active_sec > 0.05:
        return user.active_sec / ref.active_sec
    if user.word_count > 0:
        expected = user.word_count / (TEXT_TARGET_WPM / 60.0)
        return user.active_sec / max(expected, 0.5)
    return 1.0 if user.active_sec >= 0.8 else user.active_sec / 0.8


def _score_completeness(user: ShadowFeatures, ref: ShadowFeatures | None) -> tuple[float, str, bool]:
    ratio = _coverage_ratio(user, ref)
    score = _clamp(ratio / 0.9)
    if ref is not None and ref.active_sec > 0.05:
        detail = (
            f"有效发声 {user.active_sec:.1f} 秒，覆盖原句的 {_pct(min(ratio, 1.5) / 1.0)}"
            f"（按原句有效发声 {ref.active_sec:.1f} 秒计）。"
        )
    elif user.word_count > 0:
        expected = user.word_count / (TEXT_TARGET_WPM / 60.0)
        detail = (
            f"文稿模式：按 {user.word_count} 词估算需要约 {expected:.1f} 秒，"
            f"你的有效发声为 {user.active_sec:.1f} 秒，覆盖 {_pct(min(ratio, 1.5))}。"
        )
    else:
        detail = f"文稿模式：有效发声 {user.active_sec:.1f} 秒。"
    return score, detail, True


def _score_dimensions(
    request: ShadowScoreRequest,
) -> tuple[list[ShadowDimensionScore], dict[str, float]]:
    weights = request.rubric.weights.as_dict()
    user = request.user
    ref = request.reference if request.mode == "audio" else None
    scorers = {
        "intonation": _score_intonation,
        "pronunciation": _score_pronunciation,
        "rhythm": _score_rhythm,
        "fluency": _score_fluency,
        "completeness": _score_completeness,
    }
    dimensions: list[ShadowDimensionScore] = []
    raw_scores: dict[str, float] = {}
    available_keys: list[str] = []
    for key in DIMENSION_ORDER:
        score, detail, available = scorers[key](user, ref)
        weight = float(weights[key])
        used = available and weight > 0
        if available:
            available_keys.append(key)
        raw_scores[key] = score
        dimensions.append(
            ShadowDimensionScore(
                key=key,
                label=DIMENSION_LABEL[key],
                score=round(_clamp(score), 4),
                weight=weight,
                used=used,
                detail=detail,
            )
        )
    # Edge case: the rubric only weights a dimension that cannot be measured
    # in this mode (e.g. intonation in text mode). Fall back to equal weights
    # over the measurable dimensions so the total is still meaningful.
    if not any(item.used for item in dimensions) and available_keys:
        fallback_weight = round(1.0 / len(available_keys), 4)
        dimensions = [
            item.model_copy(update={"used": True, "weight": fallback_weight})
            if item.key in available_keys
            else item
            for item in dimensions
        ]
    return dimensions, raw_scores


def _weighted_total(dimensions: Sequence[ShadowDimensionScore]) -> float:
    used = [item for item in dimensions if item.used]
    weight_sum = sum(item.weight for item in used)
    if weight_sum <= 0:
        return 0.0
    return _clamp(sum(item.score * item.weight for item in used) / weight_sum)


# ---------------------------------------------------------------------------
# Gaps and plain-language lines
# ---------------------------------------------------------------------------


def _build_gaps(
    user: ShadowFeatures,
    ref: ShadowFeatures | None,
    dimensions: Sequence[ShadowDimensionScore],
) -> list[str]:
    by_key = {item.key: item for item in dimensions}
    gaps: list[str] = []

    intonation = by_key["intonation"]
    if intonation.used and intonation.score < 0.78 and ref is not None:
        parts: list[str] = []
        if ref.pitch_range_st >= 0.8:
            contour = _corr_score(_pearson(user.pitch_contour, ref.pitch_contour))
            if contour < 0.7:
                parts.append(f"音高起伏走向和原声不一致（贴合度 {_pct(contour)}）")
        if user.pitch_range_st < ref.pitch_range_st * 0.75:
            parts.append(
                f"音高起伏比原声平（{user.pitch_range_st:.1f} 对 {ref.pitch_range_st:.1f} 半音）"
            )
        elif user.pitch_range_st > ref.pitch_range_st * 1.35:
            parts.append(
                f"音高起伏比原声大（{user.pitch_range_st:.1f} 对 {ref.pitch_range_st:.1f} 半音）"
            )
        ref_slope = ref.end_slope_st
        user_slope = user.end_slope_st
        if abs(ref_slope) >= 0.4 and (ref_slope * user_slope <= 0 or abs(user_slope - ref_slope) > 1.2):
            parts.append(
                f"句尾原声{_end_direction(ref_slope)}，你读成{_end_direction(user_slope)}"
            )
        if parts:
            gaps.append("语调：" + "；".join(parts) + "。")

    pronunciation = by_key["pronunciation"]
    if pronunciation.used and pronunciation.score < 0.78:
        if ref is not None:
            gaps.append(
                "发音清晰：高频能量占比 "
                f"{_pct(user.hf_ratio)}（原声 {_pct(ref.hf_ratio)}），"
                f"声音明亮度 {user.centroid_hz:.0f} Hz（原声 {ref.centroid_hz:.0f} Hz）"
                f"{'，嗓子偏紧或音色发虚' if user.harmonicity < ref.harmonicity * 0.85 else ''}。"
            )
        else:
            gaps.append(
                "发音清晰：高频能量占比 "
                f"{_pct(user.hf_ratio)}、嗓音稳定度 {user.harmonicity:.2f}，吐字偏含糊。"
            )

    rhythm = by_key["rhythm"]
    if rhythm.used and rhythm.score < 0.78:
        if ref is not None:
            ratio = user.active_sec / max(ref.active_sec, 0.2)
            speed = "快" if ratio < 1 else "慢"
            energy = _corr_score(_pearson(user.energy_contour, ref.energy_contour))
            gaps.append(
                f"节奏：整句有效发声 {user.active_sec:.1f} 秒，比原声{speed} "
                f"{abs(ratio - 1.0) * 100:.0f}%（原声 {ref.active_sec:.1f} 秒）；"
                f"重音起伏贴合度 {_pct(energy)}。"
            )
        else:
            gaps.append(
                f"节奏：有效发声 {user.active_sec:.1f} 秒，语速和响度起伏偏离文稿目标。"
            )

    fluency = by_key["fluency"]
    if fluency.used and fluency.score < 0.78:
        ref_part = f"（原声 {_pct(ref.pause_ratio)}）" if ref is not None else ""
        gaps.append(
            f"流利：句中停顿占比 {_pct(user.pause_ratio)}{ref_part}，"
            f"最长一次停顿 {user.max_pause_sec:.2f} 秒。"
        )

    completeness = by_key["completeness"]
    if completeness.used and completeness.score < 0.78:
        ratio = _coverage_ratio(user, ref)
        gaps.append(
            f"完整度：有效发声只覆盖目标的 {_pct(min(ratio, 1.5) / 1.0)}，句尾可能没读完。"
        )
    return gaps


# ---------------------------------------------------------------------------
# OIS items (contract 4.3) through the shared banned-word fallback
# ---------------------------------------------------------------------------


def _dimension_observation(
    key: str,
    sentence_no: int,
    user: ShadowFeatures,
    ref: ShadowFeatures | None,
) -> str:
    if key == "intonation":
        assert ref is not None
        contour = (
            1.0
            if ref.pitch_range_st < 0.8 and user.pitch_range_st < 1.8
            else _corr_score(_pearson(user.pitch_contour, ref.pitch_contour))
        )
        return (
            f"第 {sentence_no} 句：你的音高起伏与原声走向贴合度 {_pct(contour)}，"
            f"音高范围 {user.pitch_range_st:.1f} 半音（原声 {ref.pitch_range_st:.1f} 半音），"
            f"句尾{_end_direction(user.end_slope_st)}（原声{_end_direction(ref.end_slope_st)}）。"
        )
    if key == "pronunciation":
        if ref is not None:
            return (
                f"第 {sentence_no} 句：清晰度指标为高频能量占比 {_pct(user.hf_ratio)}"
                f"（原声 {_pct(ref.hf_ratio)}）、声音明亮度 {user.centroid_hz:.0f} Hz"
                f"（原声 {ref.centroid_hz:.0f} Hz）、嗓音稳定度 {user.harmonicity:.2f}"
                f"（原声 {ref.harmonicity:.2f}）。"
            )
        return (
            f"第 {sentence_no} 句（文稿模式，未对比原声）：高频能量占比 {_pct(user.hf_ratio)}、"
            f"声音明亮度 {user.centroid_hz:.0f} Hz、嗓音稳定度 {user.harmonicity:.2f}。"
        )
    if key == "rhythm":
        if ref is not None:
            energy = _corr_score(_pearson(user.energy_contour, ref.energy_contour))
            return (
                f"第 {sentence_no} 句：有效发声 {user.active_sec:.1f} 秒（原声 {ref.active_sec:.1f} 秒），"
                f"重音起伏贴合度 {_pct(energy)}，音节速率 {user.syllable_rate:.1f} 个/秒"
                f"（原声 {ref.syllable_rate:.1f} 个/秒）。"
            )
        return (
            f"第 {sentence_no} 句（文稿模式，未对比原声）：有效发声 {user.active_sec:.1f} 秒，"
            f"音节速率 {user.syllable_rate:.1f} 个/秒，响度起伏 {user.energy_dynamics_db:.1f} dB。"
        )
    if key == "fluency":
        ref_part = f"（原声 {_pct(ref.pause_ratio)}）" if ref is not None else ""
        return (
            f"第 {sentence_no} 句：停顿占比 {_pct(user.pause_ratio)}{ref_part}，"
            f"最长停顿 {user.max_pause_sec:.2f} 秒，句内停顿 {user.pause_count} 处。"
        )
    ratio = _coverage_ratio(user, ref)
    if ref is not None:
        return (
            f"第 {sentence_no} 句：有效发声 {user.active_sec:.1f} 秒，"
            f"覆盖原句的 {_pct(min(ratio, 1.5) / 1.0)}（原句有效发声 {ref.active_sec:.1f} 秒）。"
        )
    return (
        f"第 {sentence_no} 句（文稿模式，未对比原声）：有效发声 {user.active_sec:.1f} 秒，"
        f"覆盖文稿目标的 {_pct(min(ratio, 1.5) / 1.0)}。"
    )


_DIMENSION_OIS_TEXT: dict[str, dict[str, str]] = {
    "intonation": {
        "impact": "听众听到的句尾走向和原声不同，原句想突出的词在你读来不够醒目。",
        "suggestion": (
            "在 0.00 秒处，把这一句跟着原声重读 3 遍，用上、下箭头标出原声最高和最低的词，"
            "再录 1 遍让音高起伏贴合度到 80 分以上。"
        ),
        "original": "这一句的语调走向",
        "replacement": "跟着原声标出高低词的读法",
        "criterion": "录 1 遍音高贴合度达到 80 分",
    },
    "pronunciation": {
        "impact": "词尾和辅音发虚时，听众要靠上下文猜词，关键信息容易被听漏。",
        "suggestion": (
            "在 0.00 秒处，把这一句放慢到原声的 80% 读 2 遍，每个词尾的辅音单独读 3 遍，"
            "再整句录 1 遍让清晰度指标到 80 分以上。"
        ),
        "original": "这一句的吐字清晰度",
        "replacement": "放慢到原声 80% 并单独读词尾辅音的读法",
        "criterion": "录 1 遍清晰度指标达到 80 分",
    },
    "rhythm": {
        "impact": "整句的轻重缓急和原声错位，听众抓不住原句要突出的词。",
        "suggestion": (
            "在 0.00 秒处，跟着原声按重音位置拍手打拍子读 3 遍，"
            "再录 1 遍让整句时长与原声相差不超过 10%。"
        ),
        "original": "这一句的节奏",
        "replacement": "跟着原声按重音打拍子的读法",
        "criterion": "录 1 遍整句时长与原声相差不超过 10%",
    },
    "fluency": {
        "impact": "句子被停顿切成几段，听众听到的是零散词组，不是完整的一句话。",
        "suggestion": (
            "在 0.00 秒处，把这一句按意群切成 2 段，每段一口气读完，"
            "连续录 2 遍让停顿占比降到 10% 以内。"
        ),
        "original": "这一句里的停顿",
        "replacement": "按意群切成 2 段的读法",
        "criterion": "录 2 遍停顿占比都在 10% 以内",
    },
    "completeness": {
        "impact": "句尾内容没有读出来，听众听不到完整的意思。",
        "suggestion": (
            "在 0.00 秒处，把这一句拆成两半各读 3 遍，再连起来录 1 遍，"
            "让有效发声时长达到目标的 90% 以上。"
        ),
        "original": "这一句没读完的部分",
        "replacement": "拆成两半再连起来的读法",
        "criterion": "录 1 遍有效发声时长达到目标的 90%",
    },
}


def _text_mode_voice(key: str, text: str, ref: ShadowFeatures | None) -> str:
    """In text mode replace original-speaker references with script targets."""
    if ref is not None:
        return text
    return (
        text.replace("跟着原声", "跟着文稿节奏")
        .replace("放慢到原声的 80%", "放慢到常速的 80%")
        .replace("按重音位置", "按文稿重音")
        .replace("与原声相差", "与估算时长相差")
        .replace("和原声错位", "偏离文稿目标")
        .replace("和原声不同", "偏离文稿目标")
    )


def _build_dim_item(
    key: str,
    sentence_no: int,
    user: ShadowFeatures,
    ref: ShadowFeatures | None,
    severity: Literal["low", "medium", "high"],
    item_number: int,
) -> DiagnosisItem:
    copy = _DIMENSION_OIS_TEXT[key]
    end = round(max(0.0, user.speech_sec or user.duration_sec or user.active_sec), 3)
    return build_rule_ois_item(
        diagnosis_id=f"diag-{item_number:04d}",
        dimension=DIMENSION_CONTRACT[key],  # type: ignore[arg-type]
        sub_skill=DIMENSION_SUB_SKILL[key],
        time_range=[0.0, end],
        observation=_dimension_observation(key, sentence_no, user, ref),
        impact=_text_mode_voice(key, copy["impact"], ref),
        suggestion=_text_mode_voice(key, copy["suggestion"], ref),
        evidence_ref=f"shadow-ref-{item_number:04d}",
        severity=severity,
        scaffold_level_required="L2",
        fallback_original_text=copy["original"],
        fallback_replacement_text=copy["replacement"],
        fallback_pass_criterion=copy["criterion"],
    )


def _build_praise_item(
    sentence_no: int,
    user: ShadowFeatures,
    ref: ShadowFeatures | None,
    total: float,
    pass_score: float,
) -> DiagnosisItem:
    end = round(max(0.0, user.speech_sec or user.duration_sec or user.active_sec), 3)
    mode_note = "" if ref is not None else "（文稿模式）"
    return build_rule_ois_item(
        diagnosis_id="diag-0001",
        dimension="fluency",
        sub_skill="B5",
        time_range=[0.0, end],
        observation=(
            f"第 {sentence_no} 句{mode_note}：各项指标贴近原声，综合 {round(total * 100)} 分"
            f"（过关线 {round(pass_score * 100)} 分）。"
        ),
        impact="听众听到的语调、节奏和清晰度与原声接近，这一句可以直接放进整段演讲。",
        suggestion="把这一句连着上一句读 2 遍，沿用这次的语调和停顿，再录 1 遍整段。",
        evidence_ref="shadow-ref-0001",
        severity="low",
        scaffold_level_required="L1",
        fallback_original_text="这一句的读法",
        fallback_replacement_text="沿用这次语调和停顿的读法",
        fallback_pass_criterion="连着上一句读 2 遍并录 1 遍整段",
    )


def _build_items(
    request: ShadowScoreRequest,
    dimensions: Sequence[ShadowDimensionScore],
    total: float,
) -> list[DiagnosisItem]:
    sentence_no = request.sentence_index + 1
    ref = request.reference if request.mode == "audio" else None
    used = [item for item in dimensions if item.used]
    weak = sorted(
        [item for item in used if item.score < 0.72],
        key=lambda item: item.score,
    )[:2]
    if not weak:
        if not used:
            return []
        return [
            _build_praise_item(sentence_no, request.user, ref, total, request.rubric.pass_score)
        ]
    items: list[DiagnosisItem] = []
    for index, dim in enumerate(weak, start=1):
        severity = "high" if dim.score < 0.5 else "medium"
        items.append(
            _build_dim_item(
                dim.key,
                sentence_no,
                request.user,
                ref,
                severity,  # type: ignore[arg-type]
                index,
            )
        )
    return items


def _summary_line(dimensions: Sequence[ShadowDimensionScore], total: float, passed: bool) -> str:
    used = [item for item in dimensions if item.used]
    if not used:
        return "本次没有可用于评分的维度。"
    best = max(used, key=lambda item: item.score)
    worst = min(used, key=lambda item: item.score)
    verdict = "达到过关线" if passed else "还没到过关线"
    return (
        f"综合 {round(total * 100)} 分，{verdict}；最强项「{best.label}」"
        f"{round(best.score * 100)} 分，最需要补的是「{worst.label}」{round(worst.score * 100)} 分。"
    )


# ---------------------------------------------------------------------------
# Public entry points
# ---------------------------------------------------------------------------


def score_shadow_sentence(request: ShadowScoreRequest) -> ShadowScoreResponse:
    """Score one shadowed sentence against the original speaker features."""
    dimensions, _ = _score_dimensions(request)
    total = _weighted_total(dimensions)
    pass_score = float(request.rubric.pass_score)
    passed = total >= pass_score
    gaps = _build_gaps(request.user, request.reference if request.mode == "audio" else None, dimensions)
    items = _build_items(request, dimensions, total)
    return ShadowScoreResponse(
        sentence_index=request.sentence_index,
        mode=request.mode,
        total=round(total, 4),
        passed=passed,
        pass_score=pass_score,
        dimensions=dimensions,
        gaps=gaps,
        items=items,
        summary_line=_summary_line(dimensions, total, passed),
    )


_NEXT_STEP_BY_DIMENSION: dict[str, str] = {
    "intonation": "挑 1 句原声，用上、下箭头标出最高和最低的词，跟着原声读 3 遍后再录 1 遍。",
    "pronunciation": "把词尾辅音单独读 3 遍，再把整句放慢到原声的 80% 读 2 遍。",
    "rhythm": "跟着原声按重音拍手打拍子读 3 遍，让整句时长与原声相差不超过 10%。",
    "fluency": "把 1 句按意群切成 2 段，每段一口气读完，连续录 2 遍核对停顿占比。",
    "completeness": "把 1 句拆成两半各读 3 遍，再连起来读 1 遍，确认句尾完整。",
}

_WEAKEST_ADVICE: dict[str, str] = {
    "intonation": "下一步先练音高起伏：跟着原声的升降走势读，重点听句尾。",
    "pronunciation": "下一步先练吐字：把词尾辅音读清楚，再放慢整句核对。",
    "rhythm": "下一步先练节奏：跟原声对齐整句时长和重音位置。",
    "fluency": "下一步先练连贯：把句子按意群切段，一段一口气读完。",
    "completeness": "下一步先练完整度：确认每一句的句尾都读出来。",
}


def summarize_shadow(request: ShadowSummaryRequest) -> ShadowSummaryResponse:
    """Aggregate practised sentence results into an experience summary."""
    entries = list(request.results)
    count = len(entries)
    passed_count = sum(1 for entry in entries if entry.passed)
    average_total = round(sum(entry.total for entry in entries) / count, 4)

    sums: dict[str, float] = {key: 0.0 for key in DIMENSION_ORDER}
    counts: dict[str, int] = {key: 0 for key in DIMENSION_ORDER}
    for entry in entries:
        for key, value in entry.dimensions.items():
            if key in sums:
                sums[key] += float(value)
                counts[key] += 1

    dimensions: list[ShadowDimensionScore] = []
    for key in DIMENSION_ORDER:
        if counts[key] == 0:
            continue
        avg = _clamp(sums[key] / counts[key])
        dimensions.append(
            ShadowDimensionScore(
                key=key,
                label=DIMENSION_LABEL[key],
                score=round(avg, 4),
                weight=0.0,
                used=True,
                detail=f"练到的 {counts[key]} 句平均 {round(avg * 100)} 分。",
            )
        )

    strongest = max(dimensions, key=lambda item: item.score).key if dimensions else None
    weakest = min(dimensions, key=lambda item: item.score).key if dimensions else None
    has_text_mode = any(entry.mode == "text" for entry in entries)

    dim_text = "、".join(
        f"{item.label} {round(item.score * 100)} 分" for item in dimensions
    )
    weakest_label = DIMENSION_LABEL[weakest] if weakest else ""
    strongest_label = DIMENSION_LABEL[strongest] if strongest else ""
    advice = _WEAKEST_ADVICE.get(weakest or "", "")
    mode_note = "本次包含文稿模式，未对比原声语调。" if has_text_mode else ""
    summary = (
        f"这次一共练了 {count} 句，{passed_count} 句过线，平均 {round(average_total * 100)} 分。"
        f"各维度平均：{dim_text}。与目标差距最小的是「{strongest_label}」，"
        f"差距最大的是「{weakest_label}」。{advice}{mode_note}"
    )

    next_steps: list[str] = []
    if weakest:
        next_steps.append(_NEXT_STEP_BY_DIMENSION[weakest])
    ordered = sorted(dimensions, key=lambda item: item.score)
    if len(ordered) > 1:
        second = ordered[1].key
        if second != weakest:
            next_steps.append(_NEXT_STEP_BY_DIMENSION[second])
    next_steps.append("把过线的句子连起来跟读 1 遍并录音，核对整段的语调和停顿是否稳定。")

    items: list[DiagnosisItem] = []
    if weakest:
        weakest_dim = next(item for item in dimensions if item.key == weakest)
        severity: Literal["low", "medium", "high"]
        if average_total < 0.55:
            severity = "high"
        elif average_total < 0.75 or weakest_dim.score < 0.6:
            severity = "medium"
        else:
            severity = "low"
        end_sec = float(count)
        items.append(
            build_rule_ois_item(
                diagnosis_id="diag-0001",
                dimension=DIMENSION_CONTRACT[weakest],  # type: ignore[arg-type]
                sub_skill=DIMENSION_SUB_SKILL[weakest],
                time_range=[0.0, end_sec],
                observation=(
                    f"本次影子跟读共练 {count} 句，平均 {round(average_total * 100)} 分，"
                    f"{passed_count} 句过线；各维度平均：{dim_text}。"
                ),
                impact=(
                    f"「{weakest_label}」是与目标差距最大的维度，"
                    "它会直接决定整段听起来像不像原声。"
                ),
                suggestion=_WEAKEST_NEXT_STEP_SENTENCE.get(weakest, next_steps[0]),
                evidence_ref="shadow-ref-0001",
                severity=severity,
                scaffold_level_required="L2",
                fallback_original_text=f"整段里{weakest_label}最弱的句子",
                fallback_replacement_text=_NEXT_STEP_BY_DIMENSION[weakest],
                fallback_pass_criterion="按下一步练 3 遍后重录并达到过关线",
            )
        )

    return ShadowSummaryResponse(
        sentences_practiced=count,
        sentences_passed=passed_count,
        average_total=average_total,
        dimensions=dimensions,
        strongest=strongest,
        weakest=weakest,
        summary=summary,
        next_steps=next_steps,
        items=items,
    )


_WEAKEST_NEXT_STEP_SENTENCE: dict[str, str] = {
    "intonation": (
        "在整段里挑音高起伏最不贴合原声的 1 句，跟着原声标出最高和最低的词，"
        "读 3 遍后重录 1 遍并核对音高贴合度到 80 分以上。"
    ),
    "pronunciation": (
        "在整段里挑吐字最含糊的 1 句，放慢到原声的 80% 读 2 遍，"
        "词尾辅音单独读 3 遍，再整句重录 1 遍。"
    ),
    "rhythm": (
        "在整段里挑时长差最大的 1 句，跟着原声拍手打拍子读 3 遍，"
        "再重录 1 遍让整句时长与原声相差不超过 10%。"
    ),
    "fluency": (
        "在整段里挑停顿最长的 1 句，按意群切成 2 段，每段一口气读完，"
        "连续录 2 遍让停顿占比降到 10% 以内。"
    ),
    "completeness": (
        "在整段里挑句尾没读完的 1 句，拆成两半各读 3 遍，再连起来重录 1 遍。"
    ),
}


__all__ = [
    "DIMENSION_CONTRACT",
    "DIMENSION_LABEL",
    "DIMENSION_ORDER",
    "DIMENSION_SUB_SKILL",
    "ShadowDimensionScore",
    "ShadowFeatures",
    "ShadowResultEntry",
    "ShadowRubric",
    "ShadowScoreRequest",
    "ShadowScoreResponse",
    "ShadowSummaryRequest",
    "ShadowSummaryResponse",
    "ShadowWeights",
    "score_shadow_sentence",
    "summarize_shadow",
]
