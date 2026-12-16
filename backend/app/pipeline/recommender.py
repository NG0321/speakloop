"""History-based micro-drill recommendation (pure functions + in-memory history).

Only numeric/categorical facts from DiagnosisItem are remembered: dimension,
sub_skill, severity and issue tags extracted from observation/suggestion text.
Raw audio, transcripts and any personal data are never stored here. v1 keeps
history in memory only; no database is involved.
"""

from __future__ import annotations

from collections import Counter
from typing import Any, Iterable

# Keyword -> canonical issue tag. Matching is substring based, case-insensitive,
# over observation + suggestion only. These are analysis hints, not OIS text.
_TAG_PATTERNS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("filler", ("filler", "填充词", "um", "uh", "filled pause")),
    ("pause", ("pause", "停顿", "静默", "silence")),
    ("speech_rate", ("wpm", "语速", "speech rate", "pace", "速率")),
    ("pronunciation", ("pronunciation", "发音", "音素", "词首", "pronounce", "consonant", "/θ/", "/s/")),
    ("word_stress", ("stress", "重音", "重读", "accent")),
    ("content", ("content", "内容", "覆盖", "coverage", "钩子", "hook")),
    ("expression", ("expression", "表情", "variety", "面部表情", "微笑")),
    ("low_confidence", ("low confidence", "低置信", "置信度")),
)

# canonical tag -> human-readable Chinese phrase used in recommendation text.
_TAG_LABELS = {
    "filler": "填充词密集",
    "pause": "长停顿",
    "speech_rate": "语速不稳",
    "pronunciation": "发音偏差",
    "word_stress": "重音偏移",
    "content": "内容覆盖不足",
    "expression": "表情变化不足",
    "low_confidence": "低置信词",
}

# Status priority mirror of main._STATUS_PRIORITY (kept here to stay pure).
_STATUS_PRIORITY = {
    "needs_review": 0,
    "not_started": 1,
    "practicing": 2,
    "mastered": 3,
}


def extract_issue_tags(observation: str, suggestion: str, dimension: str = "") -> list[str]:
    """Extract canonical issue tags from one diagnosis item's text.

    Pure function: no I/O, no mutation. Dimension is used as a fallback hint
    only when no text keyword matches.
    """
    text = f"{observation or ''} {suggestion or ''}".lower()
    found: list[str] = []
    for tag, patterns in _TAG_PATTERNS:
        if any(pattern.lower() in text for pattern in patterns):
            found.append(tag)
    if not found and dimension:
        hint = {
            "fluency": "filler",
            "pronunciation": "pronunciation",
            "prosody": "pause",
            "content": "content",
        }.get(dimension)
        if hint:
            found.append(hint)
    return found


def record_history(
    history: list[dict[str, Any]],
    items: Iterable[Any],
    session_id: str,
) -> None:
    """Append diagnosis facts to the shared in-memory history list.

    Mutates the given list (explicit in-memory v1 state) and stores no audio.
    Each entry: session_id, dimension, sub_skill, severity, tags.
    """
    for item in items:
        observation = _field(item, "observation", "")
        suggestion = _field(item, "suggestion", "")
        history.append(
            {
                "session_id": session_id,
                "dimension": _field(item, "dimension", ""),
                "sub_skill": _field(item, "sub_skill", ""),
                "severity": _field(item, "severity", ""),
                "tags": extract_issue_tags(
                    observation,
                    suggestion,
                    _field(item, "dimension", ""),
                ),
            }
        )


def issue_frequencies(history: list[dict[str, Any]], limit: int = 3) -> list[tuple[str, int]]:
    """Return the most frequent issue tags as [(tag, count)], high first."""
    counter: Counter[str] = Counter()
    for entry in history:
        for tag in entry.get("tags", []):
            counter[tag] += 1
    return counter.most_common(limit)


def _field(obj: Any, name: str, default: Any) -> Any:
    """Read a Pydantic attribute or dict key uniformly."""
    if isinstance(obj, dict):
        return obj.get(name, default)
    value = getattr(obj, name, default)
    return default if value is None else value


def _severity_bonus(history: list[dict[str, Any]]) -> dict[str, int]:
    """Weight recent high-severity issues by sub_skill for tie-breaking."""
    bonus: dict[str, int] = {}
    for entry in history:
        if entry.get("severity") == "high":
            skill = entry.get("sub_skill", "")
            if skill:
                bonus[skill] = bonus.get(skill, 0) + 2
    return bonus


def score_drills(
    drills: list[Any],
    history: list[dict[str, Any]],
    skill_states: dict[str, Any],
    fail_counts: dict[str, int],
) -> list[tuple[float, Any]]:
    """Score drills for recommendation, high score first.

    Score combines: frequent issue tags matched against recommend_tags and
    related_sub_skill, SkillState status priority, and recent failure / low
    score signals. Pure with respect to the given drills (no mutation).
    """
    top_issues = issue_frequencies(history)
    top_tags = {tag for tag, _ in top_issues}
    high_severity = _severity_bonus(history)

    scored: list[tuple[float, Any]] = []
    for drill in drills:
        score = 0.0
        tags = _field(drill, "recommend_tags", None) or []
        matched = [tag for tag in tags if tag in top_tags]
        score += 4.0 * len(matched)

        sub_skill = _field(drill, "related_sub_skill", "")
        state = skill_states.get(sub_skill)
        status = getattr(state, "status", "not_started") if state is not None else "not_started"
        score += float(3 - _STATUS_PRIORITY.get(status, 4))

        last_score = getattr(state, "last_score", None) if state is not None else None
        if isinstance(last_score, (int, float)) and last_score < 0.6:
            score += 1.5
        score += min(fail_counts.get(sub_skill, 0), 3) * 0.5
        score += high_severity.get(sub_skill, 0)

        scored.append((score, drill))

    # Stable sort keeps original order for equal scores (deterministic v1).
    scored.sort(key=lambda pair: -pair[0])
    return scored


def describe_issues(tags: list[str]) -> str:
    """Human-readable summary of the top issues for the overall reason text."""
    return "、".join(_TAG_LABELS.get(tag, tag) for tag in tags)
