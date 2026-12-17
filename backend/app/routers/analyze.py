import json
import re
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import classifier, geo
from app.config import settings
from app.db import get_db
from app.departments import office_for, parse_zone_parts
from app.deps import get_current_user
from app.models import Analysis, AnalysisAskback, User
from app.translate import to_english

router = APIRouter(tags=["complaints"])

QUESTIONS_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "questions.json"
MAX_ASKBACK_ROUNDS = 2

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


class AnalyzeAnswerIn(BaseModel):
    answer: str

    @model_validator(mode="after")
    def _validate_answer(self):
        if not self.answer or not self.answer.strip():
            raise ValueError("Answer must be non-empty.")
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
    original_text: str
    english_text: str


class AnalyzeAbstainOut(BaseModel):
    analysis_id: str
    abstain: Literal[True] = True
    question: str | None = None
    options: list[AskbackOptionOut] = Field(default_factory=list)
    confidence: float
    location: LocationOut
    original_text: str
    english_text: str


def _short_place(address: str | None) -> str:
    if not address or address.startswith("Pinned location"):
        return ""
    return address.split(",")[0].strip()[:40]


def _build_title(category: str, address: str | None) -> str:
    base = CATEGORY_TITLES.get(category, "Civic issue reported")
    place = _short_place(address)
    return f"{base} – {place}" if place else base


def severity_level_for(score: int) -> Literal["low", "medium", "high"]:
    """Map a numeric severity score (0-100) to its severity level."""
    if score >= 65:
        return "high"
    if score >= 45:
        return "medium"
    return "low"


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
    return SeverityOut(score=score, level=severity_level_for(score))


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


@lru_cache(maxsize=1)
def _load_questions() -> dict[str, dict]:
    if not QUESTIONS_PATH.exists():
        raise FileNotFoundError(f"Questions file not found at {QUESTIONS_PATH}")
    with QUESTIONS_PATH.open("r", encoding="utf-8") as f:
        return json.load(f)


def _lookup_askback(
    top_cat: str, second_cat: str | None
) -> tuple[str | None, list[AskbackOptionOut]]:
    """Look up the disambiguation question and label/value options for the top two classes."""
    if not second_cat:
        return None, []
    key = "|".join(sorted((top_cat, second_cat)))
    entry = _load_questions().get(key)
    if not entry:
        return None, []
    options = [
        AskbackOptionOut(label=opt["label"], value=opt["value"])
        for opt in entry.get("options", [])
    ]
    return entry.get("question"), options


def parse_analysis_id(analysis_id: str) -> int | None:
    """Parse a public 'an_<id>' identifier into its positive integer primary key."""
    if not analysis_id.startswith("an_"):
        return None
    raw_id = analysis_id[3:]
    if not raw_id.isdigit():
        return None
    val = int(raw_id)
    return val if val > 0 else None


_parse_analysis_id = parse_analysis_id


def _classify_text(
    text: str,
) -> tuple[dict[str, float], str, list[tuple[str, float]], bool]:
    probs = classifier.predict(text)
    model_version = classifier.get_model_version()
    ranked = sorted(probs.items(), key=lambda kv: kv[1], reverse=True)
    _, p1 = ranked[0]
    p2 = ranked[1][1] if len(ranked) > 1 else 0.0
    uncertain = not (p1 >= settings.tau and (p1 - p2) >= settings.delta)
    return probs, model_version, ranked, uncertain


def _resolve_location(lat: float | None, lng: float | None) -> dict:
    if lat is not None and lng is not None:
        return geo.resolve(lat, lng)
    return {"status": "unresolved", "ward": None, "zone": None, "office": None}


