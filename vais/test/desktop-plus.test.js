// ApeX Bot 0.4: Anmelden in der App, Start-Frage, Modelle, Routinen, Server hinzufügen.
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

import { nextRun, startOptions, berlinToMs, cleanTime } from '../src/desktopPlus.js';

test('Routinen-Zeitplan: täglich, wöchentlich, einmal (deutsche Zeit)', () => {
  const now = berlinToMs(2026, 12, 7, 8, 0); // Montag 08:00
  const daily = nextRun({ repeat: 'daily', time: '7:00' }, now);
  assert.equal(daily, berlinToMs(2026, 12, 8, 7, 0));
  assert.equal(nextRun({ repeat: 'daily', time: '09:30' }, now), berlinToMs(2026, 12, 7, 9, 30));
  assert.equal(nextRun({ repeat: 'weekly', weekday: 5, time: '18:00' }, now), berlinToMs(2026, 12, 11, 18, 0));
  assert.equal(nextRun({ repeat: 'once', date: '2026-12-24', time: '10:00' }, now), berlinToMs(2026, 12, 24, 10, 0));
  assert.equal(nextRun({ repeat: 'once', date: '2026-12-01', time: '10:00' }, now), null);
  assert.equal(cleanTime('25:00'), null);
  assert.equal(new Date(berlinToMs(2026, 7, 1, 7, 0)).getUTCHours(), 5, 'Sommerzeit');
});

test('Start-Frage: A/B/C aus Name und Aufgabe, eine wiederkehrend, D frei', () => {
  const q = startOptions('Postfach-Helfer', 'Mails sortieren');
  assert.match(q.intro, /Womit fangen wir an\?$/);
  assert.deepEqual(q.options.map((o) => o.key), ['A', 'B', 'C', 'D']);
  assert.ok(q.options.some((o) => o.recurring));
  assert.ok(q.options.at(-1).free);
  assert.match(q.options[0].title, /Posteingang/);
});

test('App-Anmeldung, Start-Frage, Modelle, Routinen, Server-Befehl (einmalig)', async () => {
  const srv = await startServer();
  const admin = await signUp(srv, 'admin@example.com');
  const pc = client(srv.BASE);
  assert.equal((await pc.json('/api/desktop/login', { email: 'admin@example.com', password: 'falsch123' }, { origin: false })).status, 401);
  const login = await pc.json('/api/desktop/login', { email: 'admin@example.com', password: 'geheim1234', name: 'Mein PC' }, { origin: false });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  assert.match(login.data.token, /^apxd_/);
  const H = { Authorization: `Bearer ${login.data.token}` };
  const dev = await pc.json('/api/desktop/devices', undefined, { origin: false, headers: H });
  assert.equal(dev.data.devices.length, 1);

  const code = await pc.json('/api/desktop/login/code/start', { email: 'admin@example.com' }, { origin: false });
  assert.equal(code.status, 200);

  const models = await pc.json('/api/desktop/models', undefined, { origin: false, headers: H });
  assert.equal(models.data.models[0].id, 'apex');
  assert.ok(!JSON.stringify(models.data).match(/gpt|gemini|llama|groq/i));

  const bot = await pc.json('/api/desktop/bots', { name: 'Reiseplaner', description: 'Plant Reisen', color: '#22c55e', face: 3, model: 'own:999' }, { origin: false, headers: H });
  assert.equal(bot.status, 200);
  assert.equal(bot.data.bot.face, 3);
  assert.equal(bot.data.bot.model, 'apex', 'fremde Verbindung wird nicht übernommen');
  const st = await pc.json(`/api/desktop/state?botId=${bot.data.bot.id}`, undefined, { origin: false, headers: H });
  const q = st.data.messages.find((m) => m.kind === 'question');
  assert.ok(q, 'erste Nachricht ist eine Frage-Karte');
  assert.match(q.text, /Womit fangen wir an/);

  const r = await pc.json('/api/desktop/routines', { name: 'Morgen-Update', prompt: 'Fass meinen Tag zusammen', repeat: 'daily', time: '7:00', botId: bot.data.bot.id }, { origin: false, headers: H });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.routine.card.pills, ['Täglich', 'an', 'Jeden Tag', 'um', '07:00']);
  assert.ok(r.data.routine.nextRun > Date.now());
  const off = await pc.json(`/api/desktop/routines/${r.data.routine.id}`, { enabled: false }, { origin: false, headers: H, method: 'PATCH' });
  assert.equal(off.data.routine.enabled, false);
  const usage = await pc.json('/api/desktop/usage', undefined, { origin: false, headers: H });
  assert.equal(usage.status, 200);

  const claim = await admin.json('/api/desktop/claim/new', {});
  assert.equal(claim.status, 200);
  assert.match(claim.data.code, /^apxc_/);
  const vps = client(srv.BASE);
  assert.equal((await vps.json('/api/desktop/claim', { code: 'apxc_falschfalschfalschfalsch' }, { origin: false })).status, 404);
  const got = await vps.json('/api/desktop/claim', { code: claim.data.code, name: 'VPS' }, { origin: false });
  assert.equal(got.status, 200, JSON.stringify(got.data));
  assert.match(got.data.token, /^apxd_/);
  assert.equal((await vps.json('/api/desktop/claim', { code: claim.data.code, name: 'VPS' }, { origin: false })).status, 410, 'nur einmal');
  const status = await admin.json(`/api/desktop/claim/${claim.data.id}`);
  assert.equal(status.data.connected, true);
  assert.equal(status.data.device.kind, 'server');
  const row = (await admin.json('/api/desktop/devices')).data.devices;
  assert.equal(row.length, 2);
});

