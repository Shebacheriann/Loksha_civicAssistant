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
            "analysis_id": None,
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


def test_file_complaint_uses_analysis_category_confidence_and_severity(client, db_session):
    _, owner_headers = _create_user(db_session, "9840012345", name="Owner")
    _, other_headers = _create_user(db_session, "9840099999", name="Other")

    text = "Big pothole on the main road causing accident near school for 3 days"
    analyze_res = client.post(
        "/complaints/analyze",
        json={
            "text": text,
            "address": "Ambattur OT bus stop, Chennai",
            "lat": 13.1146,
            "lng": 80.1548,
        },
        headers=owner_headers,
    )
    assert analyze_res.status_code == 200
    analysis_body = analyze_res.json()
    assert analysis_body["abstain"] is False
    assert analysis_body["category"] == "roads"

    # Another user's analysis_id -> 404
    stolen_res = client.post(
        "/complaints",
        json={"analysis_id": analysis_body["analysis_id"], "text": text, "consent": True},
        headers=other_headers,
    )
    assert stolen_res.status_code == 404

    # Non-existent analysis_id -> 404
    missing_res = client.post(
        "/complaints",
        json={"analysis_id": "an_999999", "text": text, "consent": True},
        headers=owner_headers,
    )
    assert missing_res.status_code == 404

    res = client.post(
        "/complaints",
        json={
            "analysis_id": analysis_body["analysis_id"],
            "text": text,
            "address": "Ambattur OT bus stop, Chennai",
            "lat": 13.1146,
            "lng": 80.1548,
            "consent": True,
        },
        headers=owner_headers,
    )
    assert res.status_code == 201
    body = res.json()
    assert body["category"] == "roads"
    assert body["category_confidence"] == analysis_body["confidence"]
    assert body["severity"] == analysis_body["severity"]
    assert body["title"] == "Road damage reported – Ambattur OT bus stop"
    assert body["nearby_reports"] == 0


def test_nearby_reports_raise_severity_and_same_user_still_gets_409(client, db_session):
    _, headers_a = _create_user(db_session, "9840011111", name="User A")
    _, headers_b = _create_user(db_session, "9840022222", name="User B")

    text = "Big pothole on the main road near bus stop"

    # User A analyzes & files roads at (13.1146, 80.1548)
    an_a = client.post(
        "/complaints/analyze",
        json={"text": text, "lat": 13.1146, "lng": 80.1548},
        headers=headers_a,
    ).json()
    assert an_a["category"] == "roads"

    res_a = client.post(
        "/complaints",
        json={
            "analysis_id": an_a["analysis_id"],
            "text": text,
            "lat": 13.1146,
            "lng": 80.1548,
            "consent": True,
        },
        headers=headers_a,
    )
    assert res_a.status_code == 201
    body_a = res_a.json()
    assert body_a["category"] == "roads"
    assert body_a["nearby_reports"] == 0

    # User B analyzes & files roads ~30 m away (13.11487, 80.1548)
    an_b = client.post(
        "/complaints/analyze",
        json={"text": text, "lat": 13.11487, "lng": 80.1548},
        headers=headers_b,
    ).json()
    assert an_b["category"] == "roads"

    res_b = client.post(
        "/complaints",
        json={
            "analysis_id": an_b["analysis_id"],
            "text": text,
            "lat": 13.11487,
            "lng": 80.1548,
            "consent": True,
        },
        headers=headers_b,
    )
    assert res_b.status_code == 201
    body_b = res_b.json()
    assert body_b["category"] == "roads"
    assert body_b["nearby_reports"] == 1
    assert body_b["severity"]["score"] > body_a["severity"]["score"]
    assert body_b["severity"]["score"] == body_a["severity"]["score"] + 10

    # GET /complaints and GET /complaints/{id} compute nearby_reports on read
    list_b = client.get("/complaints", headers=headers_b).json()
    assert list_b[0]["nearby_reports"] == 1
    get_b = client.get(f"/complaints/{body_b['id']}", headers=headers_b).json()
    assert get_b["nearby_reports"] == 1

    # User A filing roads again at the same spot still gets 409
    an_a2 = client.post(
        "/complaints/analyze",
        json={"text": text, "lat": 13.1146, "lng": 80.1548},
        headers=headers_a,
    ).json()
    dup_a = client.post(
        "/complaints",
        json={
            "analysis_id": an_a2["analysis_id"],
            "text": text,
            "lat": 13.1146,
            "lng": 80.1548,
            "consent": True,
        },
        headers=headers_a,
    )
    assert dup_a.status_code == 409
