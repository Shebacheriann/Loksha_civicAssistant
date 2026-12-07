# Loksha – Civic Grievance Assistant (Chennai)

Citizen-facing web app for **Loksha**, an AI agent for civic grievance redressal in the
Greater Chennai Corporation (GCC) area. Citizens report issues by voice, text or photo,
pin the location, answer one clarifying question when the system is unsure, and track
progress through the full status lifecycle.

Frontend: React 18 + Vite. Backend: FastAPI (built separately, see `API.md`).

## Run it

```bash
npm install
cp .env.example .env      # optional
npm run dev               # http://localhost:5000
```

**Demo mode (default).** With no `VITE_API_URL`, the app uses a built-in simulator
(`src/api/mock.js`). OTP, classification, ward lookup and statuses are simulated, and
every simulated result has a **Simulated** / **Demo** tag in the UI. In demo mode the
OTP is `123456`.

**With the backend.** Set `VITE_API_URL=http://localhost:8000` and `VITE_USE_MOCK=false`
in `.env`, then restart `npm run dev`.

## Project structure

```
src/
  api/            config.js · client.js (real API) · mock.js (simulator) · token.js
  state/          AppState.jsx – logged-in user and complaints, shared by every screen
  lib/            complaints.js – status lifecycle, categories, formatting
  components/
    shared/       ComplaintDetails (timeline + liability card), MapPicker, OtpInput, SimulatedTag
    Modals/       chat, complaint detail, track, notifications, profile
    FileComplaintScreen.jsx   talk / text / photo / location → review → ask-back → consent → submit
    LocationPage.jsx          GPS, map pin (Leaflet + OpenStreetMap) or address search
    DesktopLayout.jsx         desktop website layout (mobile layout is in App.jsx)
API.md            the backend contract – build the FastAPI service to match it
```

## Notes

- The map loads Leaflet from the unpkg CDN the first time it opens, so no extra npm
  package is needed. If it can't load, the page falls back to typing coordinates.
- In demo mode, address search uses public OpenStreetMap Nominatim directly. With the
  backend, it goes through `/geo/geocode`.
- In-browser speech recognition (Chrome and Edge; English or Tamil) fills the transcript in
  demo mode. With the backend, audio is uploaded and transcribed on the server.
- Drafts are saved on the device (text and location only).
