// Eigene API-Keys: Grenze pro Plan (Cursor-Key extra), privat/öffentlich (Pool für alle) mit Fairness und
// Abschalten bei Fehlern, sowie „Nur API“ / „API + gespeicherte Antworten“ und Training-Schalter.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'apex-pool-'));
process.env.DATABASE_URL = `file:${join(dir, 'pool.db')}`;
process.env.KEY_ENCRYPTION_SECRET = 'unit-test-secret-apex-pool';
process.env.GROQ_API_KEY = 'gsk_platform_key_1234567890pppp';
for (const k of ['OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY', 'MYSQL_URL']) delete process.env[k];

const uk = await import('../src/userKeys.js');
const db = await import('../src/db.js');
const models = await import('../src/models.js');

const okFetch = async () => new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } });
const PUBLIC = async () => [{ address: '104.18.2.3', family: 4 }];
const DONOR = 21;
const OTHER = 22;
const DONOR_KEY = 'gsk_donor_key_1234567890dddd';
const PLATFORM = `Bearer ${process.env.GROQ_API_KEY}`;
function fakeFetch(answers, message = 'Rate limit reached for requests per minute') {
  const seen = [];
  const fn = async (url, opts = {}) => {
    const auth = String(opts.headers?.Authorization ?? '');
    seen.push(auth);
    const status = answers[auth] ?? 200;
    if (status !== 200) return new Response(JSON.stringify({ error: { message } }), { status, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fn, seen };
}
const ask = (ctx) => uk.userKeyStore.run(ctx, () => models.complete({ model: 'groq:openai/gpt-oss-20b', messages: [{ role: 'user', content: 'x' }] }));

test('Grenze: Free 2 Keys, Cursor-Key immer zusätzlich (nur einer), höhere Grenze erlaubt mehr', async () => {
  const U = 30;
  await uk.addOwnKey(U, { provider: 'groq', key: 'gsk_limit_one_1234567890aaaa' }, { fetchImpl: okFetch });
  await uk.addOwnKey(U, { provider: 'gemini', key: 'AIza_limit_two_1234567890bbbb' }, { fetchImpl: okFetch });
  await assert.rejects(uk.addOwnKey(U, { provider: 'mistral', key: 'mistral_limit_three_1234567890' }, { fetchImpl: okFetch }), (err) => err.status === 403 && /2 von 2/.test(err.message) && /Premium/.test(err.message));
  const cur = await uk.addOwnKey(U, { provider: 'cursor', key: 'key_cursor_1234567890cccc' }, { fetchImpl: okFetch });
  assert.equal(cur.key.provider, 'cursor');
  await assert.rejects(uk.addOwnKey(U, { provider: 'cursor', key: 'key_cursor_other_1234567890' }, { fetchImpl: okFetch }), /schon einen Cursor-Key/);
  const list = await uk.listOwnKeys(U);
  assert.equal(list.used, 2);
  assert.equal(list.max, 2);
  assert.equal(list.keys.length, 3);
  // Plus-Grenze (später): 5
  await uk.addOwnKey(U, { provider: 'mistral', key: 'mistral_limit_three_1234567890' }, { fetchImpl: okFetch, limit: uk.KEY_LIMITS.plus });
  assert.deepEqual(uk.KEY_LIMITS, { free: 2, plus: 5, pro: 10, ultra: 20 });
  assert.equal(uk.keyLimitFor({ id: 1 }), 2);
  assert.equal(uk.keyLimitFor({ id: 1 }, true), uk.MAX_KEYS_PER_USER);
  // Cursor-Key zählt nicht als Chat-Key (kein ownOnly / direct nur wegen Cursor)
  const C = 31;
  await uk.addOwnKey(C, { provider: 'cursor', key: 'key_cursor_only_1234567890' }, { fetchImpl: okFetch });
  const ctx = await uk.contextFor(C);
  assert.equal(ctx.keys.length, 0);
  assert.equal((await uk.ownCursorKey(C)).key, 'key_cursor_only_1234567890');
});

test('Öffentlich nur mit Zustimmung, nie für eigene Endpunkte; Pool-Key wird für andere genutzt und gezählt', async () => {
  uk.resetOwnKeyState();
  const added = await uk.addOwnKey(DONOR, { provider: 'groq', key: DONOR_KEY }, { fetchImpl: okFetch });
  const id = added.key.id;
  assert.equal(added.key.visibility, 'private');
  await assert.rejects(uk.setOwnKeyVisibility(DONOR, id, 'public', false), /bestätige/);
  const custom = await uk.addOwnKey(DONOR, { provider: 'custom', key: 'sk-custom-1234567890cccc', baseUrl: 'https://llm.example.com/v1', model: 'm' }, { fetchImpl: okFetch, resolve: PUBLIC });
  await assert.rejects(uk.setOwnKeyVisibility(DONOR, custom.key.id, 'public', true), /Endpunkte/);
  await assert.rejects(uk.setOwnKeyVisibility(OTHER, id, 'public', true), /nicht gefunden/); // fremder Key
  await uk.setOwnKeyVisibility(DONOR, id, 'public', true);
  const mine = await uk.listOwnKeys(DONOR);
  assert.equal(mine.supporter, true);
  assert.equal(mine.keys.find((k) => k.id === id).visibility, 'public');

  const orig = globalThis.fetch;
  try {
    // anderer Nutzer ohne eigene Keys → zuerst der gespendete Key, kostet normal (usedPlatform)
    let f = fakeFetch({});
    globalThis.fetch = f.fn;
    let ctx = await uk.contextFor(OTHER);
    await ask(ctx);
    assert.deepEqual(f.seen, [`Bearer ${DONOR_KEY}`]);
    assert.equal(ctx.usedPool, true);
    assert.equal(ctx.usedPlatform, true);
    assert.equal(ctx.usedOwn, false);
    await new Promise((r) => setTimeout(r, 50));
    const row = await db.get('SELECT pool_requests, pool_day_count FROM user_api_keys WHERE id = ?', id);
    assert.equal(Number(row.pool_requests), 1);
    const listed = (await uk.listOwnKeys(DONOR)).keys.find((k) => k.id === id);
    assert.equal(listed.poolRequests, 1);
    assert.equal(listed.poolToday, 1);
    // der Spender selbst: sein Key als eigener Key (nicht als Pool)
    f = fakeFetch({});
    globalThis.fetch = f.fn;
    ctx = await uk.contextFor(DONOR);
    await ask(ctx);
    assert.equal(ctx.usedOwn, true);
    assert.equal(ctx.usedPool, false);
    // ohne angemeldeten Nutzer (Hintergrund-Prüfung): nie der Pool
    f = fakeFetch({});
    globalThis.fetch = f.fn;
    await models.complete({ model: 'groq:openai/gpt-oss-20b', messages: [{ role: 'user', content: 'x' }] });
    assert.deepEqual(f.seen, [PLATFORM]);
    // Fairness: Tagesgrenze erreicht → nicht mehr aus dem Pool
    const today = new Date().toISOString().slice(0, 10);
    await db.run('UPDATE user_api_keys SET pool_day = ?, pool_day_count = ? WHERE id = ?', today, uk.POOL_DAILY, id);
    uk.resetOwnKeyState();
    f = fakeFetch({});
    globalThis.fetch = f.fn;
    await ask(await uk.contextFor(OTHER));
    assert.deepEqual(f.seen, [PLATFORM]);
    await db.run('UPDATE user_api_keys SET pool_day_count = 0 WHERE id = ?', id);
  } finally { globalThis.fetch = orig; uk.resetOwnKeyState(); }
});

test('Pool-Fallback: voll → ApeX-Key und Pause; abgelehnt → automatisch privat mit Hinweis', async () => {
  const id = Number((await db.get('SELECT id FROM user_api_keys WHERE user_id = ? AND provider = ?', DONOR, 'groq')).id);
  const orig = globalThis.fetch;
  try {
    uk.resetOwnKeyState();
    let f = fakeFetch({ [`Bearer ${DONOR_KEY}`]: 429 }, 'Rate limit reached: tokens per day (TPD)');
    globalThis.fetch = f.fn;
    await ask(await uk.contextFor(OTHER));
    assert.deepEqual(f.seen, [`Bearer ${DONOR_KEY}`, PLATFORM]);
    await new Promise((r) => setTimeout(r, 50));
    assert.match((await db.get('SELECT pool_notice FROM user_api_keys WHERE id = ?', id)).pool_notice, /voll/);
    // pausiert: nächste Anfrage geht gleich an ApeX
    f = fakeFetch({});
    globalThis.fetch = f.fn;
    await ask(await uk.contextFor(OTHER));
    assert.deepEqual(f.seen, [PLATFORM]);

    uk.resetOwnKeyState();
    f = fakeFetch({ [`Bearer ${DONOR_KEY}`]: 401 }, 'Invalid API Key');
    globalThis.fetch = f.fn;
    await ask(await uk.contextFor(OTHER));
    assert.deepEqual(f.seen, [`Bearer ${DONOR_KEY}`, PLATFORM]);
    await new Promise((r) => setTimeout(r, 50));
    const row = await db.get('SELECT visibility, pool_notice FROM user_api_keys WHERE id = ?', id);
    assert.equal(row.visibility, 'private');
    assert.match(row.pool_notice, /abgelehnt.*privat/);
    // Admin sieht Sichtbarkeit und Nutzung, nie den Key im Klartext
    const admin = await uk.listAllUserKeys();
    const k = admin.keys.find((x) => x.id === id);
    assert.equal(k.visibility, 'private');
    assert.ok(k.poolRequests >= 2);
    assert.ok(!JSON.stringify(admin).includes(DONOR_KEY));
    // Admin deaktiviert → nicht mehr öffentlich schaltbar
    await uk.adminSetUserKeyDisabled(id, true);
    await assert.rejects(uk.setOwnKeyVisibility(DONOR, id, 'public', true), /Admin/);
  } finally { globalThis.fetch = orig; uk.resetOwnKeyState(); }
});

// ── End-to-end: „Nur API“ liest den Speicher nicht, speichert aber weiter ─────
const PORT = String(7300 + Math.floor(Math.random() * 400));
const BASE = `http://localhost:${PORT}`;
const E2E_DB = join(mkdtempSync(join(tmpdir(), 'apex-pool-e2e-')), 'e.db');
let server;
let log = '';
before(async () => {
  const env = { ...process.env, PORT, DATABASE_URL: `file:${E2E_DB}`, AUTH_RATE_LIMIT: '1000', SIGNUPS_PER_IP_DAY: '1000', CODES_PER_IP_DAY: '1000' };
  for (const k of ['APEX_LEGACY_MODULES', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY', 'BREVO_API_KEY', 'SMTP_HOST', 'GOOGLE_CLIENT_ID', 'ANSWER_CACHE', 'ADMIN_EMAILS', 'MYSQL_URL']) delete env[k];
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
    const res = await fetch(BASE + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), Origin: BASE }, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set?.includes('vais_session=')) cookie = set.split(';')[0];
    return res;
  };
  const json = async (path, body) => { const r = await call(path, body); return { status: r.status, data: await r.json().catch(() => ({})) }; };
  return { call, json };
}
async function signUp(email) {
  const c = client();
  await c.json('/api/auth/start', { email });
  assert.equal((await c.json('/api/auth/register', { email, password: 'geheim1234' })).status, 200);
  await new Promise((r) => setTimeout(r, 100));
  const code = [...log.matchAll(/(\d{6})\s*$/gm)].at(-1)?.[1];
  assert.equal((await c.json('/api/auth/verify', { email, code })).status, 200);
  return c;
}
async function askChat(c, text) {
  const start = await c.json('/api/chat/start', { title: 'x' });
  const res = await c.call('/api/chat/stream', { chatId: start.data.id, side: 0, turn: 0, messages: [{ role: 'user', content: text }], display: { text } });
  const lines = (await res.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { text: lines.map((l) => l.t ?? '').join(''), cached: lines.some((l) => l.cached), faq: lines.some((l) => l.faq) };
}

test('Nur API: liest nicht aus dem Speicher, speichert allgemeine Antworten trotzdem; Training aus legt nichts ab', async () => {
  const a = await signUp('normal@example.com');
  const b = await signUp('direkt@example.com');
  const c = await signUp('dritte@example.com');
  const d = await signUp('training-aus@example.com');
  assert.equal((await askChat(a, 'Was ist ein Regenbogen?')).cached, false);
  assert.equal((await askChat(c, 'Was ist ein Regenbogen?')).cached, true, 'normal: zweites Mal aus dem Speicher');
  // B bekommt einen eigenen Key (direkt in die Datenbank, damit kein echter Anbieter gefragt wird)
  const { createClient } = await import('@libsql/client');
  const { encryptSecret } = await import('../src/providerKeys.js');
  const ext = createClient({ url: `file:${E2E_DB}` });
  const uid = Number((await ext.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: ['direkt@example.com'] })).rows[0].id);
  await ext.execute({ sql: `INSERT INTO user_api_keys (user_id, provider, label, secret, key_hash, last4, enabled, admin_disabled, status, requests, created_at) VALUES (?, 'groq', 'Test', ?, 'h', 'abcd', 1, 0, 'ok', 0, ?)`, args: [uid, encryptSecret('gsk_e2e_key_1234567890abcd'), Date.now()] });
  ext.close();
  const listed = await b.json('/api/own-keys');
  assert.equal(listed.status, 200);
  assert.equal(listed.data.direct, true, 'Standard ist Nur API');
  assert.equal(listed.data.used, 1);
  const direct = await askChat(b, 'Was ist ein Regenbogen?');
  assert.equal(direct.cached, false, 'Nur API: nicht aus dem Speicher');
  assert.equal((await askChat(b, 'Was ist eine Galaxie?')).cached, false);
  assert.equal((await askChat(c, 'Was ist eine Galaxie?')).cached, true, 'Nur API speichert allgemeine Antworten trotzdem');
  // Live-Werkzeuge bleiben sofort
  assert.match((await askChat(b, 'Was ist 12*7?')).text, /\*\*84\*\*/);
  const off = await b.json('/api/own-keys/direct', { direct: false });
  assert.equal(off.data.direct, false);
  assert.equal((await askChat(b, 'Was ist ein Regenbogen?')).cached, true, 'API + Speicher: wieder aus dem Speicher');

  const prof = await d.json('/api/chat/profile');
  assert.equal(prof.status, 200);
  assert.equal(prof.data.trainOn, true);
  assert.equal((await d.json('/api/chat/profile', { trainOn: false })).status, 200);
  assert.equal((await d.json('/api/chat/profile')).data.trainOn, false);
  assert.equal((await askChat(d, 'Was ist ein Neutronenstern?')).cached, false);
  assert.equal((await askChat(c, 'Was ist ein Neutronenstern?')).cached, false, 'Training aus: nichts gespeichert');
});
