"""FastAPI entrypoint for SpeakLoop.

Skeleton only: routes are wired, business logic is delegated to placeholder
functions. All data fields follow PROJECT_CONTRACT.md section 4 and api.md.
No real model loading, no real audio, no real personal data.
"""

from __future__ import annotations

import os
import re
from typing import Any

from fastapi import FastAPI, File, Form, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from .schemas import (
    DiagnosisResult,
    ScaffoldLevel,
    ScenarioParams,
    SessionMeta,
    SkillState,
    Transcript,
)

# ---------------------------------------------------------------------------
# App and CORS
# ---------------------------------------------------------------------------

app = FastAPI(
    title="SpeakLoop",
    version="v1.3",
    description="AI English speaking training assistant - HTTP layer skeleton.",
)

# Restrict to the real client origin before release via SPEAKLOOP_CORS_ORIGINS.
_allowed_origins = [
    origin.strip()
    for origin in os.getenv("SPEAKLOOP_CORS_ORIGINS", "*").split(",")
    if origin.strip()
] or ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

MAX_AUDIO_SEC = 120.0
ANONYMOUS_SESSION_RE = re.compile(r"^sess-[A-Za-z0-9_-]+$")


# ---------------------------------------------------------------------------
# Unified error response: {code, message, detail}
# ---------------------------------------------------------------------------


