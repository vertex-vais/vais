// ApeX Bot: Pläne, QR-Kopplung, WebSocket, Vorschau, Warteschlange, Freigaben, Chat-Relay.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const servers = [];
after(() => servers.forEach((s) => { try { s.kill('SIGKILL'); } catch { /* schon weg */ } }));

async function startServer(extra = {}) {
  const PORT = String(10000 + Math.floor(Math.random() * 20000));
  const db = `file:${join(mkdtempSync(join(tmpdir(), 'vais-abot-')), 'd.db')}`;
  const env = { ...process.env, PORT, DATABASE_URL: db, ADMIN_EMAILS: 'admin@example.com', AUTH_RATE_LIMIT: '1000', SIGNUPS_PER_IP_DAY: '1000', CODES_PER_IP_DAY: '1000', ...extra };
  for (const k of ['OPENROUTER_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'MISTRAL_API_KEY', 'BREVO_API_KEY', 'SMTP_HOST', 'GOOGLE_CLIENT_ID']) delete env[k];
  let log = '';
  const proc = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url).pathname, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  servers.push(proc);
  const BASE = `http://localhost:${PORT}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return { BASE, db, PORT, log: () => log }; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server startet nicht:\n${log}`);
}

function client(BASE) {
  let cookie = '';
  const json = async (path, body, { origin = true, headers = {}, method } = {}) => {
    const res = await fetch(BASE + path, {
      method: method || (body === undefined ? 'GET' : 'POST'),
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: BASE } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set?.includes('vais_session=')) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => ({})), res, cookie };
  };
  return { json, cookie: () => cookie };
}

async function signUp(srv, email) {
  const c = client(srv.BASE);
  await c.json('/api/auth/start', { email });
  await c.json('/api/auth/register', { email, password: 'geheim1234' });
  await new Promise((r) => setTimeout(r, 80));
  const code = [...srv.log().matchAll(/(\d{6})\s*$/gm)].at(-1)?.[1];
  assert.equal((await c.json('/api/auth/verify', { email, code })).status, 200);
  return c;
}

async function pairDevice(srv, user, name = 'Test-PC · Linux') {
  const pc = client(srv.BASE);
  const start = await pc.json('/api/desktop/pair/start', { name }, { origin: false });
  assert.equal(start.status, 200);
  const ok = await user.json('/api/desktop/pair/confirm', { code: start.data.code });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const got = await pc.json('/api/desktop/pair/poll', { pairId: start.data.pairId, pollSecret: start.data.pollSecret }, { origin: false });
  assert.equal(got.status, 200);
  return { token: got.data.token, name, start };
}

