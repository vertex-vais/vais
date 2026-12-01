// ApeX Desktop: Kopplung nur mit DESKTOP_PAIRING=1. Code 6-stellig, 10 Minuten, Schlüssel nur gehasht,
// genau einmal abholbar, in den Einstellungen widerrufbar. Ohne Schalter gibt es die Endpunkte nicht.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const servers = [];
after(() => servers.forEach((s) => { try { s.kill('SIGKILL'); } catch { /* schon weg */ } }));

async function startServer(extra) {
  const PORT = String(10000 + Math.floor(Math.random() * 20000));
  const db = `file:${join(mkdtempSync(join(tmpdir(), 'vais-desk-')), 'd.db')}`;
  const env = { ...process.env, PORT, DATABASE_URL: db, ADMIN_EMAILS: 'admin@example.com', AUTH_RATE_LIMIT: '1000', SIGNUPS_PER_IP_DAY: '1000', CODES_PER_IP_DAY: '1000', ...extra };
  for (const k of ['OPENROUTER_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY', 'BREVO_API_KEY', 'SMTP_HOST', 'GOOGLE_CLIENT_ID']) delete env[k];
  if (!extra.DESKTOP_PAIRING) delete env.DESKTOP_PAIRING;
  let log = '';
  const proc = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url).pathname, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  servers.push(proc);
  const BASE = `http://localhost:${PORT}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return { BASE, db, log: () => log }; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server startet nicht:\n${log}`);
}

function client(BASE) {
  let cookie = '';
  const json = async (path, body, { origin = true, headers = {} } = {}) => {
    const res = await fetch(BASE + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: BASE } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set?.includes('vais_session=')) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return { json };
}
async function signUp(srv, email) {
  const c = client(srv.BASE);
  await c.json('/api/auth/start', { email });
  await c.json('/api/auth/register', { email, password: 'geheim1234' });
  await new Promise((r) => setTimeout(r, 100));
  const code = [...srv.log().matchAll(/(\d{6})\s*$/gm)].at(-1)?.[1];
  assert.equal((await c.json('/api/auth/verify', { email, code })).status, 200);
  return c;
}

test('Mit DESKTOP_PAIRING=0 gibt es keine Kopplung', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '0' });
  const app = client(srv.BASE);
  assert.equal((await app.json('/api/desktop/pair/start', { name: 'PC' }, { origin: false })).status, 404);
  const user = await signUp(srv, 'u@example.com');
  assert.equal((await user.json('/api/desktop/devices')).status, 404);
  assert.equal((await user.json('/api/desktop/pair/confirm', { code: '123456' })).status, 404);
});

