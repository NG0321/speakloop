"""Visual and gesture diagnosis using aggregate, non-media metrics.

The module never stores image or video data. It converts visual ratios into
contract-compatible DiagnosisItems and applies rule-first suggestions from the
shared solutions knowledge base.
"""
from __future__ import annotations

import json
import logging
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from ..schemas import DiagnosisItem
from .ois_generator import build_rule_ois_item, find_forbidden_phrases

logger = logging.getLogger(__name__)

DEFAULT_BENCHMARKS_PATH = (
    Path(__file__).resolve().parents[3] / "data" / "visual_benchmarks.json"
)
DEFAULT_SOLUTIONS_PATH = (
    Path(__file__).resolve().parents[3] / "data" / "solutions.json"
)
MAX_SUGGESTION_CHARS = 200

_DEFAULT_BENCHMARKS = {
    "min_eye_contact_ratio": 0.6,
    "max_head_down_ratio": 0.3,
    "min_gesture_activity": 0.2,
    "min_expression_variety": 0.25,
}
_PROBLEM_BY_SKILL = {
    "skill-visual-gaze": "PROB-005",
    "skill-visual-gesture": "PROB-006",
    "skill-visual-expression": "PROB-011",
}


@dataclass(frozen=True, slots=True)
class VisualBenchmarks:
    """Validated thresholds loaded from data/visual_benchmarks.json."""

    min_eye_contact_ratio: float
    max_head_down_ratio: float
    min_gesture_activity: float
    min_expression_variety: float


@dataclass(frozen=True, slots=True)
class ProblemSolution:
    """One validated solution entry used by visual diagnosis."""

    problem_id: str
    action_suggestion: str
    solution_steps: tuple[str, ...]


def _read_json(path: str | Path) -> Any | None:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        logger.warning("Visual JSON could not be read from %s: %s", path, exc)
        return None


def _safe_ratio(value: Any, default: float, label: str) -> float:
    if isinstance(value, bool):
        logger.warning("Visual metric %s is boolean; using %.3f", label, default)
        return default
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        logger.warning("Visual metric %s is invalid; using %.3f", label, default)
        return default
    if not math.isfinite(parsed) or not 0.0 <= parsed <= 1.0:
        logger.warning(
            "Visual metric %s is outside [0, 1]; using %.3f",
            label,
            default,
        )
        return default
    return parsed


def _load_benchmarks(
    benchmarks: Mapping[str, Any] | None,
    path: str | Path,
) -> VisualBenchmarks:
    raw = benchmarks if isinstance(benchmarks, Mapping) else _read_json(path)
    source: Mapping[str, Any] = raw if isinstance(raw, Mapping) else {}
    if not source:
        logger.warning(
            "Visual benchmarks unavailable; using default thresholds."
        )

    values: dict[str, float] = {}
    for key, default in _DEFAULT_BENCHMARKS.items():
        values[key] = _safe_ratio(
            source.get(key, default),
            default,
            key,
        )
    return VisualBenchmarks(
        min_eye_contact_ratio=values["min_eye_contact_ratio"],
        max_head_down_ratio=values["max_head_down_ratio"],
        min_gesture_activity=values["min_gesture_activity"],
        min_expression_variety=values["min_expression_variety"],
    )


def _load_solutions(path: str | Path) -> dict[str, ProblemSolution]:
    raw = _read_json(path)
    entries = raw.get("problems") if isinstance(raw, Mapping) else None
    if not isinstance(entries, list):
        logger.warning(
            "Visual solutions unavailable; using safe fallback templates."
        )
        return {}

    solutions: dict[str, ProblemSolution] = {}
    for entry in entries:
        if not isinstance(entry, Mapping):
            continue
        problem_id = str(entry.get("problem_id", "")).strip()
        action = str(entry.get("action_suggestion", "")).strip()
        raw_steps = entry.get("solution_steps")
        if (
            not problem_id
            or not action
            or not isinstance(raw_steps, list)
        ):
            continue
        steps = tuple(
            str(step).strip() for step in raw_steps if str(step).strip()
        )
        if steps:
            solutions[problem_id] = ProblemSolution(
                problem_id=problem_id,
                action_suggestion=action,
                solution_steps=steps,
            )
    return solutions


