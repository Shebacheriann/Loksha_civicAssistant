"""Lexicon-based Tanglish and Tamil to English translator for civic complaints."""

from __future__ import annotations

import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

LEXICON_PATH = Path(__file__).resolve().parent.parent / "data" / "civic_lexicon.json"

_BOUNDARY_LEFT = r"(?:^|(?<=[\s,.;:!?()\[\]{}\"'/\-]))"
_BOUNDARY_RIGHT = r"(?:$|(?=[\s,.;:!?()\[\]{}\"'/\-]))"


@lru_cache(maxsize=1)
def _load_lexicon() -> tuple[dict[str, str], re.Pattern[str] | None]:
    if not LEXICON_PATH.exists():
        raise FileNotFoundError(f"Civic lexicon not found at {LEXICON_PATH}")
    with LEXICON_PATH.open("r", encoding="utf-8") as f:
        raw: dict[str, str] = json.load(f)

    normalized = {
        unicodedata.normalize("NFC", k).strip().lower(): v.strip()
        for k, v in raw.items()
        if k.strip()
    }
    if not normalized:
        return {}, None

    ordered_keys = sorted(
        normalized.keys(),
        key=lambda term: (len(term.split()), len(term)),
        reverse=True,
    )
    pattern = re.compile(
        _BOUNDARY_LEFT + "(" + "|".join(re.escape(k) for k in ordered_keys) + ")" + _BOUNDARY_RIGHT,
        re.IGNORECASE,
    )
    return normalized, pattern


def to_english(text: str) -> dict[str, object]:
    """Translate Tanglish/Tamil civic terms to English using the curated lexicon."""
    cleaned = re.sub(r"\s+", " ", unicodedata.normalize("NFC", str(text or ""))).strip()
    if not cleaned:
        return {"english": "", "method": "lexicon", "matched_terms": []}

    lexicon, pattern = _load_lexicon()
    if pattern is None:
        return {"english": cleaned, "method": "lexicon", "matched_terms": []}

    matched_terms: list[str] = []

    def _replace(match: re.Match[str]) -> str:
        raw_match = match.group(1)
        term = raw_match.lower()
        if term not in matched_terms:
            matched_terms.append(term)
        replacement = lexicon[term]
        return raw_match if replacement == term else replacement

    translated = re.sub(r"\s+", " ", pattern.sub(_replace, cleaned)).strip()
    return {
        "english": translated,
        "method": "lexicon",
        "matched_terms": matched_terms,
    }
