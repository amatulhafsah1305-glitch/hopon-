// HopOn? prototype server: no dependencies, no keys needed.
// Speech-to-text happens in the browser; this server understands the sentence and checks the routes.
const http = require('http');
const fs = require('fs');
const path = require('path');

const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'routes.json'), 'utf8'));
const ROUTES = DATA.routes;
const KEY = process.env.OPENAI_API_KEY || '';
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const PORT = process.env.PORT || 3000;
const MAX_JSON_BYTES = 32 * 1024;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const AI_TIMEOUT_MS = 15000;

// Spoken numbers in English and Hindi/Telugu become digits ("paanch K" -> "5K").
const WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
  'ఐదు': 5, 'నాలుగు': 4, 'మూడు': 3, 'రెండు': 2, 'ఆరు': 6, 'पांच': 5, 'चार': 4
};

function normalize(text) {
  const words = text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[०-९]/g, c => String(c.charCodeAt(0) - 0x966))
    .replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x6f0))
    .replace(/[౦-౯]/g, c => String(c.charCodeAt(0) - 0xc66))
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(w => (w in WORDS ? String(WORDS[w]) : w));
  const LETTER = { okay: 'k', ok: 'k', kay: 'k', kei: 'k', key: 'k', em: 'm', el: 'l', aitch: 'h' };
  const fixed = words.map((w, i) => ((w === 'to' || w === 'too') && /^(1\d|[2-9]0)$/.test(words[i + 1] || '') ? '2' : w));
  const nums = [];
  for (const w of fixed) {
    const prev = nums[nums.length - 1];
    if (/^\d+$/.test(w) && prev && /^\d+$/.test(prev) && prev.length + w.length <= 3) {
      const a = Number(prev), b = Number(w);
      nums[nums.length - 1] = a >= 20 && a % 10 === 0 && b < 10 ? String(a + b) : prev + w;
    } else nums.push(w);
  }
  const out = [];
  for (const w of nums) {
    const prev = out[out.length - 1] || '';
    const isNum = /^\d+$/.test(prev);
    const letter = isNum && w in LETTER ? LETTER[w] : w;
    if (isNum && /^[a-z]$/.test(letter) && !['i', 'a'].includes(letter)) out[out.length - 1] = prev + letter;
    else out.push(w);
  }
  return out;
}

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

// Every stop, landmark and alias becomes a searchable key (spaces removed).
const key = s => s.toLowerCase().replace(/\s+/g, '');
const NAMES = [];
const allStops = [...new Set(ROUTES.flatMap(r => r.stops))];
for (const s of allStops) {
  for (const a of [s, ...(DATA.aliases[s] || [])]) NAMES.push({ key: key(a), stop: s });
}
for (const l of DATA.landmarks) for (const a of [l.name, ...(l.aliases || [])]) NAMES.push({ key: key(a), stop: l.stop, lm: l });

function lookup(s) {
  let best = null;
  for (const n of NAMES) {
    const limit = n.key.length >= 9 ? 2 : n.key.length >= 5 ? 1 : 0;
    const d = lev(s, n.key);
    if (d <= limit && (!best || d < best.d)) best = { ...n, d };
  }
  return best;
}

// Rule-based understanding: finds the bus number and up to two places in the sentence.
function ruleParse(text) {
  const tok = normalize(text);
  const upper = tok.map(t => t.toUpperCase());
  const bus = upper.find(t => ROUTES.some(r => r.id === t)) || upper.find(t => /^\d{1,3}[A-Z]$/.test(t)) || '';
  const hits = [];
  for (let i = 0; i < tok.length; i++) {
    for (let n = 3; n >= 1; n--) {
      const h = i + n <= tok.length && lookup(tok.slice(i, i + n).join(''));
      if (h) {
        hits.push({ ...h, prev: tok[i - 1], next: tok[i + n] });
        i += n - 1;
        break;
      }
    }
  }
  let from, to;
  for (const h of hits) {
    const isFrom = ['from', 'at', 'near'].includes(h.prev) || ['se', 'से', 'నుండి'].includes(h.next);
    const isTo = ['to', 'reach', 'reaches', 'towards', 'for'].includes(h.prev);
    if (isFrom && !from) from = h;
    else if (isTo && !to) to = h;
  }
  const rest = hits.filter(h => h !== from && h !== to);
  if (!from && !to && rest.length > 1) { from = rest.shift(); to = rest.shift(); }
  if (!to && rest.length) to = rest.shift();
  if (!from && rest.length) from = rest.shift();
  return { bus, from: from && from.stop, to: to && to.stop, lm: to && to.lm };
}

