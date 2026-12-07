// Simulator used when no backend is configured (VITE_USE_MOCK=true).
// It returns exactly the same shapes as the real API (see API.md), and every
// result carries `simulated: true` so the UI can label it. Nothing here should
// ever be presented as real AI output or real government data.
import { readStore, writeStore, setToken } from './token';

const DB_KEY = 'loksha.mock.db.v2';
const DEMO_OTP = '123456';
const wait = (ms = 450) => new Promise((resolve) => setTimeout(resolve, ms));

const now = () => new Date().toISOString();
const daysAgo = (n, h = 10) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(h, 15, 0, 0);
  return d.toISOString();
};

// Two seed complaints in real Chennai localities (GCC Zone 7 Ambattur, Zone 8
// Anna Nagar). Ward numbers are left empty: the real value can only come from
// the GCC ward-boundary lookup on the backend.
function seedComplaints() {
  return [
    {
      id: 'LK-2026-000002',
      title: 'Pothole near Ambattur OT bus stop',
      description:
        'Huge pothole near the main road outside the bus stop in Ambattur, there for several days. Two-wheelers are swerving into traffic to avoid it.',
      transcript: null,
      category: 'Roads',
      category_confidence: 0.91,
      status: 'Assigned',
      created_at: daysAgo(3),
      address: 'Near Ambattur OT bus stop, Ambattur, Chennai',
      lat: 13.1146,
      lng: 80.1548,
      ward: null,
      zone: 'Zone 7 – Ambattur',
      office: null,
      severity: { score: 72, level: 'high' },
      media: [],
      timeline: [
        { status: 'Submitted', at: daysAgo(3), note: 'Filed through Loksha' },
        { status: 'Acknowledged', at: daysAgo(3, 14), note: 'Received by the zonal office' },
        { status: 'Assigned', at: daysAgo(2), note: 'Assigned for site inspection' }
      ],
      liability: {
        tier: 'Expired',
        statement:
          'Simulated example. According to Work Order DEMO-WO-001 (demo document, p. 3), this stretch was resurfaced under Tender DEMO-T-001 and completed on 12 Mar 2022. Clause 14 specifies a defect liability period of 3 years, which ran until 12 Mar 2025. The complaint was filed after this window, so it is handled as a fresh maintenance request.',
        fields: [
          { label: 'Work order', value: 'DEMO-WO-001', source: { document: 'DEMO work order (placeholder)', page: 1, span: 'Work Order No. …', level: 'B' } },
          { label: 'Completion date', value: '12 Mar 2022', source: { document: 'DEMO completion certificate (placeholder)', page: 1, span: 'Date of completion …', level: 'B' } },
          { label: 'Defect liability period', value: '3 years', source: { document: 'DEMO tender document (placeholder)', page: 3, span: 'Clause 14 …', level: 'A' } }
        ],
        simulated: true
      },
      simulated: true
    },
    {
      id: 'LK-2026-000001',
      title: 'Streetlight not working on 2nd Avenue',
      description: 'Three streetlights in a row are off on 2nd Avenue, Anna Nagar. The stretch is completely dark after 7 pm.',
      transcript: null,
      category: 'Streetlights',
      category_confidence: 0.88,
      status: 'Resolved',
      created_at: daysAgo(9),
      address: '2nd Avenue, Anna Nagar, Chennai',
      lat: 13.086,
      lng: 80.2101,
      ward: null,
      zone: 'Zone 8 – Anna Nagar',
      office: null,
      severity: { score: 48, level: 'medium' },
      media: [],
      timeline: [
        { status: 'Submitted', at: daysAgo(9), note: 'Filed through Loksha' },
        { status: 'Acknowledged', at: daysAgo(9, 16), note: 'Received by the zonal office' },
        { status: 'Assigned', at: daysAgo(8), note: 'Assigned to electrical maintenance' },
        { status: 'In Progress', at: daysAgo(7), note: 'Repair work started' },
        { status: 'Resolved', at: daysAgo(6), note: 'Lights restored' }
      ],
      liability: null,
      simulated: true
    }
  ];
}

