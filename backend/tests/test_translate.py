from app.departments import office_for
from app.deps import create_access_token
from app.models import User
from app.translate import to_english


def _create_user(db_session, phone: str = "9840077777") -> tuple[User, dict[str, str]]:
    user = User(phone=phone, name="Translate Tester", role="citizen")
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token(user)
    return user, {"Authorization": f"Bearer {token}"}


def test_to_english_tanglish_pothole_complaint():
    result = to_english("road la periya kuzhi irukku, rendu vandi vizhundhaanga")
    assert result["method"] == "lexicon"
    assert "pothole" in result["english"]
    assert "road" in result["english"]
    assert "kuzhi" in result["matched_terms"]


def test_to_english_tanglish_garbage_complaint():
    result = to_english("theru la kuppai romba naalu naala irukku")
    assert result["method"] == "lexicon"
    assert "garbage" in result["english"]
    assert "street" in result["english"]
    assert "naalu naala" in result["matched_terms"]


def test_to_english_tamil_script_and_unknown_words_kept():
    result = to_english("தெரு விளக்கு எரியல near xyzplot")
    assert "streetlight" in result["english"]
    assert "not working" in result["english"]
    assert "near" in result["english"]
    assert "xyzplot" in result["english"]


def test_analyze_tanglish_pothole_returns_roads_and_translations(client, db_session):
    _, headers = _create_user(db_session, "9840077771")
    text = "road la periya kuzhi irukku, rendu vandi vizhundhaanga"

    res = client.post(
        "/complaints/analyze",
        json={"text": text},
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["abstain"] is False
    assert body["category"] == "roads"
    assert body["original_text"] == text
    assert "pothole" in body["english_text"]
    assert "road" in body["english_text"]


def test_analyze_roads_at_resolved_point_returns_office(client, db_session):
    _, headers = _create_user(db_session, "9840077772")

    res = client.post(
        "/complaints/analyze",
        json={
            "text": "Big pothole on the main road causing accident near school for 3 days",
            "lat": 13.1146,
            "lng": 80.1548,
        },
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["abstain"] is False
    assert body["category"] == "roads"
    assert body["location"]["status"] == "resolved"
    office = body["location"]["office"]
    assert office is not None
    assert "Roads" in office
    assert "Zone" in office


def test_office_for_without_zone_returns_department_only():
    assert office_for("roads", 11, "Valasaravakkam") == (
        "Zonal Executive Engineer (Roads), Zone 11 Valasaravakkam - Greater Chennai Corporation"
    )
    assert office_for("roads", None, None) == (
        "Zonal Executive Engineer (Roads) - Greater Chennai Corporation"
    )


def test_post_complaint_water_supply_saves_cmwssb_office_and_english_description(
    client, db_session
):
    _, headers = _create_user(db_session, "9840077773")
    tanglish_text = "theru la kudithanni varala naalu naala"

    an_res = client.post(
        "/complaints/analyze",
        json={
            "text": tanglish_text,
            "lat": 13.1146,
            "lng": 80.1548,
        },
        headers=headers,
    )
    assert an_res.status_code == 200
    an_body = an_res.json()
    assert an_body["abstain"] is False
    assert an_body["category"] == "water_supply"

    c_res = client.post(
        "/complaints",
        json={
            "analysis_id": an_body["analysis_id"],
            "text": tanglish_text,
            "lat": 13.1146,
            "lng": 80.1548,
            "consent": True,
        },
        headers=headers,
    )
    assert c_res.status_code == 201
    complaint = c_res.json()
    assert complaint["category"] == "water_supply"
    assert complaint["office"] is not None
    assert "CMWSSB" in complaint["office"]
    assert "drinking water" in complaint["description"]
    assert complaint["transcript"] == tanglish_text