def _build_analyze_response(
    analysis: Analysis,
    ranked: list[tuple[str, float]],
    original_text: str,
    english_text: str,
    location: dict,
    *,
    abstain: bool,
    question: str | None = None,
    options: list[AskbackOptionOut] | None = None,
) -> AnalyzeConfidentOut | AnalyzeAbstainOut:
    analysis_id = f"an_{analysis.id}"
    top_cat, p1 = ranked[0]
    confidence = round(float(p1), 4)

    resolved_location = dict(location)
    if not abstain and resolved_location.get("status") == "resolved":
        zone_no, zone_name = parse_zone_parts(resolved_location.get("zone"))
        resolved_location["office"] = office_for(top_cat, zone_no, zone_name)

    location_out = LocationOut(**resolved_location)

    if abstain:
        return AnalyzeAbstainOut(
            analysis_id=analysis_id,
            abstain=True,
            question=question,
            options=options or [],
            confidence=confidence,
            location=location_out,
            original_text=original_text,
            english_text=english_text,
        )

    return AnalyzeConfidentOut(
        analysis_id=analysis_id,
        abstain=False,
        category=top_cat,
        confidence=confidence,
        title=_build_title(top_cat, analysis.address),
        severity=compute_severity(english_text),
        entities=_extract_entities(english_text, top_cat, analysis.address, resolved_location),
        location=location_out,
        original_text=original_text,
        english_text=english_text,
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
    english_text = str(to_english(combined_text)["english"])

    probs, model_version, ranked, abstained = _classify_text(english_text)
    location = _resolve_location(payload.lat, payload.lng)
    now_utc = datetime.now(timezone.utc)

    analysis = Analysis(
        user_id=current_user.id,
        input_text=combined_text,
        address=payload.address,
        lat=payload.lat,
        lng=payload.lng,
        probabilities={k: round(float(v), 6) for k, v in probs.items()},
        tau=settings.tau,
        delta=settings.delta,
        model_version=model_version,
        abstained=abstained,
        category=None if abstained else ranked[0][0],
        created_at=now_utc,
    )
    db.add(analysis)

    question: str | None = None
    options: list[AskbackOptionOut] = []
    if abstained:
        second_cat = ranked[1][0] if len(ranked) > 1 else None
        question, options = _lookup_askback(ranked[0][0], second_cat)
        db.flush()
        db.add(
            AnalysisAskback(
                analysis_id=analysis.id,
                round_number=1,
                question=question or "",
                answer=None,
                created_at=now_utc,
            )
        )

    db.commit()
    db.refresh(analysis)

    return _build_analyze_response(
        analysis,
        ranked,
        combined_text,
        english_text,
        location,
        abstain=abstained,
        question=question,
        options=options,
    )


@router.post(
    "/complaints/analyze/{analysis_id}/answer",
    response_model=AnalyzeConfidentOut | AnalyzeAbstainOut,
)
def answer_askback(
    analysis_id: str,
    payload: AnalyzeAnswerIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Record an ask-back answer, append it to the text, and re-run classification."""
    numeric_id = _parse_analysis_id(analysis_id)
    if numeric_id is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Analysis not found.",
        )

    analysis = db.scalar(
        select(Analysis)
        .options(selectinload(Analysis.askbacks))
        .where(Analysis.id == numeric_id)
    )
    if analysis is None or analysis.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Analysis not found.",
        )

    if not analysis.abstained:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This analysis does not have an open question.",
        )

    pending_round = next((item for item in analysis.askbacks if item.answer is None), None)
    answered_count = sum(1 for item in analysis.askbacks if item.answer is not None)
    if pending_round is None or answered_count >= MAX_ASKBACK_ROUNDS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Maximum ask-back rounds reached for this analysis.",
        )

    now_utc = datetime.now(timezone.utc)
    answer_value = payload.answer.strip()
    pending_round.answer = answer_value
    pending_round.answered_at = now_utc

    updated_text = f"{analysis.input_text} {answer_value}".strip()
    english_text = str(to_english(updated_text)["english"])
    probs, model_version, ranked, uncertain = _classify_text(english_text)
    should_abstain = uncertain and pending_round.round_number < MAX_ASKBACK_ROUNDS

    analysis.input_text = updated_text
    analysis.probabilities = {k: round(float(v), 6) for k, v in probs.items()}
    analysis.model_version = model_version
    analysis.abstained = should_abstain
    analysis.category = None if should_abstain else ranked[0][0]

    question: str | None = None
    options: list[AskbackOptionOut] = []
    if should_abstain:
        second_cat = ranked[1][0] if len(ranked) > 1 else None
        question, options = _lookup_askback(ranked[0][0], second_cat)
        db.add(
            AnalysisAskback(
                analysis_id=analysis.id,
                round_number=pending_round.round_number + 1,
                question=question or "",
                answer=None,
                created_at=now_utc,
            )
        )

    db.commit()
    db.refresh(analysis)

    location = _resolve_location(analysis.lat, analysis.lng)
    return _build_analyze_response(
        analysis,
        ranked,
        updated_text,
        english_text,
        location,
        abstain=should_abstain,
        question=question,
        options=options,
    )
