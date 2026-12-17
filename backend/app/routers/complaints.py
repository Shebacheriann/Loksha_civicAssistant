import math
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import geo
from app.db import get_db
from app.departments import office_for, parse_zone_parts
from app.deps import get_current_user
from app.models import Analysis, Complaint, ComplaintTimeline, User
from app.routers.analyze import (
    CATEGORY_TITLES as ANALYZE_CATEGORY_TITLES,
    compute_severity,
    parse_analysis_id,
    severity_level_for,
)
from app.translate import to_english

router = APIRouter(tags=["complaints"])

CATEGORY_TITLES = {
    **ANALYZE_CATEGORY_TITLES,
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
NEARBY_WINDOW = timedelta(days=30)
CLOSED_STATUSES = ("Resolved", "Closed")
NEARBY_BOOST_PER_REPORT = 10
MAX_NEARBY_BOOST = 30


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
    nearby_reports: int = 0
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


def _fetch_open_nearby_candidates(
    db: Session,
    categories: set[str],
    cutoff: datetime,
) -> list[Complaint]:
    if not categories:
        return []
    rows = db.scalars(
        select(Complaint).where(
            Complaint.category.in_(categories),
            Complaint.status.notin_(CLOSED_STATUSES),
            Complaint.lat.is_not(None),
            Complaint.lng.is_not(None),
        )
    ).all()
    return [row for row in rows if _as_utc(row.created_at) >= cutoff]


def _count_matching_nearby(
    candidates: list[Complaint],
    *,
    user_id: int,
    category: str,
    lat: float | None,
    lng: float | None,
) -> int:
    if lat is None or lng is None:
        return 0
    return sum(
        1
        for other in candidates
        if other.user_id != user_id
        and other.category == category
        and _haversine_meters(lat, lng, other.lat, other.lng) <= DUPLICATE_RADIUS_METERS
    )


def _count_nearby_reports_map(
    db: Session,
    complaints: list[Complaint],
    now_utc: datetime | None = None,
) -> dict[int, int]:
    geo_complaints = [c for c in complaints if c.lat is not None and c.lng is not None]
    if not geo_complaints:
        return {}
    ref_time = now_utc or datetime.now(timezone.utc)
    cutoff = ref_time - NEARBY_WINDOW
    candidates = _fetch_open_nearby_candidates(
        db,
        {c.category for c in geo_complaints},
        cutoff,
    )
    return {
        c.id: _count_matching_nearby(
            candidates,
            user_id=c.user_id,
            category=c.category,
            lat=c.lat,
            lng=c.lng,
        )
        for c in geo_complaints
    }


def _to_complaint_out(
    complaint: Complaint,
    is_official: bool = False,
    nearby_reports: int = 0,
) -> ComplaintOut:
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
        nearby_reports=nearby_reports,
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

    combined_text = " ".join(
        part.strip()
        for part in (payload.text, payload.transcript)
        if part and part.strip()
    )
    analysis: Analysis | None = None

    if payload.analysis_id:
        numeric_id = parse_analysis_id(payload.analysis_id)
        if numeric_id is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Analysis not found.",
            )
        analysis = db.get(Analysis, numeric_id)
        if analysis is None or analysis.user_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Analysis not found.",
            )

    raw_text = combined_text or (analysis.input_text if analysis is not None else "")
    english_text = str(to_english(raw_text)["english"]) if raw_text else ""
    was_translated = bool(raw_text and english_text and english_text != raw_text.strip().lower())
    description = english_text if was_translated else (payload.text or payload.transcript or "")
    transcript = payload.transcript or (raw_text if was_translated else None)

    if analysis is not None and (not analysis.abstained or analysis.category is not None):
        resolved_cat = analysis.category or (
            max(analysis.probabilities, key=analysis.probabilities.get)
            if analysis.probabilities
            else None
        )
        if resolved_cat:
            category = resolved_cat
            if analysis.probabilities:
                category_confidence = round(float(max(analysis.probabilities.values())), 4)
            sev = compute_severity(english_text or raw_text)
            severity_score = sev.score
            severity_level = sev.level

    now_utc = datetime.now(timezone.utc)
    cutoff = now_utc - DUPLICATE_WINDOW
    nearby_reports = 0

    if payload.lat is not None and payload.lng is not None:
        location = geo.resolve(payload.lat, payload.lng)
        if location["status"] == "outside":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Location is outside Greater Chennai Corporation limits.",
            )
        ward = location["ward"]
        zone = location["zone"]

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

        nearby_candidates = _fetch_open_nearby_candidates(
            db,
            {category},
            now_utc - NEARBY_WINDOW,
        )
        nearby_reports = _count_matching_nearby(
            nearby_candidates,
            user_id=current_user.id,
            category=category,
            lat=payload.lat,
            lng=payload.lng,
        )
        if nearby_reports > 0:
            base_score = (
                severity_score
                if severity_score is not None
                else compute_severity(english_text or raw_text).score
            )
            boost = min(nearby_reports * NEARBY_BOOST_PER_REPORT, MAX_NEARBY_BOOST)
            severity_score = min(base_score + boost, 100)
            severity_level = severity_level_for(severity_score)

    zone_no, zone_name = parse_zone_parts(zone)
    office = office_for(category, zone_no, zone_name)

    complaint = Complaint(
        grievance_id=f"PENDING-{uuid4().hex}",
        user_id=current_user.id,
        analysis_id=payload.analysis_id,
        title=_build_title(category, payload.address),
        description=description,
        transcript=transcript,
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
    return _to_complaint_out(
        complaint,
        is_official=current_user.role == "official",
        nearby_reports=nearby_reports,
    )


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
    nearby_counts = _count_nearby_reports_map(db, complaints)
    return [
        _to_complaint_out(
            c,
            is_official=is_official,
            nearby_reports=nearby_counts.get(c.id, 0),
        )
        for c in complaints
    ]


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
    nearby_counts = _count_nearby_reports_map(db, [complaint])
    return _to_complaint_out(
        complaint,
        is_official=current_user.role == "official",
        nearby_reports=nearby_counts.get(complaint.id, 0),
    )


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
    nearby_counts = _count_nearby_reports_map(db, [complaint])
    return _to_complaint_out(
        complaint,
        is_official=True,
        nearby_reports=nearby_counts.get(complaint.id, 0),
    )
