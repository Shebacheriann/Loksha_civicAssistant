from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.config import settings
from app.deps import create_access_token, get_current_user
from app.models import User


def _make_test_app() -> FastAPI:
    test_app = FastAPI()

    @test_app.get("/_test/me")
    def read_me(current_user: User = Depends(get_current_user)):
        assert isinstance(current_user, User)
        return {
            "id": current_user.id,
            "phone": current_user.phone,
            "name": current_user.name,
            "email": current_user.email,
            "role": current_user.role,
        }

    return test_app


def test_get_current_user_requires_token():
    with TestClient(_make_test_app()) as client:
        res = client.get("/_test/me")
    assert res.status_code == 401


def test_get_current_user_rejects_invalid_token():
    with TestClient(_make_test_app()) as client:
        res = client.get("/_test/me", headers={"Authorization": "Bearer not-a-jwt"})
    assert res.status_code == 401


def test_get_current_user_rejects_expired_token(db_session):
    user = User(phone="9840012345", name="Demo Citizen", role="citizen")
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    expired_token = jwt.encode(
        {
            "sub": str(user.id),
            "role": user.role,
            "exp": datetime.now(timezone.utc) - timedelta(minutes=5),
        },
        settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
    )

    with TestClient(_make_test_app()) as client:
        res = client.get("/_test/me", headers={"Authorization": f"Bearer {expired_token}"})
    assert res.status_code == 401


def test_get_current_user_rejects_unknown_user():
    ghost_user = User(id=99999, phone="9840099999", role="citizen")
    token = create_access_token(ghost_user)
    with TestClient(_make_test_app()) as client:
        res = client.get("/_test/me", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 401


def test_get_current_user_returns_authenticated_user(db_session):
    user = User(
        phone="9840012345",
        name="Sheba",
        email="sheba@example.com",
        role="citizen",
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    token = create_access_token(user)

    with TestClient(_make_test_app()) as client:
        res = client.get("/_test/me", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 200
    assert res.json() == {
        "id": user.id,
        "phone": "9840012345",
        "name": "Sheba",
        "email": "sheba@example.com",
        "role": "citizen",
    }