// Optional: better understanding of mixed languages when a key is configured.
async function aiParse(text) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: 'A Hyderabad bus rider speaks Hindi, Telugu, Urdu or English, often mixed. Extract the bus number, current stop and destination. Reply only with JSON {"bus":"","from":"","to":""}. Write stop names in English. If the destination is a landmark, return its exact landmark name, not its associated stop: ' + DATA.landmarks.map(l => `${l.name} (near ${l.stop})`).join('; ') + '. Use "" for anything missing. Never guess.'
        },
        { role: 'user', content: text }
      ]
    }), signal: AbortSignal.timeout(AI_TIMEOUT_MS)
  });
  if (!res.ok) { const e = new Error(`OpenAI returned ${res.status}`); e.statusCode = res.status; throw e; }
  const out = JSON.parse((await res.json()).choices[0].message.content);
  const f = out.from && lookup(key(out.from));
  const t = out.to && lookup(key(out.to));
  return { bus: String(out.bus || '').replace(/\s/g, '').toUpperCase(), from: f && f.stop, to: t && t.stop, lm: t && t.lm };
}

// Optional: OpenAI transcription detects the language by itself, even when several are mixed in one sentence.
async function transcribe(audio, type, language) {
  if (!KEY) return { line: 'Key not set.' };
  const form = new FormData();
  form.append('file', new Blob([audio], { type }), 'speech.webm');
  form.append('model', process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-4o-transcribe');
  const languageCode = { 'en-IN': 'en', 'hi-IN': 'hi', 'te-IN': 'te', 'ur-IN': 'ur' }[language];
  if (languageCode) form.append('language', languageCode);
  form.append('prompt', 'Bus riders in Hyderabad. Routes: ' + ROUTES.map(r => r.id).join(', ') + '. Stops: ' + allStops.join(', ') + '. Landmarks: ' + DATA.landmarks.map(l => `${l.name} near ${l.stop}`).join('; ') + '.');
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + KEY }, signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    body: form
  });
  const out = await res.json();
  if (!res.ok) { const e = new Error(out.error?.message || `OpenAI returned ${res.status}`); e.statusCode = res.status; throw e; }
  return out.text ? { text: out.text } : { line: "Didn't catch that." };
}

// Stops travelled between a and b on a route (null if the trip is not allowed).
function leg(route, a, b) {
  const i = route.stops.indexOf(a);
  const j = route.stops.indexOf(b);
  if (i < 0 || j < 0 || i === j) return null;
  if (route.type === 'unidirectional' && i > j) return null;
  return Math.abs(i - j) - 1;
}

// The algorithm, not the AI, decides YES or NO.
function check(r1, from, to) {
  const direct = leg(r1, from, to);
  if (direct !== null) return { yes: true, stops: direct + 1 };
  let best = null;
  ROUTES.forEach((r2, order) => {
    if (r2.id === r1.id) return;
    r1.stops.forEach((t, ti) => {
      const a = leg(r1, from, t);
      const b = leg(r2, t, to);
      if (a === null || b === null) return;
      const score = [a + b, order, ti];
      const better = !best || score.some((v, k) => (v !== best.score[k] ? v < best.score[k] : false) && score.slice(0, k).every((x, m) => x === best.score[m]));
      if (better) best = { score, via: t, id: r2.id };
    });
  });
  return { yes: false, best };
}

