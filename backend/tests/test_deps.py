from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.deps import get_current_user
from app.models import User


def test_get_current_user_returns_demo_citizen():
    user = get_current_user()
    assert isinstance(user, User)
    assert user.id == 1
    assert user.phone == "9840012345"
    assert user.name == "Demo Citizen"
    assert user.role == "citizen"
    assert user.created_at is not None


def test_get_current_user_as_fastapi_dependency():
    test_app = FastAPI()

    @test_app.get("/_test/me")
    def read_me(current_user: User = Depends(get_current_user)):
        return {
            "id": current_user.id,
            "phone": current_user.phone,
            "name": current_user.name,
            "role": current_user.role,
        }

    with TestClient(test_app) as client:
        res = client.get("/_test/me")
    assert res.status_code == 200
    assert res.json() == {
        "id": 1,
        "phone": "9840012345",
        "name": "Demo Citizen",
        "role": "citizen",
    }
