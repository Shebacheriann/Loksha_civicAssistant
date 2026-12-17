"""Official department lookup for GCC and CMWSSB civic complaint routing."""

from __future__ import annotations

import csv
import re
from functools import lru_cache
from pathlib import Path

DEPARTMENT_MAP_PATH = Path(__file__).resolve().parent.parent / "data" / "department_map.csv"
_ZONE_RE = re.compile(r"^Zone\s+(\d+)\s*[–\-]\s*(.+)$", re.IGNORECASE)


@lru_cache(maxsize=1)
def _load_departments() -> dict[str, tuple[str, str]]:
    if not DEPARTMENT_MAP_PATH.exists():
        raise FileNotFoundError(f"Department map not found at {DEPARTMENT_MAP_PATH}")
    mapping: dict[str, tuple[str, str]] = {}
    with DEPARTMENT_MAP_PATH.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            cat = row["category"].strip()
            dept = row["department"].strip()
            agency = row["agency"].strip()
            if cat:
                mapping[cat] = (dept, agency)
    return mapping


def parse_zone_parts(zone: str | None) -> tuple[str | None, str | None]:
    """Split 'Zone 7 – Ambattur' into ('7', 'Ambattur')."""
    if not zone:
        return None, None
    match = _ZONE_RE.match(zone.strip())
    if not match:
        return None, None
    return match.group(1).strip(), match.group(2).strip()


def office_for(
    category: str | None,
    zone_no: int | str | None = None,
    zone_name: str | None = None,
) -> str | None:
    """Return the responsible department/office string for a category and optional zone."""
    if not category:
        return None
    entry = _load_departments().get(category)
    if not entry:
        return None
    department, agency = entry
    zone_no_str = str(zone_no).strip() if zone_no is not None else ""
    zone_name_str = zone_name.strip() if zone_name else ""
    if zone_no_str and zone_name_str:
        return f"{department}, Zone {zone_no_str} {zone_name_str} - {agency}"
    return f"{department} - {agency}"
