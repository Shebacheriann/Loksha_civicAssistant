import pytest

from app import classifier
from app.deps import create_access_token
from app.models import Analysis, User

EXPECTED_CATEGORIES = {
    "roads",
    "sanitation",
    "street_lighting",
    "water_supply",
    "drainage",
}


def _create_user(db_session, phone: str = "9840012345") -> tuple[User, dict[str, str]]:
    user = User(phone=phone, name="Analyze Tester", role="citizen")
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token(user)
    return user, {"Authorization": f"Bearer {token}"}


def test_classifier_predict_returns_all_five_categories():
    probs = classifier.predict("Garbage not collected for 3 days")
    assert set(probs.keys()) == EXPECTED_CATEGORIES
    assert all(0.0 <= p <= 1.0 for p in probs.values())
    assert sum(probs.values()) == pytest.approx(1.0, abs=1e-6)
    assert max(probs, key=probs.get) == "sanitation"


def test_analyze_requires_login(client):
    res = client.post(
        "/complaints/analyze",
        json={"text": "Big pothole on the main road"},
    )
    assert res.status_code == 401


def test_analyze_confident_case_and_location_included(client, db_session):
    _, headers = _create_user(db_session)

    res = client.post(
        "/complaints/analyze",
        json={
            "text": "Big pothole on the main road causing accident near school for 3 days",
            "transcript": None,
            "address": "Ambattur OT bus stop, Chennai",
            "lat": 13.1146,
            "lng": 80.1548,
            "has_photo": False,
        },
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["analysis_id"].startswith("an_")
    assert body["abstain"] is False
    assert body["category"] == "roads"
    assert body["confidence"] >= 0.6
    assert body["title"].startswith("Road damage reported")
    assert body["severity"]["level"] == "high"
    assert body["severity"]["score"] >= 65
    assert body["entities"]["landmark"] == "school"
    assert body["entities"]["duration"] == "3 days"
    assert body["location"] == {
        "status": "resolved",
        "ward": 82,
        "zone": "Zone 7 \u2013 Ambattur",
        "office": "Zonal Executive Engineer (Roads), Zone 7 Ambattur - Greater Chennai Corporation",
    }


def test_analyze_abstain_case(client, db_session):
    _, headers = _create_user(db_session)

    res = client.post(
        "/complaints/analyze",
        json={"text": "Please check this problem urgently"},
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["analysis_id"].startswith("an_")
    assert body["abstain"] is True
    assert isinstance(body["question"], str) and body["question"]
    assert len(body["options"]) == 2
    assert all(set(opt.keys()) == {"label", "value"} for opt in body["options"])
    assert body["confidence"] < 0.6
    assert "category" not in body
    assert body["location"] == {
        "status": "unresolved",
        "ward": None,
        "zone": None,
        "office": None,
    }


def test_analyze_abstains_when_margin_below_delta(client, db_session, monkeypatch):
    _, headers = _create_user(db_session)

    monkeypatch.setattr(
        classifier,
        "predict",
        lambda _text: {
            "roads": 0.62,
            "drainage": 0.50,
            "sanitation": 0.05,
            "street_lighting": 0.02,
            "water_supply": 0.01,
        },
    )
    res = client.post(
        "/complaints/analyze",
        json={"text": "Water logging issue"},
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["abstain"] is True
    assert isinstance(body["question"], str) and body["question"]
    assert len(body["options"]) == 2
    assert body["confidence"] == pytest.approx(0.62, abs=1e-4)


def test_analyze_location_outside_and_validation(client, db_session):
    _, headers = _create_user(db_session)

    outside_res = client.post(
        "/complaints/analyze",
        json={
            "text": "Garbage not collected for 3 days",
            "lat": 12.9249,
            "lng": 80.1000,
        },
        headers=headers,
    )
    assert outside_res.status_code == 200
    assert outside_res.json()["location"] == {
        "status": "outside",
        "ward": None,
        "zone": None,
        "office": None,
    }

    half_coords = client.post(
        "/complaints/analyze",
        json={"text": "Broken streetlight", "lat": 13.1146},
        headers=headers,
    )
    assert half_coords.status_code == 422


def test_analyze_stored_in_analyses_table(client, db_session):
    user, headers = _create_user(db_session)

    r1 = client.post(
        "/complaints/analyze",
        json={"text": "No water supply in our street for three days"},
        headers=headers,
    )
    r2 = client.post(
        "/complaints/analyze",
        json={"text": "Please check this problem urgently"},
        headers=headers,
    )
    assert r1.status_code == 200
    assert r2.status_code == 200

    rows = db_session.query(Analysis).order_by(Analysis.id.asc()).all()
    assert len(rows) == 2

    first, second = rows
    assert first.user_id == user.id
    assert first.input_text == "No water supply in our street for three days"
    assert set(first.probabilities.keys()) == EXPECTED_CATEGORIES
    assert sum(first.probabilities.values()) == pytest.approx(1.0, abs=1e-4)
    assert first.tau == pytest.approx(0.6)
    assert first.delta == pytest.approx(0.15)
    assert first.model_version
    assert first.abstained is False
    assert first.created_at is not None

    assert r1.json()["analysis_id"] == f"an_{first.id}"
    assert r2.json()["analysis_id"] == f"an_{second.id}"
    assert second.abstained is True


def test_analyze_severity_levels(client, db_session):
    _, headers = _create_user(db_session)

    low_res = client.post(
        "/complaints/analyze",
        json={"text": "Street light is not working in our area"},
        headers=headers,
    )
    med_res = client.post(
        "/complaints/analyze",
        json={"text": "Drain is completely blocked and overflowing for 3 days"},
        headers=headers,
    )
    high_res = client.post(
        "/complaints/analyze",
        json={"text": "Big pothole on the main road causing accident near school for 2 weeks"},
        headers=headers,
    )

    assert low_res.json()["abstain"] is False
    assert med_res.json()["abstain"] is False
    assert high_res.json()["abstain"] is False
    assert low_res.json()["severity"]["level"] == "low"
    assert med_res.json()["severity"]["level"] == "medium"
    assert high_res.json()["severity"]["level"] == "high"
