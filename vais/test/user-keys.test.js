// Eigene API-Keys der Nutzer: Verschlüsselung, Test vor dem Speichern, SSRF-Schutz, eigene Keys zuerst,
// keine Credits über eigene Keys, Admin-Einsicht nur mit Protokoll, Admin kann deaktivieren.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'apex-uk-'));
process.env.DATABASE_URL = `file:${join(dir, 'uk.db')}`;
process.env.KEY_ENCRYPTION_SECRET = 'unit-test-secret-apex-user-keys';
process.env.GROQ_API_KEY = 'gsk_platform_key_1234567890pppp';
for (const k of ['OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY']) delete process.env[k];

const uk = await import('../src/userKeys.js');
const db = await import('../src/db.js');
const models = await import('../src/models.js');

const PUBLIC = async () => [{ address: '104.18.2.3', family: 4 }];
const PRIVATE = async () => [{ address: '10.0.0.5', family: 4 }];
const okFetch = async () => new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } });
const USER = 7;
const OWN = 'gsk_own_user_key_1234567890uuuu';

await db.run("INSERT INTO users (id, email, password_hash, verified, created_at) VALUES (?, 'nutzer@example.com', 'x', 1, ?)", USER, Date.now());

test('SSRF: nur öffentliche https-Ziele, auch nicht über DNS', async () => {
  for (const bad of ['http://api.example.com/v1', 'https://localhost/v1', 'https://127.0.0.1/v1', 'https://10.1.2.3/v1', 'https://[::1]/v1',
    'https://[fd00::1]/v1', 'https://169.254.169.254/latest', 'https://user:pw@api.example.com/v1', 'https://api.example.com:8443/v1',
    'https://metadata.google.internal/v1', 'https://printer.local/v1', 'https://[::ffff:127.0.0.1]/v1', 'https://100.64.0.1/v1', 'nonsense']) {
    await assert.rejects(uk.safeEndpoint(bad, PUBLIC), (err) => err.status === 400, bad);
  }
  await assert.rejects(uk.safeEndpoint('https://evil.example.com/v1', PRIVATE), /nicht erlaubt|not allowed/);
  assert.equal(await uk.safeEndpoint('https://api.example.com/v1/', PUBLIC), 'https://api.example.com/v1');
  assert.equal(uk.isPrivateAddress('8.8.8.8'), false);
  assert.equal(uk.isPrivateAddress('2606:4700::1111'), false);
  assert.equal(uk.isPrivateAddress('fe80::1'), true);
});

test('Speichern: erst testen, abgelehnte Keys nicht speichern, nur verschlüsselt, maskiert', async () => {
  await assert.rejects(uk.addOwnKey(USER, { provider: 'groq', key: 'gsk_bad_key_1234567890bbbb' }, { fetchImpl: async () => new Response('no', { status: 401 }) }), /funktioniert nicht.*401/);
  await assert.rejects(uk.addOwnKey(USER, { provider: 'nvidia', key: OWN }, { fetchImpl: okFetch }), /Anbieter/);
  await assert.rejects(uk.addOwnKey(USER, { provider: 'groq', key: 'kurz' }, { fetchImpl: okFetch }), /Schlüssel/);
  let seen;
  const out = await uk.addOwnKey(USER, { provider: 'groq', key: OWN, label: 'Mein Groq' }, { fetchImpl: async (url, opts) => { seen = { url, auth: opts.headers.Authorization }; return okFetch(); } });
  assert.equal(seen.url, 'https://api.groq.com/openai/v1/models');
  assert.equal(seen.auth, `Bearer ${OWN}`);
  assert.equal(out.key.masked, '••••uuuu');
  await assert.rejects(uk.addOwnKey(USER, { provider: 'groq', key: OWN }, { fetchImpl: okFetch }), /schon/);
  const row = await db.get('SELECT secret FROM user_api_keys WHERE id = ?', out.key.id);
  assert.ok(!row.secret.includes('gsk_own'));
  const list = await uk.listOwnKeys(USER);
  assert.ok(!JSON.stringify(list).includes(OWN));
  assert.equal(list.keys.length, 1);
  assert.equal(list.keys[0].label, 'Mein Groq');
  // Eigener Endpunkt: privates Ziel wird nie angefragt
  let called = false;
  await assert.rejects(uk.addOwnKey(USER, { provider: 'custom', key: 'sk-custom-1234567890cccc', baseUrl: 'https://intern.example.com/v1', model: 'm' }, { fetchImpl: async () => { called = true; return okFetch(); }, resolve: PRIVATE }), /nicht erlaubt/);
  assert.equal(called, false);
  const c = await uk.addOwnKey(USER, { provider: 'custom', key: 'sk-custom-1234567890cccc', baseUrl: 'https://llm.example.com/v1', model: 'my-model' }, {
    fetchImpl: async (url, opts) => { assert.equal(opts.redirect, 'error'); return okFetch(); }, resolve: PUBLIC,
  });
  assert.equal(c.key.baseUrl, 'https://llm.example.com/v1');
  await uk.removeOwnKey(USER, c.key.id);
});

