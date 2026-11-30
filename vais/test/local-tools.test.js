// Sofort-Werkzeuge ohne KI: Erkennung, Umrechnungen, Wetter/Währung (gemockt), QR-Code, Countdown,
// und end-to-end: Antwort kommt ohne KI und kostet keine Credits. Dazu Premium-Demo und Datenschutz.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'vais-lt-')), 'u.db')}`;
const lt = await import('../src/localtools.js');
const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

test('Erkennung: nur eindeutige Fragen, sonst normal an ApeX', () => {
  assert.equal(lt.detectInstant('Was ist 12*7?').tool, 'calc');
  assert.equal(lt.detectInstant('15% von 80').tool, 'percent');
  assert.deepEqual(lt.detectInstant('5 km in Meilen'), { tool: 'units', value: 5, from: 'km', to: 'mi' });
  assert.equal(lt.detectInstant('Wie viele Gramm sind 3 Pfund?').tool, 'units');
  assert.deepEqual(lt.detectInstant('100 Euro in Dollar'), { tool: 'currency', amount: 100, from: 'EUR', to: 'USD' });
  assert.deepEqual(lt.detectInstant('Wetter morgen in Hamburg'), { tool: 'weather', place: 'Hamburg', day: 1 });
  assert.equal(lt.detectInstant('wie ist das wetter in München morgen?').place, 'München');
  assert.equal(lt.detectInstant('QR-Code für https://example.com').content, 'https://example.com');
  assert.equal(lt.detectInstant('wie spät ist es?').tool, 'time');
  assert.equal(lt.detectInstant('welcher tag ist heute').tool, 'date');
  assert.equal(lt.detectInstant('Wie viele Tage bis Weihnachten?').tool, 'until');
  for (const q of ['Was ist ein Hund?', 'Erkläre 2+2', '0151 2345678', '12.05.2025', 'Wetter heute', 'wetter in berlin und was soll ich anziehen', 'Übersetze Hund ins Englische', 'Bau mir eine Website']) {
    assert.equal(lt.detectInstant(q), null, q);
  }
});

test('Einheiten: Länge, Temperatur, Gewicht, Daten, Fehler bei unpassenden Einheiten', () => {
  assert.equal(lt.convertUnits(5, 'km', 'meilen').result, 3.10685596119);
  assert.equal(lt.convertUnits(100, '°F', '°C').result, 37.7777777778);
  assert.equal(lt.convertUnits(0, 'celsius', 'kelvin').result, 273.15);
  assert.equal(lt.convertUnits(1, 'kg', 'pfund').result, 2.20462262185);
  assert.equal(lt.convertUnits(1, 'GB', 'MB').result, 1000);
  assert.throws(() => lt.convertUnits(1, 'km', 'kg'), /passen nicht/);
});

test('Währung mit EZB-Kursen (gemockt, Kurse werden kurz zwischengespeichert)', async () => {
  lt.resetRates();
  let calls = 0;
  const fetchImpl = async (url) => { calls += 1; assert.match(String(url), /frankfurter/); return json({ date: '2026-11-30', rates: { USD: 1.1, GBP: 0.85 } }); };
  const r = await lt.convertCurrency(100, 'euro', 'dollar', { fetchImpl });
  assert.equal(r.result, 110);
  assert.equal((await lt.convertCurrency(110, 'USD', 'EUR', { fetchImpl })).result, 100);
  assert.equal(calls, 1);
  const a = await lt.instantAnswer('50 Euro in Pfund Sterling', 'de', { fetchImpl });
  assert.match(a.answer, /42,5 GBP/);
  lt.resetRates();
});

test('Wetter (gemockt): Ort, heute und morgen, Ausfall → normal antworten', async () => {
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('geocoding')) return json({ results: [{ name: 'Hamburg', admin1: 'Hamburg', country: 'Deutschland', latitude: 53.55, longitude: 10 }] });
    return json({
      current: { temperature_2m: 4.2, apparent_temperature: 1, weather_code: 3, wind_speed_10m: 12, relative_humidity_2m: 80 },
      daily: { time: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], weather_code: [3, 61, 0, 2, 71], temperature_2m_max: [6, 7, 5, 4, 1], temperature_2m_min: [1, 2, 0, -1, -3], precipitation_probability_max: [10, 80, 0, 5, 60] },
    });
  };
  const today = await lt.instantAnswer('Wetter in Hamburg', 'de', { fetchImpl });
  assert.equal(today.tool, 'weather');
  assert.match(today.answer, /Hamburg, Deutschland\*\* gerade: \*\*4 °C\*\*/);
  const tomorrow = await lt.instantAnswer('Wetter morgen in Hamburg', 'de', { fetchImpl });
  assert.match(tomorrow.answer, /leichter Regen, \*\*2 bis 7 °C\*\*, Regenrisiko 80 %/);
  const broken = await lt.instantAnswer('Wetter in Nirgendwo', 'de', { fetchImpl: async () => json({ results: [] }) });
  assert.equal(broken, null);
});

