// Antwort-Speicher end-to-end (echter Server im Demo-Modus, nur ApeX wie live):
// gleiche Wissensfrage → sofort und ohne Credits, Smalltalk und Grundwissen ohne KI, 👎 löscht, Admin-Statistik und „Speicher leeren“
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = String(5900 + Math.floor(Math.random() * 600));
const BASE = `http://localhost:${PORT}`;
let server;
let log = '';

before(async () => {
  const env = { ...process.env, UPLOADS_ENABLED: '1', PORT, DATABASE_URL: `file:${join(mkdtempSync(join(tmpdir(), 'vais-qaapi-')), 'a.db')}`, ADMIN_EMAILS: 'chef@example.com', AUTH_RATE_LIMIT: '1000', SIGNUPS_PER_IP_DAY: '1000', CODES_PER_IP_DAY: '1000' };
  delete env.MYSQL_URL;
  for (const k of ['APEX_LEGACY_MODULES', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY', 'BREVO_API_KEY', 'SMTP_HOST', 'GOOGLE_CLIENT_ID', 'ANSWER_CACHE']) delete env[k];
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

function client() {
  let cookie = '';
  const call = async (path, body) => {
    const res = await fetch(BASE + path, {
      method: body === undefined ? 'GET' : 'POST',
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
  await c.json('/api/auth/start', { email });
  assert.equal((await c.json('/api/auth/register', { email, password: 'geheim1234' })).status, 200);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await c.json('/api/auth/verify', { email, code: lastCode() })).status, 200);
  return c;
}
async function ask(c, text, extra = {}) {
  const start = await c.json('/api/chat/start', { title: text.slice(0, 20) });
  assert.equal(start.status, 200);
  const res = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: text }], display: { text }, ...extra });
  const lines = (await res.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { chatId: start.data.id, status: res.status, lines, text: lines.map((l) => l.t ?? '').join(''), cached: lines.some((l) => l.cached), faq: lines.some((l) => l.faq) };
}
const used = async (c) => (await c.json('/api/chat/usage')).data.credits.used;

test('Gleiche Wissensfrage: zweites Mal sofort aus dem Speicher, ohne Credits; 👎 löscht sie', async () => {
  const a = await signUp('fragen@example.com');
  const b = await signUp('andere@example.com');
  const first = await ask(a, 'Was ist ein Regenbogen?');
  assert.equal(first.cached, false);
  assert.ok(first.text.length > 30);
  const before = await used(b);
  const second = await ask(b, 'was ist eigentlich ein regenbogen');
  assert.equal(second.cached, true, 'andere Person, fast gleiche Frage → aus dem Speicher');
  assert.equal(second.text, first.text);
  assert.ok(second.lines.some((l) => l.sources?.length), 'Quellen kommen mit');
  assert.equal(await used(b), before, 'kostet nichts');
  const saved = (await b.json(`/api/chat/${second.chatId}`)).data;
  assert.equal(saved.turns[0].answers[0].cached, true);
  // „Neu generieren“ fragt wieder die KI
  assert.equal((await ask(b, 'Was ist ein Regenbogen?', { fresh: true })).cached, false);
  // 👎 ohne Nachricht → abgelehnt, Sofort-Antwort bleibt
  assert.equal((await b.json('/api/chat/feedback', { chatId: second.chatId, turn: 0, side: 0, value: -1 })).status, 400);
  assert.equal((await ask(a, 'Was ist ein Regenbogen?')).cached, true);
  // 👎 mit Nachricht auf die Sofort-Antwort → kommt nicht wieder
  assert.equal((await b.json('/api/chat/feedback', { chatId: second.chatId, turn: 0, side: 0, value: -1, text: 'Stimmt so nicht.' })).status, 200);
  assert.equal((await ask(a, 'Was ist ein Regenbogen?')).cached, false);
});

test('Nie aus dem Speicher: Persönliches, Zeitabhängiges, Anhänge, Folgefragen, Inkognito', async () => {
  const c = await signUp('privat@example.com');
  for (const q of ['Was ist mein Lieblingsessen?', 'Wie ist das Wetter heute?']) {
    await ask(c, q);
    assert.equal((await ask(c, q)).cached, false, q);
  }
  // mit Anhang
  await ask(c, 'Was ist ein Vulkan?');
  assert.equal((await ask(c, 'Was ist ein Vulkan?')).cached, true);
  const withFile = await ask(c, 'Was ist ein Vulkan?', { display: { text: 'Was ist ein Vulkan?', attachments: [{ kind: 'file', name: 'notiz.txt', text: 'geheim' }] } });
  assert.equal(withFile.cached, false);
  // Inkognito: wird nicht gespeichert
  const start = await c.json('/api/chat/start', { title: 'ink', incognito: true });
  const q = 'Was ist ein Tsunami?';
  await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: q }], display: { text: q } }).then((r) => r.text());
  const chat = (await c.json(`/api/chat/${start.data.id}`)).data;
  assert.equal(chat.incognito, true);
  assert.equal((await ask(c, q)).cached, false, 'Inkognito-Frage nicht gespeichert');
  // Folgefrage zum Verlauf: hängt vom Gespräch ab → nie gespeichert
  const follow = async () => {
    const s2 = await c.json('/api/chat/start', { title: 'f' });
    const messages = [{ role: 'user', content: 'Was ist ein Vulkan?' }, { role: 'assistant', content: 'Ein Vulkan ist eine Öffnung in der Erdkruste.' }, { role: 'user', content: 'Und warum bricht er aus?' }];
    const r = await c.call('/api/chat/stream', { chatId: s2.data.id, side: 0, turn: 1, messages, display: { text: 'Und warum bricht er aus?' } });
    return (await r.text()).includes('"cached":true');
  };
  await follow();
  assert.equal(await follow(), false);
});

test('Smalltalk und Grundwissen ohne KI und ohne Credits', async () => {
  const c = await signUp('hallo@example.com');
  const before = await used(c);
  const hi = await ask(c, 'Hi');
  assert.match(hi.text, /👋/);
  assert.ok(!hi.lines.some((l) => l.step), 'keine Arbeitsschritte');
  const who = await ask(c, 'Wer hat dich gemacht?');
  assert.equal(who.faq, true);
  assert.match(who.text, /VERTEX/);
  const model = await ask(c, 'Welches Modell bist du?');
  assert.match(model.text, /ApeX von VERTEX/);
  assert.equal(await used(c), before);
});

test('Admin: Statistik, Einträge, Speicher leeren – nur für Admins', async () => {
  const user = await signUp('normal@example.com');
  assert.equal((await user.json('/api/admin/answer-cache')).status, 404);
  const boss = await signUp('chef@example.com');
  const d = (await boss.json('/api/admin/answer-cache')).data;
  assert.ok(d.cache.hits >= 2, JSON.stringify(d.cache));
  assert.ok(d.cache.smalltalk >= 1);
  assert.ok(d.cache.knowledgeDirect >= 2);
  assert.ok(d.cache.saved >= d.cache.hits);
  assert.ok(d.cache.rows >= 1);
  assert.ok(d.knowledge.notes >= 8);
  assert.equal(d.cache.semantic, false);
  const cleared = (await boss.json('/api/admin/answer-cache/clear', {})).data;
  assert.equal(cleared.cache.rows, 0);
  const c = await signUp('nachher@example.com');
  assert.equal((await ask(c, 'Was ist ein Vulkan?')).cached, false, 'nach dem Leeren wieder neu');
});
