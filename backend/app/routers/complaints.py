import math
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.db import get_db
from app.deps import get_current_user
from app.models import Complaint, ComplaintTimeline, User

router = APIRouter(tags=["complaints"])

CATEGORY_TITLES = {
    "Roads": "Road damage reported",
    "Waste": "Garbage not cleared",
    "Drainage": "Drain blocked or overflowing",
    "Streetlights": "Streetlight not working",
    "Other": "Civic issue reported",
}

VALID_STATUSES = Literal[
    "Submitted",
    "Acknowledged",
    "Assigned",
    "In Progress",
    "Resolved",
    "Closed",
]

DUPLICATE_RADIUS_METERS = 50.0
DUPLICATE_WINDOW = timedelta(hours=24)


class AskbackItem(BaseModel):
    question: str
    answer: str


class ComplaintCreate(BaseModel):
    analysis_id: str | None = None
    text: str | None = None
    transcript: str | None = None
    address: str | None = None
    lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    lng: float | None = Field(default=None, ge=-180.0, le=180.0)
    media_ids: list[str] = Field(default_factory=list)
    askback: list[AskbackItem] = Field(default_factory=list)
    consent: bool | None = False

    @model_validator(mode="after")
    def _validate_coordinates(self):
        if (self.lat is None) != (self.lng is None):
            raise ValueError("Both lat and lng must be provided together.")
        return self


class StatusUpdateIn(BaseModel):
    status: VALID_STATUSES
    note: str = ""


class SeverityOut(BaseModel):
    score: int
    level: str


class MediaOut(BaseModel):
    id: str
    kind: str
    url: str


class TimelineEntryOut(BaseModel):
    status: str
    at: str
    note: str


class ComplaintOut(BaseModel):
    id: str
    title: str
    description: str
    transcript: str | None
    category: str
    category_confidence: float | None
    status: str
    created_at: str
    address: str | None
    lat: float | None
    lng: float | None
    ward: int | None
    zone: str | None
    office: str | None
    severity: SeverityOut | None
    media: list[MediaOut]
    timeline: list[TimelineEntryOut]
    liability: dict | None


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _format_utc(dt: datetime) -> str:
    return _as_utc(dt).isoformat().replace("+00:00", "Z")


def _short_place(address: str | None) -> str:
    if not address or address.startswith("Pinned location"):
        return ""
    return address.split(",")[0].strip()[:40]


def _build_title(category: str, address: str | None) -> str:
    base = CATEGORY_TITLES.get(category, CATEGORY_TITLES["Other"])
    place = _short_place(address)
    return f"{base} – {place}" if place else base