def _normalise_duration(value: Any, fallback: float = 0.0) -> float:
    if isinstance(value, bool):
        return fallback
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(parsed) or parsed < 0:
        logger.warning(
            "Visual duration_sec is invalid; using %.3f",
            fallback,
        )
        return fallback
    return parsed


def _minimal_action_suggestion(start_sec: float) -> str:
    return (
        f"在 {start_sec:.2f} 秒处停 0.5 秒，再面对镜头完整完成 1 个动作；"
        "连续录 3 遍，每遍只保留 1 个清晰动作。"
    )


def _expression_suggestion(start_sec: float) -> str:
    return (
        f"在 {start_sec:.2f} 秒处面对镜头完成 1 次自然微笑，再保持 2 秒；"
        "连续录 3 遍，每遍在 2 个要点句切换 1 次表情。"
    )


def _compose_solution_suggestion(
    solution: ProblemSolution | None,
    start_sec: float,
) -> tuple[str, bool]:
    if solution is None:
        return _minimal_action_suggestion(start_sec), True

    suggestion = (
        f"{solution.action_suggestion} 步骤："
        f"{'；'.join(solution.solution_steps)}"
    )
    if (
        len(suggestion) <= MAX_SUGGESTION_CHARS
        and not find_forbidden_phrases(suggestion)
    ):
        return suggestion, False
    return _minimal_action_suggestion(start_sec), True


def _build_visual_item(
    *,
    item_number: int,
    sub_skill: str,
    time_range: Sequence[float],
    observation: str,
    impact: str,
    solution: ProblemSolution | None,
    severity: Literal["low", "medium", "high"],
    expression: bool = False,
) -> DiagnosisItem:
    start_sec = float(time_range[0])
    if expression:
        # Prefer the rule-based solution (PROB-011) when it is available and
        # banword-clean; otherwise fall back to the expression-specific text.
        if solution is not None:
            suggestion, fallback_used = _compose_solution_suggestion(
                solution,
                start_sec,
            )
            if fallback_used:
                # Solution hit a banword or length limit; use the original
                # expression fallback and re-check it against the banword list.
                suggestion = _expression_suggestion(start_sec)
                fallback_used = bool(find_forbidden_phrases(suggestion))
        else:
            suggestion = _expression_suggestion(start_sec)
            fallback_used = bool(find_forbidden_phrases(suggestion))
    else:
        suggestion, fallback_used = _compose_solution_suggestion(
            solution,
            start_sec,
        )

    final_observation = observation
    scaffold_level: Literal["L1", "L2", "L3", "L4"] = "L2"
    if fallback_used:
        final_observation = f"{final_observation.rstrip()}（模板生成）"
        scaffold_level = "L4"

    return build_rule_ois_item(
        diagnosis_id=f"diag-{1000 + item_number:04d}",
        dimension="content",
        sub_skill=sub_skill,
        time_range=time_range,
        observation=final_observation,
        impact=impact,
        suggestion=suggestion,
        evidence_ref=f"frame-ref-{item_number:04d}",
        severity=severity,
        scaffold_level_required=scaffold_level,
        fallback_original_text="当前画面动作",
        fallback_replacement_text="面对镜头完整完成 1 个动作",
        fallback_pass_criterion="连续 3 遍都完成该动作",
    )


def _metric(metrics: Mapping[str, Any], key: str, default: float) -> float:
    if key not in metrics:
        return default
    return _safe_ratio(metrics.get(key), default, key)


