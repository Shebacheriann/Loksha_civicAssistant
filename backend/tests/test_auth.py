from datetime import datetime, timedelta, timezone

import pytest

from app.config import settings
from app.models import OtpCode, User


def test_send_otp_returns_dev_code_in_debug_and_stores_hash(client, db_session, capsys):
    res = client.post("/auth/otp/send", json={"phone": "9840012345"})
    assert res.status_code == 200
    assert res.json() == {"sent": True, "dev_code": "123456"}

    otp = db_session.query(OtpCode).filter(OtpCode.phone == "9840012345").one()
    assert otp.code_hash != "123456"
    assert len(otp.code_hash) == 64
    assert otp.attempts == 0
    assert otp.consumed_at is None

    captured = capsys.readouterr()
    assert "123456" not in captured.out
    assert settings.jwt_secret not in captured.out


def test_send_otp_hides_dev_code_when_debug_false(client, monkeypatch, capsys):
    monkeypatch.setattr(settings, "debug", False)
    monkeypatch.setattr("app.routers.auth.secrets.randbelow", lambda _: 654321)

    res = client.post("/auth/otp/send", json={"phone": "9840012345"})
    assert res.status_code == 200
    assert res.json() == {"sent": True}
    assert "dev_code" not in res.json()

    captured = capsys.readouterr()
    assert "654321" not in captured.out

    # In non-debug mode, hardcoded 123456 must be rejected.
    bad = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "123456"})
    assert bad.status_code == 400
    assert bad.json() == {"detail": "That code is not correct."}

    good = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "654321"})
    assert good.status_code == 200


@pytest.mark.parametrize("bad_phone", ["1234567890", "5840012345", "98400", "98400123456", "abcdefghij"])
def test_send_otp_validates_phone_number(client, bad_phone):
    res = client.post("/auth/otp/send", json={"phone": bad_phone})
    assert res.status_code == 422


def test_send_otp_rate_limit_3_per_10_minutes(client):
    for _ in range(3):
        r = client.post("/auth/otp/send", json={"phone": "9840012345"})
        assert r.status_code == 200

    limited = client.post("/auth/otp/send", json={"phone": "9840012345"})
    assert limited.status_code == 429
    assert "detail" in limited.json()

    # Another phone number is unaffected.
    other = client.post("/auth/otp/send", json={"phone": "9840012346"})
    assert other.status_code == 200


def test_verify_otp_creates_user_with_signup_profile_and_returns_jwt(client):
    send_res = client.post(
        "/auth/otp/send",
        json={"phone": "9840012345", "name": "Sheba", "email": "sheba@example.com"},
    )
    assert send_res.status_code == 200

    verify_res = client.post(
        "/auth/otp/verify",
        json={"phone": "9840012345", "code": "123456"},
    )
    assert verify_res.status_code == 200
    body = verify_res.json()
    assert isinstance(body["access_token"], str) and len(body["access_token"]) > 20
    assert body["user"] == {
        "id": "u_1",
        "phone": "9840012345",
        "name": "Sheba",
        "email": "sheba@example.com",
        "role": "citizen",
    }

    me_res = client.get("/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me_res.status_code == 200
    assert me_res.json() == body["user"]


def test_verify_otp_reuses_existing_user_and_applies_optional_profile(client, db_session):
    assert client.post("/auth/otp/send", json={"phone": "9840012345"}).status_code == 200
    first = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "123456"})
    assert first.status_code == 200
    assert first.json()["user"] == {
        "id": "u_1",
        "phone": "9840012345",
        "name": None,
        "email": None,
        "role": "citizen",
    }

    assert (
        client.post(
            "/auth/otp/send",
            json={"phone": "9840012345", "name": "Sheba"},
        ).status_code
        == 200
    )
    second = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "123456"})
    assert second.status_code == 200
    assert second.json()["user"]["id"] == "u_1"
    assert second.json()["user"]["name"] == "Sheba"

    # Subsequent login without profile fields preserves existing name.
    assert client.post("/auth/otp/send", json={"phone": "9840012345"}).status_code == 200
    third = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "123456"})
    assert third.status_code == 200
    assert third.json()["user"]["name"] == "Sheba"
    assert db_session.query(User).count() == 1


def test_verify_otp_wrong_code_returns_400_and_enforces_max_5_attempts(client):
    assert client.post("/auth/otp/send", json={"phone": "9840012345"}).status_code == 200

    for _ in range(5):
        res = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "000000"})
        assert res.status_code == 400
        assert res.json() == {"detail": "That code is not correct."}

    locked = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "123456"})
    assert locked.status_code == 400
    assert "attempts" in locked.json()["detail"].lower()


def test_verify_otp_expired_code_rejected(client, db_session):
    assert client.post("/auth/otp/send", json={"phone": "9840012345"}).status_code == 200
    otp = db_session.query(OtpCode).filter(OtpCode.phone == "9840012345").one()
    otp.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    db_session.commit()

    res = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "123456"})
    assert res.status_code == 400
    assert "expired" in res.json()["detail"].lower()


def test_verify_otp_cannot_reuse_consumed_code(client):
    assert client.post("/auth/otp/send", json={"phone": "9840012345"}).status_code == 200
    first = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "123456"})
    assert first.status_code == 200

    second = client.post("/auth/otp/verify", json={"phone": "9840012345", "code": "123456"})
    assert second.status_code == 400


def test_me_requires_valid_token(client):
    assert client.get("/me").status_code == 401
    assert client.get("/me", headers={"Authorization": "Bearer bad-token"}).status_code == 401
