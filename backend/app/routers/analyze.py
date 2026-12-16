import re
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from app import classifier, geo
from app.config import settings
from app.db import get_db
from app.deps import get_current_user
from app.models import Analysis, User

router = APIRouter(tags=["complaints"])

CATEGORY_TITLES = {
    "roads": "Road damage reported",
    "sanitation": "Garbage or sanitation issue reported",
    "street_lighting": "Streetlight not working",
    "water_supply": "Water supply issue reported",
    "drainage": "Drain blocked or overflowing",
}

_HIGH_HAZARD_RE = re.compile(
    r"\b(accident|accidents|electric\s*shock|shock|electrocution|live\s*wire|fire|spark|sparks|"
    r"collapse|collapsed|fell|injured|injury|danger|dangerous|open\s*manhole|manhole)\b",
    re.IGNORECASE,
)
_EXPOSURE_RE = re.compile(
    r"\b(child|children|kids|school|hospital|clinic|bus\s*stop|junction|market|college)\b",
    re.IGNORECASE,
)
_DISRUPTION_RE = re.compile(
    r"\b(overflow|overflowing|flood|flooding|flooded|sewage|contaminated|stagnant|blocked|burst)\b",
    re.IGNORECASE,
)
_DURATION_RE = re.compile(
    r"(\b\d+\s*(?:hour|hours|hr|hrs|day|days|week|weeks|month|months)\b|"
    r"\b(?:several\s+days|long\s+time|past\s+week|last\s+week|since\s+\w+|continuously)\b|"
    r"(?:நாள்|நாளாக|வாரம்|மாதம்))",
    re.IGNORECASE,
)
_LANDMARK_RE = re.compile(
    r"\b(bus\s*stop|school|hospital|temple|church|mosque|junction|signal|park|market|station)\b",
    re.IGNORECASE,
)


class AnalyzeIn(BaseModel):
    text: str | None = None
    transcript: str | None = None
    address: str | None = None
    lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    lng: float | None = Field(default=None, ge=-180.0, le=180.0)
    has_photo: bool = False

    @model_validator(mode="after")
    def _validate_inputs(self):
        if (self.lat is None) != (self.lng is None):
            raise ValueError("Both lat and lng must be provided together.")
        combined = " ".join(
            part.strip()
            for part in (self.text, self.transcript)
            if part and part.strip()
        )
        if not combined:
            raise ValueError("Either text or transcript must be non-empty.")
        return self


class SeverityOut(BaseModel):
    score: int
    level: Literal["low", "medium", "high"]


class EntitiesOut(BaseModel):
    issue: str | None = None
    locality: str | None = None
    landmark: str | None = None
    duration: str | None = None


class LocationOut(BaseModel):
    status: Literal["resolved", "outside", "unresolved"]
    ward: int | None = None
    zone: str | None = None
    office: str | None = None


class AskbackOptionOut(BaseModel):
    label: str
    value: str


class AnalyzeConfidentOut(BaseModel):
    analysis_id: str
    abstain: Literal[False] = False
    category: str
    confidence: float
    title: str
    severity: SeverityOut
    entities: EntitiesOut
    location: LocationOut


class AnalyzeAbstainOut(BaseModel):
    analysis_id: str
    abstain: Literal[True] = True
    question: str | None = None
    options: list[AskbackOptionOut] = Field(default_factory=list)
    confidence: float
    location: LocationOut


def _short_place(address: str | None) -> str:
    if not address or address.startswith("Pinned location"):
        return ""
    return address.split(",")[0].strip()[:40]


def _build_title(category: str, address: str | None) -> str:
    base = CATEGORY_TITLES.get(category, "Civic issue reported")
    place = _short_place(address)
    return f"{base} – {place}" if place else base


def compute_severity(text: str) -> SeverityOut:
    """Compute a transparent rule-based severity score (0-100) and level."""
    score = 25
    if _HIGH_HAZARD_RE.search(text):
        score += 30
    if _EXPOSURE_RE.search(text):
        score += 15
    if _DISRUPTION_RE.search(text):
        score += 15
    if _DURATION_RE.search(text):
        score += 15

    score = min(score, 100)
    if score >= 65:
        level: Literal["low", "medium", "high"] = "high"
    elif score >= 45:
        level = "medium"
    else:
        level = "low"
    return SeverityOut(score=score, level=level)


def _extract_entities(
    text: str, category: str, address: str | None, location: dict
) -> EntitiesOut:
    landmark_match = _LANDMARK_RE.search(text)
    if not landmark_match and address:
        landmark_match = _LANDMARK_RE.search(address)
    duration_match = _DURATION_RE.search(text)

    locality: str | None = None
    if address and not address.startswith("Pinned location"):
        parts = [p.strip() for p in address.split(",") if p.strip()]
        if len(parts) >= 2 and parts[-1].lower() == "chennai":
            locality = parts[-2]
        elif parts:
            locality = parts[0]
    elif location.get("zone"):
        zone_str = str(location["zone"])
        locality = zone_str.split("–", 1)[-1].strip() if "–" in zone_str else zone_str

    return EntitiesOut(
        issue=category.replace("_", " "),
        locality=locality,
        landmark=landmark_match.group(0).lower() if landmark_match else None,
        duration=duration_match.group(0) if duration_match else None,
    )


@router.post("/complaints/analyze", response_model=AnalyzeConfidentOut | AnalyzeAbstainOut)
def analyze_complaint(
    payload: AnalyzeIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    combined_text = " ".join(
        part.strip()
        for part in (payload.text, payload.transcript)
        if part and part.strip()
    )

    probs = classifier.predict(combined_text)
    model_version = classifier.get_model_version()

    ranked = sorted(probs.items(), key=lambda kv: kv[1], reverse=True)
    top_cat, p1 = ranked[0]
    p2 = ranked[1][1] if len(ranked) > 1 else 0.0

    abstained = not (p1 >= settings.tau and (p1 - p2) >= settings.delta)
    confidence = round(float(p1), 4)

    if payload.lat is not None and payload.lng is not None:
        location = geo.resolve(payload.lat, payload.lng)
    else:
        location = {"status": "unresolved", "ward": None, "zone": None, "office": None}

    analysis = Analysis(
        user_id=current_user.id,
        input_text=combined_text,
        probabilities={k: round(float(v), 6) for k, v in probs.items()},
        tau=settings.tau,
        delta=settings.delta,
        model_version=model_version,
        abstained=abstained,
        created_at=datetime.now(timezone.utc),
    )
    db.add(analysis)
    db.commit()
    db.refresh(analysis)

    analysis_id = f"an_{analysis.id}"
    location_out = LocationOut(**location)

    if abstained:
        return AnalyzeAbstainOut(
            analysis_id=analysis_id,
            abstain=True,
            confidence=confidence,
            question=None,
            options=[],
            location=location_out,
        )

    return AnalyzeConfidentOut(
        analysis_id=analysis_id,
        abstain=False,
        category=top_cat,
        confidence=confidence,
        title=_build_title(top_cat, payload.address),
        severity=compute_severity(combined_text),
        entities=_extract_entities(combined_text, top_cat, payload.address, location),
        location=location_out,
    )