def diagnose_visual(
    visual_metrics: dict[str, Any],
    duration_sec: float = 0.0,
    *,
    benchmarks: Mapping[str, Any] | None = None,
    benchmarks_path: str | Path = DEFAULT_BENCHMARKS_PATH,
    solutions_path: str | Path = DEFAULT_SOLUTIONS_PATH,
) -> list[DiagnosisItem]:
    """Generate visual DiagnosisItems from aggregate metrics.

    Preferred call:
        diagnose_visual(visual_metrics, duration_sec)

    For compatibility with the repository visual data test, a benchmark mapping
    may be passed as the second positional argument.
    """
    if not isinstance(visual_metrics, Mapping):
        logger.warning("visual_metrics must be a mapping; returning no items.")
        return []

    if isinstance(duration_sec, Mapping):
        if benchmarks is None:
            benchmarks = duration_sec
        duration = _normalise_duration(
            visual_metrics.get("duration_sec", 2.0),
            fallback=2.0,
        )
    else:
        duration = _normalise_duration(
            duration_sec,
            fallback=_normalise_duration(
                visual_metrics.get("duration_sec", 0.0),
                fallback=0.0,
            ),
        )

    thresholds = _load_benchmarks(benchmarks, benchmarks_path)
    solutions = _load_solutions(solutions_path)
    time_range = [0.0, duration]
    duration_label = f"0.00—{duration:.2f} 秒"

    eye_contact = _metric(
        visual_metrics,
        "eye_contact_ratio",
        1.0,
    )
    head_down = _metric(
        visual_metrics,
        "head_down_ratio",
        0.0,
    )
    gesture_activity = _metric(
        visual_metrics,
        "gesture_activity",
        1.0,
    )
    expression_variety = _metric(
        visual_metrics,
        "expression_variety",
        1.0,
    )

    items: list[DiagnosisItem] = []

    if eye_contact < thresholds.min_eye_contact_ratio:
        items.append(
            _build_visual_item(
                item_number=len(items) + 1,
                sub_skill="skill-visual-gaze",
                time_range=time_range,
                observation=(
                    f"{duration_label}内，eye_contact_ratio 为 "
                    f"{eye_contact:.2f}，低于阈值 "
                    f"{thresholds.min_eye_contact_ratio:.2f}。"
                ),
                impact=(
                    "听众在这段时间里得不到稳定的镜头交流，"
                    "关键句的面部确认被中断。"
                ),
                solution=solutions.get(
                    _PROBLEM_BY_SKILL["skill-visual-gaze"]
                ),
                severity=(
                    "high"
                    if eye_contact
                    < thresholds.min_eye_contact_ratio * 0.67
                    else "medium"
                ),
            )
        )

    if head_down > thresholds.max_head_down_ratio:
        items.append(
            _build_visual_item(
                item_number=len(items) + 1,
                sub_skill="skill-visual-gaze",
                time_range=time_range,
                observation=(
                    f"{duration_label}内，head_down_ratio 为 "
                    f"{head_down:.2f}，高于阈值 "
                    f"{thresholds.max_head_down_ratio:.2f}。"
                ),
                impact=(
                    "听众在这段时间里看不到面部表情，"
                    "语句之间的回应线索被遮住。"
                ),
                solution=solutions.get(
                    _PROBLEM_BY_SKILL["skill-visual-gaze"]
                ),
                severity=(
                    "high"
                    if head_down > thresholds.max_head_down_ratio * 1.67
                    else "medium"
                ),
            )
        )

    if gesture_activity < thresholds.min_gesture_activity:
        items.append(
            _build_visual_item(
                item_number=len(items) + 1,
                sub_skill="skill-visual-gesture",
                time_range=time_range,
                observation=(
                    f"{duration_label}内，gesture_activity 为 "
                    f"{gesture_activity:.2f}，低于阈值 "
                    f"{thresholds.min_gesture_activity:.2f}。"
                ),
                impact=(
                    "听众在这段时间里没有可见动作配合，"
                    "只能依靠语音区分要点层次。"
                ),
                solution=solutions.get(
                    _PROBLEM_BY_SKILL["skill-visual-gesture"]
                ),
                severity=(
                    "high"
                    if gesture_activity
                    < thresholds.min_gesture_activity * 0.5
                    else "medium"
                ),
            )
        )

    if expression_variety < thresholds.min_expression_variety:
        items.append(
            _build_visual_item(
                item_number=len(items) + 1,
                sub_skill="skill-visual-expression",
                time_range=time_range,
                observation=(
                    f"{duration_label}内，expression_variety 为 "
                    f"{expression_variety:.2f}，低于阈值 "
                    f"{thresholds.min_expression_variety:.2f}。"
                ),
                impact=(
                    "听众在这段时间里看不到表情变化，"
                    "只能依靠文字判断说话态度。"
                ),
                solution=solutions.get(
                    _PROBLEM_BY_SKILL["skill-visual-expression"]
                ),
                severity="low",
                expression=True,
            )
        )

    return items


__all__ = [
    "DEFAULT_BENCHMARKS_PATH",
    "DEFAULT_SOLUTIONS_PATH",
    "MAX_SUGGESTION_CHARS",
    "VisualBenchmarks",
    "diagnose_visual",
]