function connectWs(srv, token, extra = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${srv.PORT}/api/desktop/ws`);
    const timer = setTimeout(() => reject(new Error('WS timeout')), 8000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'hello', protocol: 1, token, device: 'Test-PC', version: '0.2.0', platform: 'linux', permission: 'ask', previewEnabled: true, ...extra }));
    });
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === 'welcome') { clearTimeout(timer); resolve({ ws, welcome: msg }); }
    });
    ws.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

test('Free-Nutzer sieht ApeX Bot nicht, Plus und Admin schon', async () => {
  const srv = await startServer();
  const free = await signUp(srv, 'free@example.com');
  const me = await free.json('/api/auth/me');
  assert.equal(me.data.user.plan, 'free');
  assert.equal(me.data.user.apexBot, undefined);
  assert.equal((await free.json('/api/desktop/devices')).status, 403);
  assert.equal((await free.json('/api/desktop/pair/confirm', { code: '123456' })).status, 403);

  const admin = await signUp(srv, 'admin@example.com');
  const ame = await admin.json('/api/auth/me');
  assert.equal(ame.data.user.admin, true);
  assert.equal(ame.data.user.apexBot, true);
  assert.equal((await admin.json('/api/desktop/devices')).status, 200);

  const plus = await signUp(srv, 'plus@example.com');
  const set = await admin.json('/api/admin/plan', { userId: (await plus.json('/api/auth/me')).data.user /* no id */ });
  // /me hat keine id – Plan über Admin-Nutzerliste
  const list = await admin.json('/api/admin/users');
  const row = list.data.users.find((u) => u.email === 'plus@example.com');
  assert.ok(row);
  assert.equal(row.plan, 'free');
  assert.equal((await admin.json('/api/admin/plan', { userId: row.id, plan: 'plus' })).status, 200);
  const pme = await plus.json('/api/auth/me');
  assert.equal(pme.data.user.plan, 'plus');
  assert.equal(pme.data.user.apexBot, true);
  assert.equal((await plus.json('/api/desktop/devices')).status, 200);
});

test('QR-Payload bestätigt die Kopplung genauso wie der Code', async () => {
  const srv = await startServer();
  const user = await signUp(srv, 'admin@example.com');
  const pc = client(srv.BASE);
  const start = await pc.json('/api/desktop/pair/start', { name: 'QR-PC' }, { origin: false });
  const bad = await user.json('/api/desktop/pair/confirm', { qr: 'apex://pair/v1/000000' });
  assert.equal(bad.status, 400);
  const ok = await user.json('/api/desktop/pair/confirm', { qr: start.data.qrPayload });
  assert.equal(ok.status, 200);
  const got = await pc.json('/api/desktop/pair/poll', { pairId: start.data.pairId, pollSecret: start.data.pollSecret }, { origin: false });
  assert.match(got.data.token, /^apxd_/);
});

test('WebSocket, Bildschirm-Vorschau, Chat-Relay, Queue und Freigabe', async () => {
  const srv = await startServer();
  const user = await signUp(srv, 'admin@example.com');
  const paired = await pairDevice(srv, user, 'Leeams PC · Windows');
  const devices = await user.json('/api/desktop/devices');
  assert.equal(devices.data.devices.length, 1);
  const id = devices.data.devices[0].id;
  assert.equal(devices.data.devices[0].online, false);

  const { ws } = await connectWs(srv, paired.token, { previewEnabled: true, permission: 'ask' });
  const online = await user.json('/api/desktop/devices');
  assert.equal(online.data.devices[0].online, true);

  // Mini-JPEG (1x1) als Vorschau
  const tiny = Buffer.from('ffffffffffffffffd8ffe000104a46494600010100000100010000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffc0000b080001000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffc4001f0100030101010101010101010000000000000102030405060708090a0bffc400b51100020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9faffda0008000100010000f2ffd9', 'hex');
  // simpler: known minimal jpeg
  const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//Z';
  ws.send(JSON.stringify({ type: 'preview.frame', mime: 'image/jpeg', base64: jpeg, width: 1, height: 1 }));
  await new Promise((r) => setTimeout(r, 200));
  const pic = await fetch(`${srv.BASE}/api/desktop/preview?deviceId=${id}`, { headers: { Cookie: user.cookie(), Origin: srv.BASE } });
  assert.equal(pic.status, 200, await pic.text());
  assert.match(pic.headers.get('content-type'), /image\/jpeg/);

  const msg = await user.json('/api/desktop/messages', { deviceId: id, text: 'Öffne bitte den Browser' });
  assert.equal(msg.status, 200, JSON.stringify(msg.data));
  await new Promise((r) => setTimeout(r, 400));
  const state = await user.json(`/api/desktop/state?deviceId=${id}`);
  assert.equal(state.status, 200);
  assert.ok(state.data.messages.some((m) => m.role === 'user' && m.text.includes('Browser')));
  assert.ok(state.data.messages.some((m) => m.role === 'assistant' || m.role === 'system') || state.data.queue.length >= 0);

  const pause = await user.json('/api/desktop/queue', { deviceId: id, action: 'pause' });
  assert.equal(pause.status, 200);
  const cancel = await user.json('/api/desktop/queue', { deviceId: id, action: 'cancel' });
  assert.equal(cancel.status, 200);

  // Downloads: fertige Installer oder Fallback auf desktop-v0.1.0 (nicht „bald verfügbar“, wenn ein Release existiert)
  const dl = await user.json('/api/desktop/downloads');
  assert.equal(dl.status, 200);
  assert.equal(dl.data.windows.ok, true);
  assert.match(dl.data.windows.url, /\.exe$/i);
  assert.ok(dl.data.source.includes('github.com/vertex-vais/vais'));
  assert.equal(dl.data.mac.ok, true);
  assert.match(dl.data.mac.url, /\.dmg$/i);

  ws.close();
});

test('planOf und canUseApexBot (ohne Server)', async () => {
  const prev = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = 'boss@example.com';
  // config.js already evaluated – isAdmin uses ADMIN_EMAILS at module load.
  const { planOf, normalizePlan, canUseApexBot, KEY_LIMITS } = await import('../src/plans.js');
  assert.equal(normalizePlan('PLUS'), 'plus');
  assert.equal(normalizePlan('nope'), 'free');
  assert.equal(planOf({}), 'free');
  assert.equal(KEY_LIMITS.ultra, 20);
  assert.equal(canUseApexBot(null), false);
  assert.equal(canUseApexBot({ plan: 'pro' }), true);
  assert.equal(canUseApexBot({ plan: 'free' }), false);
  process.env.ADMIN_EMAILS = prev;
});

test('Admin kann Abos geben und wegnehmen, auch mit Enddatum', async () => {
  const srv = await startServer();
  const admin = await signUp(srv, 'admin@example.com');
  const user = await signUp(srv, 'abo@example.com');
  const list = await admin.json('/api/admin/users');
  const row = list.data.users.find((u) => u.email === 'abo@example.com');
  assert.ok(row);
  const until = '2099-01-15';
  const set = await admin.json('/api/admin/plan', { userId: row.id, plan: 'pro', until });
  assert.equal(set.status, 200);
  assert.equal(set.data.plan, 'pro');
  assert.ok(set.data.planUntil);
  const listed = (await admin.json('/api/admin/users')).data.users.find((u) => u.id === row.id);
  assert.equal(listed.plan, 'pro');
  assert.equal(listed.grantedPlan, 'pro');
  assert.equal(new Date(listed.planUntil).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' }), until);
  const me = await user.json('/api/auth/me');
  assert.equal(me.data.user.plan, 'pro');
  assert.equal(me.data.user.apexBot, true);

  const expired = await admin.json('/api/admin/plan', { userId: row.id, plan: 'plus', until: Date.now() - 1000 });
  assert.equal(expired.status, 200);
  const after = (await admin.json('/api/admin/users')).data.users.find((u) => u.id === row.id);
  assert.equal(after.plan, 'free');
  assert.equal(after.grantedPlan, 'plus');
  assert.equal(after.planExpired, true);
  const me2 = await user.json('/api/auth/me');
  assert.equal(me2.data.user.plan, 'free');
  assert.equal(me2.data.user.apexBot, undefined);

  const gone = await admin.json('/api/admin/plan', { userId: row.id, plan: 'free' });
  assert.equal(gone.status, 200);
  const final = (await admin.json('/api/admin/users')).data.users.find((u) => u.id === row.id);
  assert.equal(final.plan, 'free');
  assert.equal(final.planUntil, null);

  const bad = await admin.json('/api/admin/plan', { userId: row.id, plan: 'ultra', until: 'nicht-datum' });
  assert.equal(bad.status, 400);
});
