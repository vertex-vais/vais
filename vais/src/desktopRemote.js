// ApeX Bot – Fernsteuerung vom Browser. Sitzungen leben nur im Speicher.
// Ablauf: Browser fragt an → PC fragt den Menschen (oder lehnt ab, wenn Fernsteuerung am PC aus ist) → aktiv.
// Bild: WebRTC (Signale laufen über den Server) oder Ersatzweg über den Server (JPEG-Bilder).
// Eingaben: WebRTC-Datenkanal oder POST /remote/:sid/input → WebSocket zum PC. Der PC prüft alles noch einmal.
import { randomBytes } from 'node:crypto';
import { get } from './db.js';
import { t } from './i18n.js';
import { HttpError, wrap } from './auth.js';
import { audit } from './desktopMore.js';
import { serverPrefs } from './desktopServer.js';
import { permsOn } from './desktopMembers.js';

const PENDING_MS = 75_000;
const IDLE_MS = 30_000;
const MAX_MS = 60 * 60_000;
const FRAME_MAX = 450_000;
const sessions = new Map(); // sid → Sitzung
const byDevice = new Map(); // deviceId → sid
const newSid = () => randomBytes(18).toString('base64url');
const mask = (email) => { const [a, d] = String(email || '').split('@'); return d ? `${a.slice(0, 2)}…@${d}` : '…'; };
let deps = { sendToDevice: () => false, deviceOnline: () => false };

const KEY_RE = /^((Control|Ctrl|Shift|Alt|Meta|Cmd|Super|Enter|Tab|Escape|Backspace|Delete|Insert|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|CapsLock|F([1-9]|1[0-2])|[A-Za-z0-9])\+)*(Control|Ctrl|Shift|Alt|Meta|Cmd|Super|Enter|Tab|Escape|Backspace|Delete|Insert|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|CapsLock|F([1-9]|1[0-2])|[A-Za-z0-9])$/;
const BUTTONS = ['left', 'right', 'middle'];
const frac = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;

// Eine Eingabe prüfen (Koordinaten 0…1 relativ zum Bildschirm). Unbekanntes → null.
export function cleanInput(e) {
  if (!e || typeof e !== 'object') return null;
  switch (e.t) {
    case 'move': return frac(e.x) && frac(e.y) ? { t: 'move', x: e.x, y: e.y } : null;
    case 'down': case 'up': return frac(e.x) && frac(e.y) && BUTTONS.includes(e.b ?? 'left') ? { t: e.t, x: e.x, y: e.y, b: e.b ?? 'left' } : null;
    case 'click': return frac(e.x) && frac(e.y) && BUTTONS.includes(e.b ?? 'left') ? { t: 'click', x: e.x, y: e.y, b: e.b ?? 'left', n: e.n === 2 ? 2 : 1 } : null;
    case 'wheel': { const dx = Math.trunc(Number(e.dx) || 0); const dy = Math.trunc(Number(e.dy) || 0); return Math.abs(dx) <= 50 && Math.abs(dy) <= 50 && (dx || dy) ? { t: 'wheel', dx, dy } : null; }
    case 'key': return typeof e.k === 'string' && KEY_RE.test(e.k) ? { t: 'key', k: e.k } : null;
    case 'text': return typeof e.s === 'string' && e.s.length && e.s.length <= 500 ? { t: 'text', s: e.s.replace(/[\u0000-\u0008\u000b-\u001f]/g, '') } : null;
    default: return null;
  }
}

function pub(s) {
  return { sid: s.id, status: s.status, reason: s.reason || '', deviceId: s.deviceId, device: s.deviceName, started: s.started || null, mode: s.mode, clip: s.clip?.text ?? '', clipAt: s.clip?.at ?? 0, size: s.size || null, frameAt: s.frame?.at ?? 0 };
}

function end(s, reason, { tellDevice = true } = {}) {
  if (!s || s.status === 'ended' || s.status === 'denied') return;
  const wasActive = s.status === 'active';
  s.status = wasActive ? 'ended' : (s.status === 'pending' ? 'denied' : 'ended');
  s.reason = reason;
  s.frame = null;
  s.endedAt = Date.now();
  if (byDevice.get(s.deviceId) === s.id) byDevice.delete(s.deviceId);
  if (tellDevice) deps.sendToDevice(s.deviceId, { type: 'remote.end', sid: s.id, reason });
  const mins = s.started ? Math.max(1, Math.round((Date.now() - s.started) / 60000)) : 0;
  audit(s.ownerId, wasActive ? `remote:Fernsteuerung beendet (${s.deviceName}, ${mins} min, ${reason}) – ${s.byName}` : `remote:Fernsteuerung nicht gestartet (${s.deviceName}: ${reason}) – ${s.byName}`);
  setTimeout(() => sessions.delete(s.id), 60_000).unref?.();
}

export function endRemoteForDevice(deviceId, reason = 'PC getrennt') {
  const sid = byDevice.get(Number(deviceId));
  if (sid) end(sessions.get(sid), reason, { tellDevice: false });
}

setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (s.status === 'pending' && now - s.created > PENDING_MS) end(s, t('Keine Antwort am PC', 'No answer on the PC'));
    else if (s.status === 'active' && now - s.seen > IDLE_MS) end(s, t('Browser getrennt', 'Browser disconnected'));
    else if (s.status === 'active' && now - s.started > MAX_MS) end(s, t('Zeitlimit (60 min)', 'Time limit (60 min)'));
  }
}, 5000).unref?.();

// Nachrichten vom PC (über den WebSocket)
export function onRemoteMessage(device, msg) {
  const s = sessions.get(String(msg.sid ?? ''));
  if (!s || s.deviceId !== Number(device.id)) return;
  switch (msg.type) {
    case 'remote.answer':
      if (s.status !== 'pending') return;
      if (msg.accept) {
        s.status = 'active'; s.started = Date.now(); s.seen = Date.now();
        audit(s.ownerId, `remote:Fernsteuerung gestartet (${s.deviceName}) – ${s.byName}`);
      } else end(s, String(msg.reason || t('Am PC abgelehnt', 'Declined on the PC')).slice(0, 120), { tellDevice: false });
      return;
    case 'remote.frame': {
      if (s.status !== 'active') return;
      const b64 = String(msg.base64 ?? '');
      if (!b64 || b64.length > FRAME_MAX || !/^[A-Za-z0-9+/=]+$/.test(b64)) return;
      s.frame = { b64, at: Date.now() };
      if (Number(msg.w) > 0 && Number(msg.h) > 0) s.size = { w: Math.min(20000, Number(msg.w)), h: Math.min(20000, Number(msg.h)) };
      return;
    }
    case 'remote.signal':
      if (s.status !== 'active' && s.status !== 'pending') return;
      if (JSON.stringify(msg.data ?? null).length > 20_000) return;
      s.toWeb.push({ n: ++s.n, data: msg.data });
      if (s.toWeb.length > 200) s.toWeb.splice(0, s.toWeb.length - 200);
      return;
    case 'remote.mode':
      s.mode = msg.mode === 'rtc' ? 'rtc' : 'relay';
      return;
    case 'remote.clip':
      if (s.status === 'active' && typeof msg.text === 'string') s.clip = { text: msg.text.slice(0, 20_000), at: Date.now() };
      return;
    case 'remote.visits':
      // Nur Fenstertitel-Namen, nur einmal je Sitzung, nur wenn „Aus meinem Browsen lernen“ an ist (prüft learnFromVisits).
      if (!s.started || s.learned || !Array.isArray(msg.titles)) return;
      s.learned = true;
      import('./desktopLearn.js').then((l) => l.learnFromVisits(s.ownerId, msg.titles.slice(0, 40).map((x) => String(x).slice(0, 200)))).catch(() => {});
      return;
    case 'remote.end':
      end(s, String(msg.reason || t('Am PC beendet', 'Ended on the PC')).slice(0, 120), { tellDevice: false });
      return;
    default:
  }
}