class ApiError(Exception):
    """Business error carrying one of the codes defined in api.md."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        detail: dict[str, Any] | None = None,
    ) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message
        self.detail = detail
        super().__init__(message)


def _error_response(
    status_code: int,
    code: str,
    message: str,
    detail: dict[str, Any] | None = None,
) -> JSONResponse:
    """Serialize the only error shape allowed by the contract."""
    return JSONResponse(
        status_code=status_code,
        content={"code": code, "message": message, "detail": detail},
    )


@app.exception_handler(ApiError)
async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
    return _error_response(exc.status_code, exc.code, exc.message, exc.detail)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    return _error_response(
        422,
        "SCHEMA_VALIDATION_ERROR",
        "Request did not pass Pydantic validation.",
        detail={
            "errors": [
                {"loc": list(item["loc"]), "msg": item["msg"], "type": item["type"]}
                for item in exc.errors()
            ]
        },
    )


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    status = exc.status_code
    if status == 404:
        return _error_response(404, "DRILL_NOT_FOUND", "Resource not found.")
    if status == 415:
        return _error_response(415, "UNSUPPORTED_AUDIO_TYPE", "Unsupported audio type.")
    if status == 413:
        return _error_response(413, "AUDIO_TOO_LONG", "Audio is too long.")
    if status == 422:
        return _error_response(422, "SCHEMA_VALIDATION_ERROR", "Schema validation failed.")
    return _error_response(status, "INVALID_REQUEST", str(exc.detail))


@app.exception_handler(Exception)
async def unhandled_error_handler(_: Request, __: Exception) -> JSONResponse:
    return _error_response(500, "PIPELINE_FAILURE", "Internal pipeline failure.", None)


# ---------------------------------------------------------------------------
# HTTP-level models
#
# The contract models (DiagnosisResult, SkillState, ScenarioParams, ...) are
# imported from .schemas above. The wrappers below are only HTTP envelopes
# described in api.md sections 1-6; their field names are copied verbatim and
# no contract field is renamed or added to an existing model.
# If these wrappers are later added to .schemas.py, replace these definitions
# with imports and keep the route signatures unchanged.
# ---------------------------------------------------------------------------


class _HttpModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class HealthResponse(_HttpModel):
    status: str = "ok"
    version: str = "v1.3"


class ErrorResponse(_HttpModel):
    code: str
    message: str
    detail: dict[str, Any] | None = None


class SkillStateListResponse(_HttpModel):
    items: list[SkillState]


class DrillUnit(_HttpModel):
    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    duration_sec: int = Field(ge=0)
    pass_criteria: str = Field(min_length=1)
    related_sub_skill: str = Field(min_length=1)
    scaffold_level: ScaffoldLevel


class DrillListResponse(_HttpModel):
    items: list[DrillUnit]


class DrillSubmitRequest(_HttpModel):
    session_id: str = Field(min_length=1)
    passed: bool
    metrics: dict[str, Any] | None = None


class DrillSubmitResponse(_HttpModel):
    session_id: str
    drill_id: str
    skill_state: SkillState
    degraded: bool
    reason: str


class TrainingTodayResponse(_HttpModel):
    session_id: str
    drills: list[DrillUnit]
    integration_task: DrillUnit | None
    reason: str


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------


def _check_session_id(session_id: str) -> None:
    """Business-layer check; malformed anonymous ids return 400, not 422."""
    if not ANONYMOUS_SESSION_RE.match(session_id):
        raise ApiError(
            400,
            "INVALID_REQUEST",
            "session_id must be anonymous, e.g. sess-0001.",
        )


def _parse_scenario_params(raw: str | None) -> ScenarioParams:
    if raw is None or not raw.strip():
        return ScenarioParams(
            time_pressure=0.0,
            audience_size=0,
            noise_level="quiet",
            interruption=False,
            qa_pressure=False,
        )
    try:
        return ScenarioParams.model_validate_json(raw)
    except Exception as exc:
        raise ApiError(
            400,
            "BAD_SCENARIO_PARAMS",
            "scenario_params is not a valid ScenarioParams JSON object.",
            {"reason": str(exc)},
        ) from exc


def _check_anxiety(value: int | None, code: str) -> None:
    if value is not None and not 1 <= value <= 5:
        raise ApiError(400, code, "anxiety value must be between 1 and 5.")


async def _check_audio_duration(file: UploadFile) -> float:
    """Placeholder duration probe.

    Replace with pipeline.preprocess.load_audio / a real duration reader.
    The 413 branch is already wired for when that probe returns a value.
    """
    duration_sec = 0.0
    if duration_sec > MAX_AUDIO_SEC:
        raise ApiError(
            413,
            "AUDIO_TOO_LONG",
            f"Audio exceeds the {MAX_AUDIO_SEC:.0f} second limit.",
        )
    return duration_sec


# ---------------------------------------------------------------------------
# Pipeline integration placeholders
# ---------------------------------------------------------------------------


async def _run_diagnosis_pipeline(
    file: UploadFile,
    session_id: str,
    reference_text: str,
    scenario: ScenarioParams,
    anxiety_before: int | None,
    duration_sec: float,
) -> DiagnosisResult:
    """Assemble DiagnosisResult.

    TODO(Captain): call pipeline modules in this order:
        preprocess -> transcribe -> pronunciation / fluency / content
        -> ois_generator (rule template first; LLM polish only)
        -> fallback: observation marks template source and
           scaffold_level_required=L4 when LLM is unavailable or a banned
           word is hit.
    No placeholder item is emitted here: every emitted item must carry a
    complete OIS triple with a valid time_range.
    """
    del file, reference_text  # consumed by the real pipeline
    return DiagnosisResult(
        session_meta=SessionMeta(
            session_id=session_id,
            created_at="2026-01-01T00:00:00Z",
            duration_sec=duration_sec,
            scenario=scenario.model_dump_json(),
            anonymized=True,
            anxiety_before=anxiety_before,
            anxiety_after=None,
        ),
        transcript=Transcript(full_text="", words=[], language="en"),
        items=[],
        skill_states=[],
        overall_scaffold_level="L4",
    )


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    """Liveness probe; does not touch any model."""
    return HealthResponse(status="ok", version="v1.3")


@app.post("/diagnose", response_model=DiagnosisResult)
async def diagnose(
    file: UploadFile = File(...),
    session_id: str = Form(...),
    reference_text: str | None = Form(None),
    scenario_params: str | None = Form(None),
    anxiety_before: int | None = Form(None),
) -> DiagnosisResult:
    """Upload audio and return one DiagnosisResult (async, no streaming)."""
    _check_session_id(session_id)
    if reference_text is None or not reference_text.strip():
        raise ApiError(400, "EMPTY_REFERENCE_TEXT", "reference_text must not be blank.")
    scenario = _parse_scenario_params(scenario_params)
    _check_anxiety(anxiety_before, "INVALID_REQUEST")
    if not (file.content_type or "").startswith("audio/"):
        raise ApiError(415, "UNSUPPORTED_AUDIO_TYPE", "Uploaded file is not audio.")
    duration_sec = await _check_audio_duration(file)

    try:
        return await _run_diagnosis_pipeline(
            file, session_id, reference_text, scenario, anxiety_before, duration_sec
        )
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(
            500,
            "PIPELINE_FAILURE",
            "Diagnosis pipeline failed; use the contract fallback result.",
            {"reason": str(exc)},
        ) from exc


@app.get("/skills", response_model=SkillStateListResponse)
async def get_skills() -> SkillStateListResponse:
    """Return SkillState list for the mastery matrix and review queue."""
    # TODO(Captain): read the in-memory skill state store.
    return SkillStateListResponse(items=[])


@app.get("/drills", response_model=DrillListResponse)
async def get_drills() -> DrillListResponse:
    """Return micro-drill units from data/micro_drills.json."""
    # TODO(Member C / Captain): load data/micro_drills.json (read-only).
    return DrillListResponse(items=[])


@app.post("/drills/{drill_id}/submit", response_model=DrillSubmitResponse)
async def submit_drill(
    drill_id: str,
    payload: DrillSubmitRequest,
) -> DrillSubmitResponse:
    """Submit one drill result and return the updated SkillState."""
    _check_session_id(payload.session_id)
    if not drill_id.strip():
        raise ApiError(400, "INVALID_REQUEST", "drill_id must not be blank.")
    # TODO(Captain): resolve drill_id from data/micro_drills.json;
    # if it is missing, raise ApiError(404, "DRILL_NOT_FOUND", ...).
    # TODO(Captain): apply the state machine and two-failure downgrade rule.
    state = SkillState(
        skill_id=f"skill-{drill_id}",
        mastered=payload.passed,
        attempts=1,
        last_practiced="2026-01-01T00:00:00Z",
        next_review="2026-01-02T00:00:00Z",
        status="mastered" if payload.passed else "practicing",
        last_score=1.0 if payload.passed else None,
    )
    return DrillSubmitResponse(
        session_id=payload.session_id,
        drill_id=drill_id,
        skill_state=state,
        degraded=False,
        reason="Placeholder state; drill pipeline not wired yet.",
    )


@app.get("/training/today", response_model=TrainingTodayResponse)
async def training_today(
    session_id: str | None = Query(default=None),
    anxiety_before: int | None = Query(default=None),
) -> TrainingTodayResponse:
    """Return 2-3 drills plus an optional integration task for today."""
    sid = session_id or "sess-0001"
    _check_session_id(sid)
    _check_anxiety(anxiety_before, "BAD_SCENARIO_PARAMS")
    # TODO(Captain): delegate scheduling to backend/app/pipeline/.
    high_anxiety = anxiety_before is not None and anxiety_before >= 4
    return TrainingTodayResponse(
        session_id=sid,
        drills=[],
        integration_task=None,
        reason=(
            "High anxiety reported; integration task removed."
            if high_anxiety
            else "Placeholder schedule; training pipeline not wired yet."
        ),
    )