function loadDb() {
  const db = readStore(DB_KEY, null);
  if (db && Array.isArray(db.complaints)) return db;
  return { user: null, complaints: seedComplaints(), counter: 2, analyses: {} };
}
function saveDb(db) {
  writeStore(DB_KEY, db);
}

// ---------------------------------------------------------------------------
// Simulated complaint understanding: keyword scoring + the ask-back gate from
// Section VII-C. Stands in for the TF-IDF classifier until the backend exists.
// ---------------------------------------------------------------------------
const KEYWORDS = {
  Roads: ['pothole', 'road', 'crack', 'pallam', 'பள்ளம்', 'சாலை', 'tar', 'speed breaker', 'footpath', 'pavement', 'manhole cover'],
  Waste: ['garbage', 'trash', 'waste', 'dump', 'litter', 'bin', 'kuppai', 'குப்பை', 'smell', 'debris'],
  Drainage: ['drain', 'sewage', 'overflow', 'clog', 'blocked', 'stagnant', 'flood', 'waterlogging', 'saakadai', 'சாக்கடை', 'canal'],
  Streetlights: ['streetlight', 'street light', 'lamp', 'light', 'dark', 'vilakku', 'விளக்கு', 'pole'],
  Other: ['tree', 'dog', 'mosquito', 'encroachment', 'noise']
};
const AMBIGUOUS_WATER = ['water', 'flood', 'stagnant', 'waterlogging', 'logged'];

const ASKBACK = {
  'Roads|Drainage': {
    question: 'Is the water collecting on the road surface, or overflowing from the drain beside it?',
    options: [
      { label: 'Collecting on the road surface', value: 'water collecting on the road surface, road damaged' },
      { label: 'Overflowing from the drain', value: 'drain overflowing and blocked' }
    ]
  },
  'Drainage|Waste': {
    question: 'Is the main problem the garbage itself, or a drain that is blocked by it?',
    options: [
      { label: 'Garbage dumped / not cleared', value: 'garbage not cleared' },
      { label: 'Drain blocked', value: 'drain blocked overflowing' }
    ]
  },
  'Roads|Streetlights': {
    question: 'Is the problem the road surface, or a streetlight that is not working?',
    options: [
      { label: 'Road surface', value: 'road surface damaged pothole' },
      { label: 'Streetlight', value: 'streetlight not working' }
    ]
  }
};

function scoreText(text) {
  const lower = ` ${text.toLowerCase()} `;
  const scores = {};
  Object.entries(KEYWORDS).forEach(([cat, words]) => {
    scores[cat] = words.reduce((acc, w) => acc + (lower.includes(w) ? 1 : 0), 0);
  });
  if (AMBIGUOUS_WATER.some((w) => lower.includes(w))) {
    scores.Roads += 0.6;
    scores.Drainage += 0.6;
  }
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  const ranked = Object.entries(scores)
    .map(([cat, s]) => [cat, total ? s / total : 0])
    .sort((a, b) => b[1] - a[1]);
  return { ranked, total };
}

function severityFor(text) {
  const lower = text.toLowerCase();
  let score = 30;
  if (/(accident|danger|injur|fell|huge|deep|electric|shock|open manhole)/.test(lower)) score += 30;
  if (/(school|hospital|bus stop|junction|signal)/.test(lower)) score += 15;
  if (/(days|week|month|long time)/.test(lower)) score += 10;
  score = Math.min(score, 100);
  return { score, level: score >= 65 ? 'high' : score >= 45 ? 'medium' : 'low' };
}

const TITLES = {
  Roads: 'Road damage reported',
  Waste: 'Garbage not cleared',
  Drainage: 'Drain blocked or overflowing',
  Streetlights: 'Streetlight not working',
  Other: 'Civic issue reported'
};

function shortPlace(address) {
  if (!address || address.startsWith('Pinned location')) return '';
  return address.split(',')[0].trim().slice(0, 40);
}