test('Handy-Chat-App: letzte Nachricht je Bot, /app leitet auf die Startseite', async () => {
  const srv = await startServer();
  const user = await signUp(srv, 'admin@example.com');
  const pc = client(srv.BASE);
  const login = await pc.json('/api/desktop/login', { email: 'admin@example.com', password: 'geheim1234', name: 'Mein PC' }, { origin: false });
  const H = { Authorization: `Bearer ${login.data.token}` };
  const deviceId = (await pc.json('/api/desktop/devices', undefined, { origin: false, headers: H })).data.devices[0].id;
  const live = await connectWs(srv, login.data.token);
  const bot = (await user.json('/api/desktop/bots', { name: 'Reiseplaner', description: 'Plant Reisen' })).data.bot;
  assert.equal((await user.json('/api/desktop/messages', { deviceId, text: 'Plan   mir\nein Wochenende', botId: bot.id })).status, 200);
  const r = await user.json(`/api/desktop/bot-overview?deviceId=${deviceId}`);
  assert.equal(r.status, 200);
  const o = r.data.overview[bot.id];
  assert.ok(['user', 'assistant'].includes(o.role));
  assert.ok(o.text.length > 0 && !/\s{2}|\n/.test(o.text), 'eine Zeile');
  assert.ok(o.created > 0);
  assert.equal(r.data.overview[0], undefined, 'Bots ohne Nachricht fehlen');
  assert.equal((await client(srv.BASE).json(`/api/desktop/bot-overview?deviceId=${deviceId}`)).status, 401);
  const app = await fetch(`${srv.BASE}/app`, { redirect: 'manual' });
  assert.equal(app.status, 302);
  assert.equal(app.headers.get('location'), '/');
  live.ws.close();
});

