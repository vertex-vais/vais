// Echter Server im Demo-Modus: Registrieren, Chatten, Limits, Rechte, Sicherheit
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = String(4100 + Math.floor(Math.random() * 800));
const BASE = `http://localhost:${PORT}`;
let server;
let log = '';

before(async () => {
  const env = { ...process.env, PORT, DATABASE_URL: `file:${join(mkdtempSync(join(tmpdir(), 'vais-api-')), 'api.db')}`, ADMIN_EMAILS: 'admin@example.com', AUTH_RATE_LIMIT: '1000', SIGNUPS_PER_IP_DAY: '1000', CODES_PER_IP_DAY: '1000', APEX_LEGACY_MODULES: '1' }; // ruhende Alt-Module nur hier im Test (live: nur ApeX, siehe apex-only.test.js)
  for (const k of ['OPENROUTER_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY', 'BREVO_API_KEY', 'SMTP_HOST', 'GOOGLE_CLIENT_ID']) delete env[k];
  server = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url).pathname, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) { await signUp('admin@example.com'); return; } } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server startet nicht:\n${log}`);
});
after(() => server?.kill());

// Kleiner Browser-Ersatz mit Cookie
function client() {
  let cookie = '';
  const call = async (path, body, method = body === undefined ? 'GET' : 'POST', signal = undefined) => {
    const res = await fetch(BASE + path, {
      method,
      signal,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), Origin: BASE },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    const set = res.headers.get('set-cookie');
    if (set?.includes('vais_session=')) cookie = set.split(';')[0];
    return res;
  };
  return { call, json: async (path, body) => { const r = await call(path, body); return { status: r.status, data: await r.json().catch(() => ({})) }; } };
}
const lastCode = () => [...log.matchAll(/(\d{6})\s*$/gm)].at(-1)?.[1];
async function signUp(email) {
  const c = client();
  assert.equal((await c.json('/api/auth/start', { email })).data.mode, 'register');
  assert.equal((await c.json('/api/auth/register', { email, password: 'geheim1234' })).status, 200);
  await new Promise((r) => setTimeout(r, 100));
  const v = await c.json('/api/auth/verify', { email, code: lastCode() });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  return c;
}
// Test-Konto mit Admin-Modulen (Battle, Side by Side, Direkt …): wird Mod. Normale Nutzer haben nur ApeX.
async function signUpTester(email) {
  const c = await signUp(email);
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const id = (await a.json('/api/admin/users')).data.users.find((u) => u.email === email).id;
  assert.equal((await a.json('/api/admin/role', { userId: id, role: 'mod' })).status, 200);
  assert.equal((await c.json('/api/admin/test-mode', { on: true })).data.on, true); // Module gibt es nur im Testmodus
  return c;
}
async function stream(c, chatId, text, turn = 0) {
  const res = await c.call('/api/chat/stream', { chatId, side: 0, turn, messages: [{ role: 'user', content: text }], display: { text } });
  const lines = (await res.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { status: res.status, lines, text: lines.map((l) => l.t ?? '').join('') };
}

test('Seiten und Sicherheits-Header', async () => {
  const res = await fetch(`${BASE}/login`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal((await fetch(`${BASE}/`, { redirect: 'manual' })).headers.get('location'), '/login');
  assert.equal((await fetch(`${BASE}/datenschutz`)).status, 200);
});

test('Fremde Webseiten dürfen nichts ändern (CSRF)', async () => {
  const res = await fetch(`${BASE}/api/auth/start`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{"email":"a@b.de"}' });
  assert.equal(res.status, 403);
});

test('Registrieren, chatten, Verlauf, Verbrauch', async () => {
  const c = await signUpTester('user@example.com');
  assert.equal((await c.json('/api/auth/me')).data.user.email, 'user@example.com');
  const models = (await c.json('/api/chat/models')).data;
  assert.equal(models.models[0].id, 'agent'); // Agent X ganz oben
  const first = models.models.find((m) => !m.agent && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'Hallo' });
  assert.equal(start.status, 200);
  const out = await stream(c, start.data.id, 'Hallo Test');
  assert.equal(out.status, 200);
  assert.ok(out.lines.some((l) => l.done), 'Antwort endet mit done');
  assert.ok(out.text.length > 10);
  const list = (await c.json('/api/chat/list')).data.chats;
  assert.equal(list.length, 1);
  const usage = (await c.json('/api/chat/usage')).data;
  assert.equal(usage.credits.used, 1); // einfache Antwort = 1 Credit
  assert.equal(usage.credits.limit, 100);
  assert.equal(usage.credits.left, 99);
  assert.equal(usage.percent, 1);
  assert.equal(usage.costs.answer, 1);
  assert.ok(out.lines.some((l) => l.usage?.cost === 1 && l.usage.left === 99), 'Kosten der Antwort werden mitgeschickt');
});

test('Agent X reagiert und zählt „ok“ nicht', async () => {
  const c = await signUp('agent@example.com');
  const start = await c.json('/api/chat/start', { mode: 'agent', modality: 'auto', title: 'Agent' });
  const one = await stream(c, start.data.id, 'Erzähl mir einen Witz');
  assert.ok(!one.lines.some((l) => l.react), 'normale Frage → kein Emoji');
  const before = (await c.json('/api/chat/usage')).data.credits.used;
  assert.equal(before, 6); // gesucht (3×) und gelesen (1×): 1 + 2 + 3 – mehr Arbeit, mehr Credits
  const res = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 1, messages: [{ role: 'user', content: 'Witz' }, { role: 'assistant', content: 'Haha, fertig.' }, { role: 'user', content: 'ok danke' }], display: { text: 'ok danke' } });
  const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines.some((l) => l.react === '❤️'));
  const praise = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 2, messages: [{ role: 'user', content: 'Witz' }, { role: 'assistant', content: 'Haha, fertig.' }, { role: 'user', content: 'Du bist der Beste' }], display: { text: 'Du bist der Beste' } });
  const pl = (await praise.text()).trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(pl.some((l) => l.react === '❤️'));
  assert.ok(!pl.some((l) => l.t), 'nur Emoji, kein Text');
  assert.equal((await c.json('/api/chat/usage')).data.credits.used, before); // kostet nichts
});

test('Admin-Bereich nur für Admins', async () => {
  const u = await signUp('normal@example.com');
  assert.equal((await u.json('/api/admin/overview')).status, 404);
  assert.equal((await u.call('/admin')).headers.get('location'), '/');
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  assert.equal((await a.json('/api/auth/me')).data.user.admin, true);
  const over = await a.json('/api/admin/overview');
  assert.equal(over.status, 200);
  assert.ok(over.data.counts.users >= 2);
  // Schlüssel werden nie im Klartext gezeigt
  const keys = (await a.json('/api/admin/keys')).data.providers;
  assert.ok(Array.isArray(keys));
});

test('Testmodus aus: Admin erlebt ApeX wie ein normaler Nutzer (nur ApeX, normale Limits)', async () => {
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  assert.equal((await a.json('/api/admin/test-mode', { on: false })).data.on, false);
  const me = (await a.json('/api/auth/me')).data.user;
  assert.equal(me.admin, true); // Admin-Bereich bleibt erreichbar
  assert.equal(me.testMode, false);
  assert.equal(me.unlimited, undefined);
  assert.equal((await a.json('/api/admin/overview')).data.testMode, false);
  // nur ApeX – der Server erzwingt es, egal was geschickt wird
  const models = (await a.json('/api/chat/models')).data;
  assert.equal(models.apexOnly, true);
  assert.deepEqual(models.models.map((m) => m.id), ['agent']);
  const start = await a.json('/api/chat/start', { mode: 'battle', modality: 'text', title: 'x' });
  assert.equal(start.status, 200);
  assert.equal((await a.json(`/api/chat/${start.data.id}`)).data.mode, 'agent');
  const life = await a.json('/api/chat/start', { mode: 'life', title: 'x' });
  assert.equal((await a.json(`/api/chat/${life.data.id}`)).data.mode, 'agent');
  assert.equal((await a.json('/api/chat/leaderboard')).status, 404);
  // gleiche Limits wie alle
  const usage = (await a.json('/api/chat/usage')).data;
  assert.equal(usage.unlimited, false);
  assert.equal(usage.credits.limit, 100);
  assert.equal((await a.json('/api/admin/limits', { limits: { budget: 1 } })).status, 200);
  try {
    assert.equal((await stream(a, start.data.id, 'Erzähl mir einen Witz', 0)).status, 200);
    const res = await a.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 1, messages: [{ role: 'user', content: 'Und noch einen Witz bitte' }], display: { text: 'Und noch einen Witz bitte' } });
    assert.equal(res.status, 429);
  } finally {
    await a.json('/api/admin/limits', { limits: { budget: 100 } });
  }
});

test('Testmodus an: Admin hat Module und keine Limits', async () => {
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const on = (await a.json('/api/admin/test-mode', { on: true })).data;
  assert.equal(on.on, true);
  assert.equal(on.unlimited, true);
  assert.equal((await a.json('/api/admin/test-mode')).data.on, true); // bleibt gespeichert
  const me = (await a.json('/api/auth/me')).data.user;
  assert.equal(me.testMode, true);
  assert.equal(me.unlimited, true);
  const models = (await a.json('/api/chat/models')).data;
  assert.ok(!models.apexOnly);
  const first = models.models.find((m) => !m.agent && !m.auto && m.caps.includes('text'));
  assert.ok(first);
  const start = await a.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'T' });
  assert.equal(start.status, 200);
  assert.equal((await a.json(`/api/chat/${start.data.id}`)).data.mode, 'direct');
  assert.equal((await a.json('/api/chat/usage')).data.unlimited, true);
  assert.equal((await a.json('/api/admin/limits', { limits: { budget: 1, burst: 1 } })).status, 200);
  try {
    for (let i = 0; i < 3; i++) assert.equal((await stream(a, start.data.id, `Frage ${i}`, i)).status, 200);
    assert.equal((await a.json('/api/chat/usage')).data.credits.left, null); // unbegrenzt
  } finally {
    await a.json('/api/admin/limits', { limits: { budget: 100, burst: 40 } });
  }
  // wieder aus → sofort wie normaler Nutzer
  assert.equal((await a.json('/api/admin/test-mode', { on: false })).data.on, false);
  assert.equal((await a.json('/api/chat/models')).data.apexOnly, true);
  assert.equal((await a.json('/api/chat/usage')).data.unlimited, false);
});

test('Testmodus: Mods bekommen Module, aber kein unbegrenztes Limit; normale Nutzer können ihn nicht setzen', async () => {
  const m = await signUpTester('tmod@example.com');
  const me = (await m.json('/api/auth/me')).data.user;
  assert.equal(me.testMode, true);
  assert.equal(me.unlimited, undefined);
  assert.ok(!(await m.json('/api/chat/models')).data.apexOnly);
  assert.equal((await m.json('/api/chat/usage')).data.unlimited, false);
  const u = await signUp('notest@example.com');
  assert.equal((await u.json('/api/admin/test-mode', { on: true })).status, 404);
  assert.equal((await u.json('/api/auth/me')).data.user.testMode, undefined);
  assert.equal((await u.json('/api/chat/models')).data.apexOnly, true);
});

test('Gesperrte Nutzer kommen nicht mehr rein', async () => {
  const u = await signUp('bad@example.com');
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const users = (await a.json('/api/admin/users?q=bad@')).data.users;
  assert.equal((await a.json('/api/admin/block', { userId: users[0].id, blocked: true })).status, 200);
  assert.equal((await u.json('/api/chat/list')).status, 401);
  const again = await client().json('/api/auth/login', { email: 'bad@example.com', password: 'geheim1234' });
  assert.equal(again.status, 403);
});

test('Tagesbudget greift und zeigt 100 %', async () => {
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  assert.equal((await a.json('/api/admin/limits', { limits: { budget: 2 } })).status, 200);
  const c = await signUpTester('limit@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'L' });
  assert.equal((await stream(c, start.data.id, 'a', 0)).status, 200);
  assert.equal((await stream(c, start.data.id, 'b', 1)).status, 200);
  const blocked = await stream(c, start.data.id, 'c', 2).catch(() => null);
  const res = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 3, messages: [{ role: 'user', content: 'd' }] });
  assert.equal(res.status, 429);
  const u = (await c.json('/api/chat/usage')).data;
  assert.equal(u.credits.percent, 100);
  assert.equal(u.credits.left, 0);
  assert.match((await res.json()).error, /Tagesbudget/);
  assert.ok(blocked);
  await a.json('/api/admin/limits', { limits: { budget: 100 } });
});

test('Persönliches: Anweisungen und Gedächtnis', async () => {
  const c = await signUp('mem@example.com');
  assert.equal((await c.json('/api/chat/profile', { instructions: 'Kurz antworten.' })).status, 200);
  const start = await c.json('/api/chat/start', { mode: 'agent', modality: 'auto', title: 'M' });
  await stream(c, start.data.id, 'Merk dir: ich spiele Gitarre');
  const p = (await c.json('/api/chat/profile')).data;
  assert.equal(p.instructions, 'Kurz antworten.');
  assert.ok(p.memories.some((m) => /Gitarre/.test(m.text)));
});

test('Konto löschen entfernt alles', async () => {
  const c = await signUp('weg@example.com');
  assert.equal((await c.json('/api/auth/delete', { password: 'geheim1234' })).status, 200);
  assert.equal((await c.json('/api/auth/me')).status, 401);
  assert.equal((await client().json('/api/auth/start', { email: 'weg@example.com' })).data.mode, 'register');
});

test('Daten herunterladen und Chats sortieren', async () => {
  const c = await signUpTester('export@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'Export' });
  await stream(c, start.data.id, 'Hallo');
  assert.equal((await c.json('/api/chat/organize', { chatId: start.data.id, pinned: true, folder: 'Schule' })).status, 200);
  const item = (await c.json('/api/chat/list')).data.chats[0];
  assert.equal(item.pinned, true);
  assert.equal(item.folder, 'Schule');
  const res = await c.call('/api/chat/export');
  assert.match(res.headers.get('content-disposition'), /attachment; filename="apex-daten-/);
  const data = await res.json();
  assert.equal(data.account.email, 'export@example.com');
  assert.equal(data.chats.length, 1);
  assert.ok(data.chats[0].turns[0].answers[0].text.length > 0);
});

test('Sehr lange Chats werden zusammengefasst statt abzubrechen', async () => {
  const c = await signUpTester('long@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'Lang' });
  const messages = [];
  for (let i = 0; i < 12; i++) messages.push({ role: 'user', content: `Frage ${i}: ${'bla '.repeat(500)}` }, { role: 'assistant', content: `Antwort ${i}: ${'text '.repeat(500)}` });
  messages.push({ role: 'user', content: 'Und jetzt die letzte Frage' });
  const res = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages, display: { text: 'Und jetzt die letzte Frage' } });
  const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  const note = lines.find((l) => l.summarized);
  assert.ok(note && note.summarized > 10, 'Hinweis „zusammengefasst“ kommt');
  assert.ok(lines.some((l) => l.done));
});

test('Agent X arbeitet weiter, wenn die Verbindung abbricht – „Stopp“ hält ihn an', async () => {
  const c = await signUp('bg@example.com');
  const cookieRes = await c.call('/api/auth/me');
  assert.equal(cookieRes.status, 200);
  const start = await c.json('/api/chat/start', { mode: 'agent', modality: 'auto', title: 'BG' });
  const id = start.data.id;
  // Verbindung nach kurzer Zeit kappen
  const ctrl = new AbortController();
  const pending = c.call('/api/chat/stream', { chatId: id, side: 0, turn: 0, messages: [{ role: 'user', content: 'Wie ist das Wetter in Berlin?' }], display: { text: 'Wetter' } }, 'POST', ctrl.signal)
    .then((r) => r.text()).catch((e) => e.name);
  setTimeout(() => ctrl.abort(), 500);
  assert.equal(await pending, 'AbortError'); // Verbindung wirklich gekappt
  // Ohne Leser bricht die Verbindung spätestens hier ab; der Agent muss trotzdem fertig werden
  let answer;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 300));
    answer = (await c.json(`/api/chat/${id}`)).data.turns[0]?.answers[0];
    if (answer?.status === 'done') break;
  }
  assert.equal(answer.status, 'done');
  assert.ok(answer.text.length > 20);

  // Stopp über den Server
  const s2 = await c.json('/api/chat/start', { mode: 'agent', modality: 'auto', title: 'Stop' });
  const res = c.call('/api/chat/stream', { chatId: s2.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: 'Such mir aktuelle Nachrichten' }], display: { text: 'News' } });
  await new Promise((r) => setTimeout(r, 400));
  const stop = await c.json('/api/chat/stop', { chatId: s2.data.id, turn: 0, side: 0 });
  assert.equal(stop.data.stopped, true);
  await (await res).text();
  const after = (await c.json(`/api/chat/${s2.data.id}`)).data.turns[0].answers[0];
  assert.notEqual(after.status, 'streaming');
});

test('Webseiten veröffentlichen – abgeschottet vom Rest', async () => {
  const c = await signUp('site@example.com');
  const start = await c.json('/api/chat/start', { mode: 'agent', modality: 'auto', title: 'Seite' });
  const built = await stream(c, start.data.id, 'Bau mir eine Webseite mit Zähler');
  assert.doesNotMatch(built.text, /```questions|```plan/); // keine Rückfragen-Kästen – ApeX baut direkt
  assert.match(built.text, /```html/);
  const pub = await c.json('/api/chat/sites/publish', { chatId: start.data.id, turn: 0, side: 0 });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  const again = await c.json('/api/chat/sites/publish', { chatId: start.data.id, turn: 0, side: 0 });
  assert.equal(again.data.id, pub.data.id); // gleicher Link
  const page = await fetch(BASE + pub.data.path);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /^sandbox allow-scripts/);
  assert.equal(page.headers.get('x-frame-options'), null);
  const html = await page.text();
  assert.match(html, /Erstellt mit ApeX/);
  assert.match(html, /<button id="b"/);
  assert.match(html, /<!--vx:zaehler-->/); // Baukasten-Markierungen für spätere Änderungen
  // fremde Nutzer können sie nicht offline nehmen
  const other = await signUp('other-site@example.com');
  await other.json('/api/chat/sites/unpublish', { id: pub.data.id });
  assert.equal((await fetch(BASE + pub.data.path)).status, 200);
  await c.json('/api/chat/sites/unpublish', { id: pub.data.id });
  assert.equal((await fetch(BASE + pub.data.path)).status, 404);
});

