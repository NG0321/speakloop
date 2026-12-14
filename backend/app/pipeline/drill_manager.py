"""Micro-drill configuration loader.

Reads data/micro_drills.json from the project root and validates every entry
against the DrillUnit schema defined in backend.app.main. No database and no
mutable state live in this module.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import ValidationError

# backend/app/pipeline/drill_manager.py -> parents[3] is the project root.
DRILLS_PATH = Path(__file__).resolve().parents[3] / "data" / "micro_drills.json"

# Fields belonging to the public DrillUnit contract (api.md section 4).
# The three *_label/description/tags fields are optional extensions; entries
# without them stay valid, so older configuration files remain compatible.
_CONTRACT_FIELDS = {
    "id",
    "name",
    "duration_sec",
    "pass_criteria",
    "related_sub_skill",
    "scaffold_level",
    "skill_label",
    "focus_description",
    "recommend_tags",
}


def _normalized_entry(entry: dict[str, Any]) -> dict[str, Any]:
    """Map legacy JSON keys onto contract keys, dropping unknown keys.

    Older configuration files used drill_id / sub_skill_id /
    related_diagnosis_sub_skill. The public schema only exposes id and
    related_sub_skill, so mapping happens at the boundary and never changes
    the response contract.
    """
    normalized = {key: value for key, value in entry.items() if key in _CONTRACT_FIELDS}
    if not normalized.get("id"):
        normalized["id"] = entry.get("drill_id")
    if not normalized.get("related_sub_skill"):
        normalized["related_sub_skill"] = (
            entry.get("sub_skill_id") or entry.get("related_diagnosis_sub_skill")
        )
    # recommend_tags must be a list of strings; drop malformed values instead
    # of failing the whole drill list, so old/partial configs stay loadable.
    tags = normalized.get("recommend_tags")
    if tags is not None:
        if isinstance(tags, list) and all(isinstance(tag, str) for tag in tags):
            normalized["recommend_tags"] = tags
        else:
            normalized.pop("recommend_tags", None)
    return normalized


def load_drills() -> list["DrillUnit"]:
    """Load and validate all micro-drill units.

    ApiError is imported lazily to avoid a circular import: main.py imports
    this module at startup, while this function is only called at runtime.
    """
    from ..main import ApiError, DrillUnit

    if not DRILLS_PATH.is_file():
        raise ApiError(
            500,
            "PIPELINE_FAILURE",
            "data/micro_drills.json is missing.",
            {"path": str(DRILLS_PATH)},
        )

    try:
        raw = json.loads(DRILLS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ApiError(
            500,
            "PIPELINE_FAILURE",
            "Failed to read data/micro_drills.json.",
            {"reason": str(exc)},
        ) from exc

    if not isinstance(raw, list):
        raise ApiError(
            500,
            "PIPELINE_FAILURE",
            "data/micro_drills.json must contain a JSON array.",
        )

    drills: list[DrillUnit] = []
    for index, entry in enumerate(raw):
        if not isinstance(entry, dict):
            raise ApiError(
                500,
                "PIPELINE_FAILURE",
                "Each drill entry must be a JSON object.",
                {"index": index},
            )
        try:
            drills.append(DrillUnit.model_validate(_normalized_entry(entry)))
        except ValidationError as exc:
            raise ApiError(
                500,
                "PIPELINE_FAILURE",
                "Drill entry failed Pydantic validation.",
                {
                    "index": index,
                    "errors": [
                        {"loc": list(item["loc"]), "msg": item["msg"], "type": item["type"]}
                        for item in exc.errors()
                    ],
                },
            ) from exc
    return drills