function runAnalysis(db, analysisId, input, askedAlready) {
  const text = [input.text, input.transcript, ...(input.answers || [])].filter(Boolean).join('. ');
  const { ranked, total } = scoreText(text);
  const [[top, pTop], [second, pSecond]] = ranked;
  const disagreement = total > 0 && pTop - pSecond < 0.2;
  const lowConfidence = total === 0 || pTop < 0.5;

  const location =
    input.lat != null && input.lng != null
      ? { status: 'not_connected', ward: null, zone: null, office: null }
      : { status: 'unresolved', ward: null, zone: null, office: null };

  if ((disagreement || lowConfidence) && !askedAlready) {
    const preset = ASKBACK[`${top}|${second}`] || ASKBACK[`${second}|${top}`];
    const result = {
      analysis_id: analysisId,
      abstain: true,
      question:
        preset?.question ||
        `Is this mainly about ${top.toLowerCase()} or ${second.toLowerCase()}?`,
      options:
        preset?.options ||
        [top, second].map((c) => ({ label: c, value: c.toLowerCase() })),
      confidence: Number(pTop.toFixed(2)),
      location,
      simulated: true
    };
    db.analyses[analysisId] = { input, asked: true };
    return result;
  }

  const category = total === 0 ? 'Other' : top;
  const confidence = total === 0 ? 0.4 : Math.min(0.97, 0.55 + pTop * 0.45);
  const place = shortPlace(input.address);
  db.analyses[analysisId] = { input, asked: true };
  return {
    analysis_id: analysisId,
    abstain: false,
    category,
    confidence: Number(confidence.toFixed(2)),
    title: place ? `${TITLES[category]} – ${place}` : TITLES[category],
    severity: severityFor(text),
    location,
    simulated: true
  };
}