def _haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius_m = 6_371_000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)
    a = (
        math.sin(d_phi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    )
    return 2 * earth_radius_m * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _ensure_user_exists(db: Session, current_user: User) -> None:
    """Persist the stubbed demo user if no matching row exists yet for FK integrity."""
    if db.get(User, current_user.id) is None:
        db.add(
            User(
                id=current_user.id,
                phone=current_user.phone,
                name=current_user.name,
                role=current_user.role,
                created_at=current_user.created_at or datetime.now(timezone.utc),
            )
        )
        db.flush()


def _to_complaint_out(complaint: Complaint, is_official: bool = False) -> ComplaintOut:
    severity = None
    if complaint.severity_score is not None and complaint.severity_level is not None:
        severity = SeverityOut(score=complaint.severity_score, level=complaint.severity_level)

    liability = complaint.liability
    if not is_official and liability is not None:
        if liability.get("tier") not in ("Verified", "Expired"):
            liability = None

    return ComplaintOut(
        id=complaint.grievance_id,
        title=complaint.title,
        description=complaint.description,
        transcript=complaint.transcript,
        category=complaint.category,
        category_confidence=complaint.category_confidence,
        status=complaint.status,
        created_at=_format_utc(complaint.created_at),
        address=complaint.address,
        lat=complaint.lat,
        lng=complaint.lng,
        ward=complaint.ward,
        zone=complaint.zone,
        office=complaint.office,
        severity=severity,
        media=[
            MediaOut(id=mid, kind="photo", url=f"/media/{mid}")
            for mid in (complaint.media_ids or [])
        ],
        timeline=[
            TimelineEntryOut(status=entry.status, at=_format_utc(entry.at), note=entry.note)
            for entry in complaint.timeline
        ],
        liability=liability,
    )


@router.post("/complaints", response_model=ComplaintOut, status_code=status.HTTP_201_CREATED)
def create_complaint(
    payload: ComplaintCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if payload.consent is not True:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Consent is required to submit a complaint.",
        )

    # Do not trust category, severity, ward, zone, or office sent by the client.
    category = "Other"
    category_confidence = None
    severity_score = None
    severity_level = None
    ward = None
    zone = None
    office = None

    now_utc = datetime.now(timezone.utc)
    cutoff = now_utc - DUPLICATE_WINDOW

    if payload.lat is not None and payload.lng is not None:
        recent_same_cat = db.scalars(
            select(Complaint).where(
                Complaint.user_id == current_user.id,
                Complaint.category == category,
                Complaint.lat.is_not(None),
                Complaint.lng.is_not(None),
            )
        ).all()
        for existing in recent_same_cat:
            if _as_utc(existing.created_at) < cutoff:
                continue
            distance = _haversine_meters(payload.lat, payload.lng, existing.lat, existing.lng)
            if distance <= DUPLICATE_RADIUS_METERS:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="A duplicate complaint for this category was already filed nearby within the last 24 hours.",
                )

    _ensure_user_exists(db, current_user)

    complaint = Complaint(
        grievance_id=f"PENDING-{uuid4().hex}",
        user_id=current_user.id,
        analysis_id=payload.analysis_id,
        title=_build_title(category, payload.address),
        description=payload.text or payload.transcript or "",
        transcript=payload.transcript,
        category=category,
        category_confidence=category_confidence,
        status="Submitted",
        address=payload.address,
        lat=payload.lat,
        lng=payload.lng,
        ward=ward,
        zone=zone,
        office=office,
        severity_score=severity_score,
        severity_level=severity_level,
        media_ids=list(payload.media_ids),
        askback=[item.model_dump() for item in payload.askback],
        liability=None,
        consent_at=now_utc,
        created_at=now_utc,
    )
    db.add(complaint)
    db.flush()

    complaint.grievance_id = f"LK-{now_utc.year}-{complaint.id:06d}"
    db.add(
        ComplaintTimeline(
            complaint_id=complaint.id,
            status="Submitted",
            note="Filed through Loksha",
            at=now_utc,
        )
    )
    db.commit()
    db.refresh(complaint)
    return _to_complaint_out(complaint, is_official=current_user.role == "official")


@router.get("/complaints", response_model=list[ComplaintOut])
def list_complaints(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    complaints = db.scalars(
        select(Complaint)
        .options(selectinload(Complaint.timeline))
        .where(Complaint.user_id == current_user.id)
        .order_by(Complaint.created_at.desc(), Complaint.id.desc())
    ).all()
    is_official = current_user.role == "official"
    return [_to_complaint_out(c, is_official=is_official) for c in complaints]


@router.get("/complaints/{complaint_id}", response_model=ComplaintOut)
def get_complaint(
    complaint_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    complaint = db.scalar(
        select(Complaint)
        .options(selectinload(Complaint.timeline))
        .where(
            Complaint.grievance_id == complaint_id,
            Complaint.user_id == current_user.id,
        )
    )
    if complaint is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Complaint not found.",
        )
    return _to_complaint_out(complaint, is_official=current_user.role == "official")


@router.patch("/official/complaints/{complaint_id}/status", response_model=ComplaintOut)
def update_complaint_status(
    complaint_id: str,
    payload: StatusUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role != "official":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Official role required.",
        )

    complaint = db.scalar(
        select(Complaint)
        .options(selectinload(Complaint.timeline))
        .where(Complaint.grievance_id == complaint_id)
    )
    if complaint is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Complaint not found.",
        )

    now_utc = datetime.now(timezone.utc)
    complaint.status = payload.status
    db.add(
        ComplaintTimeline(
            complaint_id=complaint.id,
            status=payload.status,
            note=payload.note,
            at=now_utc,
        )
    )
    db.commit()
    db.refresh(complaint)
    return _to_complaint_out(complaint, is_official=True)
