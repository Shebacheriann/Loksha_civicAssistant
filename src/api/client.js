// Real backend client. Every function here maps 1:1 to an endpoint in API.md.
import { API_URL } from './config';
import { getToken, setToken } from './token';

export class ApiError extends Error {
  constructor(message, status, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

const CHENNAI_VIEWBOX = '80.10,13.25,80.33,12.85';

async function nominatim(path) {
  const res = await fetch(`https://nominatim.openstreetmap.org/${path}`, {
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) throw new Error('lookup failed');
  return res.json();
}

async function request(path, { method = 'GET', body, form, auth = true } = {}) {
  const headers = {};
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let payload;
  if (form) {
    payload = form; // FormData: browser sets the multipart boundary
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError('Cannot reach the Loksha server. Check your connection and try again.', 0);
  }

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }

  if (!response.ok) {
    if (response.status === 401) setToken(null);
    const detail = data?.detail;
    const message =
      typeof detail === 'string'
        ? detail
        : response.status === 429
          ? 'Too many requests. Please wait a minute and try again.'
          : 'Something went wrong. Please try again.';
    throw new ApiError(message, response.status, detail);
  }
  return data;
}

export const realApi = {
  isMock: false,

  // ---- Auth -------------------------------------------------------------
  sendOtp: (phone, profile = {}) =>
    request('/auth/otp/send', { method: 'POST', body: { phone, ...profile }, auth: false }),

  verifyOtp: async (phone, code) => {
    const data = await request('/auth/otp/verify', {
      method: 'POST',
      body: { phone, code },
      auth: false
    });
    setToken(data.access_token);
    return data.user;
  },

  getMe: () => request('/me'),

  logout: async () => {
    setToken(null);
  },

  // ---- Media ------------------------------------------------------------
  uploadMedia: (fileOrBlob, kind, fileName) => {
    const form = new FormData();
    form.append('kind', kind); // 'photo' | 'audio'
    form.append('file', fileOrBlob, fileName || `${kind}-${Date.now()}`);
    return request('/media', { method: 'POST', form });
  },

  transcribe: (mediaId, language) =>
    request('/complaints/transcribe', { method: 'POST', body: { media_id: mediaId, language } }),

  // ---- Location ---------------------------------------------------------
  geocode: async (query) => {
    const data = await nominatim(
      `search?format=json&limit=5&countrycodes=in&bounded=1&viewbox=${CHENNAI_VIEWBOX}&q=${encodeURIComponent(query)}`
    );
    return data.map((r) => ({ label: r.display_name, lat: Number(r.lat), lng: Number(r.lon) }));
  },
  reverseGeocode: async (lat, lng) => {
    const fallback = `Pinned location (${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)})`;
    try {
      const r = await nominatim(
        `reverse?format=json&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=17`
      );
      return { label: r?.display_name || fallback };
    } catch {
      return { label: fallback };
    }
  },
  resolveWard: (lat, lng) => request('/geo/resolve', { method: 'POST', body: { lat, lng } }),

  // ---- Complaint understanding (CG-MCU) ----------------------------------
  analyze: (input) => request('/complaints/analyze', { method: 'POST', body: input }),
  answerAskback: (analysisId, answer) =>
    request(`/complaints/analyze/${analysisId}/answer`, { method: 'POST', body: { answer } }),

  // ---- Grievances -------------------------------------------------------
  submitComplaint: (input) => request('/complaints', { method: 'POST', body: input }),
  listComplaints: () => request('/complaints'),
  getComplaint: (id) => request(`/complaints/${encodeURIComponent(id)}`),

  // ---- Notifications & chat ----------------------------------------------
  listNotifications: async () => [],
  chat: (messages) => request('/chat', { method: 'POST', body: { messages } })
};
