"""FastAPI entrypoint for SpeakLoop.

Skeleton only: routes are wired, business logic is delegated to placeholder
functions. All data fields follow PROJECT_CONTRACT.md section 4 and api.md.
No real model loading, no real audio, no real personal data.
"""

from __future__ import annotations

import inspect
import json
import logging
import math
import os
import random
import re
from typing import Any

from fastapi import FastAPI, File, Form, Header, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import auth
from .auth import (
    LoginRequest,
    LoginResponse,
    MeResponse,
    SendCodeRequest,
    SendCodeResponse,
    UserOut,
)
from .schemas import (
    DiagnosisItem,
    DiagnosisResult,
    ScaffoldLevel,
    ScenarioParams,
    SessionMeta,
    SkillState,
    Transcript,
    Word,
)
from .pipeline.audio_features import extract_audio_features, AudioFeatureError
from .pipeline.auto_judge import (
    BenchmarkError,
    build_comparison_item,
    build_praise_item,
    compute_metrics,
    judge,
    load_benchmarks,
    select_benchmark,
)
from .pipeline.content_diagnosis import (
    annotate_asr_degraded,
    annotate_items_asr_degraded,
    diagnose_content,
    diagnose_reading_consistency,
    is_content_verified,
)
from .pipeline.drill_manager import load_drills
from .pipeline.evidence_feedback import build_audio_evidence_item
from .pipeline.focus_scope import parse_focus_field, scope_items
from .pipeline.prosody import (
    EvidenceAssessment,
    PROMPT_RETRY,
    analyze_prosody,
    assess_evidence,
)
from .pipeline.script_polish import polish_script
from .pipeline.speech_corpus import build_prosody_items, evaluate_against_corpus
from .pipeline.visual_diagnosis import diagnose_visual
from .pipeline.real_diagnosis import build_diagnosis_items, transcribe_with_whisper
from .pipeline.recommender import (
    describe_issues,
    issue_frequencies,
    record_history,
    score_drills,
)
from .pipeline.shadow_scoring import (
    ShadowScoreRequest,
    ShadowScoreResponse,
    ShadowSummaryRequest,
    ShadowSummaryResponse,
    score_shadow_sentence,
    summarize_shadow,
)

log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# App and CORS
# ---------------------------------------------------------------------------

app = FastAPI(
    title="SpeakLoop",
    version="v1.3",
    description="AI English speaking training assistant - HTTP layer skeleton.",
)

# CORS origins. The local Vite dev server uses a single-origin proxy (no
# preflight), while the packaged Capacitor WebView and HTTPS localhost need an
# explicit cross-origin allowance against the public backend. Override the
# whole list with SPEAKLOOP_CORS_ORIGINS (comma separated); "*" is still honoured
# when explicitly configured for a demo deployment.
_DEFAULT_CORS_ORIGINS = [
    "https://localhost",
    "http://localhost",
    "capacitor://localhost",
    "android-app://localhost",
    "http://127.0.0.1",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
]
_configured_origins = os.getenv("SPEAKLOOP_CORS_ORIGINS")
if _configured_origins is not None:
    _allowed_origins = [
        origin.strip()
        for origin in _configured_origins.split(",")
        if origin.strip()
    ] or ["*"]
else:
    _allowed_origins = list(_DEFAULT_CORS_ORIGINS)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

ANONYMOUS_SESSION_RE = re.compile(r"^sess-[A-Za-z0-9_-]+$")

DEFAULT_SESSION_ID = "sess-0001"

# v1 in-memory state. No database and no real audio are used. Practice state
# is scoped per account session: anonymous sessions use sess-0001, logged-in
# accounts use sess-<user_id> so two accounts never share skill progress.
SKILL_STATES: dict[str, dict[str, SkillState]] = {}
FAIL_COUNTS: dict[str, dict[str, int]] = {}
SESSION_META_CONTEXT: dict[str, dict[str, Any]] = {}
# Latest numeric features per session, produced by POST /diagnose. Only computed
# metrics are cached - never the raw audio bytes. Consumed by auto judge submit.
AUTO_JUDGE_CONTEXT: dict[str, dict[str, Any]] = {}
# Recency-ordered diagnosis facts used only for drill recommendation. Each
# entry holds dimension/sub_skill/severity + extracted text tags - no audio.
DIAGNOSIS_HISTORY: dict[str, list[dict[str, Any]]] = {}
PLACEHOLDER_TIMESTAMP = "2026-01-01T00:00:00Z"
_STATUS_PRIORITY = {
    "needs_review": 0,
    "not_started": 1,
    "practicing": 2,
    "mastered": 3,
}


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
    # Optional HTTP-layer extensions (api.md section 4). Not part of the
    # contract core in schemas.py; older clients may omit them.
    skill_label: str | None = None
    focus_description: str | None = None
    recommend_tags: list[str] | None = None
    # Filled only on /training/today for the drills actually recommended.
    recommend_reason: str | None = None