// ---------------------------------------------------------------------------
// Real public geocoding (OpenStreetMap Nominatim), limited to Chennai. Used
// only in mock mode; the real backend proxies this so it can cache and
// respect the usage policy.
// ---------------------------------------------------------------------------
const CHENNAI_VIEWBOX = '80.10,13.25,80.33,12.85';
async function nominatim(path) {
  const res = await fetch(`https://nominatim.openstreetmap.org/${path}`, {
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) throw new Error('lookup failed');
  return res.json();
}

export const mockApi = {
  isMock: true,

  async sendOtp(phone, profile = {}) {
    await wait();
    if (!/^[6-9]\d{9}$/.test(phone)) {
      throw new Error('Enter a valid 10-digit Indian mobile number.');
    }
    const db = loadDb();
    db.pending = { phone, profile };
    saveDb(db);
    return { sent: true, dev_code: DEMO_OTP, simulated: true };
  },

  async verifyOtp(phone, code) {
    await wait();
    if (code !== DEMO_OTP) throw new Error('That code is not correct. In demo mode the code is 123456.');
    const db = loadDb();
    const profile = db.pending?.phone === phone ? db.pending.profile : {};
    db.user = {
      id: 'demo-user',
      phone,
      name: profile.name || db.user?.name || null,
      email: profile.email || db.user?.email || null,
      role: 'citizen',
      simulated: true
    };
    delete db.pending;
    saveDb(db);
    setToken('demo-token');
    return db.user;
  },

  async getMe() {
    const db = loadDb();
    if (!db.user) throw Object.assign(new Error('Not logged in'), { status: 401 });
    return db.user;
  },

  async logout() {
    const db = loadDb();
    db.user = null;
    saveDb(db);
    setToken(null);
  },

  async uploadMedia(fileOrBlob, kind) {
    await wait(250);
    const url = URL.createObjectURL(fileOrBlob);
    return { id: `media-${Date.now()}`, kind, url, simulated: true };
  },

  async transcribe() {
    await wait(300);
    // No speech service in mock mode. The UI uses the browser's own speech
    // recognition where available and otherwise asks the citizen to type.
    return { transcript: '', language: null, simulated: true };
  },

  async geocode(query) {
    const data = await nominatim(
      `search?format=json&limit=5&countrycodes=in&bounded=1&viewbox=${CHENNAI_VIEWBOX}&q=${encodeURIComponent(query)}`
    );
    return data.map((r) => ({ label: r.display_name, lat: Number(r.lat), lng: Number(r.lon) }));
  },

  async reverseGeocode(lat, lng) {
    const r = await nominatim(`reverse?format=json&lat=${lat}&lon=${lng}&zoom=17`);
    return { label: r?.display_name || null };
  },

  async resolveWard() {
    await wait(200);
    return { status: 'not_connected', ward: null, zone: null, office: null, simulated: true };
  },

  async analyze(input) {
    await wait(700);
    const db = loadDb();
    const id = `an-${Date.now()}`;
    const result = runAnalysis(db, id, input, false);
    saveDb(db);
    return result;
  },

  async answerAskback(analysisId, answer) {
    await wait(600);
    const db = loadDb();
    const prev = db.analyses[analysisId];
    if (!prev) throw new Error('This analysis has expired. Please review the complaint again.');
    const input = { ...prev.input, answers: [...(prev.input.answers || []), answer] };
    const result = runAnalysis(db, analysisId, input, true);
    saveDb(db);
    return result;
  },

  async submitComplaint(input) {
    await wait(600);
    if (!input.consent) throw new Error('Please confirm consent before submitting.');
    const db = loadDb();
    db.counter = (db.counter || 2) + 1;
    const year = new Date().getFullYear();
    const analysis = input.analysis || {};
    const complaint = {
      id: `LK-${year}-${String(db.counter).padStart(6, '0')}`,
      title: analysis.title || 'Civic issue reported',
      description: input.text || input.transcript || '',
      transcript: input.transcript || null,
      category: analysis.category || 'Other',
      category_confidence: analysis.confidence ?? null,
      status: 'Submitted',
      created_at: now(),
      address: input.address || null,
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      ward: null,
      zone: null,
      office: null,
      severity: analysis.severity || null,
      media: input.media || [],
      timeline: [{ status: 'Submitted', at: now(), note: 'Filed through Loksha' }],
      liability: null,
      simulated: true
    };
    db.complaints.unshift(complaint);
    saveDb(db);
    return complaint;
  },

  async listComplaints() {
    await wait(200);
    return loadDb().complaints;
  },

  async getComplaint(id) {
    const found = loadDb().complaints.find((c) => c.id === id);
    if (!found) throw new Error('Complaint not found');
    return found;
  },

  async listNotifications() {
    const { complaints } = loadDb();
    return complaints
      .flatMap((c) =>
        c.timeline.map((t) => ({
          id: `${c.id}-${t.status}`,
          complaint_id: c.id,
          title: `${t.status}: ${c.title}`,
          body: t.note,
          at: t.at,
          simulated: true
        }))
      )
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 10);
  },

  async chat(messages) {
    await wait(600);
    const last = messages[messages.length - 1]?.content?.toLowerCase() || '';
    const { complaints } = loadDb();
    let reply =
      'I can help you file a complaint, check the status of one you filed, or explain how Loksha checks contractor liability. What would you like to do?';

    const idMatch = last.match(/lk-\d{4}-\d{6}/i);
    if (idMatch || /status|track|latest|my complaint/.test(last)) {
      const target = idMatch
        ? complaints.find((c) => c.id.toLowerCase() === idMatch[0].toLowerCase())
        : complaints[0];
      reply = target
        ? `Complaint **${target.id}** ("${target.title}") is currently **${target.status}**. Open Track Complaints to see the full timeline.`
        : "I couldn't find that complaint ID among your complaints. Check the ID on your submission screen.";
    } else if (/pothole|report|file|complain/.test(last)) {
      reply =
        "Tap **File a Complaint**, describe the problem by voice or text, add a photo if you can, and pin the location. I'll suggest a category and ask one question if I'm unsure.";
    } else if (/liab|contract|guarantee|dlp|defect/.test(last)) {
      reply =
        'Some GCC road contracts carry a **defect liability period**, during which the contractor must repair defects at no cost. When documents are available, Loksha shows what the records say, with the page they come from. It never decides who is at fault; officials do.';
    } else if (/helpline|call|phone|officer|contact/.test(last)) {
      reply = 'You can also reach the Greater Chennai Corporation helpline on **1913**.';
    }
    return { reply, simulated: true };
  }
};
