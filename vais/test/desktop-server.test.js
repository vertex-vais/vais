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


test('Server-Seiten: Einstellungen, Rollen, Protokoll, Website (abgeschottet), Export/Import ohne Geheimnisse', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '1' });
  const user = await signUp(srv, 'admin@example.com');
  const { app } = await pairedApp(srv, user);
  let r = await app('/api/desktop/server-prefs');
  assert.equal(r.status, 200);
  assert.equal(r.data.prefs.replyStyle, 'natural');
  assert.equal(r.data.prefs.remoteWho, 'me');
  assert.equal(r.data.prefs.remoteAsk, true);
  r = await app('/api/desktop/server-prefs', { replyStyle: 'classic', memPerBot: 64, remoteWho: 'hacker', defaultAccess: 'ask' }, 'PATCH');
  assert.equal(r.data.prefs.replyStyle, 'classic');
  assert.equal(r.data.prefs.memPerBot, 64);
  assert.equal(r.data.prefs.remoteWho, 'me');
  // neue Bots übernehmen den Standard-Zugriff
  const bot = (await app('/api/desktop/bots', { name: 'Helfer', instructions: 'Sei nett' })).data.bot;
  r = await app(`/api/desktop/bots/${bot.id}/prefs`);
  assert.equal(r.data.prefs.access, 'ask');
  // Rollen
  assert.equal((await app('/api/desktop/roles', { name: 'Team', perms: ['chat', 'root'] })).status, 200);
  r = await app('/api/desktop/roles');
  assert.deepEqual(r.data.roles[0].perms, ['chat']);
  // Protokoll
  r = await app('/api/desktop/audit?kind=settings');
  assert.ok(r.data.entries.some((e) => e.text.startsWith('settings:replyStyle')));
  // Website: veröffentlichen, abgeschottet ausliefern
  r = await app('/api/desktop/sites');
  assert.equal(r.data.sites.length, 0);
  // Nutzung
  r = await app('/api/desktop/usage/stats?days=30');
  assert.equal(r.status, 200);
  assert.equal(r.data.totals.input, 0);
  // Speicher
  r = await app('/api/desktop/storage/details');
  assert.equal(r.status, 200);
  // Export → ZIP ohne Schlüssel; Import mit Vorschau
  const token = (await pairedApp(srv, user)).token;
  const res = await fetch(`${srv.BASE}/api/desktop/export`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const zip = Buffer.from(await res.arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(!/apxd_|password|token_hash/i.test(zip.toString('utf8')));
  r = await app('/api/desktop/import', { zip: zip.toString('base64') });
  assert.deepEqual(r.data.preview.bots, ['Helfer']);
  assert.equal((await app('/api/desktop/bots')).data.bots.length, 2);
  r = await app('/api/desktop/import', { zip: zip.toString('base64'), apply: true });
  assert.equal(r.status, 200);
  assert.equal((await app('/api/desktop/bots')).data.bots.length, 3);
  assert.equal((await app('/api/desktop/import', { zip: 'bm9wZQ==' })).status, 400);
  // unbekannte Website → 404
  assert.equal((await fetch(`${srv.BASE}/s/nichtda`)).status, 404);
});
