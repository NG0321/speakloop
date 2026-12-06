"""Rule-first OIS generation and banned-word fallback.

The contract requires the complete forbidden-word list to live in one module.
This module owns that list and only exposes contract-compatible helpers.
"""
from __future__ import annotations

import math
from typing import Literal, Sequence

from ..schemas import DiagnosisItem

# PROJECT_CONTRACT.md section 5.2 is the only source for this list.
FORBIDDEN_PHRASES: tuple[str, ...] = (
    "注意",
    "加强",
    "提高",
    "提升",
    "改善",
    "优化",
    "注重",
    "强调",
    "尽量",
    "尽可能",
    "适当",
    "多",
    "少",
    "基本上",
    "大概",
    "差不多",
    "加油",
    "继续保持",
    "不错",
    "很好",
    "做得好",
    "想想",
    "体会",
    "感受一下",
    "自己琢磨",
    "找感觉",
)

TEMPLATE_MARKER = "（模板生成）"


class OISValidationError(ValueError):
    """Raised when an OIS bundle cannot satisfy the contract."""


def find_forbidden_phrases(text: str) -> list[str]:
    """Return unique forbidden phrases found in text, in contract order."""
    return [phrase for phrase in FORBIDDEN_PHRASES if phrase in text]


def format_template_suggestion(
    *,
    start_sec: float,
    original_text: str,
    replacement_text: str,
    pass_criterion: str,
) -> str:
    """Build the exact executable fallback shape from contract section 5.3."""
    original = original_text.strip()
    replacement = replacement_text.strip()
    criterion = pass_criterion.strip()
    if not original or not replacement or not criterion:
        raise OISValidationError(
            "original_text, replacement_text and pass_criterion must not be blank"
        )
    if not math.isfinite(start_sec) or start_sec < 0:
        raise OISValidationError("start_sec must be a finite non-negative value")
    for label, value in (
        ("original_text", original),
        ("replacement_text", replacement),
        ("pass_criterion", criterion),
    ):
        if find_forbidden_phrases(value):
            raise OISValidationError(
                f"{label} must not contain a forbidden phrase"
            )
    return (
        f"在 {start_sec:.2f} 秒处，把“{original}”改写为“{replacement}”，"
        f"并朗读 3 遍达到“{criterion}”。"
    )


def validate_ois_item(item: DiagnosisItem) -> list[str]:
    """Return contract violations without changing the supplied item."""
    violations: list[str] = []
    if not item.observation.strip():
        violations.append("observation must not be blank")
    if not item.impact.strip():
        violations.append("impact must not be blank")
    if not item.suggestion.strip():
        violations.append("suggestion must not be blank")
    if (
        len(item.time_range) != 2
        or any(not math.isfinite(value) for value in item.time_range)
        or item.time_range[0] < 0
        or item.time_range[0] > item.time_range[1]
    ):
        violations.append("time_range must be two finite ordered non-negative seconds")
    for phrase in find_forbidden_phrases(item.suggestion):
        violations.append(f"suggestion contains forbidden phrase: {phrase}")
    return violations


def apply_ois_fallback(
    item: DiagnosisItem,
    *,
    original_text: str,
    replacement_text: str,
    pass_criterion: str,
) -> DiagnosisItem:
    """Return the original item or replace only its suggestion with a template."""
    violations = validate_ois_item(item)
    if not violations:
        return item

    non_banword_violations = [
        violation
        for violation in violations
        if not violation.startswith("suggestion contains forbidden phrase:")
    ]
    if non_banword_violations:
        raise OISValidationError("; ".join(non_banword_violations))

    suggestion = format_template_suggestion(
        start_sec=item.time_range[0],
        original_text=original_text,
        replacement_text=replacement_text,
        pass_criterion=pass_criterion,
    )
    observation = item.observation.rstrip()
    if TEMPLATE_MARKER not in observation:
        observation = f"{observation}{TEMPLATE_MARKER}"

    return DiagnosisItem.model_validate(
        {
            **item.model_dump(),
            "observation": observation,
            "suggestion": suggestion,
            "scaffold_level_required": "L4",
        }
    )


def build_rule_ois_item(
    *,
    diagnosis_id: str,
    dimension: Literal["pronunciation", "fluency", "prosody", "content"],
    sub_skill: str,
    time_range: Sequence[float],
    observation: str,
    impact: str,
    suggestion: str,
    evidence_ref: str,
    severity: Literal["low", "medium", "high"],
    scaffold_level_required: Literal["L1", "L2", "L3", "L4"],
    fallback_original_text: str,
    fallback_replacement_text: str,
    fallback_pass_criterion: str,
) -> DiagnosisItem:
    """Build one rule-templated item and apply fallback when necessary."""
    if len(time_range) != 2:
        raise OISValidationError("time_range must contain exactly two values")

    item = DiagnosisItem(
        id=diagnosis_id,
        dimension=dimension,
        sub_skill=sub_skill,
        time_range=[float(time_range[0]), float(time_range[1])],
        observation=observation,
        impact=impact,
        suggestion=suggestion,
        evidence_ref=evidence_ref,
        severity=severity,
        scaffold_level_required=scaffold_level_required,
    )
    return apply_ois_fallback(
        item,
        original_text=fallback_original_text,
        replacement_text=fallback_replacement_text,
        pass_criterion=fallback_pass_criterion,
    )


__all__ = [
    "FORBIDDEN_PHRASES",
    "OISValidationError",
    "TEMPLATE_MARKER",
    "apply_ois_fallback",
    "build_rule_ois_item",
    "find_forbidden_phrases",
    "format_template_suggestion",
    "validate_ois_item",
]