test('QR-Code als PNG, Countdown, Rechnen', async () => {
  const qr = await lt.instantAnswer('Mach mir einen QR-Code für Hallo Welt');
  assert.match(qr.image, /^data:image\/png;base64,/);
  assert.match(qr.answer, /Hallo Welt/);
  const now = new Date('2026-11-30T12:00:00+01:00');
  assert.match((await lt.instantAnswer('Wie viele Tage bis Weihnachten?', 'de', { now })).answer, /Noch \*\*24 Tage\*\*/);
  assert.match((await lt.instantAnswer('wie viele tage bis silvester', 'de', { now })).answer, /31 Tage/);
  assert.match((await lt.instantAnswer('Was ist (12.5 * 4) / 2', 'de')).answer, /\*\*25\*\*/);
  assert.match((await lt.instantAnswer('15% von 80', 'de')).answer, /\*\*12\*\*/);
});

test('Premium-Demo ersetzt den Übersetzer in der Seitenleiste; Live-Übersetzer komplett entfernt; Datenschutz nennt TiDB', () => {
  const root = new URL('..', import.meta.url).pathname;
  const html = readFileSync(join(root, 'public/app.html'), 'utf8');
  const js = readFileSync(join(root, 'public/app.js'), 'utf8');
  assert.ok(html.includes('id="d-premium"') && !html.includes('id="d-translate"'));
  assert.ok(!html.includes('id="set-translate"') && !html.includes('id="tr"') && !/Live-Übersetzer/.test(html));
  assert.ok(!/openTranslator|\/api\/chat\/translate|#tr-|set-translate/.test(js), 'kein Weg mehr zum Übersetzer');
  const chatSrc = readFileSync(join(root, 'src/chat.js'), 'utf8');
  assert.ok(!chatSrc.includes("chat.post('/translate'"), 'kein Übersetzer-Endpunkt mehr');
  assert.ok(html.includes('id="premium"') && html.includes('id="prem-checkout"'));
  for (const name of ['Free', 'Plus', 'Pro', 'Ultra']) assert.ok(js.includes(`name: '${name}'`), name);
  // Demo: der Kauf ruft keinen Server auf
  const checkout = js.slice(js.indexOf('// ── Premium'), js.indexOf('// ── Kontostand'));
  assert.ok(!/fetch\(/.test(checkout), 'Premium-Demo darf nichts an den Server schicken');
  const privacy = readFileSync(join(root, 'public/legal/datenschutz.html'), 'utf8');
  assert.match(privacy, /TiDB Cloud<\/b> \(PingCAP; Server bei AWS in us-west-2, Oregon, USA\)/);
  assert.match(privacy, /servers at AWS us-west-2, Oregon, USA/);
});

// ── End-to-end: echter Server (Demo-Modus) ──────────────────────────
const PORT = String(6500 + Math.floor(Math.random() * 400));
const BASE = `http://localhost:${PORT}`;
let server;
let log = '';
before(async () => {
  const env = { ...process.env, PORT, DATABASE_URL: `file:${join(mkdtempSync(join(tmpdir(), 'vais-lt-api-')), 'a.db')}`, AUTH_RATE_LIMIT: '1000', SIGNUPS_PER_IP_DAY: '1000', CODES_PER_IP_DAY: '1000' };
  delete env.MYSQL_URL;
  for (const k of ['APEX_LEGACY_MODULES', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY', 'BREVO_API_KEY', 'SMTP_HOST', 'GOOGLE_CLIENT_ID', 'ANSWER_CACHE', 'ADMIN_EMAILS']) delete env[k];
  server = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url).pathname, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) return; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server startet nicht:\n${log}`);
});
after(() => server?.kill());

test('Sofort-Werkzeug im Chat: ohne KI, ohne Credits, QR-Code als Bild gespeichert', async () => {
  let cookie = '';
  const call = async (path, body) => {
    const res = await fetch(BASE + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), Origin: BASE }, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set?.includes('vais_session=')) cookie = set.split(';')[0];
    return res;
  };
  const j = async (path, body) => { const r = await call(path, body); return { status: r.status, data: await r.json().catch(() => ({})) }; };
  await j('/api/auth/start', { email: 'tools@example.com' });
  assert.equal((await j('/api/auth/register', { email: 'tools@example.com', password: 'geheim1234' })).status, 200);
  await new Promise((r) => setTimeout(r, 100));
  const code = [...log.matchAll(/(\d{6})\s*$/gm)].at(-1)?.[1];
  assert.equal((await j('/api/auth/verify', { email: 'tools@example.com', code })).status, 200);
  const used = async () => (await j('/api/chat/usage')).data.credits.used;
  const ask = async (text) => {
    const start = await j('/api/chat/start', { title: 'x' });
    const res = await call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: text }], display: { text } });
    const lines = (await res.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { id: start.data.id, lines, text: lines.map((l) => l.t ?? '').join('') };
  };
  const before0 = await used();
  const calc = await ask('Was ist 12*7?');
  assert.match(calc.text, /12×7 = \*\*84\*\*/);
  const units = await ask('5 km in Meilen');
  assert.match(units.text, /3,1069 mi/);
  const qr = await ask('QR-Code für https://apex-vertex.onrender.com');
  assert.ok(qr.lines.some((l) => typeof l.image === 'string' && l.image.startsWith('data:image/png')));
  assert.equal(await used(), before0, 'Sofort-Werkzeuge kosten keine Credits');
  const saved = (await j(`/api/chat/${qr.id}`)).data;
  assert.equal(saved.turns[0].answers[0].images.length, 1);
});
