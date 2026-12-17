# Loksha API contract (frontend ⇄ FastAPI backend)

The React frontend calls exactly these endpoints (see `src/api/client.js`).
Build the backend to match. The built-in simulator (`src/api/mock.js`) returns
the same shapes, so you can compare the two at any time.

- Base URL: `VITE_API_URL` (e.g. `http://localhost:8000`)
- JSON in and out, except `POST /media`, which takes `multipart/form-data`
- Auth: `Authorization: Bearer <access_token>` on every endpoint except `/auth/*`
- Times: ISO-8601 UTC strings
- Errors: any non-2xx with `{"detail": "Human-readable message"}`; the UI shows `detail` to the citizen
- `401` clears the token on the client. `429` means rate limited.
- CORS: allow the frontend origin (`http://localhost:5000` in dev)
- `simulated: true` on any object makes the UI show a "Simulated" tag. The real backend should send `false` or leave it out.

---

## 1. Auth (OTP)

### `POST /auth/otp/send`
```json
{ "phone": "9840012345", "name": "Optional, only on sign-up", "email": "optional@x.com" }
```
→ `200`
```json
{ "sent": true, "dev_code": "123456" }
```
- `phone`: 10 digits, starts with 6–9. Reply `422` otherwise.
- Store a **hash** of the code with a 5-minute expiry and at most 5 attempts.
- Send `dev_code` **only when `DEBUG=true`** (no SMS provider yet). The UI shows it with a "Demo" label.
- Rate limit: 3 sends per phone per 10 minutes.
- If `name` and `email` are present, keep them and apply them to the user on verify.

### `POST /auth/otp/verify`
```json
{ "phone": "9840012345", "code": "123456" }
```
→ `200`
```json
{ "access_token": "<JWT>", "user": { "id": "u_1", "phone": "9840012345", "name": "Sheba", "email": null, "role": "citizen" } }
```
Creates the user on first verify. Wrong code → `400 {"detail": "That code is not correct."}`

### `GET /me` → the `user` object above.

---

## 2. Media

### `POST /media` (multipart)
Fields: `kind` = `photo` | `audio`, `file`.
- Photo: jpeg, png or webp, ≤ 8 MB. Check the real file type, not only the extension. Strip EXIF GPS before storing.
- Audio: webm, ogg or wav, ≤ 10 MB.

→ `200 { "id": "m_12", "kind": "photo", "url": "/media/m_12" }`

### `POST /complaints/transcribe`
```json
{ "media_id": "m_13", "language": "ta-IN" }
```
→ `200 { "transcript": "…", "language": "ta-IN" }`
Phase IV: BHASHINI ASR. Until then you may return `{"transcript": ""}`; the UI then asks the citizen to type.

---

## 3. Location

| Endpoint | Returns |
|---|---|
| `GET /geo/geocode?q=…` | `[{ "label": "Ambattur OT, Chennai…", "lat": 13.11, "lng": 80.15 }]` (proxy OpenStreetMap Nominatim, restricted to the Chennai viewbox, cached, ≤ 1 req/s, with a proper User-Agent) |
| `GET /geo/reverse?lat=&lng=` | `{ "label": "…" }` |
| `POST /geo/resolve` `{lat,lng}` | `{ "status": "resolved", "ward": 87, "zone": "Zone 7 – Ambattur", "office": null }` |

`/geo/resolve` status values:
- `resolved`: point-in-polygon hit in the official GCC ward GeoJSON (use `shapely`)
- `outside`: the point is not inside GCC. The UI blocks saving.
- `unresolved`: no geometry, or the lookup failed

Never guess a ward.

---

## 4. Complaint understanding (CG-MCU) with ask-back

### `POST /complaints/analyze`
```json
{
  "text": "Water is stagnant on the road near the bus stop",
  "transcript": null,
  "address": "Ambattur OT bus stop, Chennai",
  "lat": 13.1146, "lng": 80.1548,
  "has_photo": false
}
```
Response when **confident** (`max p(y) ≥ τ` and disagreement `D ≤ δ`):
```json
{
  "analysis_id": "an_55",
  "abstain": false,
  "category": "roads",
  "confidence": 0.86,
  "title": "Road damage reported – Ambattur OT bus stop",
  "severity": { "score": 64, "level": "medium" },
  "entities": { "issue": "stagnant water", "locality": "Ambattur", "landmark": "bus stop", "duration": null },
  "location": { "status": "resolved", "ward": 87, "zone": "Zone 7 – Ambattur", "office": "Assistant Engineer (Roads), Zone 7" }
}
```
Response when **abstaining** (one targeted question that separates the top two classes):
```json
{
  "analysis_id": "an_55",
  "abstain": true,
  "question": "Is the water collecting on the road surface, or overflowing from the drain beside it?",
  "options": [
    { "label": "Collecting on the road surface", "value": "water collecting on the road surface" },
    { "label": "Overflowing from the drain", "value": "drain overflowing" }
  ],
  "confidence": 0.48,
  "location": { "status": "resolved", "ward": 87, "zone": "Zone 7 – Ambattur", "office": null }
}
```
- `category` ∈ `roads | sanitation | street_lighting | water_supply | drainage`
- `severity.level` ∈ `low | medium | high` (a transparent weighted sum: hazard words, near a school, hospital or bus stop, duration, nearby open complaints)
- `location.status: "unresolved" | "outside"` makes the UI ask the citizen to pin the spot on the map
- `office` comes **only** from the versioned official office table `O(category, zone)`, else `null`
- Store every analysis (inputs, probabilities, τ, δ, model version) so it can be evaluated later

