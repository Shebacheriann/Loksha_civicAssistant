import re
from collections.abc import Mapping, Sequence
from typing import Any

from sqlalchemy.orm import Session

from app.models import User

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


def generate_reply(
    messages: Sequence[Any],
    user: User | None = None,
    db: Session | None = None,
) -> str:
    """Generate an assistant reply from the conversation history.

    Currently uses deterministic rule-based matching so an LLM implementation
    can be swapped in later without changing the router contract.
    """
    _ = db  # Reserved for future complaint-status lookup once complaints table exists.
    query = _last_user_text(messages)

    if _STATUS_RE.search(query):
        return (
            "Complaint tracking in chat is **coming soon**. Once grievance records "
            "are connected, I will be able to check your latest complaint status here. "
            "For urgent civic issues, you can call the Greater Chennai Corporation "
            "helpline on **1913**."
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
        f"{greeting}I can explain **how Loksha works**, guide you on **how to file a "
        "complaint**, or share the GCC helpline (**1913**). Complaint tracking in "
        "chat is coming soon."
    )
