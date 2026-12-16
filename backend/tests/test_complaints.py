import re
from datetime import datetime, timedelta, timezone

import pytest

from app.db import Base, SessionLocal, engine
from app.deps import get_current_user
from app.main import app
from app.models import Complaint, User


@pytest.fixture(autouse=True)
def clean_db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)


def _make_user(user_id: int, phone: str, role: str = "citizen", name: str = "Test User") -> User:
    return User(
        id=user_id,
        phone=phone,
        name=name,
        role=role,
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
    )


def test_file_complaint_requires_consent(client):
    res = client.post(
        "/complaints",
        json={"text": "Pothole near school", "consent": False},
    )
    assert res.status_code == 400
    assert "detail" in res.json()

    res_missing = client.post("/complaints", json={"text": "Pothole near school"})
    assert res_missing.status_code == 400


def test_file_complaint_success_and_ignores_client_classification(client):
    res = client.post(
        "/complaints",
        json={
            "analysis_id": "an_55",
            "text": "Water is stagnant near bus stop",
            "transcript": None,
            "address": "Ambattur OT bus stop, Chennai",
            "lat": 13.1146,
            "lng": 80.1548,
            "media_ids": ["m_12"],
            "askback": [{"question": "Road or drain?", "answer": "Road"}],
            "consent": True,
            "category": "Roads",
            "ward": 87,
            "zone": "Zone 7 – Ambattur",
            "office": "Spoofed Office",
            "severity": {"score": 99, "level": "high"},
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert re.match(r"^LK-\d{4}-\d{6}$", body["id"])
    assert body["status"] == "Submitted"
    assert body["description"] == "Water is stagnant near bus stop"
    assert body["category"] == "Other"
    assert body["ward"] is None
    assert body["zone"] is None
    assert body["office"] is None
    assert body["severity"] is None
    assert body["liability"] is None
    assert body["created_at"].endswith("Z")
    assert body["media"] == [{"id": "m_12", "kind": "photo", "url": "/media/m_12"}]
    assert len(body["timeline"]) == 1
    assert body["timeline"][0]["status"] == "Submitted"
    assert body["timeline"][0]["note"] == "Filed through Loksha"


def test_file_complaint_rejects_half_coordinates(client):
    res = client.post(
        "/complaints",
        json={"text": "Broken streetlight", "lat": 13.1146, "consent": True},
    )
    assert res.status_code == 422


def test_duplicate_complaint_within_50m_and_24h_rejected(client):
    first = client.post(
        "/complaints",
        json={
            "text": "Broken road near bus stop",
            "lat": 13.1146,
            "lng": 80.1548,
            "consent": True,
        },
    )
    assert first.status_code == 201

    # ~11 meters north -> should be rejected as duplicate (409)
    dup = client.post(
        "/complaints",
        json={
            "text": "Same broken road",
            "lat": 13.1147,
            "lng": 80.1548,
            "consent": True,
        },
    )
    assert dup.status_code == 409
    assert "detail" in dup.json()

    # ~220 meters north -> outside 50m radius -> allowed
    far = client.post(
        "/complaints",
        json={
            "text": "Another issue down the street",
            "lat": 13.1166,
            "lng": 80.1548,
            "consent": True,
        },
    )
    assert far.status_code == 201


def test_duplicate_check_allows_after_24h_or_different_user(client):
    first = client.post(
        "/complaints",
        json={
            "text": "Stagnant water",
            "lat": 13.0860,
            "lng": 80.2101,
            "consent": True,
        },
    )
    assert first.status_code == 201
    complaint_id = first.json()["id"]

    # Different user at exact same coordinates -> allowed
    app.dependency_overrides[get_current_user] = lambda: _make_user(2, "9840099999", name="Other Citizen")
    other_user_res = client.post(
        "/complaints",
        json={
            "text": "Stagnant water",
            "lat": 13.0860,
            "lng": 80.2101,
            "consent": True,
        },
    )
    assert other_user_res.status_code == 201

    # Age first user's complaint past 24 hours -> same user can file again
    app.dependency_overrides.clear()
    with SessionLocal() as db:
        row = db.query(Complaint).filter(Complaint.grievance_id == complaint_id).one()
        row.created_at = datetime.now(timezone.utc) - timedelta(hours=25)
        db.commit()

    after_24h = client.post(
        "/complaints",
        json={
            "text": "Still stagnant after 25 hours",
            "lat": 13.0860,
            "lng": 80.2101,
            "consent": True,
        },
    )
    assert after_24h.status_code == 201


def test_list_and_get_complaints_scoped_to_current_user_newest_first(client):
    r1 = client.post("/complaints", json={"text": "First issue", "consent": True})
    r2 = client.post("/complaints", json={"text": "Second issue", "consent": True})
    assert r1.status_code == 201
    assert r2.status_code == 201
    id1, id2 = r1.json()["id"], r2.json()["id"]

    app.dependency_overrides[get_current_user] = lambda: _make_user(2, "9840099999", name="User Two")
    r_other = client.post("/complaints", json={"text": "Other user issue", "consent": True})
    assert r_other.status_code == 201
    other_id = r_other.json()["id"]

    # Switch back to default demo user (id=1)
    app.dependency_overrides.clear()
    listed = client.get("/complaints")
    assert listed.status_code == 200
    items = listed.json()
    assert [item["id"] for item in items] == [id2, id1]

    own = client.get(f"/complaints/{id1}")
    assert own.status_code == 200
    assert own.json()["id"] == id1

    not_theirs = client.get(f"/complaints/{other_id}")
    assert not_theirs.status_code == 404

    missing = client.get("/complaints/LK-2026-999999")
    assert missing.status_code == 404


def test_liability_visibility_for_citizen_vs_official(client):
    res = client.post("/complaints", json={"text": "Road crack", "consent": True})
    cid = res.json()["id"]

    with SessionLocal() as db:
        row = db.query(Complaint).filter(Complaint.grievance_id == cid).one()
        row.liability = {"tier": "Probable", "statement": "Internal lead"}
        db.commit()

    citizen_view = client.get(f"/complaints/{cid}")
    assert citizen_view.status_code == 200
    assert citizen_view.json()["liability"] is None

    with SessionLocal() as db:
        row = db.query(Complaint).filter(Complaint.grievance_id == cid).one()
        row.liability = {"tier": "Verified", "statement": "Verified record"}
        db.commit()

    verified_view = client.get(f"/complaints/{cid}")
    assert verified_view.status_code == 200
    assert verified_view.json()["liability"]["tier"] == "Verified"


def test_official_update_status_and_role_guard(client):
    created = client.post("/complaints", json={"text": "Open drain", "consent": True})
    assert created.status_code == 201
    cid = created.json()["id"]

    # Citizen cannot update status
    forbidden = client.patch(
        f"/official/complaints/{cid}/status",
        json={"status": "Acknowledged", "note": "Received"},
    )
    assert forbidden.status_code == 403

    # Official can update status
    app.dependency_overrides[get_current_user] = lambda: _make_user(
        99, "9840000001", role="official", name="Zone Officer"
    )
    updated = client.patch(
        f"/official/complaints/{cid}/status",
        json={"status": "Assigned", "note": "Assigned for site inspection"},
    )
    assert updated.status_code == 200
    body = updated.json()
    assert body["status"] == "Assigned"
    assert len(body["timeline"]) == 2
    assert body["timeline"][1]["status"] == "Assigned"
    assert body["timeline"][1]["note"] == "Assigned for site inspection"

    # Invalid status -> 422
    bad_status = client.patch(
        f"/official/complaints/{cid}/status",
        json={"status": "InvalidStatus", "note": "Nope"},
    )
    assert bad_status.status_code == 422

    # Non-existent complaint -> 404
    not_found = client.patch(
        "/official/complaints/LK-2026-999999/status",
        json={"status": "Acknowledged", "note": "Missing"},
    )
    assert not_found.status_code == 404
