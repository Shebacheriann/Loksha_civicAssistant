import re
from collections.abc import Mapping, Sequence
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Complaint, User

_STATUS_RE = re.compile(
    r"\b(status|track|tracking|latest|update|progress)\b|my complaint|lk-\d{4}-\d+",
    re.IGNORECASE,
)
_HELPLINE_RE = re.compile(
    r"\b(1913|helpline|help line|phone|call|contact|officer|official|number|toll[- ]?free)\b",
    re.IGNORECASE,
)
_FILE_COMPLAINT_RE = re.compile(
    r"\b(file|report|submit|raise|log|pothole|garbage|trash|waste|drain|drainage|sewage|streetlight|street light|lamp|complaint|grievance)\b",
    re.IGNORECASE,
)
_HOW_IT_WORKS_RE = re.compile(
    r"\b(how.*work|what is loksha|about loksha|loksha|liab\w*|defect|dlp|contract\w*|ward|zone|verif\w*)\b",
    re.IGNORECASE,
)


def _extract_role_and_content(message: Any) -> tuple[str, str]:
    if isinstance(message, Mapping):
        role = str(message.get("role", ""))
        content = str(message.get("content", ""))
    else:
        role = str(getattr(message, "role", ""))
        content = str(getattr(message, "content", ""))
    return role.strip().lower(), content.strip()


def _last_user_text(messages: Sequence[Any]) -> str:
    for msg in reversed(messages):
        role, content = _extract_role_and_content(msg)
        if role == "user":
            return content
    if messages:
        _, content = _extract_role_and_content(messages[-1])
        return content
    return ""


def _format_ward_zone(complaint: Complaint) -> str:
    parts = []
    if complaint.ward is not None:
        parts.append(f"Ward {complaint.ward}")
    if complaint.zone:
        parts.append(complaint.zone)
    return ", ".join(parts) if parts else "ward lookup pending"


def generate_reply(
    messages: Sequence[Any],
    user: User | None = None,
    db: Session | None = None,
) -> str:
    """Generate an assistant reply from the conversation history.

    Currently uses deterministic rule-based matching so an LLM implementation
    can be swapped in later without changing the router contract.
    """
    query = _last_user_text(messages)

    if _STATUS_RE.search(query):
        if user is not None and db is not None:
            latest = db.scalar(
                select(Complaint)
                .where(Complaint.user_id == user.id)
                .order_by(Complaint.created_at.desc(), Complaint.id.desc())
                .limit(1)
            )
            if latest is None:
                return (
                    "You haven't filed any complaints yet. Open **File a Complaint** "
                    "to report a civic issue and track its progress here."
                )
            date_str = latest.created_at.strftime("%d %b %Y") if latest.created_at else "unknown date"
            return (
                f"Your latest complaint is **{latest.grievance_id}** ({latest.title}) — "
                f"category: **{latest.category}**, status: **{latest.status}**, "
                f"{_format_ward_zone(latest)}, filed on {date_str}."
            )
        return (
            "I couldn't check your complaints right now. Open **File a Complaint** "
            "to submit a grievance, or call the Greater Chennai Corporation helpline on **1913**."
        )

    if _HELPLINE_RE.search(query):
        return (
            "You can reach the Greater Chennai Corporation (GCC) helpline on **1913**. "
            "I cannot provide individual officer names, direct phone numbers, or "
            "unverified contract details."
        )

    if _FILE_COMPLAINT_RE.search(query):
        return (
            "To file a complaint, open **File a Complaint**, describe the issue by "
            "text or voice, add a photo if you have one, and pin the exact location "
            "on the map. Loksha will suggest a category, ask a quick clarifying "
            "question if needed, and submit your grievance once you confirm consent."
        )

    if _HOW_IT_WORKS_RE.search(query):
        return (
            "**Loksha** helps Chennai citizens report civic issues, map locations to a "
            "GCC ward and zone, and follow grievance progress. When official records "
            "are available for road defects, Loksha may display verified **defect "
            "liability period** details for official review, without inventing contract "
            "terms or assigning fault."
        )

    first_name = user.name.strip().split()[0] if user and user.name and user.name.strip() else ""
    greeting = f"Hello {first_name}! " if first_name else "Hello! "
    return (
        f"{greeting}I can check the **status of your latest complaint**, explain "
        "**how Loksha works**, guide you on **how to file a complaint**, or share "
        "the GCC helpline (**1913**)."
    )
