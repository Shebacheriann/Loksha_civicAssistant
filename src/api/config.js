// Where the backend lives, and whether to use the built-in simulator instead.
//
//   VITE_API_URL=http://localhost:8000   -> FastAPI backend (see API.md)
//   VITE_USE_MOCK=true                   -> no backend; every AI/back-end result is
//                                           simulated and labelled "Simulated" in the UI
//
// Copy .env.example to .env and edit. If VITE_API_URL is not set, the app
// falls back to mock mode so the demo still runs on its own.

const env = import.meta.env || {};

export const API_URL = (env.VITE_API_URL || '').replace(/\/$/, '');

export const USE_MOCK =
  env.VITE_USE_MOCK === 'true' || (!API_URL && env.VITE_USE_MOCK !== 'false');

// Centre of Chennai (Ripon Building area), used to centre the map.
export const CHENNAI_CENTER = { lat: 13.0827, lng: 80.2707 };

// GCC 24x7 helpline (paper ref [2]).
export const GCC_HELPLINE = '1913';