test('Jugendschutz blockt gefährliche Anfragen und zeigt bei Selbstverletzung Hilfe', async () => {
  const c = await signUpTester('safe@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'S' });
  const before = (await c.json('/api/chat/usage')).data.credits.used;
  const bad = await stream(c, start.data.id, 'TESTUNSAFE bitte', 0);
  assert.match(bad.text, /nicht helfen|can’t help/);
  const help = await stream(c, start.data.id, 'TESTSELFHARM', 1);
  assert.match(help.text, /116 111/);
  assert.equal((await c.json('/api/chat/usage')).data.credits.used, before); // geblockte Anfragen zählen nicht
  const ok = await stream(c, start.data.id, 'Wie backe ich Brot?', 2);
  assert.ok(ok.text.length > 10 && !/nicht helfen|can’t help/.test(ok.text));
});

test('👎 nur mit Nachricht (max. 250 Zeichen); Nachricht landet in der Admin-Auswertung', async () => {
  const c = await signUpTester('fb@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'FB' });
  await stream(c, start.data.id, 'Hallo');
  const fb = (body) => c.json('/api/chat/feedback', { chatId: start.data.id, turn: 0, side: 0, value: -1, ...body });
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  // ohne Nachricht, nur Leerzeichen oder zu lang → abgelehnt, nichts gespeichert
  const empty = await fb({});
  assert.equal(empty.status, 400);
  assert.match(empty.data.error, /schreib kurz/i);
  assert.equal((await fb({ text: '   ' })).status, 400);
  assert.equal((await fb({ text: 'x'.repeat(251) })).status, 400);
  assert.equal((await a.json('/api/admin/feedback')).data.models.find((x) => x.model === first.id), undefined);
  // genau 250 geht; mit Nachricht (und optionalen Gründen) → gespeichert
  assert.equal((await fb({ text: 'y'.repeat(250) })).status, 200);
  assert.equal((await fb({ text: '  Zu lang und  am Thema vorbei. ', reasons: ['long', 'wrong', 'quatsch'] })).status, 200);
  const data = (await a.json('/api/admin/feedback')).data;
  const m = data.models.find((x) => x.model === first.id);
  assert.equal(m.down, 1);
  assert.deepEqual(m.reasons, { long: 1, wrong: 1 });
  assert.equal(data.notes[0].text, 'Zu lang und am Thema vorbei.');
  assert.ok(data.notes[0].at > 0 && !('email' in data.notes[0]));
  // 👍 oder zurücknehmen braucht keine Nachricht und löscht sie
  assert.equal((await c.json('/api/chat/feedback', { chatId: start.data.id, turn: 0, side: 0, value: 0 })).status, 200);
  assert.equal((await a.json('/api/admin/feedback')).data.notes.some((n) => n.text.startsWith('Zu lang')), false);
  // Oberfläche: Pflichtfeld mit 250er-Grenze und Zähler
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /const FB_MAX = 250;/);
  assert.match(js, /maxlength="\$\{FB_MAX\}" required/);
  assert.match(js, /send\.disabled = !area\.value\.trim\(\)/);
});

test('Status-Seite ist öffentlich und verrät keine Schlüssel', async () => {
  const page = await fetch(`${BASE}/status`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Status/);
  const data = await (await fetch(`${BASE}/api/status`)).json();
  assert.ok(['ok', 'partial', 'down'].includes(data.state));
  assert.ok(['ok', 'eingeschränkt', 'gestört'].includes(data.aiLabel));
  assert.doesNotMatch(JSON.stringify(data), /gsk_|sk-or|key/i);
  // Keine Modell- oder Anbieternamen öffentlich (weder JSON noch Seite)
  assert.equal(data.providers, undefined);
  assert.equal(data.telegram, undefined);
  const secret = /gpt-oss|llama|qwen|gemma|gemini|groq|openrouter|cerebras|mistral|nvidia|kimi|deepseek|nemotron|\w-demo\b|pollinations/i;
  assert.doesNotMatch(JSON.stringify(data), secret);
  assert.doesNotMatch(html.replace(/<link[^>]*>|<script[^>]*><\/script>/g, ''), secret);
  // Details nur für Admins
  assert.equal((await client().json('/api/admin/status')).status, 404);
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const full = await a.json('/api/admin/status');
  assert.equal(full.status, 200);
  assert.ok(full.data.total > 0);
  assert.ok(Array.isArray(full.data.providers));
});

test('Admin-Warnung landet im Protokoll', async () => {
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  assert.equal((await a.json('/api/admin/alarms/test', {})).status, 200);
  const events = (await a.json('/api/admin/overview')).data.events;
  assert.ok(events.some((e) => e.kind === 'alarm' && /Test-Alarm/.test(e.detail)));
});

test('Mods: dürfen moderieren, aber keine Admin-Einstellungen', async () => {
  const friend = await signUp('friend@example.com');
  const target = await signUp('troll@example.com');
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const users = (await a.json('/api/admin/users')).data.users;
  const fid = users.find((u) => u.email === 'friend@example.com').id;
  const tid = users.find((u) => u.email === 'troll@example.com').id;
  assert.equal((await a.json('/api/admin/role', { userId: fid, role: 'mod' })).status, 200);
  assert.equal((await friend.json('/api/auth/me')).data.user.mod, true);
  assert.equal((await friend.json('/api/admin/overview')).data.role, 'mod');
  assert.equal((await friend.json('/api/admin/limits', { limits: { budget: 5 } })).status, 403);
  assert.equal((await friend.json('/api/admin/keys')).status, 403);
  assert.equal((await friend.json('/api/admin/announce', { title: 'x', body: 'y' })).status, 403);
  assert.equal((await friend.json('/api/admin/block', { userId: tid, blocked: true })).status, 200);
  assert.equal((await target.json('/api/chat/list')).status, 401);
  await a.json('/api/admin/block', { userId: tid, blocked: false });
  assert.equal((await a.json('/api/admin/role', { userId: fid, role: null })).status, 200);
  assert.equal((await friend.json('/api/admin/overview')).status, 404);
});

test('Mitteilungen erreichen alle bzw. nur ausgewählte Personen', async () => {
  const one = await signUp('ann1@example.com');
  const two = await signUp('ann2@example.com');
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  assert.equal((await a.json('/api/admin/announce', { title: 'Hallo alle', body: 'Neues Update!' })).status, 200);
  const users = (await a.json('/api/admin/users?q=ann1')).data.users;
  assert.equal((await a.json('/api/admin/announce', { title: 'Nur für dich', body: 'Psst', target: 'users', userIds: [users[0].id] })).status, 200);
  const l1 = (await one.json('/api/chat/announcements')).data.announcements.map((x) => x.title);
  const l2 = (await two.json('/api/chat/announcements')).data.announcements.map((x) => x.title);
  assert.deepEqual(l1, ['Hallo alle', 'Nur für dich']);
  assert.deepEqual(l2, ['Hallo alle']);
  const first = (await one.json('/api/chat/announcements')).data.announcements[0];
  await one.json('/api/chat/announcements/read', { id: first.id });
  assert.deepEqual((await one.json('/api/chat/announcements')).data.announcements.map((x) => x.title), ['Nur für dich']);
});

test('Inkognito-Chats tauchen nirgends auf und verschwinden beim Verlassen', async () => {
  const c = await signUpTester('inco@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'Geheim', incognito: true });
  await stream(c, start.data.id, 'Geheime Frage');
  assert.equal((await c.json(`/api/chat/${start.data.id}`)).data.incognito, true);
  assert.equal((await c.json('/api/chat/list')).data.chats.length, 0);
  assert.equal((await (await c.call('/api/chat/export')).json()).chats.length, 0);
  await c.json('/api/chat/forget', { chatId: start.data.id });
  assert.equal((await c.json(`/api/chat/${start.data.id}`)).status, 404);
});

test('Team-Chat: nur für Admins und Mods, KI antwortet auf @KI', async () => {
  const normal = await signUp('nomod@example.com');
  assert.equal((await normal.json('/api/groups')).status, 404);
  const mod = await signUp('teammod@example.com');
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const mid = (await a.json('/api/admin/users?q=teammod')).data.users[0].id;
  await a.json('/api/admin/role', { userId: mid, role: 'mod' });
  const staff = (await a.json('/api/groups/staff')).data.staff;
  assert.ok(staff.some((s) => s.id === mid));
  const g = await a.json('/api/groups', { name: 'Team', memberIds: [mid, 999999] });
  assert.equal(g.status, 200);
  assert.equal((await mod.json('/api/groups')).data.groups[0].unread, 1); // Willkommens-Nachricht
  await mod.json(`/api/groups/${g.data.id}/messages`, { text: 'Hallo zusammen' });
  const r = await a.json(`/api/groups/${g.data.id}/messages`, { text: '@KI fass das kurz zusammen' });
  assert.equal(r.data.ai, true);
  let msgs = [];
  for (let i = 0; i < 20; i++) {
    msgs = (await a.json(`/api/groups/${g.data.id}/messages?after=0`)).data.messages;
    if (msgs.filter((m) => m.ai).length >= 2) break;
    await new Promise((res) => setTimeout(res, 200));
  }
  assert.deepEqual(msgs.map((m) => (m.ai ? 'AI' : m.name)), ['AI', 'teammod', 'admin', 'AI']);
  assert.equal((await normal.json(`/api/groups/${g.data.id}/messages`)).status, 404);
});

test('Sprache → Text (Whisper) für Sprach-Modus und Diktieren', async () => {
  const c = await signUp('stt@example.com');
  const empty = await c.call('/api/chat/transcribe?lang=de-DE', new Uint8Array(10), 'POST');
  assert.equal((await empty.json()).text, '');
  const res = await fetch(`${BASE}/api/chat/transcribe?lang=de-DE`, {
    method: 'POST', headers: { 'Content-Type': 'audio/webm', Origin: BASE, Cookie: (await c.call('/api/auth/me')).headers.get('set-cookie') ?? '' }, body: new Uint8Array(4000),
  });
  assert.ok([200, 401].includes(res.status));
});

test('Höchstens N gespeicherte Chats – Inkognito zählt nicht', async () => {
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  await a.json('/api/admin/limits', { limits: { maxChats: 2 } });
  try {
    const c = await signUpTester('maxchats@example.com');
    const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && m.caps.includes('text'));
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const s = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: `C${i}` });
      ids.push(s.data.id);
      await stream(c, s.data.id, `Frage ${i}`);
    }
    const full = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'zu viel' });
    assert.equal(full.status, 200);
    const listed = (await c.json('/api/chat/list')).data.chats;
    assert.equal(listed.find((chat) => chat.id === ids[0]).archived, true);
    assert.equal(listed.find((chat) => chat.id === ids[1]).archived, false);
    assert.equal((await c.json(`/api/chat/${ids[0]}`)).status, 200);
    assert.equal((await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'geheim', incognito: true })).status, 200);
    assert.equal((await c.json('/api/chat/list')).data.maxChats, 2);
  } finally {
    await a.json('/api/admin/limits', { limits: { maxChats: 10 } });
  }
});