function fakeFetch(answers) {
  const seen = [];
  const fn = async (url, opts = {}) => {
    const auth = String(opts.headers?.Authorization ?? '');
    seen.push(auth);
    const status = answers[auth] ?? 200;
    if (status !== 200) return new Response(JSON.stringify({ error: { message: 'Rate limit reached for requests per minute' } }), { status, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fn, seen };
}

test('Eigener Key zuerst, bei 429 ApeX-Key als Ersatz; ownOnly ohne Ersatz', async () => {
  uk.resetOwnKeyState();
  const orig = globalThis.fetch;
  try {
    // 1) eigener Key klappt → nur eigener Key, usedOwn
    let f = fakeFetch({});
    globalThis.fetch = f.fn;
    let ctx = await uk.contextFor(USER);
    await uk.userKeyStore.run(ctx, () => models.complete({ model: 'groq:openai/gpt-oss-20b', messages: [{ role: 'user', content: 'x' }] }));
    assert.deepEqual(f.seen, [`Bearer ${OWN}`]);
    assert.equal(ctx.usedOwn, true);
    assert.equal(ctx.usedPlatform, false);

    // 2) eigener Key voll → ApeX-Key springt ein
    uk.resetOwnKeyState();
    f = fakeFetch({ [`Bearer ${OWN}`]: 429 });
    globalThis.fetch = f.fn;
    ctx = await uk.contextFor(USER);
    await uk.userKeyStore.run(ctx, () => models.complete({ model: 'groq:openai/gpt-oss-20b', messages: [{ role: 'user', content: 'x' }] }));
    assert.deepEqual(f.seen, [`Bearer ${OWN}`, `Bearer ${process.env.GROQ_API_KEY}`]);
    assert.equal(ctx.usedPlatform, true);
    const row = await db.get('SELECT status, last_error, requests FROM user_api_keys WHERE user_id = ? AND provider = ?', USER, 'groq');
    assert.equal(row.status, 'full');
    assert.match(row.last_error, /429/);
    assert.ok(Number(row.requests) >= 2);

    // 3) ownOnly (Credits leer): kein ApeX-Key
    uk.resetOwnKeyState();
    f = fakeFetch({ [`Bearer ${OWN}`]: 429 });
    globalThis.fetch = f.fn;
    ctx = await uk.contextFor(USER);
    ctx.ownOnly = true;
    await assert.rejects(uk.userKeyStore.run(ctx, () => models.complete({ model: 'groq:openai/gpt-oss-120b', messages: [{ role: 'user', content: 'x' }] })));
    assert.ok(!f.seen.includes(`Bearer ${process.env.GROQ_API_KEY}`));

    // 4) ohne Kontext (andere Nutzer) nie der fremde Key
    uk.resetOwnKeyState();
    f = fakeFetch({});
    globalThis.fetch = f.fn;
    await models.complete({ model: 'groq:openai/gpt-oss-20b', messages: [{ role: 'user', content: 'x' }] });
    assert.deepEqual(f.seen, [`Bearer ${process.env.GROQ_API_KEY}`]);
  } finally { globalThis.fetch = orig; uk.resetOwnKeyState(); }
});

test('Admin: Liste maskiert, Einsicht nur protokolliert, Deaktivieren ohne Einsicht', async () => {
  const list = await uk.listAllUserKeys();
  assert.ok(!JSON.stringify(list).includes(OWN));
  const k = list.keys.find((x) => x.provider === 'groq');
  assert.equal(k.user, 'nutzer@example.com');
  assert.equal(list.reveals.length, 0);
  const out = await uk.revealUserKey(k.id, { id: 1, email: 'admin@example.com' });
  assert.equal(out.key, OWN);
  const after = await uk.listAllUserKeys();
  assert.equal(after.reveals.length, 1);
  assert.equal(after.reveals[0].admin, 'admin@example.com');
  assert.equal(after.reveals[0].masked, '••••uuuu');
  assert.ok(!JSON.stringify(after.reveals).includes(OWN));

  await uk.adminSetUserKeyDisabled(k.id, true);
  assert.equal((await uk.contextFor(USER)).keys.length, 0);
  await assert.rejects(uk.setOwnKeyEnabled(USER, k.id, true), /Admin/);
  await uk.adminSetUserKeyDisabled(k.id, false);
  assert.equal((await uk.contextFor(USER)).keys.length, 1);

  // Fremde Nutzer kommen nicht an den Key
  await assert.rejects(uk.removeOwnKey(USER + 1, k.id), /nicht gefunden/);
  await uk.removeOwnKey(USER, k.id);
  assert.equal((await db.get('SELECT COUNT(*) n FROM user_api_keys WHERE id = ?', k.id)).n, 0);
  assert.equal((await uk.contextFor(USER)).keys.length, 0);
});

test('OpenAI-Key: Test gegen api.openai.com, Standard-Modell in der Liste, zählt zum Limit', async () => {
  const KEY = 'sk-proj-user-openai-key-1234567890oaia';
  let seen;
  const out = await uk.addOwnKey(USER, { provider: 'openai', key: KEY, label: 'Mein OpenAI', useFor: 'bot' }, {
    fetchImpl: async (url, opts) => { seen = { url, auth: opts.headers.Authorization }; return okFetch(); },
    limit: 5,
  });
  assert.equal(seen.url, 'https://api.openai.com/v1/models');
  assert.equal(seen.auth, `Bearer ${KEY}`);
  assert.equal(out.key.provider, 'openai');
  assert.equal(out.key.useFor, 'bot');
  assert.ok(!JSON.stringify(out).includes(KEY));
  // „Nur Bot“-Schlüssel: gilt für ApeX Bot, nicht für den Web-Chat
  const chat = await uk.runWithUserKeys(USER, () => models.listModels());
  assert.ok(!chat.some((m) => m.id === 'openai:gpt-4o-mini' && m.own), 'Bot-Schlüssel nicht im Web-Chat');
  const listed = await uk.runWithUserKeys(USER, () => models.listModels(), { scope: 'bot' });
  assert.ok(listed.some((m) => m.id === 'openai:gpt-4o-mini' && m.own), 'gpt-4o-mini als eigenes Modell');
  const ranked = models.rankModels('agent', listed);
  assert.equal(ranked[0].id, 'openai:gpt-4o-mini');
  await uk.removeOwnKey(USER, out.key.id);
});