class DrillListResponse(_HttpModel):
    items: list[DrillUnit]


class DrillSubmitRequest(_HttpModel):
    session_id: str = Field(min_length=1)
    # Manual mode: passed is supplied by the client. Auto mode: omitted and the
    # backend derives it from cached audio features + a benchmark.
    passed: bool | None = None
    metrics: dict[str, Any] | None = None
    auto_judge: bool = False
    benchmark_id: str | None = None

    @model_validator(mode="after")
    def check_manual_passed(self) -> "DrillSubmitRequest":
        if not self.auto_judge and self.passed is None:
            raise ValueError("passed is required when auto_judge is false")
        return self


class DrillSubmitResponse(_HttpModel):
    session_id: str
    drill_id: str
    skill_state: SkillState
    degraded: bool
    reason: str
    auto_judge: bool = False
    score: float | None = Field(default=None, ge=0.0, le=1.0)
    passed: bool | None = None
    reasons: list[str] | None = None
    benchmark_id: str | None = None
    # HTTP-layer extensions (api.md section 9): measured evidence fields.
    prompt: str | None = None
    evidence_state: str | None = None
    prosody: dict[str, Any] | None = None


class PolishRequest(_HttpModel):
    script: str = Field(min_length=1, max_length=12000)
    style: str | None = None
    measured: dict[str, Any] | None = None


class PolishSentenceOut(_HttpModel):
    index: int
    original: str
    revised: str
    changed: bool
    issues: list[str]
    actions: list[str]
    phrases: list[str]
    stress_words: list[str]


class PolishReferenceOut(_HttpModel):
    id: str
    title: str
    style: str
    style_label: str
    delivery_hint: str


class PolishStatsOut(_HttpModel):
    sentence_count: int
    word_count_before: int
    word_count_after: int
    average_sentence_words: float
    long_sentence_count: int
    changed_count: int
    split_count: int
    trim_count: int
    weak_opener: bool


class PolishResponse(_HttpModel):
    script: str
    style: str
    style_label: str
    summary: str
    sentences: list[PolishSentenceOut]
    full_rewrite: str
    delivery_notes: list[str]
    references: list[PolishReferenceOut]
    stats: PolishStatsOut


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


def _record_anxiety_after(session_id: str, metrics: dict[str, Any] | None) -> None:
    """Store the post-drill anxiety score in the in-memory session context."""
    if not metrics or "anxiety_after" not in metrics:
        return
    value = metrics["anxiety_after"]
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 5:
        raise ApiError(
            400,
            "INVALID_REQUEST",
            "metrics.anxiety_after must be an integer between 1 and 5.",
        )
    SESSION_META_CONTEXT.setdefault(session_id, {})["anxiety_after"] = value


def _skill_states_for(session_id: str) -> dict[str, SkillState]:
    return SKILL_STATES.setdefault(session_id, {})


def _fail_counts_for(session_id: str) -> dict[str, int]:
    return FAIL_COUNTS.setdefault(session_id, {})


def _history_for(session_id: str) -> list[dict[str, Any]]:
    return DIAGNOSIS_HISTORY.setdefault(session_id, [])


def _skill_status(session_id: str, skill_id: str) -> str:
    """Return the stored status, or not_started for a never-practiced skill."""
    state = _skill_states_for(session_id).get(skill_id)
    return state.status if state is not None else "not_started"


def _prioritize_drills(drills: list[DrillUnit], session_id: str) -> list[DrillUnit]:
    """Order drills by history-based recommendation score (high first)."""
    scored = score_drills(
        drills,
        _history_for(session_id),
        _skill_states_for(session_id),
        _fail_counts_for(session_id),
    )
    return [drill for _, drill in scored]


