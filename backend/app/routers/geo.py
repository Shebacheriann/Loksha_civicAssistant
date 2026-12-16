from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app import geo
from app.deps import get_current_user
from app.models import User

router = APIRouter(tags=["geo"])


class GeoResolveRequest(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)


class GeoResolveResponse(BaseModel):
    status: Literal["resolved", "outside", "unresolved"]
    ward: int | None = None
    zone: str | None = None
    office: str | None = None


@router.post("/geo/resolve", response_model=GeoResolveResponse)
def resolve_location(
    payload: GeoResolveRequest,
    current_user: User = Depends(get_current_user),
) -> GeoResolveResponse:
    """Resolve coordinates to a GCC ward and zone without guessing."""
    return GeoResolveResponse(**geo.resolve(payload.lat, payload.lng))
