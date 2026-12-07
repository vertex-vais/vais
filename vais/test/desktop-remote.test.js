// ApeX Bot: eigene Bots pro Konto, Desktop-App per Geräte-Schlüssel, Entkoppeln aus der App.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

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
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return { BASE, PORT, db, log: () => log }; } catch { /* startet noch */ }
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



function connectWs(srv, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${srv.PORT}/api/desktop/ws`);
    const inbox = [];
    const timer = setTimeout(() => reject(new Error('WS timeout')), 8000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', protocol: 1, token, device: 'Test-PC', version: '0.4.1', platform: 'win32', permission: 'ask', previewEnabled: false })));
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === 'welcome') { clearTimeout(timer); resolve({ ws, inbox, next: (type, ms = 4000) => waitFor(inbox, type, ms) }); return; }
      inbox.push(msg);
    });
    ws.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
}
async function waitFor(inbox, type, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const i = inbox.findIndex((m) => m.type === type);
    if (i >= 0) return inbox.splice(i, 1)[0];
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`keine Nachricht ${type}`);
}
const patch = (c, path, body) => c.json(path, body, { headers: { 'X-Method': 'PATCH' } });

test('Mitglieder: Einladungscode, Limit 3, Rollen, Verlassen', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '1' });
  const owner = await signUp(srv, 'owner@example.com');
  let r = await owner.json('/api/desktop/members');
  assert.equal(r.data.used, 1);
  assert.equal(r.data.limit, 3);
  const role = await owner.json('/api/desktop/roles', { name: 'Helfer', color: '#22c55e', perms: ['chat', 'pc'] });
  assert.equal(role.status, 200, JSON.stringify(role.data));
  const roleId = role.data.role?.id ?? role.data.id;
  const inv = await owner.json('/api/desktop/members/invite', { roleId, days: 7 });
  assert.equal(inv.status, 200, JSON.stringify(inv.data));
  assert.match(inv.data.code, /^[A-Z0-9]{8}$/);
  assert.equal((await owner.json('/api/desktop/members/join', { code: inv.data.code })).status, 400, 'eigene Einladung');
  const m1 = await signUp(srv, 'm1@example.com');
  assert.equal((await m1.json('/api/desktop/members/join', { code: 'FALSCH12' })).status, 404);
  r = await m1.json('/api/desktop/members/join', { code: inv.data.code });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await m1.json('/api/desktop/members/join', { code: inv.data.code })).status, 404, 'Code nur einmal');
  r = await owner.json('/api/desktop/members');
  assert.equal(r.data.used, 2);
  assert.equal(r.data.members[0].roleName, 'Helfer');
  r = await m1.json('/api/desktop/memberships');
  assert.equal(r.data.servers.length, 1);
  assert.ok(r.data.servers[0].perms.includes('pc'));
  assert.ok(!JSON.stringify(r.data).includes('owner@example.com'), 'E-Mail des Besitzers maskiert');
  const inv2 = await owner.json('/api/desktop/members/invite', {});
  const m2 = await signUp(srv, 'm2@example.com');
  assert.equal((await m2.json('/api/desktop/members/join', { code: inv2.data.code })).status, 200);
  assert.equal((await owner.json('/api/desktop/members/invite', {})).status, 400, 'voll: 3 von 3');
  const list = (await owner.json('/api/desktop/members')).data.members;
  assert.equal(list.length, 2);
  assert.equal((await patch(owner, `/api/desktop/members/${list[1].id}`, { roleId })).status, 200);
  assert.equal((await owner.json('/api/desktop/members')).data.members[1].roleName, 'Helfer');
  assert.equal((await m2.json('/api/desktop/members/leave', { ownerId: (await m1.json('/api/desktop/memberships')).data.servers[0].ownerId })).status, 200);
  r = await owner.json('/api/desktop/members');
  assert.equal(r.data.used, 2);
  const log = await owner.json('/api/desktop/audit?kind=member');
  assert.ok(log.data.entries?.length || log.data.log?.length || JSON.stringify(log.data).includes('beigetreten'));
});

test('Fernsteuerung: aus am PC → abgelehnt; erlaubt → Eingaben, Bild, Zwischenablage, Signale, Ende; Mitglieder nur mit Recht', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '1' });
  const owner = await signUp(srv, 'owner@example.com');
  const { token, app } = await pairedApp(srv, owner);
  const devs = (await owner.json('/api/desktop/devices')).data.devices;
  const deviceId = devs[0].id;
  // offline
  assert.equal((await owner.json('/api/desktop/remote/start', { deviceId })).status, 409);
  const pc = await connectWs(srv, token);
  // vom PC-Schlüssel aus darf keine Sitzung starten
  assert.equal((await app('/api/desktop/remote/start', { deviceId })).status, 403);
  // PC lehnt ab (Fernsteuerung am PC aus)
  let s = await owner.json('/api/desktop/remote/start', { deviceId });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.status, 'pending');
  let req = await pc.next('remote.request');
  assert.equal(req.sid, s.data.sid);
  assert.equal(req.ask, true, 'Standard: am PC fragen');
  pc.ws.send(JSON.stringify({ type: 'remote.answer', sid: req.sid, accept: false, reason: 'Am PC ist Fernsteuerung aus' }));
  await new Promise((r) => setTimeout(r, 200));
  let st = await owner.json(`/api/desktop/remote/${s.data.sid}`);
  assert.equal(st.data.status, 'denied');
  assert.match(st.data.reason, /aus/);
  assert.equal((await owner.json(`/api/desktop/remote/${s.data.sid}/input`, { events: [{ t: 'move', x: 0.5, y: 0.5 }] })).status, 409);
  // erlaubt
  s = await owner.json('/api/desktop/remote/start', { deviceId });
  req = await pc.next('remote.request');
  pc.ws.send(JSON.stringify({ type: 'remote.answer', sid: req.sid, accept: true }));
  await new Promise((r) => setTimeout(r, 200));
  st = await owner.json(`/api/desktop/remote/${s.data.sid}`);
  assert.equal(st.data.status, 'active');
  // Eingaben werden geprüft: Unsinn fällt raus
  const inp = await owner.json(`/api/desktop/remote/${s.data.sid}/input`, { events: [{ t: 'move', x: 0.25, y: 0.75 }, { t: 'move', x: 5, y: 0 }, { t: 'key', k: 'Control+C' }, { t: 'key', k: 'rm -rf' }, { t: 'text', s: 'Hallo' }, { t: 'exec', cmd: 'calc' }] });
  assert.equal(inp.data.n, 3);
  const got = await pc.next('remote.input');
  assert.deepEqual(got.events.map((e) => e.t), ['move', 'key', 'text']);
  // Bild über den Server
  pc.ws.send(JSON.stringify({ type: 'remote.frame', sid: req.sid, base64: '/9j/AAAA', w: 1920, h: 1080 }));
  await new Promise((r) => setTimeout(r, 150));
  const fr = await fetch(`${srv.BASE}/api/desktop/remote/${s.data.sid}/frame`, { headers: { Cookie: '' } });
  assert.equal(fr.status, 401, 'Bild nur mit Anmeldung');
  // Signale in beide Richtungen
  assert.equal((await owner.json(`/api/desktop/remote/${s.data.sid}/signal`, { data: { type: 'offer', sdp: 'v=0' } })).status, 200);
  assert.equal((await pc.next('remote.signal')).data.type, 'offer');
  pc.ws.send(JSON.stringify({ type: 'remote.signal', sid: req.sid, data: { type: 'answer', sdp: 'v=0' } }));
  pc.ws.send(JSON.stringify({ type: 'remote.clip', sid: req.sid, text: 'vom PC' }));
  await new Promise((r) => setTimeout(r, 150));
  st = await owner.json(`/api/desktop/remote/${s.data.sid}?after=0`);
  assert.equal(st.data.signals[0].data.type, 'answer');
  assert.equal(st.data.clip, 'vom PC');
  assert.deepEqual(st.data.size, { w: 1920, h: 1080 });
  assert.equal((await owner.json(`/api/desktop/remote/${s.data.sid}/clipboard`, { text: 'zum PC', paste: true })).status, 200);
  const cl = await pc.next('remote.clipboard');
  assert.equal(cl.text, 'zum PC');
  assert.equal(cl.paste, true);
  // Fremde sehen die Sitzung nicht; Mitglied ohne Recht darf nicht starten
  const other = await signUp(srv, 'other@example.com');
  assert.equal((await other.json(`/api/desktop/remote/${s.data.sid}`)).status, 404);
  assert.equal((await other.json('/api/desktop/remote/start', { deviceId })).status, 404);
  const inv = await owner.json('/api/desktop/members/invite', {});
  await other.json('/api/desktop/members/join', { code: inv.data.code });
  assert.equal((await other.json('/api/desktop/remote/start', { deviceId })).status, 403, 'Standard „Nur ich“');
  // Ende im Browser → PC bekommt remote.end, Protokoll hat Einträge
  assert.equal((await owner.json(`/api/desktop/remote/${s.data.sid}/end`, {})).status, 200);
  assert.equal((await pc.next('remote.end')).sid, s.data.sid);
  st = await owner.json(`/api/desktop/remote/${s.data.sid}`);
  assert.equal(st.data.status, 'ended');
  const audit = await owner.json('/api/desktop/audit?kind=remote');
  const text = JSON.stringify(audit.data);
  assert.match(text, /Fernsteuerung gestartet/);
  assert.match(text, /Fernsteuerung beendet/);
  // Niemand: auch Besitzer nicht
  await patch(owner, '/api/desktop/server-prefs', { remoteWho: 'nobody' });
  assert.equal((await owner.json('/api/desktop/remote/start', { deviceId })).status, 403);
  // PC trennt → Sitzung endet
  await patch(owner, '/api/desktop/server-prefs', { remoteWho: 'me' });
  s = await owner.json('/api/desktop/remote/start', { deviceId });
  req = await pc.next('remote.request');
  pc.ws.send(JSON.stringify({ type: 'remote.answer', sid: req.sid, accept: true }));
  await new Promise((r) => setTimeout(r, 150));
  pc.ws.close();
  await new Promise((r) => setTimeout(r, 300));
  st = await owner.json(`/api/desktop/remote/${s.data.sid}`);
  assert.equal(st.data.status, 'ended');
});

test('Threads pro Bot: Hauptchat + neue Threads, Nachrichten getrennt, parallel', async () => {
  const srv = await startServer({ DESKTOP_PAIRING: '1' });
  const owner = await signUp(srv, 'owner@example.com');
  const { token } = await pairedApp(srv, owner);
  const deviceId = (await owner.json('/api/desktop/devices')).data.devices[0].id;
  const pc = await connectWs(srv, token);
  let r = await owner.json('/api/desktop/bots/0/threads');
  assert.equal(r.data.threads.length, 1);
  assert.equal(r.data.threads[0].main, true);
  const th = await owner.json('/api/desktop/bots/0/threads', { title: 'Urlaub planen' });
  assert.equal(th.status, 200);
  const tid = th.data.thread.id;
  assert.equal((await owner.json('/api/desktop/messages', { deviceId, text: 'Im Hauptchat', botId: 0 })).status, 200);
  assert.equal((await owner.json('/api/desktop/messages', { deviceId, text: 'Im Thread', botId: 0, threadId: tid })).status, 200);
  assert.equal((await owner.json('/api/desktop/messages', { deviceId, text: 'x', botId: 0, threadId: 99999 })).status, 404);
  await new Promise((res) => setTimeout(res, 1500));
  const main = await owner.json(`/api/desktop/state?deviceId=${deviceId}&botId=0`);
  const inTh = await owner.json(`/api/desktop/state?deviceId=${deviceId}&botId=0&threadId=${tid}`);
  assert.ok(main.data.messages.some((m) => m.text === 'Im Hauptchat'));
  assert.ok(!main.data.messages.some((m) => m.text === 'Im Thread'));
  assert.ok(inTh.data.messages.some((m) => m.text === 'Im Thread'));
  assert.ok(inTh.data.messages.some((m) => m.role === 'assistant'), 'Antwort landet im Thread');
  r = await owner.json('/api/desktop/bots/0/threads');
  assert.equal(r.data.threads.length, 2);
  assert.equal(r.data.threads[1].title, 'Urlaub planen');
  assert.equal((await owner.json(`/api/desktop/threads/${tid}`, { title: 'Reise' }, { headers: { 'X-Method': 'PATCH' } })).status, 200);
  assert.equal((await owner.json(`/api/desktop/threads/${tid}`, undefined, { headers: { 'X-Method': 'DELETE' } })).status, 200);
  r = await owner.json('/api/desktop/bots/0/threads');
  assert.equal(r.data.threads.length, 1);
  pc.ws.close();
});
