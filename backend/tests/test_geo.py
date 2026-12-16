import pytest

from app import geo
from app.deps import create_access_token
from app.models import Complaint, User


KNOWN_INSIDE_POINTS = [
    (13.1146, 80.1548, 82, "Zone 7 \u2013 Ambattur"),
    (12.9791, 80.2209, 177, "Zone 13 \u2013 Adyar"),
    (13.0002, 80.2668, 174, "Zone 13 \u2013 Adyar"),
    (13.1643, 80.3001, 10, "Zone 1 \u2013 Thiruvottiyur"),
]

KNOWN_OUTSIDE_POINTS = [
    (12.9249, 80.1000),
    (13.1067, 80.0970),
]


def _create_user_headers(db_session, phone: str = "9840012345") -> dict[str, str]:
    user = User(phone=phone, name="Geo Tester", role="citizen")
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return {"Authorization": f"Bearer {create_access_token(user)}"}


@pytest.mark.parametrize("lat,lng,expected_ward,expected_zone", KNOWN_INSIDE_POINTS)
def test_geo_resolve_known_inside_points(lat, lng, expected_ward, expected_zone):
    result = geo.resolve(lat, lng)
    assert result == {
        "status": "resolved",
        "ward": expected_ward,
        "zone": expected_zone,
        "office": None,
    }


@pytest.mark.parametrize("lat,lng", KNOWN_OUTSIDE_POINTS)
def test_geo_resolve_known_outside_points(lat, lng):
    result = geo.resolve(lat, lng)
    assert result == {
        "status": "outside",
        "ward": None,
        "zone": None,
        "office": None,
    }


def test_geo_resolve_unresolved_cases():
    assert geo.resolve(float("nan"), 80.1548)["status"] == "unresolved"
    assert geo.resolve(95.0, 80.1548)["status"] == "unresolved"


def test_geo_resolve_endpoint_requires_auth(client):
    res = client.post("/geo/resolve", json={"lat": 13.1146, "lng": 80.1548})
    assert res.status_code == 401


@pytest.mark.parametrize("lat,lng,expected_ward,expected_zone", KNOWN_INSIDE_POINTS)
def test_geo_resolve_endpoint_known_inside_points(client, db_session, lat, lng, expected_ward, expected_zone):
    headers = _create_user_headers(db_session)
    res = client.post("/geo/resolve", json={"lat": lat, "lng": lng}, headers=headers)
    assert res.status_code == 200
    assert res.json() == {
        "status": "resolved",
        "ward": expected_ward,
        "zone": expected_zone,
        "office": None,
    }


@pytest.mark.parametrize("lat,lng", KNOWN_OUTSIDE_POINTS)
def test_geo_resolve_endpoint_known_outside_points(client, db_session, lat, lng):
    headers = _create_user_headers(db_session)
    res = client.post("/geo/resolve", json={"lat": lat, "lng": lng}, headers=headers)
    assert res.status_code == 200
    assert res.json() == {
        "status": "outside",
        "ward": None,
        "zone": None,
        "office": None,
    }


def test_geo_resolve_endpoint_validates_coordinates(client, db_session):
    headers = _create_user_headers(db_session)
    res = client.post("/geo/resolve", json={"lat": 91.0, "lng": 80.1548}, headers=headers)
    assert res.status_code == 422


@pytest.mark.parametrize("lat,lng", KNOWN_OUTSIDE_POINTS)
def test_file_complaint_outside_gcc_rejected(client, db_session, lat, lng):
    headers = _create_user_headers(db_session)
    res = client.post(
        "/complaints",
        json={
            "text": "Broken road outside Chennai",
            "lat": lat,
            "lng": lng,
            "consent": True,
        },
        headers=headers,
    )
    assert res.status_code == 400
    assert "detail" in res.json()
    assert db_session.query(Complaint).count() == 0
