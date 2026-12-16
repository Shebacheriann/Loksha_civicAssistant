import json
from pathlib import Path

import pytest

from app import classifier
from app.deps import create_access_token
from app.models import Analysis, AnalysisAskback, User

QUESTIONS_PATH = Path(__file__).resolve().parent.parent / "data" / "questions.json"


def _load_questions() -> dict[str, dict]:
    with QUESTIONS_PATH.open("r", encoding="utf-8") as f:
        return json.load(f)


def _create_user(db_session, phone: str) -> tuple[User, dict[str, str]]:
    user = User(phone=phone, name="Askback Tester", role="citizen")
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token(user)
    return user, {"Authorization": f"Bearer {token}"}


def test_clear_complaint_does_not_abstain(client, db_session):
    _, headers = _create_user(db_session, "9840011111")

    res = client.post(
        "/complaints/analyze",
        json={
            "text": "Big pothole on the main road causing accident near school for 3 days",
            "address": "Ambattur OT bus stop, Chennai",
            "lat": 13.1146,
            "lng": 80.1548,
        },
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["abstain"] is False
    assert body["category"] == "roads"
    assert "question" not in body
    assert db_session.query(AnalysisAskback).count() == 0


def test_ambiguous_complaint_returns_drainage_roads_question(
    client, db_session, monkeypatch
):
    _, headers = _create_user(db_session, "9840011112")
    questions = _load_questions()
    expected = questions["drainage|roads"]

    monkeypatch.setattr(
        classifier,
        "predict",
        lambda _text: {
            "drainage": 0.48,
            "roads": 0.46,
            "sanitation": 0.03,
            "street_lighting": 0.02,
            "water_supply": 0.01,
        },
    )

    res = client.post(
        "/complaints/analyze",
        json={
            "text": "Water is stagnant near the bus stop",
            "address": "Ambattur OT bus stop, Chennai",
            "lat": 13.1146,
            "lng": 80.1548,
        },
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["abstain"] is True
    assert body["question"] == expected["question"]
    assert body["options"] == [
        {"label": opt["label"], "value": opt["value"]} for opt in expected["options"]
    ]
    assert all("category" not in opt for opt in body["options"])

    rows = db_session.query(AnalysisAskback).all()
    assert len(rows) == 1
    assert rows[0].round_number == 1
    assert rows[0].question == expected["question"]
    assert rows[0].answer is None


def test_answering_gives_expected_category_and_stores_answer(
    client, db_session, monkeypatch
):
    _, headers = _create_user(db_session, "9840011113")
    real_predict = classifier.predict

    def fake_predict(text: str) -> dict[str, float]:
        if text == "Water is stagnant near the bus stop":
            return {
                "drainage": 0.48,
                "roads": 0.46,
                "sanitation": 0.03,
                "street_lighting": 0.02,
                "water_supply": 0.01,
            }
        return real_predict(text)

    monkeypatch.setattr(classifier, "predict", fake_predict)

    analyze_res = client.post(
        "/complaints/analyze",
        json={
            "text": "Water is stagnant near the bus stop",
            "address": "Ambattur OT bus stop, Chennai",
            "lat": 13.1146,
            "lng": 80.1548,
        },
        headers=headers,
    )
    assert analyze_res.status_code == 200
    first_body = analyze_res.json()
    assert first_body["abstain"] is True

    drainage_option = first_body["options"][0]["value"]
    answer_res = client.post(
        f"/complaints/analyze/{first_body['analysis_id']}/answer",
        json={"answer": drainage_option},
        headers=headers,
    )
    assert answer_res.status_code == 200
    second_body = answer_res.json()
    assert second_body["analysis_id"] == first_body["analysis_id"]
    assert second_body["abstain"] is False
    assert second_body["category"] == "drainage"
    assert second_body["title"] == "Drain blocked or overflowing – Ambattur OT bus stop"
    assert second_body["location"]["status"] == "resolved"
    assert second_body["location"]["ward"] == 82

    analysis = db_session.query(Analysis).one()
    assert analysis.abstained is False
    assert analysis.category == "drainage"
    assert drainage_option in analysis.input_text

    askback_rows = (
        db_session.query(AnalysisAskback)
        .order_by(AnalysisAskback.round_number.asc())
        .all()
    )
    assert len(askback_rows) == 1
    assert askback_rows[0].round_number == 1
    assert askback_rows[0].question == first_body["question"]
    assert askback_rows[0].answer == drainage_option
    assert askback_rows[0].answered_at is not None


def test_max_two_questions_and_no_third_round(client, db_session, monkeypatch):
    _, headers = _create_user(db_session, "9840011114")

    monkeypatch.setattr(
        classifier,
        "predict",
        lambda _text: {
            "drainage": 0.48,
            "roads": 0.45,
            "sanitation": 0.04,
            "street_lighting": 0.02,
            "water_supply": 0.01,
        },
    )

    r0 = client.post(
        "/complaints/analyze",
        json={"text": "Water problem near junction"},
        headers=headers,
    )
    assert r0.status_code == 200
    b0 = r0.json()
    assert b0["abstain"] is True
    analysis_id = b0["analysis_id"]

    # Round 1 answer: still below TAU, so round 2 question is returned.
    r1 = client.post(
        f"/complaints/analyze/{analysis_id}/answer",
        json={"answer": b0["options"][0]["value"]},
        headers=headers,
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["abstain"] is True
    assert b1["question"]

    # Round 2 answer: must accept top category even though still below TAU.
    r2 = client.post(
        f"/complaints/analyze/{analysis_id}/answer",
        json={"answer": b1["options"][0]["value"]},
        headers=headers,
    )
    assert r2.status_code == 200
    b2 = r2.json()
    assert b2["abstain"] is False
    assert b2["category"] == "drainage"
    assert b2["confidence"] == pytest.approx(0.48, abs=1e-4)

    # A third round never happens.
    r3 = client.post(
        f"/complaints/analyze/{analysis_id}/answer",
        json={"answer": "extra answer"},
        headers=headers,
    )
    assert r3.status_code == 400

    askback_rows = (
        db_session.query(AnalysisAskback)
        .order_by(AnalysisAskback.round_number.asc())
        .all()
    )
    assert [row.round_number for row in askback_rows] == [1, 2]
    assert all(row.answer is not None for row in askback_rows)


def test_another_user_cannot_answer_analysis(client, db_session, monkeypatch):
    _, owner_headers = _create_user(db_session, "9840011115")
    _, other_headers = _create_user(db_session, "9840011116")

    monkeypatch.setattr(
        classifier,
        "predict",
        lambda _text: {
            "drainage": 0.48,
            "roads": 0.46,
            "sanitation": 0.03,
            "street_lighting": 0.02,
            "water_supply": 0.01,
        },
    )

    res = client.post(
        "/complaints/analyze",
        json={"text": "Water logging near road"},
        headers=owner_headers,
    )
    assert res.status_code == 200
    analysis_id = res.json()["analysis_id"]

    other_res = client.post(
        f"/complaints/analyze/{analysis_id}/answer",
        json={"answer": "the drain or sewer is blocked or overflowing"},
        headers=other_headers,
    )
    assert other_res.status_code == 404

    unauth_res = client.post(
        f"/complaints/analyze/{analysis_id}/answer",
        json={"answer": "the drain or sewer is blocked or overflowing"},
    )
    assert unauth_res.status_code == 401

    bad_id_res = client.post(
        "/complaints/analyze/an_999999/answer",
        json={"answer": "the drain or sewer is blocked or overflowing"},
        headers=owner_headers,
    )
    assert bad_id_res.status_code == 404
