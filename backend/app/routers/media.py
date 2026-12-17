import json
import re
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.deps import get_current_user
from app.models import User

router = APIRouter(tags=["media"])

UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "uploads"
MAX_PHOTO_BYTES = 5 * 1024 * 1024
_MEDIA_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_MIME_BY_EXT = {
    "jpg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}


class MediaUploadOut(BaseModel):
    id: str
    kind: str
    url: str


def _detect_image_ext(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def _strip_jpeg_exif(data: bytes) -> bytes:
    """Remove EXIF APP1 segments from JPEG bytes while preserving image data."""
    if not data.startswith(b"\xff\xd8"):
        return data
    out = bytearray(b"\xff\xd8")
    pos = 2
    length = len(data)
    while pos + 1 < length:
        if data[pos] != 0xFF:
            out.extend(data[pos:])
            return bytes(out)
        marker = data[pos + 1]
        if marker == 0xD9 or marker == 0xDA:
            out.extend(data[pos:])
            return bytes(out)
        if marker == 0x00 or (0xD0 <= marker <= 0xD7):
            out.extend(data[pos : pos + 2])
            pos += 2
            continue
        if pos + 4 > length:
            return data
        seg_len = int.from_bytes(data[pos + 2 : pos + 4], "big")
        if seg_len < 2 or pos + 2 + seg_len > length:
            return data
        seg_end = pos + 2 + seg_len
        if marker == 0xE1 and data[pos + 4 : pos + 10] == b"Exif\x00\x00":
            pos = seg_end
            continue
        out.extend(data[pos:seg_end])
        pos = seg_end
    return bytes(out)


@router.post("/media", response_model=MediaUploadOut)
async def upload_media(
    kind: str = Form("photo"),
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """Store an uploaded photo (JPG/PNG/WEBP, max 5 MB) for the current user."""
    if kind != "photo":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only photo uploads are supported.",
        )

    data = await file.read(MAX_PHOTO_BYTES + 1)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    if len(data) > MAX_PHOTO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Photo must be 5 MB or smaller.",
        )

    ext = _detect_image_ext(data)
    if ext is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only JPG, PNG, or WEBP images are supported.",
        )

    if ext == "jpg":
        data = _strip_jpeg_exif(data)

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    media_id = uuid4().hex
    file_path = UPLOAD_DIR / f"{media_id}.{ext}"
    meta_path = UPLOAD_DIR / f"{media_id}.meta.json"

    file_path.write_bytes(data)
    meta_path.write_text(
        json.dumps({"user_id": current_user.id, "ext": ext, "kind": "photo"}),
        encoding="utf-8",
    )

    return MediaUploadOut(id=media_id, kind="photo", url=f"/media/{media_id}")


@router.get("/media/{media_id}")
def get_media(
    media_id: str,
    current_user: User = Depends(get_current_user),
):
    """Serve an uploaded photo to its owner only."""
    if not _MEDIA_ID_RE.fullmatch(media_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media not found.",
        )

    meta_path = UPLOAD_DIR / f"{media_id}.meta.json"
    if not meta_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media not found.",
        )

    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media not found.",
        )

    if meta.get("user_id") != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media not found.",
        )

    ext = str(meta.get("ext", ""))
    mime = _MIME_BY_EXT.get(ext)
    file_path = UPLOAD_DIR / f"{media_id}.{ext}"
    if not mime or not file_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media not found.",
        )

    return FileResponse(file_path, media_type=mime)