test('Tresor, Mitglieder-Modus mit Rechten, Kanäle mit Leitung, Import, Browser-Einstellungen', async () => {
  const srv = await startServer();
  const owner = await signUp(srv, 'admin@example.com');
  const pc = client(srv.BASE);
  const login = await pc.json('/api/desktop/login', { email: 'admin@example.com', password: 'geheim1234', name: 'Mein PC' }, { origin: false });
  const H = { Authorization: `Bearer ${login.data.token}` };
  const deviceId = (await pc.json('/api/desktop/devices', undefined, { origin: false, headers: H })).data.devices[0].id;
  const live = await connectWs(srv, login.data.token, { version: '0.4.2' });

  // Tresor: nie im Klartext zurück
  assert.equal((await owner.json('/api/desktop/vault', { name: 'Amazon', kind: 'login', login: 'leeam@example.com', site: 'amazon.de', secret: 'SuperGeheim123!' })).status, 200);
  assert.equal((await owner.json('/api/desktop/vault', { name: 'amazon', secret: 'x' })).status, 400, 'Name doppelt');
  let v = await owner.json('/api/desktop/vault');
  assert.equal(v.data.entries.length, 1);
  assert.equal(v.data.entries[0].hint, '••••3!');
  assert.ok(!JSON.stringify(v.data).includes('SuperGeheim'));
  { const pr = await owner.json(`/api/desktop/vault/${v.data.entries[0].id}`, { bots: [0], ask: true }, { method: 'PATCH' }); assert.equal(pr.status, 200, JSON.stringify(pr.data)); }
  const exp = await fetch(`${srv.BASE}/api/desktop/export`, { headers: H });
  assert.ok(!Buffer.from(await exp.arrayBuffer()).toString('latin1').includes('SuperGeheim'), 'Export ohne Geheimnisse');

  // Browser-Einstellungen
  let r = await owner.json('/api/desktop/server-prefs', { browser: 'edge', browserProfile: 'apex', botBrowser: true }, { method: 'PATCH' });
  assert.equal(r.status, 200);
  r = await owner.json('/api/desktop/server-prefs');
  assert.equal(r.data.prefs.browser, 'edge');
  assert.equal(r.data.prefs.botBrowser, true);

  // Mitglied ohne eigenen PC: Rolle „Chat“ (Standard)
  const inv = await owner.json('/api/desktop/members/invite', { days: 7 });
  const mem = await signUp(srv, 'freund@example.com');
  assert.equal((await mem.json('/api/desktop/members/join', { code: inv.data.code })).status, 200);
  const ms = await mem.json('/api/desktop/memberships');
  assert.equal(ms.data.servers[0].canChat, true);
  const ownerId = ms.data.servers[0].ownerId;
  const S = { 'X-Apex-Server': String(ownerId) };
  assert.equal((await mem.json('/api/desktop/devices', undefined, { headers: S })).data.devices.length, 1);
  assert.equal((await mem.json('/api/desktop/bots', undefined, { headers: S })).status, 200);
  assert.equal((await mem.json('/api/desktop/vault', undefined, { headers: S })).status, 403, 'Tresor nur Besitzer');
  assert.equal((await mem.json('/api/desktop/bots', { name: 'Fremd' }, { headers: S })).status, 403, 'Bots anlegen braucht Recht');
  assert.equal((await mem.json('/api/desktop/server-prefs', { browser: 'chrome' }, { headers: S, method: 'PATCH' })).status, 403);
  assert.equal((await mem.json('/api/desktop/routines', undefined, { headers: S })).status, 403);
  r = await mem.json('/api/desktop/messages', { deviceId, text: 'Hallo vom Mitglied', botId: 0 }, { headers: S });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await client(srv.BASE).json('/api/desktop/bots', undefined, { headers: S })).status, 401);
  // feinere Rechte: Rolle mit „bots“ + „routines“
  await owner.json('/api/desktop/roles', { name: 'Helfer', perms: ['chat', 'bots', 'routines'] });
  const roleId = (await owner.json('/api/desktop/roles')).data.roles[0].id;
  const memberId = (await owner.json('/api/desktop/members')).data.members[0].id;
  await owner.json(`/api/desktop/members/${memberId}`, { roleId }, { method: 'PATCH' });
  assert.equal((await mem.json('/api/desktop/bots', { name: 'Vom Mitglied' }, { headers: S })).status, 200);
  assert.equal((await mem.json('/api/desktop/routines', undefined, { headers: S })).status, 200);
  assert.equal((await mem.json('/api/desktop/members', undefined, { headers: S })).status, 403);
  // fremder Server
  assert.equal((await mem.json('/api/desktop/bots', undefined, { headers: { 'X-Apex-Server': '99999' } })).status, 403);

  // Kanal mit Leitung
  const bots = (await owner.json('/api/desktop/bots')).data.bots;
  const b2 = bots.find((b) => b.name === 'Vom Mitglied');
  const ch = await owner.json('/api/desktop/channels', { name: 'Team', botIds: [0, b2.id], leadBotId: b2.id });
  assert.equal(ch.status, 200);
  const f = await owner.json('/api/desktop/folders');
  assert.equal(f.data.channels[0].leadBotId, b2.id);
  r = await owner.json(`/api/desktop/channels/${ch.data.id}/messages`, { deviceId, text: 'Wer hilft?' });
  assert.deepEqual(r.data.targets, [b2.id], 'ohne @ antwortet die Leitung');
  r = await owner.json(`/api/desktop/channels/${ch.data.id}/messages`, { deviceId, text: '@ApeX bitte du' });
  assert.deepEqual(r.data.targets, [0]);
  r = await owner.json(`/api/desktop/channels/${ch.data.id}/messages`, { deviceId, text: '@alle kurz melden' });
  assert.equal(r.data.targets.length, 2);
  await new Promise((res) => setTimeout(res, 400));
  r = await owner.json(`/api/desktop/channels/${ch.data.id}/messages?deviceId=${deviceId}`);
  assert.equal(r.data.messages.filter((m) => m.role === 'user' && m.text === '@alle kurz melden').length, 1, 'eigene Nachricht nur einmal');
  assert.equal((await owner.json(`/api/desktop/channels/${ch.data.id}`, { leadBotId: 0 }, { method: 'PATCH' })).status, 200);
  // Kanal-Threads verschmutzen den Hauptchat nicht
  const main = await owner.json(`/api/desktop/state?deviceId=${deviceId}&botId=${b2.id}`);
  assert.ok(!main.data.messages.some((m) => m.text === 'Wer hilft?'));

  // Import aus anderem Werkzeug
  r = await owner.json('/api/desktop/import/simple', { source: 'Hermes Agent', bots: [{ name: 'Hermes', instructions: 'Sei knapp.', memories: ['Mag Kaffee'], skills: [{ title: 'Mails sortieren', steps: '1. öffnen' }] }] });
  assert.equal(r.data.preview.memories, 1);
  r = await owner.json('/api/desktop/import/simple', { source: 'Hermes Agent', apply: true, bots: [{ name: 'Hermes', instructions: 'Sei knapp.', memories: ['Mag Kaffee'], skills: [{ title: 'Mails sortieren', steps: '1. öffnen' }] }] });
  assert.equal(r.status, 200);
  assert.ok((await owner.json('/api/desktop/bots')).data.bots.some((b) => b.name === 'Hermes'));
  live.ws.close();
});