def _bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.strip().split(None, 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def _require_user(authorization: str | None) -> dict[str, str]:
    profile = auth.current_user(_bearer_token(authorization))
    if profile is None:
        raise ApiError(401, "INVALID_REQUEST", "Login is invalid or expired.")
    return profile


def _coerce_words(raw: Any) -> list[Word]:
    """Normalize pipeline word objects to contract Word models."""
    words: list[Word] = []
    for item in raw:
        words.append(item if isinstance(item, Word) else Word.model_validate(item))
    return words


# ---------------------------------------------------------------------------
# Content diagnosis integration helpers
# ---------------------------------------------------------------------------


def _read_field(obj: Any, name: str, default: Any = None) -> Any:
    """Read a field from either a Pydantic object or a plain dict."""
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


async def _maybe_await(value: Any) -> Any:
    """Allow diagnose_content to be either sync or async."""
    return await value if inspect.isawaitable(value) else value


_VISUAL_RATIO_KEYS = (
    "eye_contact_ratio",
    "head_down_ratio",
    "gesture_activity",
    "expression_variety",
    "face_visible_ratio",
)
_VISUAL_COUNT_KEYS = ("frames_sampled", "duration_sec")
_VISUAL_FRAMING_VALUES = ("head", "half", "full")


def _parse_visual_metrics(raw: str | None) -> dict[str, Any] | None:
    """Parse aggregate visual metrics; bad input silently disables visuals."""
    if raw is None or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
    except (TypeError, json.JSONDecodeError) as exc:
        log.warning("Invalid visual_metrics JSON; visual diagnosis skipped: %s", exc)
        return None
    if not isinstance(parsed, dict):
        log.warning("visual_metrics must be a JSON object; visual diagnosis skipped.")
        return None

    result: dict[str, Any] = {}
    framing = parsed.get("framing")
    if isinstance(framing, str):
        normalized = framing.strip().lower()
        if normalized in _VISUAL_FRAMING_VALUES:
            result["framing"] = normalized
        else:
            log.warning(
                "visual_metrics.framing %r is not head/half/full; ignored.",
                framing,
            )
    elif framing is not None:
        log.warning("visual_metrics.framing is not a string; ignored.")

    for key in (*_VISUAL_RATIO_KEYS, *_VISUAL_COUNT_KEYS):
        if key not in parsed:
            continue
        value = parsed[key]
        if isinstance(value, bool):
            log.warning("visual_metrics.%s is boolean; visual diagnosis skipped.", key)
            return None
        try:
            number = float(value)
        except (TypeError, ValueError):
            log.warning("visual_metrics.%s is not numeric; visual diagnosis skipped.", key)
            return None
        if not math.isfinite(number):
            log.warning("visual_metrics.%s is not finite; visual diagnosis skipped.", key)
            return None
        if key in _VISUAL_RATIO_KEYS and not 0.0 <= number <= 1.0:
            log.warning(
                "visual_metrics.%s outside [0, 1]; visual diagnosis skipped.", key
            )
            return None
        if key in _VISUAL_COUNT_KEYS and number < 0:
            log.warning("visual_metrics.%s is negative; visual diagnosis skipped.", key)
            return None
        result[key] = number

    if not result:
        log.warning("visual_metrics has no recognised numeric field; visual diagnosis skipped.")
        return None
    return result


def _coerce_items(raw: Any) -> list[DiagnosisItem]:
    """Normalize diagnosis items to contract DiagnosisItem models."""
    if raw is None:
        return []
    entries = raw if isinstance(raw, (list, tuple)) else [raw]
    return [
        entry if isinstance(entry, DiagnosisItem) else DiagnosisItem.model_validate(entry)
        for entry in entries
    ]


def _coerce_skill_states(raw: Any) -> list[SkillState]:
    """Normalize skill states to contract SkillState models."""
    if raw is None:
        return []
    entries = raw if isinstance(raw, (list, tuple)) else [raw]
    return [
        entry if isinstance(entry, SkillState) else SkillState.model_validate(entry)
        for entry in entries
    ]


def _fallback_items(duration_sec: float) -> list[DiagnosisItem]:
    """Build the contract fallback item required when OIS validation fails."""
    end = max(0.0, float(duration_sec))
    return [
        DiagnosisItem(
            id="diag-0001",
            dimension="content",
            sub_skill="skill-content-0001",
            time_range=[0.0, end],
            observation=(
                "（模板生成）The transcript was checked against the reference text; "
                "no detailed diagnostic was available."
            ),
            impact="The learner receives one content-level item covering the full attempt.",
            suggestion="Read the reference text once, then repeat it in the same order and record the attempt.",
            evidence_ref="audio-ref-0001",
            severity="low",
            scaffold_level_required="L4",
        )
    ]


def _derive_scaffold(items: list[DiagnosisItem]) -> ScaffoldLevel:
    """Return the highest support level required by the emitted items."""
    levels = {item.scaffold_level_required for item in items}
    for level in ("L4", "L3", "L2", "L1"):
        if level in levels:
            return level  # type: ignore[return-value]
    return "L4"


# ---------------------------------------------------------------------------
# Pipeline integration
# ---------------------------------------------------------------------------


def _append_items(
    target: list[DiagnosisItem],
    incoming: Any,
    *,
    used: set[str] | None = None,
) -> None:
    """Append items, renaming only colliding ids so order stays readable."""
    used_ids = used if used is not None else {item.id for item in target}
    for item in incoming or []:
        clone = item
        if clone.id in used_ids:
            number = len(used_ids) + 1
            while f"diag-{number:04d}" in used_ids:
                number += 1
            clone = clone.model_copy(update={"id": f"diag-{number:04d}"})
        target.append(clone)
        used_ids.add(clone.id)


def _renumber_items(items: list[DiagnosisItem]) -> list[DiagnosisItem]:
    """Give the final list sequential contract ids diag-0001, diag-0002, ..."""
    return [
        item.model_copy(update={"id": f"diag-{index:04d}"})
        for index, item in enumerate(items, start=1)
    ]


def _session_meta(
    session_id: str,
    duration_sec: float,
    scenario: ScenarioParams,
    anxiety_before: int | None,
) -> SessionMeta:
    return SessionMeta(
        session_id=session_id,
        created_at="2026-01-01T00:00:00Z",
        duration_sec=duration_sec,
        scenario=scenario.model_dump_json(),
        anonymized=True,
        anxiety_before=anxiety_before,
        anxiety_after=None,
    )


async def _run_diagnosis_pipeline(
    session_id: str,
    reference_text: str,
    scenario: ScenarioParams,
    anxiety_before: int | None,
    features: Any,
    audio_bytes: bytes,
    audio_filename: str | None,
    visual_metrics: dict[str, Any] | None,
    context_out: dict[str, Any] | None = None,
    focus_sub_skills: list[str] | None = None,
) -> DiagnosisResult:
    """Assemble DiagnosisResult from measured audio evidence and content rules.

    Evaluation is evidence-first: the actual recording decides whether there is
    enough voice to score at all, and prosody comparisons come from measured
    numbers against the local corpus. The reference script is never treated as
    the learner's transcript.
    """
    words = _coerce_words(getattr(features, "words", None) or [])
    full_text = str(getattr(features, "full_text", "") or "")
    duration_sec = float(getattr(features, "duration_sec", 0.0) or 0.0)

    feature_asr_available = bool(getattr(features, "asr_available", False))
    feature_fallback_used = bool(getattr(features, "fallback_used", False))
    forced_whisper_ok = False

    try:
        prosody = analyze_prosody(audio_bytes)
    except Exception:
        log.warning("Prosody analysis failed; using transcript evidence only.", exc_info=True)
        prosody = None
    if prosody is not None and duration_sec <= 0:
        duration_sec = prosody.duration_sec

    force_whisper = os.getenv("SPEAKLOOP_FORCE_WHISPER", "0") == "1"
    if force_whisper or not words or not full_text:
        try:
            full_text, raw_words, asr_duration = transcribe_with_whisper(
                audio_bytes, audio_filename
            )
            words = _coerce_words(raw_words)
            forced_whisper_ok = True
            if duration_sec <= 0:
                duration_sec = asr_duration
            log.info("Whisper produced %d words and %.2fs audio", len(words), duration_sec)
        except Exception as exc:
            log.warning("Whisper transcription unavailable; using measured audio evidence: %s", exc)

    asr_verified = is_content_verified(
        full_text,
        reference_text,
        words,
        asr_available=feature_asr_available or forced_whisper_ok,
        fallback_used=feature_fallback_used and not forced_whisper_ok,
    )
    heard_words = len(words) if asr_verified else None

    try:
        assessment = assess_evidence(
            prosody, reference_text, duration_sec, heard_words=heard_words
        )
    except Exception:
        log.warning("Evidence assessment failed.", exc_info=True)
        assessment = EvidenceAssessment(
            "unknown", PROMPT_RETRY, 0.0, 0.0, 0.0, heard_words
        )

    evaluation = None
    if assessment.activity == "ok" and prosody is not None:
        try:
            evaluation = evaluate_against_corpus(
                prosody, reference_text, heard_words=heard_words
            )
        except Exception:
            log.warning("Corpus evaluation failed; prosody items skipped.", exc_info=True)

    if context_out is not None:
        context_out.update(
            {
                "prosody": prosody,
                "assessment": assessment,
                "activity": assessment.activity,
                "prompt": assessment.prompt if assessment.activity != "ok" else None,
                "evaluation": evaluation,
                "heard_words": heard_words,
                "asr_verified": asr_verified,
                "speech_sec": prosody.speech_sec if prosody is not None else None,
                "focus_sub_skills": list(focus_sub_skills or []),
            }
        )

    # ---- Not enough measured speech: say "请开始朗诵" / "请继续发音" only ----
    if assessment.activity != "ok":
        items: list[DiagnosisItem] = [
            build_audio_evidence_item(assessment, duration_sec, index=1)
        ]
        used: set[str] = {items[0].id}
        if visual_metrics:
            try:
                visual_items = _coerce_items(
                    diagnose_visual(
                        visual_metrics, duration_sec, scenario_params=scenario
                    )
                )
                _append_items(items, visual_items, used=used)
            except Exception:
                log.warning(
                    "Visual diagnosis unavailable; continuing without visual items.",
                    exc_info=True,
                )
        return DiagnosisResult(
            session_meta=_session_meta(session_id, duration_sec, scenario, anxiety_before),
            transcript=Transcript(full_text="", words=[], language="en"),
            items=_renumber_items(items),
            skill_states=[],
            overall_scaffold_level="L4",
        )

    # ---- Enough measured speech: prosody evaluation + content + visual ----
    transcript = Transcript(
        full_text=full_text if asr_verified else "",
        words=words if asr_verified else [],
        language="en",
    )
    prosody_items: list[DiagnosisItem] = []
    if evaluation is not None:
        try:
            prosody_items = build_prosody_items(evaluation, duration_sec, start_index=1)
        except Exception:
            log.warning("Prosody item generation failed.", exc_info=True)
            prosody_items = []

    content_items: list[DiagnosisItem] = []
    skill_states: list[SkillState] = []
    overall: Any = None
    try:
        content_result = await _maybe_await(diagnose_content(transcript))
        if isinstance(content_result, (list, tuple)):
            raw_items: Any = content_result
            raw_states: Any = None
            raw_overall: Any = None
        else:
            raw_items = _read_field(content_result, "items")
            raw_states = _read_field(content_result, "skill_states")
            raw_overall = _read_field(content_result, "overall_scaffold_level")
        content_items = _coerce_items(raw_items)
        skill_states = _coerce_skill_states(raw_states)
        overall = raw_overall
        if not content_items and asr_verified:
            content_items = _coerce_items(
                build_diagnosis_items(transcript, reference_text, duration_sec)
            )
        if asr_verified:
            mismatch = diagnose_reading_consistency(reference_text, full_text, duration_sec)
            if mismatch is not None:
                used_ids = {item.id for item in content_items}
                if mismatch.id in used_ids:
                    next_number = len(used_ids) + 1
                    while f"diag-{next_number:04d}" in used_ids:
                        next_number += 1
                    mismatch = mismatch.model_copy(
                        update={
                            "id": f"diag-{next_number:04d}",
                            "evidence_ref": f"audio-ref-{next_number:04d}",
                        }
                    )
                content_items.append(mismatch)
        else:
            content_items = annotate_items_asr_degraded(content_items)
        if overall not in ("L1", "L2", "L3", "L4"):
            overall = None
    except Exception:
        log.warning("Content diagnosis failed; keeping measured items.", exc_info=True)
        if asr_verified and not prosody_items:
            content_items = _coerce_items(_fallback_items(duration_sec))
        else:
            content_items = []
        skill_states = []
        overall = None

    items = []
    used = set()
    _append_items(items, prosody_items, used=used)
    _append_items(items, content_items, used=used)

    if visual_metrics:
        try:
            visual_items = _coerce_items(
                diagnose_visual(visual_metrics, duration_sec, scenario_params=scenario)
            )
            _append_items(items, visual_items, used=used)
        except Exception:
            log.warning(
                "Visual diagnosis unavailable; continuing without visual items.",
                exc_info=True,
            )

    # Standard-sample comparison & praise only when measured prosody items are
    # absent; otherwise the report would repeat the same dimension twice.
    if not prosody_items:
        try:
            benchmark = select_benchmark(load_benchmarks())
            judge_metrics = compute_metrics(
                features,
                reference_text,
                prosody=prosody,
                heard_words=heard_words,
                speech_sec=prosody.speech_sec if prosody is not None else None,
                content_verified=asr_verified,
            )
            verdict = judge(judge_metrics, benchmark)
            comparison = build_comparison_item(
                verdict, judge_metrics, benchmark, sub_skill="skill-0002"
            )
            if not asr_verified:
                comparison = annotate_asr_degraded(comparison)
            _append_items(items, [comparison], used=used)
            praise = build_praise_item(
                verdict, judge_metrics, benchmark, sub_skill="skill-0002"
            )
            if praise is not None:
                _append_items(items, [praise], used=used)
        except Exception:
            log.info("Auto judge comparison item was not available.", exc_info=True)

    if not items:
        items = _coerce_items(_fallback_items(duration_sec))
        skill_states = []

    # Picker scope: keep only the codes the learner selected and fill selected
    # codes that produced no finding (no-op when the field was not sent).
    if focus_sub_skills:
        try:
            items = scope_items(
                items,
                focus_sub_skills,
                reference_text=reference_text,
                evaluation=evaluation,
                asr_verified=asr_verified,
                duration_sec=duration_sec,
                heard_words=heard_words,
            )
        except Exception:
            log.warning("Focus scoping failed; keeping the full diagnosis.", exc_info=True)

    overall = _derive_scaffold(items)

    return DiagnosisResult(
        session_meta=_session_meta(session_id, duration_sec, scenario, anxiety_before),
        transcript=transcript,
        items=_renumber_items(items),
        skill_states=skill_states,
        overall_scaffold_level=overall,
    )


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@app.api_route(
    "/health",
    methods=["GET", "HEAD", "OPTIONS"],
    response_model=HealthResponse,
)
async def health() -> HealthResponse:
    """Liveness probe; does not touch any model.

    OPTIONS/HEAD are accepted so container-platform edge probes that use those
    methods (seen as 405 in Back4app runtime logs) get a healthy 2xx response.
    The response body and the data contract are unchanged.
    """
    return HealthResponse(status="ok", version="v1.3")


# ---------------------------------------------------------------------------
# Phone-code login (api.md section 7). Demo mode returns the code in the body.
# ---------------------------------------------------------------------------


@app.post("/auth/send-code", response_model=SendCodeResponse)
async def auth_send_code(payload: SendCodeRequest) -> SendCodeResponse:
    """Create a one-time verification code for a mainland mobile number."""
    try:
        phone = auth.normalize_phone(payload.phone)
    except ValueError as exc:
        raise ApiError(
            400, "INVALID_REQUEST", "Please enter a valid 11-digit mobile number."
        ) from exc
    demo_code, expires_in = auth.request_code(phone)
    return SendCodeResponse(
        phone_masked=auth.mask_phone(phone),
        expires_in=expires_in,
        demo_mode=auth.DEMO_MODE,
        demo_code=demo_code,
    )


@app.post("/auth/login", response_model=LoginResponse)
async def auth_login(payload: LoginRequest) -> LoginResponse:
    """Verify the code and issue a signed bearer token for this account."""
    try:
        phone = auth.normalize_phone(payload.phone)
    except ValueError as exc:
        raise ApiError(
            400, "INVALID_REQUEST", "Please enter a valid 11-digit mobile number."
        ) from exc
    if not auth.verify_code(phone, payload.code):
        raise ApiError(
            400,
            "INVALID_REQUEST",
            "Verification code is wrong or expired; request a new one.",
        )
    profile = auth.get_or_create_user(phone, payload.nickname)
    token = auth.issue_token(profile)
    return LoginResponse(token=token, user=UserOut(**profile))


@app.get("/auth/me", response_model=MeResponse)
async def auth_me(
    authorization: str | None = Header(default=None),
) -> MeResponse:
    """Return the profile bound to a valid bearer token."""
    profile = _require_user(authorization)
    return MeResponse(user=UserOut(**profile))


@app.post("/diagnose", response_model=DiagnosisResult)
async def diagnose(
    file: UploadFile = File(...),
    session_id: str = Form(...),
    reference_text: str | None = Form(None),
    scenario_params: str | None = Form(None),
    anxiety_before: int | None = Form(None),
    visual_metrics: str | None = Form(None),
    focus_sub_skills: str | None = Form(None),
) -> DiagnosisResult:
    """Upload audio and return one DiagnosisResult (async, no streaming)."""
    _check_session_id(session_id)
    if reference_text is None or not reference_text.strip():
        raise ApiError(400, "EMPTY_REFERENCE_TEXT", "reference_text must not be blank.")
    scenario = _parse_scenario_params(scenario_params)
    _check_anxiety(anxiety_before, "INVALID_REQUEST")
    parsed_visual_metrics = _parse_visual_metrics(visual_metrics)
    try:
        focus = parse_focus_field(focus_sub_skills)
    except ValueError as exc:
        raise ApiError(400, "INVALID_REQUEST", str(exc)) from exc
    if not (file.content_type or "").startswith("audio/"):
        raise ApiError(415, "UNSUPPORTED_AUDIO_TYPE", "Uploaded file is not audio.")

    try:
        features = await extract_audio_features(file, reference_text)
    except AudioFeatureError as exc:
        raise ApiError(exc.http_status, exc.code, exc.message, exc.detail) from exc

    await file.seek(0)
    audio_bytes = await file.read()

    # Cache only numeric features and measured evidence for a later auto-judge
    # submit. Raw audio bytes are never persisted and are released when this
    # request ends.
    context: dict[str, Any] = {
        "features": features,
        "reference_text": reference_text,
        "focus_sub_skills": focus,
    }
    AUTO_JUDGE_CONTEXT[session_id] = context

    try:
        result = await _run_diagnosis_pipeline(
            session_id,
            reference_text,
            scenario,
            anxiety_before,
            features,
            audio_bytes,
            file.filename,
            parsed_visual_metrics,
            context_out=context,
            focus_sub_skills=focus,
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

    # Successful diagnosis: remember only categorical facts + text tags for
    # later drill recommendation. No raw audio/transcript is persisted.
    record_history(_history_for(session_id), result.items, session_id)
    return result


@app.get("/skills", response_model=SkillStateListResponse)
async def get_skills(
    session_id: str | None = Query(default=None),
) -> SkillStateListResponse:
    """Return SkillState list for the mastery matrix and review queue.

    Optional session_id scopes the matrix to one account session; omitting it
    keeps the anonymous sess-0001 default for older clients.
    """
    sid = session_id or DEFAULT_SESSION_ID
    _check_session_id(sid)
    return SkillStateListResponse(items=list(_skill_states_for(sid).values()))


@app.get("/drills", response_model=DrillListResponse)
async def get_drills() -> DrillListResponse:
    """Return micro-drill units from data/micro_drills.json."""
    return DrillListResponse(items=load_drills())


@app.post("/drills/{drill_id}/submit", response_model=DrillSubmitResponse)
async def submit_drill(
    drill_id: str,
    payload: DrillSubmitRequest,
) -> DrillSubmitResponse:
    """Submit one drill result and apply the D3 in-memory state machine."""
    _check_session_id(payload.session_id)
    if not drill_id.strip():
        raise ApiError(400, "INVALID_REQUEST", "drill_id must not be blank.")

    drills = load_drills()
    drill = next((item for item in drills if item.id == drill_id), None)
    if drill is None:
        raise ApiError(404, "DRILL_NOT_FOUND", f"Drill {drill_id} was not found.")

    _record_anxiety_after(payload.session_id, payload.metrics)

    skill_id = drill.related_sub_skill
    skill_states = _skill_states_for(payload.session_id)
    fail_counts = _fail_counts_for(payload.session_id)
    previous = skill_states.get(skill_id)
    attempts = (previous.attempts if previous is not None else 0) + 1
    next_review = previous.next_review if previous is not None else PLACEHOLDER_TIMESTAMP

    # Auto mode derives passed/score on the backend from cached numeric
    # features and a benchmark; the client never supplies passed here.
    auto_score: float | None = None
    auto_reasons: list[str] | None = None
    auto_benchmark_id: str | None = None
    auto_prompt: str | None = None
    evidence_state: str | None = None
    prosody_payload: dict[str, Any] | None = None
    if payload.auto_judge:
        context = AUTO_JUDGE_CONTEXT.get(payload.session_id)
        if context is None or context.get("features") is None:
            raise ApiError(
                400,
                "INVALID_REQUEST",
                "No audio features for this session; upload audio via POST /diagnose first.",
            )
        activity = str(context.get("activity") or "ok")
        evidence_state = activity
        if activity != "ok":
            # Measured evidence says there was no (or almost no) voice: never
            # score a reference echo; return the matching prompt instead.
            auto_prompt = str(context.get("prompt") or PROMPT_RETRY)
            auto_benchmark_id = "evidence-gate"
            auto_score = 0.0
            auto_reasons = [auto_prompt]
            if activity == "silent":
                auto_reasons.append(
                    "本次录音没有检测到有效发声（实测有效发声不足 0.6 秒），未计分；请开始朗诵后再提交。"
                )
            elif activity == "sparse":
                auto_reasons.append(
                    "本次只检测到少量发音，不足以判断语速和停顿，未计分；请继续发音，把稿子读完再提交。"
                )
            else:
                auto_reasons.append(
                    "本次音频没有可测量的有效人声，无法给出评分；请重新录制后再提交。"
                )
            decided_passed = False
        else:
            try:
                benchmark = select_benchmark(
                    load_benchmarks(),
                    category=payload.benchmark_id or None,
                    benchmark_id=payload.benchmark_id,
                )
                prosody = context.get("prosody")
                metrics = compute_metrics(
                    context["features"],
                    context["reference_text"],
                    prosody=prosody,
                    heard_words=context.get("heard_words"),
                    speech_sec=context.get("speech_sec"),
                    content_verified=context.get("asr_verified"),
                )
                verdict = judge(metrics, benchmark)
                # Validate the generated OIS suggestion against the single
                # forbidden-word list; fallback template applies when it hits.
                build_comparison_item(
                    verdict, metrics, benchmark, sub_skill=skill_id
                )
            except BenchmarkError as exc:
                raise ApiError(
                    500,
                    "PIPELINE_FAILURE",
                    "Auto judge benchmark is unavailable.",
                    {"reason": str(exc)},
                ) from exc
            decided_passed = verdict.passed
            auto_score = verdict.score
            auto_reasons = list(verdict.reasons)
            auto_benchmark_id = verdict.benchmark_id
            evaluation = context.get("evaluation")
            if evaluation is not None:
                try:
                    prosody_payload = evaluation.to_dict()
                except Exception:
                    prosody_payload = None
    else:
        decided_passed = bool(payload.passed)

    if decided_passed:
        status = "mastered"
        mastered = True
        last_score = auto_score if auto_score is not None else 1.0
        fail_counts[skill_id] = 0
        degraded = False
        reason = "Drill passed; skill marked as mastered."
    else:
        fail_count = fail_counts.get(skill_id, 0) + 1
        last_score = auto_score if auto_score is not None else 0.0
        if fail_count >= 2:
            status = "needs_review"
            mastered = False
            fail_counts[skill_id] = 0
            degraded = True
            reason = "Two consecutive failures; task downgraded to needs_review."
        else:
            status = "practicing"
            mastered = False
            fail_counts[skill_id] = fail_count
            degraded = False
            reason = "Drill not passed; skill marked as practicing."

    state = SkillState(
        skill_id=skill_id,
        mastered=mastered,
        attempts=attempts,
        last_practiced=PLACEHOLDER_TIMESTAMP,
        next_review=next_review,
        status=status,
        last_score=last_score,
    )
    skill_states[skill_id] = state
    verdict_summary = ""
    if payload.auto_judge and auto_reasons:
        verdict_summary = " " + " ".join(auto_reasons[:3])

    return DrillSubmitResponse(
        session_id=payload.session_id,
        drill_id=drill_id,
        skill_state=state,
        degraded=degraded,
        reason=reason + verdict_summary,
        auto_judge=payload.auto_judge,
        score=auto_score,
        passed=decided_passed,
        reasons=auto_reasons,
        benchmark_id=auto_benchmark_id,
        prompt=auto_prompt,
        evidence_state=evidence_state,
        prosody=prosody_payload,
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

    ordered = _prioritize_drills(load_drills(), sid)
    high_anxiety = anxiety_before is not None and anxiety_before >= 4

    if high_anxiety:
        pool = [item for item in ordered if item.scaffold_level in ("L1", "L2")]
        if len(pool) < 2:
            raise ApiError(
                500,
                "PIPELINE_FAILURE",
                "Not enough L1/L2 drills for a high-anxiety schedule.",
            )
        selected = pool[:3]
        integration_task = None
    else:
        if len(ordered) < 2:
            raise ApiError(
                500,
                "PIPELINE_FAILURE",
                "Not enough drills to build today's schedule.",
            )
        selected = ordered[:2]
        remaining = ordered[2:]
        integration_task = random.choice(remaining) if remaining else None

    # Per-card recommendation reasons from matched history tags. A card with
    # no matching issue keeps recommend_reason=null (field is optional).
    top_issues = issue_frequencies(_history_for(sid))
    top_tags = {tag for tag, _ in top_issues}
    for drill in selected:
        tags = drill.recommend_tags or []
        matched = [tag for tag in tags if tag in top_tags]
        if matched:
            drill.recommend_reason = f"根据近期常见问题：{describe_issues(matched)}，优先推荐"

    prefix = (
        f"高焦虑（{anxiety_before}），仅选 L1/L2 微练习并移除完整演讲任务；"
        if high_anxiety
        else "按历史常见问题与掌握状态排序，安排今日微练习；"
    )
    if top_issues:
        reason = prefix + "近期常见问题：" + describe_issues([tag for tag, _ in top_issues]) + "。"
    else:
        reason = "暂无历史常见问题，按当前掌握状态与复习队列推荐。"

    return TrainingTodayResponse(
        session_id=sid,
        drills=selected,
        integration_task=integration_task,
        reason=reason,
    )


# ---------------------------------------------------------------------------
# Script polishing (HTTP-layer extension, api.md section 9)
# ---------------------------------------------------------------------------


@app.post("/polish/script", response_model=PolishResponse)
async def polish_script_route(payload: PolishRequest) -> PolishResponse:
    """Rewrite the learner's script with targeted, traceable edits."""
    try:
        result = polish_script(
            payload.script,
            measured=payload.measured,
            style=payload.style,
        )
    except ValueError as exc:
        raise ApiError(400, "INVALID_REQUEST", str(exc)) from exc
    except Exception as exc:  # pragma: no cover - defensive boundary
        raise ApiError(
            500,
            "PIPELINE_FAILURE",
            "Script polishing failed.",
            {"reason": str(exc)},
        ) from exc
    return PolishResponse(**result)


# ---------------------------------------------------------------------------
# Shadowing mode (HTTP-layer extension, api.md section 8)
# ---------------------------------------------------------------------------


@app.post("/shadow/score", response_model=ShadowScoreResponse)
async def shadow_score(payload: ShadowScoreRequest) -> ShadowScoreResponse:
    """Score one shadowed sentence from numeric features only (no audio)."""
    _check_session_id(payload.session_id)
    if payload.mode == "audio" and payload.reference is None:
        raise ApiError(
            400,
            "INVALID_REQUEST",
            "reference features are required when mode is audio.",
        )
    return score_shadow_sentence(payload)


@app.post("/shadow/summary", response_model=ShadowSummaryResponse)
async def shadow_summary(payload: ShadowSummaryRequest) -> ShadowSummaryResponse:
    """Aggregate practised sentence results into one experience summary."""
    _check_session_id(payload.session_id)
    return summarize_shadow(payload)