export function registerDesktopRemote(desktop, { botAccess, limit, sendToDevice, deviceOnline }) {
  deps = { sendToDevice, deviceOnline };

  // Darf dieser Nutzer diesen PC fernsteuern? (Besitzer oder Mitglied mit Recht „pc“, je nach Server-Einstellung)
  async function allowed(req, deviceId) {
    if (req.device) throw new HttpError(403, t('Fernsteuerung startet nur im Browser.', 'Remote control only starts in the browser.'));
    const d = await get('SELECT id, user_id, name FROM desktop_devices WHERE id = ? AND revoked_at IS NULL', Number(deviceId));
    if (!d) throw new HttpError(404, t('Gerät nicht gefunden.', 'Device not found.'));
    const p = await permsOn(d.user_id, req.user.id);
    if (!p) throw new HttpError(404, t('Gerät nicht gefunden.', 'Device not found.'));
    const prefs = await serverPrefs(Number(d.user_id));
    const who = prefs.remoteWho || 'me';
    if (who === 'nobody') throw new HttpError(403, t('Fernsteuerung ist auf diesem Server aus.', 'Remote control is off on this server.'));
    if (!p.owner) {
      const ok = p.perms.includes('pc') && (who === 'all' || (who === 'admins' && (p.perms.includes('settings') || p.perms.includes('members'))));
      if (!ok) throw new HttpError(403, t('Deine Rolle darf diesen PC nicht fernsteuern.', 'Your role may not control this PC.'));
    }
    return { d, prefs };
  }

  function mine(req) {
    const s = sessions.get(String(req.params.sid));
    if (!s || s.byId !== Number(req.user.id)) throw new HttpError(404, t('Sitzung nicht gefunden.', 'Session not found.'));
    return s;
  }

  desktop.post('/remote/start', botAccess, wrap(async (req, res) => {
    limit(`remote:${req.user.id}`, 20, 3600_000);
    const { d, prefs } = await allowed(req, req.body?.deviceId);
    if (!deviceOnline(d.id)) throw new HttpError(409, t('Der PC ist offline.', 'The PC is offline.'));
    const old = sessions.get(byDevice.get(Number(d.id)));
    if (old && (old.status === 'active' || old.status === 'pending')) {
      if (old.byId !== Number(req.user.id)) throw new HttpError(409, t('Dieser PC wird gerade schon ferngesteuert.', 'This PC is already being controlled.'));
      end(old, t('Neue Sitzung', 'New session'));
    }
    const s = {
      id: newSid(), deviceId: Number(d.id), deviceName: d.name, ownerId: Number(d.user_id), byId: Number(req.user.id), byName: mask(req.user.email),
      status: 'pending', created: Date.now(), seen: Date.now(), started: 0, mode: 'relay', toWeb: [], n: 0, frame: null, clip: null, size: null, inputs: 0,
    };
    sessions.set(s.id, s);
    byDevice.set(s.deviceId, s.id);
    // Der PC fragt immer nach, wenn „Vor jeder Sitzung fragen“ an ist oder jemand anderes als der Besitzer steuert.
    const askPc = prefs.remoteAsk !== false || s.byId !== s.ownerId;
    sendToDevice(s.deviceId, { type: 'remote.request', sid: s.id, by: s.byName, owner: s.byId === s.ownerId, ask: askPc, learn: !!prefs.learnBrowse });
    audit(s.ownerId, `remote:Fernsteuerung angefragt (${s.deviceName}) – ${s.byName}`);
    res.json(pub(s));
  }));

  desktop.get('/remote/:sid', botAccess, wrap(async (req, res) => {
    const s = mine(req);
    s.seen = Date.now();
    const after = Number(req.query.after) || 0;
    res.json({ ...pub(s), signals: s.toWeb.filter((x) => x.n > after) });
  }));

  desktop.get('/remote/:sid/frame', botAccess, wrap(async (req, res) => {
    const s = mine(req);
    s.seen = Date.now();
    if (s.status !== 'active' || !s.frame) throw new HttpError(404, t('Noch kein Bild.', 'No picture yet.'));
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
    res.send(Buffer.from(s.frame.b64, 'base64'));
  }));

  desktop.post('/remote/:sid/input', botAccess, wrap(async (req, res) => {
    const s = mine(req);
    if (s.status !== 'active') throw new HttpError(409, t('Die Sitzung ist nicht aktiv.', 'The session is not active.'));
    limit(`rin:${s.id}`, 400, 10_000);
    s.seen = Date.now();
    const events = (Array.isArray(req.body?.events) ? req.body.events : []).slice(0, 60).map(cleanInput).filter(Boolean);
    if (events.length) { s.inputs += events.length; sendToDevice(s.deviceId, { type: 'remote.input', sid: s.id, events }); }
    res.json({ ok: true, n: events.length });
  }));

  desktop.post('/remote/:sid/signal', botAccess, wrap(async (req, res) => {
    const s = mine(req);
    if (s.status !== 'active') throw new HttpError(409, t('Die Sitzung ist nicht aktiv.', 'The session is not active.'));
    limit(`rsig:${s.id}`, 200, 60_000);
    const data = req.body?.data;
    if (!data || typeof data !== 'object' || JSON.stringify(data).length > 20_000) throw new HttpError(400, 'bad signal');
    sendToDevice(s.deviceId, { type: 'remote.signal', sid: s.id, data });
    res.json({ ok: true });
  }));

  desktop.post('/remote/:sid/clipboard', botAccess, wrap(async (req, res) => {
    const s = mine(req);
    if (s.status !== 'active') throw new HttpError(409, t('Die Sitzung ist nicht aktiv.', 'The session is not active.'));
    limit(`rclip:${s.id}`, 60, 60_000);
    const text = String(req.body?.text ?? '').slice(0, 20_000);
    sendToDevice(s.deviceId, { type: 'remote.clipboard', sid: s.id, text, paste: !!req.body?.paste });
    res.json({ ok: true });
  }));

  desktop.post('/remote/:sid/end', botAccess, wrap(async (req, res) => {
    const s = mine(req);
    end(s, t('Im Browser beendet', 'Ended in the browser'));
    res.json({ ok: true });
  }));

  // PCs, die ich fernsteuern könnte (eigene + geteilte)
  desktop.get('/remote-targets', botAccess, wrap(async (req, res) => {
    const { all } = await import('./db.js');
    const own = (await all('SELECT id, name FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY id', req.user.id)).map((d) => ({ id: Number(d.id), name: d.name, online: deviceOnline(d.id), shared: false }));
    const shared = [];
    for (const m of await all('SELECT owner_id FROM apex_members WHERE member_id = ?', req.user.id)) {
      const p = await permsOn(m.owner_id, req.user.id);
      if (!p?.perms.includes('pc')) continue;
      for (const d of await all('SELECT id, name FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY id', m.owner_id)) shared.push({ id: Number(d.id), name: d.name, online: deviceOnline(d.id), shared: true });
    }
    const prefs = await serverPrefs(Number(req.user.id));
    res.json({ devices: [...own, ...shared], remoteWho: prefs.remoteWho, remoteAsk: prefs.remoteAsk });
  }));
}

export const _test = { sessions, byDevice, end };