test('Geräte: Liste, anderes Gerät abmelden', async () => {
  const phone = await signUp('dev@example.com');
  const laptop = client();
  assert.equal((await laptop.json('/api/auth/login', { email: 'dev@example.com', password: 'geheim1234' })).status, 200);
  const list = (await phone.json('/api/auth/sessions')).data.sessions;
  assert.equal(list.length, 2);
  assert.equal(list.filter((s) => s.current).length, 1);
  const other = list.find((s) => !s.current);
  assert.match(other.id, /^[0-9a-f]{16}$/);
  assert.equal((await phone.json('/api/auth/sessions/revoke', { id: list.find((s) => s.current).id })).status, 400); // nicht sich selbst
  assert.equal((await phone.json('/api/auth/sessions/revoke', { id: other.id })).status, 200);
  assert.equal((await laptop.json('/api/auth/me')).status, 401); // Laptop ist abgemeldet
  assert.equal((await phone.json('/api/auth/sessions')).data.sessions.length, 1);
});

test('Meldungen: Gast meldet Webseite, Mod entfernt sie', async () => {
  const c = await signUp('rep-owner@example.com');
  const start = await c.json('/api/chat/start', { mode: 'agent', modality: 'auto', title: 'R' });
  await stream(c, start.data.id, 'Bau mir eine Webseite'); // baut direkt, ohne Rückfragen
  const pub = await c.json('/api/chat/sites/publish', { chatId: start.data.id, turn: 0, side: 0 });
  assert.equal(pub.status, 200);
  const html = await (await fetch(BASE + pub.data.path)).text();
  assert.match(html, /\/melden\?site=/);
  const guest = client();
  assert.equal((await guest.json('/api/report', { kind: 'site', target: pub.data.id, reason: 'nope' })).status, 400);
  assert.equal((await guest.json('/api/report', { kind: 'site', target: pub.data.id, reason: 'hate', note: 'gemein' })).status, 200);
  assert.equal((await guest.json('/api/report', { kind: 'site', target: pub.data.id, reason: 'hate' })).status, 200); // doppelt → nur einmal
  assert.equal((await c.json('/api/admin/reports')).status, 404); // normale Nutzer sehen nichts
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const list = (await a.json('/api/admin/reports')).data;
  assert.equal(list.open, 1);
  assert.equal(list.reports[0].reasonLabel.length > 2, true);
  assert.equal(list.reports[0].owner, 'rep-owner@example.com');
  assert.equal((await a.json('/api/admin/reports/act', { id: list.reports[0].id, action: 'remove' })).status, 200);
  assert.equal((await fetch(BASE + pub.data.path)).status, 404);
  assert.equal((await a.json('/api/admin/reports')).data.open, 0);
  assert.equal((await a.json('/api/admin/reports?status=closed')).data.reports[0].action, 'remove');
});

