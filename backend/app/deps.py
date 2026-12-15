from datetime import datetime, timezone

from app.models import User


def get_current_user() -> User:
    """Return the active user for the request (fixed demo user until OTP auth is wired)."""
    return User(
        id=1,
        phone="9840012345",
        name="Demo Citizen",
        role="citizen",
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
    )
