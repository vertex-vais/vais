// ApeX Bot: eigene Bots pro Konto, Desktop-App per Geräte-Schlüssel, Entkoppeln aus der App.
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
      method: headers['X-Method'] || (body === undefined ? 'GET' : 'POST'),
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


async function pairedApp(srv, user) {
  const pc = client(srv.BASE);
  const s = await pc.json('/api/desktop/pair/start', { name: 'Test-PC' }, { origin: false });
  assert.equal((await user.json('/api/desktop/pair/confirm', { code: s.data.code })).status, 200);
  const p = await pc.json('/api/desktop/pair/poll', { pairId: s.data.pairId, pollSecret: s.data.pollSecret }, { origin: false });
  assert.match(p.data.token, /^apxd_/);
  const auth = { Authorization: `Bearer ${p.data.token}` };
  const app = async (path, body, method) => pc.json(path, body, { origin: false, headers: { ...auth, ...(method ? { 'X-Method': method } : {}) } });
  return { app, token: p.data.token };
}

test('Eigene Bots: anlegen, ändern, löschen; ApeX bleibt; Desktop-App mit Geräte-Schlüssel', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '1' });
  const user = await signUp(srv, 'admin@example.com');
  const { app } = await pairedApp(srv, user);

  let r = await app('/api/desktop/bots');
  assert.equal(r.status, 200);
  assert.equal(r.data.bots[0].name, 'ApeX');
  assert.equal(r.data.bots[0].main, true);

  r = await app('/api/desktop/bots', { name: 'Recherche', title: 'Research', instructions: 'Kurz antworten', color: '#22c55e' });
  assert.equal(r.status, 200);
  const id = r.data.bot.id;
  assert.ok(id > 0);
  // im Browser (Cookie) sieht man denselben Bot → synchron
  r = await user.json('/api/desktop/bots');
  assert.deepEqual(r.data.bots.map((b) => b.name), ['ApeX', 'Recherche']);

  r = await user.json(`/api/desktop/bots/${id}`, { title: 'Recherche-Profi', color: 'rot' }, { headers: { 'X-Method': 'PATCH' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.bot.title, 'Recherche-Profi');
  assert.equal(r.data.bot.color, '#22c55e');

  // ApeX ist nicht löschbar
  assert.equal((await app('/api/desktop/bots/0', undefined, 'DELETE')).status, 400);
  assert.equal((await app(`/api/desktop/bots/${id}`, undefined, 'DELETE')).status, 200);
  r = await app('/api/desktop/bots');
  assert.equal(r.data.bots.length, 1);

  // Fremder Schlüssel → 401
  const bad = client(srv.BASE);
  assert.equal((await bad.json('/api/desktop/bots', undefined, { origin: false, headers: { Authorization: 'Bearer apxd_' + 'x'.repeat(40) } })).status, 401);
  // Ohne Origin und ohne Schlüssel → CSRF-Schutz
  assert.equal((await bad.json('/api/desktop/bots', { name: 'x' }, { origin: false })).status, 403);
});

test('Chat pro Bot: eigener Verlauf; App kann sich selbst entkoppeln (Schlüssel serverseitig ungültig)', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '1' });
  const user = await signUp(srv, 'admin@example.com');
  const { app } = await pairedApp(srv, user);
  const bot = (await app('/api/desktop/bots', { name: 'Helfer' })).data.bot;

  // Gerät offline → klare Meldung statt Hängen
  const off = await app('/api/desktop/messages', { text: 'Hallo', botId: bot.id });
  assert.equal(off.status, 409);

  let st = await app(`/api/desktop/state?botId=${bot.id}`);
  assert.equal(st.status, 200);
  // Neuer Bot beginnt mit seiner Frage-Karte („Womit fangen wir an?“), sonst nichts
  assert.deepEqual(st.data.messages.map((m) => m.kind), ['question']);
  assert.deepEqual(st.data.working, []);
  assert.equal(st.data.botId, bot.id);

  assert.equal((await app('/api/desktop/self/unpair', {})).status, 200);
  assert.equal((await app('/api/desktop/bots')).status, 401);
  const list = await user.json('/api/desktop/devices');
  assert.equal(list.data.devices.length, 0);
});