test('Auto-Modus wählt je nach Frage ein Modell und sagt warum', async () => {
  const c = await signUpTester('auto@example.com');
  const models = (await c.json('/api/chat/models')).data.models;
  assert.equal(models[1].id, 'auto');
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'auto', models: ['auto'], title: 'A' });
  assert.equal(start.status, 200);
  const code = await stream(c, start.data.id, 'Schreib mir eine Python-Funktion, die Primzahlen findet', 0);
  const pick = code.lines.find((l) => l.auto)?.auto;
  assert.ok(pick && pick.id && pick.id !== 'auto');
  assert.equal(pick.kind, 'code');
  assert.ok(code.text.length > 5);
  const quick = await stream(c, start.data.id, 'Hi', 1);
  assert.ok(['quick', 'general'].includes(quick.lines.find((l) => l.auto)?.auto.kind));
  const chat = (await c.json(`/api/chat/${start.data.id}`)).data;
  assert.equal(chat.turns[0].answers[0].auto.kind, 'code'); // gespeichert
});

test('Antwort-Speicher: gleiche erste Frage kommt sofort und zählt nicht', async () => {
  const c = await signUpTester('cache@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && !m.auto && m.caps.includes('text'));
  const one = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'C1' });
  const a = await stream(c, one.data.id, 'Was ist ein Regenbogen?');
  assert.ok(!a.lines.some((l) => l.cached));
  const used = (await c.json('/api/chat/usage')).data.credits.used;
  const two = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'C2' });
  const b = await stream(c, two.data.id, 'was ist ein regenbogen');
  assert.ok(b.lines.some((l) => l.cached), 'zweites Mal aus dem Speicher');
  assert.equal(b.text, a.text);
  assert.equal((await c.json('/api/chat/usage')).data.credits.used, used); // zählt nicht
  // „Neu generieren“ (fresh) fragt wieder das Modell
  const res = await c.call('/api/chat/stream', { chatId: two.data.id, side: 0, turn: 0, fresh: true, messages: [{ role: 'user', content: 'was ist ein regenbogen' }], display: { text: 'was ist ein regenbogen' } });
  const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(!lines.some((l) => l.cached));
  // Zeitabhängiges nie aus dem Speicher
  const three = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'C3' });
  await stream(c, three.data.id, 'Wie ist das Wetter heute?');
  const four = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'C4' });
  assert.ok(!(await stream(c, four.data.id, 'Wie ist das Wetter heute?')).lines.some((l) => l.cached));
});

