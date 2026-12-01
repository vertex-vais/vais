// Eigene API-Keys über den echten Server: Anmeldung nötig, SSRF-Schutz, Admin-Bereich „User APIs“
// (nur Admins, Einsicht nur per POST und protokolliert), Datenschutz-Text ausgeliefert.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = String(5000 + Math.floor(Math.random() * 800));
const BASE = `http://localhost:${PORT}`;
const DB = `file:${join(mkdtempSync(join(tmpdir(), 'vais-ukapi-')), 'api.db')}`;
const SECRET = 'api-test-secret-user-keys-123456';
let server;
let log = '';

before(async () => {
  const env = { ...process.env, PORT, DATABASE_URL: DB, KEY_ENCRYPTION_SECRET: SECRET, ADMIN_EMAILS: 'admin@example.com', AUTH_RATE_LIMIT: '1000', SIGNUPS_PER_IP_DAY: '1000', CODES_PER_IP_DAY: '1000' };
  for (const k of ['OPENROUTER_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY', 'BREVO_API_KEY', 'SMTP_HOST', 'GOOGLE_CLIENT_ID']) delete env[k];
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
  const call = async (path, body, { origin = true } = {}) => {
    const res = await fetch(BASE + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: BASE } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    const set = res.headers.get('set-cookie');
    if (set?.includes('vais_session=')) cookie = set.split(';')[0];
    return res;
  };
  return { call, json: async (path, body, opts) => { const r = await call(path, body, opts); return { status: r.status, headers: r.headers, data: await r.json().catch(() => ({})) }; } };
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

test('Eigene API-Keys: nur angemeldet, SSRF blockt, Admin-Einsicht protokolliert', async () => {
  assert.equal((await client().json('/api/own-keys')).status, 401);

  const user = await signUp('user@example.com');
  const mine = await user.json('/api/own-keys');
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.data.keys, []);
  assert.deepEqual(mine.data.providers.map((p) => p.id), ['groq', 'openai', 'openrouter', 'gemini', 'mistral', 'cerebras', 'custom', 'cursor']);
  assert.equal(mine.headers.get('cache-control'), 'no-store');

  for (const baseUrl of ['https://localhost/v1', 'http://example.com/v1', 'https://127.0.0.1/v1', 'https://169.254.169.254/v1']) {
    const r = await user.json('/api/own-keys', { provider: 'custom', key: 'sk-test-1234567890abcd', baseUrl, model: 'm' });
    assert.equal(r.status, 400, baseUrl);
  }
  // Ohne Herkunft (CSRF) abgelehnt
  assert.equal((await user.json('/api/own-keys', { provider: 'groq', key: 'gsk_x_1234567890abcdabcd' }, { origin: false })).status, 403);

  // Normale Nutzer sehen den Admin-Bereich nicht
  assert.equal((await user.json('/api/admin/user-keys')).status, 404);
  assert.equal((await user.json('/api/admin/user-keys/reveal', { id: 1 })).status, 404);

  // Ein gespeicherter Key (wie nach erfolgreichem Test) – direkt in die Datenbank, verschlüsselt
  process.env.DATABASE_URL = DB;
  process.env.KEY_ENCRYPTION_SECRET = SECRET;
  const { encryptSecret } = await import('../src/providerKeys.js');
  const db = await import('../src/db.js');
  const uid = (await db.get("SELECT id FROM users WHERE email = 'user@example.com'")).id;
  const KEY = 'gsk_user_real_key_1234567890wxyz';
  await db.run(`INSERT INTO user_api_keys (user_id, provider, label, secret, key_hash, last4, enabled, admin_disabled, status, requests, created_at)
    VALUES (?, 'groq', 'Mein Groq', ?, 'h', 'wxyz', 1, 0, 'ok', 3, ?)`, uid, encryptSecret(KEY), Date.now());

  const listed = await user.json('/api/own-keys');
  assert.equal(listed.data.keys.length, 1);
  assert.equal(listed.data.keys[0].masked, '••••wxyz');
  assert.ok(!JSON.stringify(listed.data).includes(KEY));

  const admin = await signUp('admin@example.com');
  const all = await admin.json('/api/admin/user-keys');
  assert.equal(all.status, 200);
  assert.ok(!JSON.stringify(all.data).includes(KEY));
  const row = all.data.keys[0];
  assert.equal(row.user, 'user@example.com');
  assert.equal(row.masked, '••••wxyz');
  assert.equal(row.requests, 3);
  assert.equal(all.data.reveals.length, 0);

  const shown = await admin.json('/api/admin/user-keys/reveal', { id: row.id });
  assert.equal(shown.status, 200);
  assert.equal(shown.data.key, KEY);
  assert.equal(shown.headers.get('cache-control'), 'no-store');
  const logged = await admin.json('/api/admin/user-keys');
  assert.equal(logged.data.reveals.length, 1);
  assert.equal(logged.data.reveals[0].admin, 'admin@example.com');

  // Deaktivieren ohne Einsicht → Nutzer kann nicht wieder einschalten
  const off = await admin.json('/api/admin/user-keys/disable', { id: row.id, disabled: true });
  assert.equal(off.status, 200);
  assert.equal(off.data.keys[0].adminDisabled, true);
  assert.equal(off.data.reveals.length, 1);
  assert.equal((await user.json('/api/own-keys/toggle', { id: row.id, enabled: true })).status, 403);

  // Löschen ist endgültig, fremde IDs gehen nicht
  const other = await signUp('other@example.com');
  assert.equal((await other.json('/api/own-keys/remove', { id: row.id })).status, 404);
  const gone = await user.json('/api/own-keys/remove', { id: row.id });
  assert.equal(gone.status, 200);
  assert.deepEqual(gone.data.keys, []);
});

test('Datenschutz und Oberflächen enthalten die neuen Bereiche', async () => {
  const ds = await (await fetch(`${BASE}/datenschutz`)).text();
  assert.match(ds, /id="eigene-api-keys"/);
  assert.match(ds, /verschlüsselt/);
  assert.match(ds, /jede Einsicht wird protokolliert/);
  assert.match(ds, /endgültig/);
  const appJs = await (await fetch(`${BASE}/app.js`)).text();
  assert.match(appJs, /\/api\/own-keys/);
});