async function ask({ text, from, bus }) {
  if (!text || !text.trim()) return { status: 'unclear', line: "Didn't catch that." };
  let p = ruleParse(text);
  let mode = 'rules';
  if (KEY) {
    try {
      const a = await aiParse(text);
      if (a.bus && a.to) { p = { bus: a.bus, from: a.from || p.from, to: a.to, lm: a.lm || p.lm }; mode = 'ai'; }
    } catch (e) { console.log('AI unavailable, using rules:', e.message); }
  }
  if (from) p.from = from;
  if (bus) p.bus = bus;
  if (!p.bus) {
    if (!p.to) return { status: 'unclear', heard: text, line: "Didn't catch the bus number." };
    // Never guess the bus: offer the buses that stop where the rider is.
    const buses = ROUTES.filter(r => !p.from || r.stops.includes(p.from)).map(r => r.id);
    return { status: 'need_bus', chips: buses.length ? buses : ROUTES.map(r => r.id) };
  }
  const r1 = ROUTES.find(r => r.id === p.bus);
  if (!r1) return { status: 'info', line: `Bus ${p.bus} is not in the sample data.` };
  if (!p.to) return { status: 'unclear', heard: text, line: "Didn't catch where you want to go." };
  if (!p.from) return { status: 'need_stop', chips: r1.stops, bus: p.bus };

  const dest = p.lm ? p.lm.name : p.to;
  const label = p.lm ? `${p.lm.name} (${p.lm.m} m walk from ${p.to})` : p.to;
  const base = { status: 'ok', mode, bus: p.bus, from: p.from, to: p.to, heard: `${p.bus} · ${p.from} → ${dest}` };
  if (!r1.stops.includes(p.from)) return { ...base, ans: 'NO', line: `${p.bus} does not stop at ${p.from}.` };
  const c = check(r1, p.from, p.to);
  if (c.yes) return { ...base, ans: 'YES', line: `${p.bus} reaches ${label}, ${c.stops} stops.` };
  if (c.best) return { ...base, ans: 'NO', alt: [p.bus, c.best.via, c.best.id, p.lm ? `${p.lm.name} · ${p.lm.m} m walk from ${p.to}` : dest], line: `Get off at ${c.best.via}, take ${c.best.id}. The bus reaches ${p.to}; ${dest} is a walk from that stop.` };
  return { ...base, ans: 'NO', line: "This bus doesn't go there." };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const PUBLIC = path.resolve(__dirname, 'public');

async function readBody(req, limit) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) { const e = new Error('Request too large'); e.status = 413; throw e; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

http.createServer(async (req, res) => {
  const send = (code, body, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { return send(400, 'Bad URL', 'text/plain'); }
  if (req.method === 'GET' && pathname === '/api/status') return send(200, { ai: !!KEY, model: MODEL });
  if (req.method === 'GET' && pathname === '/api/options') return send(200, {
    routes: ROUTES.map(r => ({ id: r.id, stops: r.stops })),
    stops: [...new Set(ROUTES.flatMap(r => r.stops))]
  });
  if (req.method === 'POST' && pathname === '/api/ask') {
    try { const body = await readBody(req, MAX_JSON_BYTES); return send(200, await ask(JSON.parse(body.toString('utf8') || '{}'))); }
    catch (e) { return send(e.status || 400, { status: 'info', line: e.status === 413 ? 'Request is too large.' : 'Bad request.' }); }
  }
  if (req.method === 'POST' && pathname === '/api/transcribe') {
    try {
      const audio = await readBody(req, MAX_AUDIO_BYTES);
      const language = new URL(req.url, 'http://localhost').searchParams.get('language');
      return send(200, await transcribe(audio, req.headers['content-type'] || 'audio/webm', language));
    } catch (e) {
      console.log('Transcription failed:', e.message);
      const line = e.status === 413 ? 'Audio is too large.' : e.statusCode === 401 || e.statusCode === 403 ? 'The OpenAI key is invalid or does not have transcription access. Use browser speech recognition or a demo phrase.' : 'Transcription is unavailable. Try again or use a demo phrase.';
      return send(e.status || 200, { line });
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed', 'text/plain');
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC, relative);
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) return send(403, 'Forbidden', 'text/plain');
  fs.readFile(file, (err, buf) => {
    if (err) return send(404, 'Not found', 'text/plain');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, '0.0.0.0', () => console.log(`HopOn? running on http://localhost:${PORT} (AI ${KEY ? 'on' : 'off: key not set'})`));