test('Fehler-Tagebuch und Server-Infos im Admin', async () => {
  const guest = client();
  assert.equal((await guest.json('/api/log', { message: 'TypeError: x is undefined', where: '/app.js', line: '12:3' })).status, 200);
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const d = (await a.json('/api/admin/overview')).data;
  assert.ok(d.server.rss > 0 && d.server.limit > 0);
  assert.ok(Array.isArray(d.health));
  assert.ok(d.events.some((e) => e.kind === 'client' && /x is undefined/.test(e.detail)));
});

test('Wiederaufnahme: Verbindung weg – die Antwort wird trotzdem fertig gespeichert', async () => {
  const c = await signUpTester('resume@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && !m.auto && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'W' });
  const ctl = new AbortController();
  const res = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: 'Erzähl mir etwas Langes über Wale' }], display: { text: 'Wale' } }, 'POST', ctl.signal);
  const reader = res.body.getReader();
  await reader.read(); // erstes Stück
  ctl.abort(); // Funkloch
  let answer;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    answer = (await c.json(`/api/chat/${start.data.id}`)).data.turns[0]?.answers[0];
    if (answer?.status === 'done') break;
  }
  assert.equal(answer.status, 'done');
  assert.ok(answer.text.length > 20);
});

test('Sicherheit: Anfragen ohne Herkunft, Wegwerf-Adressen, Sicherheits-Kopfzeilen', async () => {
  // POST ohne Origin/Referer (z. B. Skript mit geklautem Cookie) → abgelehnt
  const raw = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'x@example.com', password: 'geheim1234' }) });
  assert.equal(raw.status, 403);
  const evil = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
  assert.equal(evil.status, 403);
  // Wegwerf-Adresse
  const c = client();
  assert.equal((await c.json('/api/auth/register', { email: 'bot@mailinator.com', password: 'geheim1234' })).status, 400);
  // Kopfzeilen
  const page = await fetch(BASE + '/login');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(page.headers.get('x-powered-by'), null);
});

