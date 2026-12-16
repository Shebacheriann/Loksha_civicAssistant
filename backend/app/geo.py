import csv
import json
import math
from pathlib import Path
from typing import Literal, TypedDict

from shapely.geometry import Point, shape
from shapely.geometry.base import BaseGeometry
from shapely.strtree import STRtree

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
GEOJSON_PATH = DATA_DIR / "gcc_wards_2022.geojson"
WARD_ZONE_CSV_PATH = DATA_DIR / "ward_zone_map.csv"


class GeoResolution(TypedDict):
    status: Literal["resolved", "outside", "unresolved"]
    ward: int | None
    zone: str | None
    office: str | None


def _load_ward_zone_map(csv_path: Path) -> dict[int, str]:
    ward_zones: dict[int, str] = {}
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            ward_no = int(row["ward_no"])
            zone_no = row["zone_no"].strip()
            zone_name = row["zone_name"].strip()
            ward_zones[ward_no] = f"Zone {zone_no} \u2013 {zone_name}"
    return ward_zones


def _load_index(
    geojson_path: Path = GEOJSON_PATH,
    csv_path: Path = WARD_ZONE_CSV_PATH,
) -> tuple[STRtree | None, list[BaseGeometry], list[int], dict[int, str]]:
    if not geojson_path.exists() or not csv_path.exists():
        return None, [], [], {}

    ward_zones = _load_ward_zone_map(csv_path)
    with geojson_path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    geometries: list[BaseGeometry] = []
    wards: list[int] = []
    for feature in data.get("features", []):
        raw_geom = feature.get("geometry")
        props = feature.get("properties") or {}
        raw_ward = props.get("ward")
        if raw_geom is None or raw_ward is None:
            continue

        geom = shape(raw_geom)
        if not geom.is_valid:
            geom = geom.buffer(0)
        if geom.is_empty:
            continue

        geometries.append(geom)
        wards.append(int(raw_ward))

    if not geometries:
        return None, [], [], ward_zones

    return STRtree(geometries), geometries, wards, ward_zones


_TREE, _GEOMETRIES, _WARDS, _WARD_ZONES = _load_index()


def _unresolved() -> GeoResolution:
    return {"status": "unresolved", "ward": None, "zone": None, "office": None}


def _outside() -> GeoResolution:
    return {"status": "outside", "ward": None, "zone": None, "office": None}


def resolve(lat: float, lng: float) -> GeoResolution:
    """Resolve WGS84 (lat, lng) to a GCC ward and zone using the loaded STRtree."""
    if _TREE is None:
        return _unresolved()

    try:
        lat_f = float(lat)
        lng_f = float(lng)
    except (TypeError, ValueError):
        return _unresolved()

    if not (math.isfinite(lat_f) and math.isfinite(lng_f)):
        return _unresolved()
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
        return _unresolved()

    try:
        point = Point(lng_f, lat_f)
        indices = list(_TREE.query(point, predicate="intersects"))
        if not indices:
            return _outside()
        if len(indices) > 1:
            strict_indices = [i for i in indices if _GEOMETRIES[i].contains(point)]
            if len(strict_indices) != 1:
                return _unresolved()
            indices = strict_indices

        ward = _WARDS[indices[0]]
        zone = _WARD_ZONES.get(ward)
        return {"status": "resolved", "ward": ward, "zone": zone, "office": None}
    except Exception:
        return _unresolved()
