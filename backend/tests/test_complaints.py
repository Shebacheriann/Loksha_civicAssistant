import re
from datetime import datetime, timedelta, timezone

from app.deps import create_access_token
from app.models import Complaint, User


def _create_user(db_session, phone: str, role: str = "citizen", name: str = "Test User") -> tuple[User, dict[str, str]]:
    user = User(phone=phone, name=name, role=role)
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token(user)
    return user, {"Authorization": f"Bearer {token}"}


def test_complaints_require_authentication(client):
    assert client.post("/complaints", json={"text": "Pothole", "consent": True}).status_code == 401
    assert client.get("/complaints").status_code == 401
    assert client.get("/complaints/LK-2026-000001").status_code == 401
    assert (
        client.patch(
            "/official/complaints/LK-2026-000001/status",
            json={"status": "Acknowledged", "note": "Received"},
        ).status_code
        == 401
    )


def test_file_complaint_requires_consent(client, db_session):
    _, headers = _create_user(db_session, "9840012345")

    res = client.post(
        "/complaints",
        json={"text": "Pothole near school", "consent": False},
        headers=headers,
    )
    assert res.status_code == 400
    assert "detail" in res.json()

    res_missing = client.post(
        "/complaints",
        json={"text": "Pothole near school"},
        headers=headers,
    )
    assert res_missing.status_code == 400


def test_file_complaint_success_and_ignores_client_classification(client, db_session):
    _, headers = _create_user(db_session, "9840012345")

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
        headers=headers,
    )
    assert res.status_code == 201
    body = res.json()
    assert re.match(r"^LK-\d{4}-\d{6}$", body["id"])
    assert body["status"] == "Submitted"
    assert body["description"] == "Water is stagnant near bus stop"
    assert body["category"] == "Other"
    assert body["ward"] == 82
    assert body["zone"] == "Zone 7 \u2013 Ambattur"
    assert body["office"] is None
    assert body["severity"] is None
    assert body["liability"] is None
    assert body["created_at"].endswith("Z")
    assert body["media"] == [{"id": "m_12", "kind": "photo", "url": "/media/m_12"}]
    assert len(body["timeline"]) == 1
    assert body["timeline"][0]["status"] == "Submitted"
    assert body["timeline"][0]["note"] == "Filed through Loksha"


def test_file_complaint_rejects_half_coordinates(client, db_session):
    _, headers = _create_user(db_session, "9840012345")
    res = client.post(
        "/complaints",
        json={"text": "Broken streetlight", "lat": 13.1146, "consent": True},
        headers=headers,
    )
    assert res.status_code == 422


def test_duplicate_complaint_within_50m_and_24h_rejected(client, db_session):
    _, headers = _create_user(db_session, "9840012345")

    first = client.post(
        "/complaints",
        json={
            "text": "Broken road near bus stop",
            "lat": 13.1146,
            "lng": 80.1548,
            "consent": True,
        },
        headers=headers,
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
        headers=headers,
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
        headers=headers,
    )
    assert far.status_code == 201


def test_duplicate_check_allows_after_24h_or_different_user(client, db_session):
    _, headers1 = _create_user(db_session, "9840012345", name="User One")
    _, headers2 = _create_user(db_session, "9840099999", name="User Two")

    first = client.post(
        "/complaints",
        json={
            "text": "Stagnant water",
            "lat": 13.0860,
            "lng": 80.2101,
            "consent": True,
        },
        headers=headers1,
    )
    assert first.status_code == 201
    complaint_id = first.json()["id"]

    # Different user at exact same coordinates -> allowed
    other_user_res = client.post(
        "/complaints",
        json={
            "text": "Stagnant water",
            "lat": 13.0860,
            "lng": 80.2101,
            "consent": True,
        },
        headers=headers2,
    )
    assert other_user_res.status_code == 201

    # Age first user's complaint past 24 hours -> same user can file again
    row = db_session.query(Complaint).filter(Complaint.grievance_id == complaint_id).one()
    row.created_at = datetime.now(timezone.utc) - timedelta(hours=25)
    db_session.commit()

    after_24h = client.post(
        "/complaints",
        json={
            "text": "Still stagnant after 25 hours",
            "lat": 13.0860,
            "lng": 80.2101,
            "consent": True,
        },
        headers=headers1,
    )
    assert after_24h.status_code == 201