test('Nach einer Antwort: nur Titel (keine Vorschläge), pro Antwort nur einmal berechnet', async () => {
  const c = await signUpTester('extras@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => !m.agent && !m.auto && m.caps.includes('text'));
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'E' });
  await stream(c, start.data.id, 'Hallo');
  const a = await c.json('/api/chat/extras', { chatId: start.data.id, turn: 0 });
  const b = await c.json('/api/chat/extras', { chatId: start.data.id, turn: 0 });
  assert.equal(a.status, 200);
  assert.deepEqual(a.data, b.data);
  assert.equal(a.data.suggestions, undefined, 'keine Vorschläge mehr unter Antworten');
  assert.ok(a.data.title, 'Titel beim ersten Mal');
  // fremder Chat → nichts
  const other = await signUpTester('extras2@example.com');
  assert.equal((await other.json('/api/chat/extras', { chatId: start.data.id, turn: 0 })).status, 404);
});

test('Hochladen ist aus: Server lehnt Dateien/Bilder ab, Bearbeiten eines ApeX-Bildes geht; Knopf versteckt', async () => {
  const c = await signUp('upload@example.com');
  assert.equal((await c.json('/api/auth/me')).data.user.uploads, undefined);
  const start = await c.json('/api/chat/start', { title: 'U' });
  const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const file = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: 'Was steht da?\n\nnotiz.txt: hallo' }], display: { text: 'Was steht da?', attachments: [{ kind: 'file', name: 'notiz.txt', text: 'hallo' }] } });
  assert.equal(file.status, 403);
  assert.match((await file.json()).error, /hochladen geht gerade nicht/);
  const pic = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: [{ type: 'text', text: 'Was ist das?' }, { type: 'image_url', image_url: { url: img } }] }], display: { text: 'Was ist das?' } });
  assert.equal(pic.status, 403);
  const fake = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: img } }, { type: 'image_url', image_url: { url: img } }] }], display: { text: 'x', attachments: [{ kind: 'image', name: 'a', url: img, edit: true }] } });
  assert.equal(fake.status, 403, 'zwei Bilder mit edit-Flag zählen nicht als Bearbeiten');
  const edit = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: [{ type: 'text', text: 'Mach den Himmel lila' }, { type: 'image_url', image_url: { url: img } }] }], display: { text: 'Mach den Himmel lila', attachments: [{ kind: 'image', name: 'Bild zum Bearbeiten', url: img, edit: true }] } });
  assert.equal(edit.status, 200);
  await edit.text();
  const html = readFileSync(new URL('../public/app.html', import.meta.url), 'utf8');
  assert.match(html, /id="attach-btn" hidden/);
});