test('Kopplung: Code → bestätigen → Schlüssel einmal → widerrufen', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '1' });
  const pc = client(srv.BASE);
  const user = await signUp(srv, 'admin@example.com');

  const start = await pc.json('/api/desktop/pair/start', { name: 'Leeams PC · Windows' }, { origin: false });
  assert.equal(start.status, 200);
  assert.match(start.data.code, /^\d{6}$/);
  assert.match(start.data.qrPayload, new RegExp(`apex://pair/v1/${start.data.code}`));
  assert.ok(String(start.data.qrDataUrl).startsWith('data:image/png;base64,'));
  const ttl = start.data.expiresAt - Date.now();
  assert.ok(ttl > 9 * 60 * 1000 && ttl <= 10 * 60 * 1000);

  // noch nicht bestätigt
  assert.deepEqual((await pc.json('/api/desktop/pair/poll', { pairId: start.data.pairId, pollSecret: start.data.pollSecret }, { origin: false })).data, { pending: true });
  // falsches Geheimnis
  assert.equal((await pc.json('/api/desktop/pair/poll', { pairId: start.data.pairId, pollSecret: 'falsch' }, { origin: false })).status, 404);
  // Bestätigen braucht Anmeldung und Herkunft
  assert.equal((await client(srv.BASE).json('/api/desktop/pair/confirm', { code: start.data.code })).status, 401);
  assert.equal((await user.json('/api/desktop/pair/confirm', { code: start.data.code }, { origin: false })).status, 403);
  assert.equal((await user.json('/api/desktop/pair/confirm', { code: '000000' === start.data.code ? '111111' : '000000' })).status, 400);
  const ok = await user.json('/api/desktop/pair/confirm', { code: `${start.data.code.slice(0, 3)} ${start.data.code.slice(3)}` });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.device, 'Leeams PC · Windows');
  // derselbe Code geht kein zweites Mal
  assert.equal((await user.json('/api/desktop/pair/confirm', { code: start.data.code })).status, 400);

  const got = await pc.json('/api/desktop/pair/poll', { pairId: start.data.pairId, pollSecret: start.data.pollSecret }, { origin: false });
  assert.equal(got.status, 200);
  assert.match(got.data.token, /^apxd_/);
  assert.equal(got.data.user, 'admin@example.com');
  // nur einmal abholbar
  assert.equal((await pc.json('/api/desktop/pair/poll', { pairId: start.data.pairId, pollSecret: start.data.pollSecret }, { origin: false })).status, 410);

  // Schlüssel nur als Hash gespeichert
  process.env.DATABASE_URL = srv.db;
  const db = await import('../src/db.js');
  const rows = await db.all('SELECT token_hash FROM desktop_devices');
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, got.data.token);
  assert.ok(!JSON.stringify(rows).includes(got.data.token));

  const auth = { headers: { Authorization: `Bearer ${got.data.token}` } };
  assert.equal((await pc.json('/api/desktop/whoami', undefined, auth)).data.user, 'admin@example.com');

  const list = await user.json('/api/desktop/devices');
  assert.equal(list.data.devices.length, 1);
  assert.ok(!JSON.stringify(list.data).includes('apxd_'));
  // fremde Nutzer können nicht trennen (Free: kein Zugang; Plus: Gerät nicht ihres)
  const other = await signUp(srv, 'other@example.com');
  assert.equal((await other.json('/api/desktop/devices/revoke', { id: list.data.devices[0].id })).status, 403);
  const admin = user;
  const others = (await admin.json('/api/admin/users')).data.users.find((u) => u.email === 'other@example.com');
  assert.equal((await admin.json('/api/admin/plan', { userId: others.id, plan: 'plus' })).status, 200);
  assert.equal((await other.json('/api/desktop/devices/revoke', { id: list.data.devices[0].id })).status, 404);
  assert.equal((await user.json('/api/desktop/devices/revoke', { id: list.data.devices[0].id })).status, 200);
  assert.equal((await pc.json('/api/desktop/whoami', undefined, auth)).status, 401);
  assert.deepEqual((await user.json('/api/desktop/devices')).data.devices, []);
});

test('Zustand, Vorschau, Chat, Warteschlange und Freigaben bleiben am eigenen Konto', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '1' });
  const pc = client(srv.BASE);
  const owner = await signUp(srv, 'admin@example.com');
  const start = await pc.json('/api/desktop/pair/start', { name: 'Nur-mein-PC' }, { origin: false });
  assert.equal((await owner.json('/api/desktop/pair/confirm', { code: start.data.code })).status, 200);
  const got = await pc.json('/api/desktop/pair/poll', { pairId: start.data.pairId, pollSecret: start.data.pollSecret }, { origin: false });
  assert.equal(got.status, 200);
  const deviceId = (await owner.json('/api/desktop/devices')).data.devices[0].id;

  const other = await signUp(srv, 'other@example.com');
  const users = (await owner.json('/api/admin/users')).data.users;
  const otherId = users.find((u) => u.email === 'other@example.com').id;
  assert.equal((await owner.json('/api/admin/plan', { userId: otherId, plan: 'plus' })).status, 200);

  assert.equal((await other.json('/api/desktop/devices')).data.devices.length, 0);
  assert.equal((await other.json(`/api/desktop/state?deviceId=${deviceId}`)).status, 404);
  assert.equal((await other.json(`/api/desktop/preview?deviceId=${deviceId}`)).status, 404);
  assert.equal((await other.json('/api/desktop/messages', { deviceId, text: 'Hallo vom falschen Konto' })).status, 404);
  assert.equal((await other.json('/api/desktop/queue', { deviceId, action: 'pause' })).status, 404);
  assert.equal((await other.json('/api/desktop/approvals', { deviceId, id: 1, decision: 'allow' })).status, 404);

  const auth = { headers: { Authorization: `Bearer ${got.data.token}` } };
  const me = await pc.json('/api/desktop/whoami', undefined, auth);
  assert.equal(me.status, 200);
  assert.equal(me.data.user, 'admin@example.com');
  assert.equal((await pc.json('/api/desktop/whoami', undefined, { headers: { Authorization: 'Bearer apxd_thisisnotarealtokenvalue0001' } })).status, 401);
});
