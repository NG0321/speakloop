"""
SpeakLoop Pydantic v2 schemas.

Single source of truth: PROJECT_CONTRACT.md section 4.
Keep every field in sync with that section. No real names, schools or keys.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ContractModel(BaseModel):
    # Forbid undeclared fields so every schema matches contract section 4 exactly.
    model_config = ConfigDict(extra="forbid")


# Contract 4.3: exactly four allowed dimension values.
Dimension = Literal["pronunciation", "fluency", "prosody", "content"]
# Contract 4.3: severity is an enum, not a free string.
Severity = Literal["low", "medium", "high"]
# Contract 4.3 / 4.7: scaffold level.
ScaffoldLevel = Literal["L1", "L2", "L3", "L4"]
# Contract 4.5: noise level is an enum.
NoiseLevel = Literal["quiet", "moderate", "noisy"]
# Contract 4.4.1: extension field, never a replacement for contract 4.4 fields.
SkillStatus = Literal["not_started", "practicing", "mastered", "needs_review"]


def _reject_blank(value: str) -> str:
    """Reject empty or whitespace-only strings."""
    if not value.strip():
        raise ValueError("value must not be blank")
    return value


class Word(ContractModel):
    # Contract 4.1: text, start, end, confidence(required float 0-1), low_confidence(bool).
    text: str = Field(min_length=1)
    start: float = Field(ge=0.0)
    end: float = Field(ge=0.0)
    confidence: float = Field(ge=0.0, le=1.0)
    low_confidence: bool

    @model_validator(mode="after")
    def check_order(self) -> "Word":
        if self.end < self.start:
            raise ValueError("end must be >= start")
        return self


class Transcript(ContractModel):
    # Contract 4.2: only full_text, words, language; language defaults to "en".
    # No session_id and no duration_sec here.
    full_text: str
    words: list[Word]
    language: str = "en"


class DiagnosisItem(ContractModel):
    # Contract 4.3: ten fields, in contract order.
    id: str = Field(min_length=1)
    dimension: Dimension
    sub_skill: str = Field(min_length=1)
    time_range: list[float]
    observation: str = Field(min_length=1)
    impact: str = Field(min_length=1)
    suggestion: str = Field(min_length=1)
    evidence_ref: str = Field(min_length=1)
    severity: Severity
    scaffold_level_required: ScaffoldLevel

    @field_validator("observation", "impact", "suggestion")
    @classmethod
    def check_ois_not_blank(cls, value: str) -> str:
        return _reject_blank(value)

    @field_validator("time_range")
    @classmethod
    def check_time_range(cls, value: list[float]) -> list[float]:
        if len(value) != 2:
            raise ValueError("time_range must have exactly 2 elements")
        start, end = value
        if start < 0 or end < 0:
            raise ValueError("time_range values must be >= 0")
        if start > end:
            raise ValueError("time_range start must be <= end")
        return value


class SkillState(ContractModel):
    # Contract 4.4: five required fields.
    skill_id: str = Field(min_length=1)
    mastered: bool
    attempts: int = Field(ge=0)
    last_practiced: str
    next_review: str
    # Contract 4.4.1: extension fields.
    status: SkillStatus = "not_started"
    last_score: float | None = Field(default=None, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def check_mastered_when_status_mastered(self) -> "SkillState":
        # Contract 4.4.1: status == "mastered" implies mastered is True.
        if self.status == "mastered" and not self.mastered:
            raise ValueError("mastered must be True when status is mastered")
        return self


class ScenarioParams(ContractModel):
    # Contract 4.5: five fields only, no reaction_style (v1.1 extension).
    time_pressure: float = Field(ge=0.0)   # seconds, not a 0-1 ratio
    audience_size: int = Field(ge=0)
    noise_level: NoiseLevel
    interruption: bool
    qa_pressure: bool


class SessionMeta(ContractModel):
    # Contract 4.6: five required fields; anonymized defaults to True and is enforced.
    session_id: str = Field(min_length=1)
    created_at: str
    duration_sec: float = Field(ge=0.0)
    scenario: str
    anonymized: bool = True
    # Contract 4.6.1: extension fields.
    anxiety_before: int | None = Field(default=None, ge=1, le=5)
    anxiety_after: int | None = Field(default=None, ge=1, le=5)

    @field_validator("anonymized")
    @classmethod
    def check_anonymized(cls, value: bool) -> bool:
        if value is not True:
            raise ValueError("anonymized must always be True")
        return value


class DiagnosisResult(ContractModel):
    # Contract 4.7: exactly five root fields.
    session_meta: SessionMeta
    transcript: Transcript
    items: list[DiagnosisItem]
    skill_states: list[SkillState]
    overall_scaffold_level: ScaffoldLevel