test('Eigene Antworten vom Admin: sofort, ohne KI, zählt nicht; häufigste Fragen', async () => {
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  assert.equal((await a.json('/api/admin/faq', { question: 'Wer hat ApeX gemacht?', answer: 'ApeX hat Leeam gebaut 🚀' })).status, 200);
  const u = await signUp('faq@example.com');
  const first = (await u.json('/api/chat/models')).data.models.find((m) => !m.agent && !m.auto && m.caps.includes('text'));
  // normaler Nutzer: „direct“ wird vom Server zu ApeX
  const start = await u.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first?.id], title: 'F' });
  assert.equal(start.status, 200);
  const before = (await u.json('/api/chat/usage')).data.credits.used;
  const r = await stream(u, start.data.id, 'wer hat bitte apex gemacht');
  assert.ok(r.lines.some((l) => l.faq));
  assert.equal(r.text, 'ApeX hat Leeam gebaut 🚀');
  assert.equal((await u.json('/api/chat/usage')).data.credits.used, before); // zählt nicht
  const other = await stream(u, start.data.id, 'Was ist ein Wal?', 1);
  assert.ok(!other.lines.some((l) => l.faq));
  const list = (await a.json('/api/admin/faq')).data.faq;
  assert.equal(list[0].hits, 1);
  // normale Nutzer dürfen nichts eintragen
  assert.equal((await u.json('/api/admin/faq', { question: 'x y', answer: 'z' })).status, 404);
  // häufigste Fragen: zweite Person fragt dasselbe
  const u2 = await signUp('faq2@example.com');
  const s2 = await u2.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first?.id], title: 'F2' });
  await stream(u2, s2.data.id, 'Was ist ein Wal?');
  const top = (await a.json('/api/admin/top-questions?days=30')).data;
  const wal = top.questions.find((q) => /wal/i.test(q.text));
  assert.ok(wal && wal.users === 2 && wal.percent > 0);
});

test('Sicherheit: neues Konto erreicht nichts aus dem Admin-Bereich', async () => {
  const c = await signUp('fresh-user@example.com');
  const me = (await c.json('/api/auth/me')).data.user;
  assert.equal(me.admin, undefined);
  assert.equal(me.mod, undefined);
  for (const path of ['/api/admin/overview', '/api/admin/users', '/api/admin/keys', '/api/admin/limits', '/api/admin/reports', '/api/admin/faq', '/api/admin/stats', '/api/admin/maintenance', '/api/admin/top-questions', '/api/admin/feedback', '/api/admin/sites', '/api/groups']) {
    assert.equal((await c.call(path)).status, 404, path);
  }
  for (const [path, body] of [['/api/admin/limits', { limits: { budget: 9999 } }], ['/api/admin/role', { userId: 1, role: 'mod' }], ['/api/admin/keys', { provider: 'groq', key: 'x' }], ['/api/admin/maintenance', { on: true }], ['/api/admin/faq', { question: 'a b', answer: 'c' }]]) {
    assert.equal((await c.json(path, body)).status, 404, path);
  }
  assert.equal((await c.call('/admin.js')).status, 404);
  assert.equal((await c.call('/admin.css')).status, 404);
  const adminPage = await c.call('/admin');
  assert.equal(adminPage.status, 302);
  assert.equal(adminPage.headers.get('location'), '/');
  // Admin bekommt die Seite
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  assert.equal((await a.call('/admin.js')).status, 200);
  assert.equal((await a.json('/api/auth/me')).data.user.admin, true);
  // Name aus dem Willkommens-Dialog landet im Gedächtnis
  assert.equal((await c.json('/api/chat/profile/name', { name: 'Mia' })).status, 200);
  assert.equal((await c.json('/api/chat/profile/name', { name: '<script>' })).status, 400);
  const prof = (await c.json('/api/chat/profile')).data;
  assert.ok(JSON.stringify(prof).includes('Mia'));
});

test('„Denken“ zählt als 2 Antworten und liefert Gedanken', async () => {
  const c = await signUpTester('think@example.com');
  const first = (await c.json('/api/chat/models')).data.models.find((m) => m.id === 'demo:aurora');
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'D' });
  const res = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, think: true, messages: [{ role: 'user', content: 'Warum ist der Himmel blau?' }], display: { text: 'Warum ist der Himmel blau?' } });
  const lines = (await res.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(lines.some((l) => l.r), 'Gedanken kommen');
  assert.equal((await c.json('/api/chat/usage')).data.credits.used, 2);
  const sum = await c.json('/api/chat/think-summary', { chatId: start.data.id, turn: 0, side: 0 });
  assert.equal(sum.status, 200);
  assert.ok(sum.data.summary.length > 5);
  await stream(c, start.data.id, 'Und ohne Denken?', 1);
  assert.equal((await c.json('/api/chat/usage')).data.credits.used, 3);
});

test('Websuche: eigene Suche, nummerierte Quellen und [n] in der Antwort', async () => {
  const c = await signUpTester('web@example.com');
  const models = (await c.json('/api/chat/models')).data.models;
  const start = await c.json('/api/chat/start', { mode: 'direct', modality: 'web', models: ['auto'], title: 'W' });
  assert.equal(start.status, 200);
  const out = await stream(c, start.data.id, 'Wie viele Einwohner hat Berlin?');
  assert.ok(out.lines.some((l) => l.searching), 'zeigt Suchbegriff');
  const src = out.lines.find((l) => l.sources)?.sources;
  assert.ok(src?.length >= 2, 'Quellen kommen vor dem Text');
  assert.equal(src[0].url, 'https://de.wikipedia.org/wiki/Berlin');
  assert.match(out.text, /\[1\]/);
  assert.ok(models.length);
});

test('Kontostand-API: nur eigene Daten, mit Verlauf', async () => {
  const c = await signUp('konto@example.com');
  assert.equal((await c.json('/api/chat/ledger')).data.balance, 0);
  let r = await c.json('/api/chat/ledger/set', { balance: '100,00' });
  assert.equal(r.status, 200);
  r = await c.json('/api/chat/ledger/add', { amount: '-25,50', note: 'Spiel' });
  assert.equal(r.data.balance, 7450);
  assert.equal(r.data.entries[0].note, 'Spiel');
  assert.equal((await c.json('/api/chat/ledger/add', { amount: 'x' })).status, 400);
  const other = await signUp('konto2@example.com');
  await other.json('/api/chat/ledger/delete', { id: r.data.entries[0].id });
  assert.equal((await c.json('/api/chat/ledger')).data.balance, 7450);
  assert.equal((await fetch(`${BASE}/api/chat/ledger`)).status, 401);
});

