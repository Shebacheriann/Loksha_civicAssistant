from app.deps import create_access_token
from app.models import User
from app.routers import media as media_router

# Minimal valid 1x1 PNG header + signature bytes
TINY_PNG = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    b"\x00\x00\x00\x0cIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _create_user(db_session, phone: str) -> tuple[User, dict[str, str]]:
    user = User(phone=phone, name="Media Tester", role="citizen")
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token(user)
    return user, {"Authorization": f"Bearer {token}"}


def test_upload_png_and_attach_to_complaint(client, db_session, monkeypatch, tmp_path):
    monkeypatch.setattr(media_router, "UPLOAD_DIR", tmp_path)
    _, headers = _create_user(db_session, "9840088881")

    upload_res = client.post(
        "/media",
        data={"kind": "photo"},
        files={"file": ("pothole.png", TINY_PNG, "image/png")},
        headers=headers,
    )
    assert upload_res.status_code == 200
    media_body = upload_res.json()
    assert media_body["id"]
    assert media_body["kind"] == "photo"
    assert media_body["url"] == f"/media/{media_body['id']}"

    saved_files = list(tmp_path.glob(f"{media_body['id']}.png"))
    assert len(saved_files) == 1

    # Owner can fetch the uploaded file
    get_res = client.get(media_body["url"], headers=headers)
    assert get_res.status_code == 200
    assert get_res.content == TINY_PNG

    # Complaint created with that media_id returns it on POST and GET
    create_res = client.post(
        "/complaints",
        json={
            "text": "Big pothole on the main road",
            "media_ids": [media_body["id"]],
            "consent": True,
        },
        headers=headers,
    )
    assert create_res.status_code == 201
    created = create_res.json()
    expected_media = [{"id": media_body["id"], "kind": "photo", "url": media_body["url"]}]
    assert created["media"] == expected_media

    detail_res = client.get(f"/complaints/{created['id']}", headers=headers)
    assert detail_res.status_code == 200
    assert detail_res.json()["media"] == expected_media


def test_upload_non_image_returns_400(client, db_session, monkeypatch, tmp_path):
    monkeypatch.setattr(media_router, "UPLOAD_DIR", tmp_path)
    _, headers = _create_user(db_session, "9840088882")

    res = client.post(
        "/media",
        data={"kind": "photo"},
        files={"file": ("fake.png", b"not actually a png", "image/png")},
        headers=headers,
    )
    assert res.status_code == 400
    assert "detail" in res.json()


def test_upload_oversized_photo_returns_400(client, db_session, monkeypatch, tmp_path):
    monkeypatch.setattr(media_router, "UPLOAD_DIR", tmp_path)
    _, headers = _create_user(db_session, "9840088885")

    oversized = TINY_PNG + (b"\x00" * (5 * 1024 * 1024))
    res = client.post(
        "/media",
        data={"kind": "photo"},
        files={"file": ("huge.png", oversized, "image/png")},
        headers=headers,
    )
    assert res.status_code == 400


def test_another_user_cannot_get_media(client, db_session, monkeypatch, tmp_path):
    monkeypatch.setattr(media_router, "UPLOAD_DIR", tmp_path)
    _, owner_headers = _create_user(db_session, "9840088883")
    _, other_headers = _create_user(db_session, "9840088884")

    upload_res = client.post(
        "/media",
        data={"kind": "photo"},
        files={"file": ("evidence.png", TINY_PNG, "image/png")},
        headers=owner_headers,
    )
    assert upload_res.status_code == 200
    url = upload_res.json()["url"]

    other_res = client.get(url, headers=other_headers)
    assert other_res.status_code == 404

    unauth_res = client.get(url)
    assert unauth_res.status_code == 401