def test_list_and_get_complaints_scoped_to_current_user_newest_first(client, db_session):
    _, headers1 = _create_user(db_session, "9840012345", name="User One")
    _, headers2 = _create_user(db_session, "9840099999", name="User Two")

    r1 = client.post("/complaints", json={"text": "First issue", "consent": True}, headers=headers1)
    r2 = client.post("/complaints", json={"text": "Second issue", "consent": True}, headers=headers1)
    assert r1.status_code == 201
    assert r2.status_code == 201
    id1, id2 = r1.json()["id"], r2.json()["id"]

    r_other = client.post(
        "/complaints",
        json={"text": "Other user issue", "consent": True},
        headers=headers2,
    )
    assert r_other.status_code == 201
    other_id = r_other.json()["id"]

    listed = client.get("/complaints", headers=headers1)
    assert listed.status_code == 200
    items = listed.json()
    assert [item["id"] for item in items] == [id2, id1]

    own = client.get(f"/complaints/{id1}", headers=headers1)
    assert own.status_code == 200
    assert own.json()["id"] == id1

    not_theirs = client.get(f"/complaints/{other_id}", headers=headers1)
    assert not_theirs.status_code == 404

    missing = client.get("/complaints/LK-2026-999999", headers=headers1)
    assert missing.status_code == 404


def test_liability_visibility_for_citizen_vs_official(client, db_session):
    _, citizen_headers = _create_user(db_session, "9840012345")
    res = client.post("/complaints", json={"text": "Road crack", "consent": True}, headers=citizen_headers)
    cid = res.json()["id"]

    row = db_session.query(Complaint).filter(Complaint.grievance_id == cid).one()
    row.liability = {"tier": "Probable", "statement": "Internal lead"}
    db_session.commit()

    citizen_view = client.get(f"/complaints/{cid}", headers=citizen_headers)
    assert citizen_view.status_code == 200
    assert citizen_view.json()["liability"] is None

    row = db_session.query(Complaint).filter(Complaint.grievance_id == cid).one()
    row.liability = {"tier": "Verified", "statement": "Verified record"}
    db_session.commit()

    verified_view = client.get(f"/complaints/{cid}", headers=citizen_headers)
    assert verified_view.status_code == 200
    assert verified_view.json()["liability"]["tier"] == "Verified"


def test_official_update_status_and_role_guard(client, db_session):
    _, citizen_headers = _create_user(db_session, "9840012345", role="citizen", name="Citizen")
    _, official_headers = _create_user(db_session, "9840000001", role="official", name="Zone Officer")

    created = client.post(
        "/complaints",
        json={"text": "Open drain", "consent": True},
        headers=citizen_headers,
    )
    assert created.status_code == 201
    cid = created.json()["id"]

    # Citizen cannot update status
    forbidden = client.patch(
        f"/official/complaints/{cid}/status",
        json={"status": "Acknowledged", "note": "Received"},
        headers=citizen_headers,
    )
    assert forbidden.status_code == 403

    # Official can update status
    updated = client.patch(
        f"/official/complaints/{cid}/status",
        json={"status": "Assigned", "note": "Assigned for site inspection"},
        headers=official_headers,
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
        headers=official_headers,
    )
    assert bad_status.status_code == 422

    # Non-existent complaint -> 404
    not_found = client.patch(
        "/official/complaints/LK-2026-999999/status",
        json={"status": "Acknowledged", "note": "Missing"},
        headers=official_headers,
    )
    assert not_found.status_code == 404
