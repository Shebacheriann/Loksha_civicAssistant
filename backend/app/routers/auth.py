from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, field_validator
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.deps import create_access_token, get_current_user
from app.models import OtpCode, User

router = APIRouter(tags=["auth"])

OTP_EXPIRY_MINUTES = 5
OTP_MAX_ATTEMPTS = 5
OTP_RATE_LIMIT_COUNT = 3
OTP_RATE_LIMIT_WINDOW_MINUTES = 10

_PHONE_RE = re.compile(r"^[6-9]\d{9}$")
_EMAIL_RE = re.compile(r"^\S+@\S+\.\S+$")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _hash_otp(phone: str, code: str) -> str:
    msg = f"{phone}:{code}".encode("utf-8")
    key = settings.jwt_secret.encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest()


def _is_dev_otp_enabled() -> bool:
    return bool(settings.debug and settings.otp_dev_mode)


def _generate_otp_code() -> str:
    if _is_dev_otp_enabled():
        return settings.otp_dev_code
    return f"{secrets.randbelow(1_000_000):06d}"


class OtpSendRequest(BaseModel):
    phone: str
    name: str | None = None
    email: str | None = None

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        cleaned = value.strip()
        if not _PHONE_RE.fullmatch(cleaned):
            raise ValueError("Phone must be a 10-digit Indian mobile number starting with 6-9.")
        return cleaned

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if len(cleaned) > 120:
            raise ValueError("Name must be at most 120 characters.")
        return cleaned

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if len(cleaned) > 255 or not _EMAIL_RE.fullmatch(cleaned):
            raise ValueError("Enter a valid email address.")
        return cleaned


class OtpSendResponse(BaseModel):
    sent: bool = True
    dev_code: str | None = None


class OtpVerifyRequest(BaseModel):
    phone: str
    code: str

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        cleaned = value.strip()
        if not _PHONE_RE.fullmatch(cleaned):
            raise ValueError("Phone must be a 10-digit Indian mobile number starting with 6-9.")
        return cleaned

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        return value.strip()


class UserOut(BaseModel):
    id: str
    phone: str
    name: str | None = None
    email: str | None = None
    role: str

    @classmethod
    def from_user(cls, user: User) -> "UserOut":
        return cls(
            id=f"u_{user.id}",
            phone=user.phone,
            name=user.name,
            email=user.email,
            role=user.role,
        )


class OtpVerifyResponse(BaseModel):
    access_token: str
    user: UserOut


@router.post(
    "/auth/otp/send",
    response_model=OtpSendResponse,
    response_model_exclude_none=True,
)
def send_otp(payload: OtpSendRequest, db: Session = Depends(get_db)) -> OtpSendResponse:
    """Issue a hashed 6-digit OTP with 5-minute expiry and 3-per-10-min rate limit."""
    now = _utc_now()
    window_start = now - timedelta(minutes=OTP_RATE_LIMIT_WINDOW_MINUTES)

    recent_otps = (
        db.query(OtpCode)
        .filter(OtpCode.phone == payload.phone)
        .order_by(OtpCode.created_at.desc(), OtpCode.id.desc())
        .limit(OTP_RATE_LIMIT_COUNT)
        .all()
    )
    recent_in_window = [row for row in recent_otps if _as_utc(row.created_at) >= window_start]
    if len(recent_in_window) >= OTP_RATE_LIMIT_COUNT:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many OTP requests. Please wait 10 minutes and try again.",
        )

    # Supersede any prior unconsumed OTP for this phone number.
    (
        db.query(OtpCode)
        .filter(OtpCode.phone == payload.phone, OtpCode.consumed_at.is_(None))
        .update({"consumed_at": now}, synchronize_session=False)
    )

    code = _generate_otp_code()
    otp = OtpCode(
        phone=payload.phone,
        code_hash=_hash_otp(payload.phone, code),
        pending_name=payload.name,
        pending_email=payload.email,
        attempts=0,
        expires_at=now + timedelta(minutes=OTP_EXPIRY_MINUTES),
        created_at=now,
    )
    db.add(otp)
    db.commit()

    return OtpSendResponse(sent=True, dev_code=code if settings.debug else None)


@router.post("/auth/otp/verify", response_model=OtpVerifyResponse)
def verify_otp(payload: OtpVerifyRequest, db: Session = Depends(get_db)) -> OtpVerifyResponse:
    """Verify an OTP, create or update the User, and return a JWT access token."""
    now = _utc_now()
    otp = (
        db.query(OtpCode)
        .filter(OtpCode.phone == payload.phone, OtpCode.consumed_at.is_(None))
        .order_by(OtpCode.id.desc())
        .first()
    )

    if otp is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="That code is not correct.",
        )

    if _as_utc(otp.expires_at) < now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification code has expired. Please request a new one.",
        )

    if otp.attempts >= OTP_MAX_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Too many incorrect attempts. Please request a new code.",
        )

    expected_hash = _hash_otp(payload.phone, payload.code)
    code_matches = hmac.compare_digest(otp.code_hash, expected_hash)
    dev_bypass = _is_dev_otp_enabled() and hmac.compare_digest(
        payload.code, settings.otp_dev_code
    )
    if not (code_matches or dev_bypass):
        otp.attempts += 1
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="That code is not correct.",
        )

    otp.consumed_at = now

    user = db.query(User).filter(User.phone == payload.phone).first()
    if user is None:
        user = User(
            phone=payload.phone,
            name=otp.pending_name,
            email=otp.pending_email,
            role="citizen",
        )
        db.add(user)
    else:
        if otp.pending_name is not None:
            user.name = otp.pending_name
        if otp.pending_email is not None:
            user.email = otp.pending_email

    db.commit()
    db.refresh(user)

    token = create_access_token(user)
    return OtpVerifyResponse(access_token=token, user=UserOut.from_user(user))


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    """Return the currently authenticated user."""
    return UserOut.from_user(current_user)
