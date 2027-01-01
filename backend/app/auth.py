"""Phone-code login for SpeakLoop (demo v1).

No SMS gateway is bundled. In demo mode (the default) the 6-digit code is
returned in the response and logged so the app can be tested without a real
SMS provider. Accounts never store the raw phone number: only a masked phone
and a stable hashed user id are kept in process memory. Tokens are HMAC-signed
so a login stays valid across container restarts; practice records and media
are saved on the client device under the account's user id.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
from datetime import datetime, timezone

from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger(__name__)

PHONE_RE = re.compile(r"^1[3-9]\d{9}$")
CODE_TTL_SECONDS = 300
TOKEN_TTL_SECONDS = 30 * 24 * 3600
MAX_NICKNAME_LEN = 20
_DEFAULT_SECRET = "speakloop-demo-auth-secret-v1"
SECRET = os.getenv("SPEAKLOOP_AUTH_SECRET", _DEFAULT_SECRET)
# demo: code returned in response; live: reserved for a real SMS gateway hook.
DEMO_MODE = os.getenv("SPEAKLOOP_SMS_MODE", "demo").strip().lower() != "live"

# In-memory v1 state: phone -> (code, expires_at); user_id -> public profile.
_CODE_STORE: dict[str, tuple[str, float]] = {}
_ACCOUNTS: dict[str, dict[str, str]] = {}


class _HttpModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SendCodeRequest(_HttpModel):
    phone: str = Field(min_length=1, max_length=32)


class SendCodeResponse(_HttpModel):
    phone_masked: str
    expires_in: int
    demo_mode: bool
    demo_code: str | None = None


class LoginRequest(_HttpModel):
    phone: str = Field(min_length=1, max_length=32)
    code: str = Field(min_length=1, max_length=12)
    nickname: str | None = Field(default=None, max_length=MAX_NICKNAME_LEN)


class UserOut(_HttpModel):
    user_id: str
    phone_masked: str
    nickname: str
    created_at: str


class LoginResponse(_HttpModel):
    token: str
    user: UserOut


class MeResponse(_HttpModel):
    user: UserOut


def normalize_phone(raw: str) -> str:
    """Strip common separators and +86 prefix; validate mainland mobile."""
    phone = re.sub(r"[\s\-]", "", raw or "")
    if phone.startswith("+86"):
        phone = phone[3:]
    if not PHONE_RE.match(phone):
        raise ValueError("phone must be a valid 11-digit mainland mobile number")
    return phone


def mask_phone(phone: str) -> str:
    return f"{phone[:3]}****{phone[-4:]}"


def user_id_for(phone: str) -> str:
    digest = hashlib.sha256(f"{phone}|{SECRET}".encode("utf-8")).hexdigest()
    return f"u-{digest[:10]}"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _clean_nickname(value: str | None) -> str:
    text = " ".join((value or "").split())
    return text[:MAX_NICKNAME_LEN] if text else "演讲练习者"


def request_code(phone: str) -> tuple[str | None, int]:
    """Create and remember one 6-digit code; returns (demo_code, ttl)."""
    code = f"{secrets.randbelow(1000000):06d}"
    _CODE_STORE[phone] = (code, time.time() + CODE_TTL_SECONDS)
    if DEMO_MODE:
        logger.info(
            "Demo SMS code for %s: %s (no real SMS was sent)",
            mask_phone(phone),
            code,
        )
        return code, CODE_TTL_SECONDS
    # A live SMS gateway hook belongs here; v1 ships demo mode only.
    logger.warning("SMS gateway is not configured; code was not delivered.")
    return None, CODE_TTL_SECONDS


def verify_code(phone: str, code: str) -> bool:
    entry = _CODE_STORE.get(phone)
    if entry is None:
        return False
    expected, expires_at = entry
    if time.time() > expires_at:
        _CODE_STORE.pop(phone, None)
        return False
    if not hmac.compare_digest(expected, (code or "").strip()):
        return False
    _CODE_STORE.pop(phone, None)
    return True


def get_or_create_user(phone: str, nickname: str | None) -> dict[str, str]:
    """Return the public profile for this phone; raw phone is never stored."""
    user_id = user_id_for(phone)
    cleaned = _clean_nickname(nickname)
    existing = _ACCOUNTS.get(user_id)
    if existing is None:
        user = {
            "user_id": user_id,
            "phone_masked": mask_phone(phone),
            "nickname": cleaned,
            "created_at": _now_iso(),
        }
    else:
        user = dict(existing)
        if nickname and nickname.strip():
            user["nickname"] = cleaned
    _ACCOUNTS[user_id] = user
    return user


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _b64decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + padding)


def _sign(body: str) -> str:
    return hmac.new(
        SECRET.encode("utf-8"), body.encode("ascii"), hashlib.sha256
    ).hexdigest()


def issue_token(user: dict[str, str]) -> str:
    payload = {
        "uid": user["user_id"],
        "pm": user["phone_masked"],
        "nick": user["nickname"],
        "cr": user["created_at"],
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    body = _b64encode(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(
            "utf-8"
        )
    )
    return f"v1.{body}.{_sign(body)}"


def _profile_from_token(token: str | None) -> dict[str, str] | None:
    if not token or not isinstance(token, str):
        return None
    parts = token.strip().split(".")
    if len(parts) != 3 or parts[0] != "v1":
        return None
    body, signature = parts[1], parts[2]
    if not hmac.compare_digest(_sign(body), signature):
        return None
    try:
        payload = json.loads(_b64decode(body).decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    expiry = payload.get("exp")
    if isinstance(expiry, bool) or not isinstance(expiry, int):
        return None
    if expiry < int(time.time()):
        return None
    fields = (
        payload.get("uid"),
        payload.get("pm"),
        payload.get("nick"),
        payload.get("cr"),
    )
    if not all(isinstance(value, str) and value for value in fields):
        return None
    return {
        "user_id": fields[0],
        "phone_masked": fields[1],
        "nickname": fields[2],
        "created_at": fields[3],
    }


def current_user(token: str | None) -> dict[str, str] | None:
    """Resolve a bearer token to a public profile, preferring in-memory state."""
    profile = _profile_from_token(token)
    if profile is None:
        return None
    stored = _ACCOUNTS.get(profile["user_id"])
    return dict(stored) if stored is not None else profile


__all__ = [
    "CODE_TTL_SECONDS",
    "DEMO_MODE",
    "LoginRequest",
    "LoginResponse",
    "MeResponse",
    "SendCodeRequest",
    "SendCodeResponse",
    "UserOut",
    "current_user",
    "get_or_create_user",
    "issue_token",
    "mask_phone",
    "normalize_phone",
    "request_code",
    "user_id_for",
    "verify_code",
]