### `POST /complaints/analyze/{analysis_id}/answer`
```json
{ "answer": "water collecting on the road surface" }
```
Append the answer to the text and re-run. Same response shape. Ask at most once or twice, then accept the top class.

---

## 5. Grievances

### `POST /complaints`
```json
{
  "analysis_id": "an_55",
  "text": "…", "transcript": null,
  "address": "…", "lat": 13.1146, "lng": 80.1548,
  "media_ids": ["m_12"],
  "askback": [{ "question": "…", "answer": "…" }],
  "consent": true
}
```
- `consent` must be `true`, else `400`. Store `consent_at`.
- Use the stored analysis for category, severity, ward, zone and office. Don't trust values sent by the client.
- Grievance ID format: `LK-<year>-<6-digit sequence>`, e.g. `LK-2026-000123`
- Start with status `Submitted` and one timeline entry
- Reject a duplicate from the same user, same category, within 50 m, within 24 h, with `409` and a message
- `nearby_reports`: count of open complaints (`status` not `Resolved`/`Closed`) from other users with the same category within 50 m filed in the last 30 days (computed on read; raises `severity.score` by 10 per nearby report up to +30, capped at 100)

→ `201` with the **Complaint** object below.

### `GET /complaints` → `[Complaint]` (the current user's, newest first)
### `GET /complaints/{id}` → `Complaint` (`404` if it isn't theirs)

### Complaint object
```json
{
  "id": "LK-2026-000123",
  "title": "Road damage reported – Ambattur OT bus stop",
  "description": "…",
  "transcript": null,
  "category": "roads",
  "category_confidence": 0.86,
  "status": "Submitted",
  "created_at": "2026-12-07T09:20:00Z",
  "address": "…", "lat": 13.1146, "lng": 80.1548,
  "ward": 87, "zone": "Zone 7 – Ambattur", "office": "…",
  "severity": { "score": 64, "level": "medium" },
  "nearby_reports": 0,
  "media": [{ "id": "m_12", "kind": "photo", "url": "/media/m_12" }],
  "timeline": [{ "status": "Submitted", "at": "…", "note": "Filed through Loksha" }],
  "liability": null
}
```
`status` lifecycle: `Submitted → Acknowledged → Assigned → In Progress → Resolved → Closed`

### Liability evidence card (`liability`, Phase III, ETCLR)
```json
{
  "tier": "Verified",
  "statement": "According to Work Order … (source, p. 2), this stretch was resurfaced under Tender … and completed on …; Clause 14 specifies a defect liability period of 3 years, which runs until …",
  "fields": [
    { "label": "Completion date", "value": "12 Mar 2024",
      "source": { "document": "Completion certificate WO-…", "page": 1, "span": "…", "source": "official", "retrieved_at": "…", "sha256": "…", "level": "B" } }
  ]
}
```
- `tier` ∈ `Verified | Probable | Expired | Insufficient`
- **Return it to citizens only when the tier is `Verified` or `Expired`.** `Probable` and `Insufficient` are for officials only (Table II).
- `Verified` requires a Level-B completion date and every field anchored by a source
- Never use the words violation, negligence or fraud

---

## 6. Notifications and chat

### `GET /notifications`
```json
[{ "id": "n_1", "complaint_id": "LK-2026-000123", "title": "Assigned: Road damage reported", "body": "Assigned for site inspection", "at": "…" }]
```
Generate one per timeline entry.

### `POST /chat`
```json
{ "messages": [{ "role": "user", "content": "Status of my latest complaint" }] }
```
→ `{ "reply": "Complaint **LK-2026-000123** is currently **Assigned**." }`
`**bold**` is rendered. Answer only from the user's real complaints and fixed help text. If an LLM is used, give it the user's complaints as context and tell it not to invent officers, phone numbers or contract facts. The GCC helpline 1913 is fine to mention.

---

## 7. Official role (Phase III, no frontend yet)
- `PATCH /official/complaints/{id}/status` `{status, note}`: appends to the timeline
- `POST /official/work-records/{id}/completion` `{completion_date, certificate_media_id}`: Level-B input that can upgrade Probable → Verified
- `GET /official/complaints?zone=…`: includes Probable liability leads

Require `role: "official"` for these.