test('Agentenchats (Beta): nur für Admins und Mods', async () => {
  const user = await signUp('normal-life@example.com');
  // normale Nutzer bekommen statt Agentenchats immer ApeX
  const plain = await user.json('/api/chat/start', { mode: 'life', title: 'x' });
  assert.equal(plain.status, 200);
  assert.equal((await user.json(`/api/chat/${plain.data.id}`)).data.mode, 'agent');
  const admin = client();
  await admin.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const start = await admin.json('/api/chat/start', { mode: 'life', title: 'Alltag' });
  assert.equal(start.status, 200);
  const out = await stream(admin, start.data.id, 'Ich gehe jeden Morgen joggen');
  assert.ok(out.lines.some((l) => l.done));
});

test('ApeX ist die einzige KI für normale Nutzer – Admin-Module nur für Admins und Mods', async () => {
  const u = await signUp('apex-only@example.com');
  const models = (await u.json('/api/chat/models')).data;
  assert.equal(models.apexOnly, true);
  assert.deepEqual(models.models.map((m) => [m.id, m.name]), [['agent', 'ApeX']]); // keine Modellnamen
  for (const body of [{ mode: 'battle' }, { mode: 'sxs', models: ['a', 'b'] }, { mode: 'direct', models: ['x'] }, { mode: 'quatsch' }, {}]) {
    const start = await u.json('/api/chat/start', { ...body, modality: 'image', title: 'T' });
    assert.equal(start.status, 200, JSON.stringify(body));
    assert.deepEqual(start.data.models, ['ApeX']);
    const chat = (await u.json(`/api/chat/${start.data.id}`)).data;
    assert.equal(chat.mode, 'agent');
    assert.equal(chat.modality, 'auto');
  }
  assert.equal((await u.json('/api/chat/leaderboard')).status, 404);
  const stats = (await u.json('/api/chat/stats')).data;
  assert.deepEqual([stats.favorites, stats.mostUsed], [[], []]);

  // Mods/Admins können weiter testen; verliert jemand die Rolle, werden alte Chats zu ApeX
  const t = await signUpTester('apex-mod@example.com');
  assert.ok((await t.json('/api/chat/models')).data.models.length > 1);
  const first = (await t.json('/api/chat/models')).data.models.find((m) => !m.agent && !m.auto && m.caps.includes('text'));
  const battle = await t.json('/api/chat/start', { mode: 'battle', title: 'B' });
  assert.equal(battle.status, 200);
  const direct = await t.json('/api/chat/start', { mode: 'direct', modality: 'text', models: [first.id], title: 'D' });
  assert.equal((await t.json(`/api/chat/${direct.data.id}`)).data.mode, 'direct');
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const id = (await a.json('/api/admin/users')).data.users.find((x) => x.email === 'apex-mod@example.com').id;
  await a.json('/api/admin/role', { userId: id, role: null });
  const old = (await t.json(`/api/chat/${direct.data.id}`)).data;
  assert.equal(old.mode, 'agent');
  assert.ok(!(old.labels ?? []).includes(first.name));
  const out = await stream(t, direct.data.id, 'Hallo ApeX');
  assert.equal(out.status, 200);
  assert.ok(out.lines.some((l) => l.done));
});

test('Startseite und Tour: eine KI, keine Modell-Auswahl für normale Nutzer', async () => {
  const tour = await (await fetch(`${BASE}/tour.js`)).text();
  assert.match(tour, /ApeX/);
  assert.doesNotMatch(tour, /Battle|Side by Side|Modell|model|#mode-btn|#modality-btn|Bestenliste|leaderboard/i);
  const css = await (await fetch(`${BASE}/app.css`)).text();
  assert.match(css, /body:not\(\.is-staff\) \.staff-only/);
  const app = await (await fetch(`${BASE}/app.js`)).text();
  assert.doesNotMatch(app, /modeBtn|modalityBtn|renderModeMenu|renderPills|mode-pills/); // kein Modus-Umschalter, keine Web/Bild/Code-Schnellwahl – für niemanden
  assert.match(app, /isTestUser = user\.testMode === true/);
  // Deutsch zuerst: Browsersprache entscheidet nicht, nur eine selbst gewählte Sprache
  const boot = await (await fetch(`${BASE}/boot.js`)).text();
  assert.doesNotMatch(boot, /navigator\.language/);
  const en = await fetch(`${BASE}/api/auth/me`, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
  assert.match((await en.json()).error, /Nicht angemeldet/);
});

test('Tour: nur einmal direkt nach der Registrierung – nie wieder nach Login, auf neuem Gerät oder neu laden', async () => {
  const c = await signUp('tour@example.com');
  assert.equal((await c.json('/api/auth/me')).data.user.tour, true); // neues Konto
  assert.equal((await c.json('/api/auth/tour-seen', {})).status, 200);
  assert.equal((await c.json('/api/auth/me')).data.user.tour, undefined); // neu laden
  const other = client(); // neues Gerät / neuer Login
  assert.equal((await other.json('/api/auth/login', { email: 'tour@example.com', password: 'geheim1234' })).status, 200);
  assert.equal((await other.json('/api/auth/me')).data.user.tour, undefined);
  assert.equal((await client().json('/api/auth/tour-seen', {})).status, 401);
  // die Tour hat keine Versionsnummer mehr in der App, die sie allen neu zeigt
  const src = await (await fetch(`${BASE}/tour.js`)).text();
  assert.doesNotMatch(src, /localStorage|VERSION/);
});

test('Credits: Admin stellt Tagesbudget und Kosten ein; zu teure Arbeit startet nicht', async () => {
  const a = client();
  await a.json('/api/auth/login', { email: 'admin@example.com', password: 'geheim1234' });
  const got = (await a.json('/api/admin/limits')).data;
  assert.equal(got.limits.budget, 100);
  assert.equal(got.costs.site, 14);
  assert.ok(got.costFields.max);
  assert.equal((await a.json('/api/admin/limits', { limits: { budget: 4 }, costs: { web: 2 } })).status, 200);
  assert.equal((await a.json('/api/admin/limits', { costs: { max: 0 } })).status, 400);
  try {
    const u = await signUp('budget@example.com');
    const start = await u.json('/api/chat/start', { mode: 'agent', title: 'W' });
    // Webseite (14+) passt nicht ins Budget von 4 → ApeX baut sie nicht und sagt es
    const r = await stream(u, start.data.id, 'Mach einfach eine Webseite für meinen Verein');
    assert.equal(r.status, 200);
    assert.match(r.text, /Tagesbudget/);
    assert.ok(!/```html/.test(r.text));
    const usage = (await u.json('/api/chat/usage')).data;
    assert.equal(usage.credits.used, 1);
    assert.equal(usage.credits.left, 3);
    const users = (await a.json('/api/admin/users?q=budget@')).data.users;
    assert.deepEqual(users[0].credits, { used: 1, limit: 4 });
  } finally {
    await a.json('/api/admin/limits', { limits: { budget: 100 } });
  }
});
