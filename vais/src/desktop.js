// ApeX Desktop: PC mit dem Konto koppeln (Prototyp, nur mit DESKTOP_PAIRING=1 – live aus).
//
// Ablauf:
// 1. Die Desktop-App ruft POST /api/desktop/pair/start → 6-stelliger Code (10 Minuten gültig) + geheime Abhol-ID.
// 2. Du gibst den Code in ApeX ein (Einstellungen → Geräte → „PC verbinden“): POST /api/desktop/pair/confirm.
// 3. Die App fragt POST /api/desktop/pair/poll ab und bekommt GENAU EINMAL ihren Geräte-Schlüssel.
//    Gespeichert wird nur der SHA-256-Hash. Trennen (widerrufen) geht jederzeit in den Einstellungen.
// start/poll/whoami kommen nicht aus dem Browser (kein Cookie) → in server.js vom Herkunfts-Check ausgenommen.
import { Router } from 'express';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { currentUser, HttpError, wrap, errorHandler } from './auth.js';

export const desktopEnabled = () => process.env.DESKTOP_PAIRING === '1';
export const PAIR_TTL_MS = 10 * 60 * 1000;
const MAX_DEVICES = 5;

await run(`CREATE TABLE IF NOT EXISTS desktop_pairings (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  poll_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  user_id INTEGER,
  delivered INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
)`);
await run(`CREATE TABLE IF NOT EXISTS desktop_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER,
  revoked_at INTEGER
)`);

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'PC';

// Kleine Grenzen gegen Durchprobieren
const hits = new Map();
function limit(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
  if (list.length >= max) throw new HttpError(429, t('Zu viele Versuche. Bitte kurz warten.', 'Too many attempts. Please wait a moment.'));
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.delete(hits.keys().next().value);
}
export function resetDesktopLimits() { hits.clear(); }

async function newCode() {
  for (let i = 0; i < 20; i++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    if (!(await get('SELECT id FROM desktop_pairings WHERE code_hash = ? AND expires_at > ?', sha(code), Date.now()))) return code;
  }
  throw new HttpError(503, t('Gerade kein Code frei. Bitte gleich nochmal.', 'No code available right now. Please try again.'));
}

// Geräte-Schlüssel prüfen (für /whoami und später den WebSocket)
export async function deviceForToken(token) {
  if (!/^apxd_[\w-]{20,100}$/.test(String(token ?? ''))) return null;
  const row = await get('SELECT d.*, u.email FROM desktop_devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ? AND d.revoked_at IS NULL', sha(token));
  if (!row) return null;
  run('UPDATE desktop_devices SET last_seen = ? WHERE id = ?', Date.now(), row.id).catch(() => {});
  return row;
}

export const desktop = Router();
desktop.use((req, res, next) => {
  if (!desktopEnabled()) return next(new HttpError(404, t('Nicht gefunden.', 'Not found.')));
  res.set('Cache-Control', 'no-store');
  next();
});

// 1. Desktop-App: Code holen (ohne Konto)
desktop.post('/pair/start', wrap(async (req, res) => {
  limit(`start:${req.ip}`, 10, 60 * 60 * 1000);
  await run('DELETE FROM desktop_pairings WHERE expires_at < ?', Date.now() - PAIR_TTL_MS);
  const code = await newCode();
  const id = randomBytes(12).toString('base64url');
  const pollSecret = randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + PAIR_TTL_MS;
  await run('INSERT INTO desktop_pairings (id, code_hash, poll_hash, name, user_id, delivered, expires_at, created_at) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)',
    id, sha(code), sha(pollSecret), cleanName(req.body?.name), expiresAt, Date.now());
  res.json({ pairId: id, pollSecret, code, expiresAt });
}));

// 3. Desktop-App: abholen (genau einmal)
desktop.post('/pair/poll', wrap(async (req, res) => {
  limit(`poll:${req.ip}`, 120, 10 * 60 * 1000);
  const row = await get('SELECT * FROM desktop_pairings WHERE id = ?', String(req.body?.pairId ?? ''));
  if (!row || !sameHash(sha(req.body?.pollSecret ?? ''), row.poll_hash)) throw new HttpError(404, t('Kopplung nicht gefunden.', 'Pairing not found.'));
  if (Number(row.delivered)) throw new HttpError(410, t('Schon abgeholt.', 'Already collected.'));
  if (!row.user_id) {
    if (Number(row.expires_at) < Date.now()) throw new HttpError(410, t('Der Code ist abgelaufen.', 'The code has expired.'));
    return res.json({ pending: true });
  }
  const token = `apxd_${randomBytes(32).toString('base64url')}`;
  // erst als abgeholt markieren (gegen doppeltes Abholen), dann das Gerät anlegen
  const done = await run('UPDATE desktop_pairings SET delivered = 1 WHERE id = ? AND delivered = 0', row.id);
  if (done?.rowsAffected === 0) throw new HttpError(410, t('Schon abgeholt.', 'Already collected.'));
  await run('INSERT INTO desktop_devices (user_id, name, token_hash, created_at, last_seen, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)',
    Number(row.user_id), row.name, sha(token), Date.now(), Date.now());
  const user = await get('SELECT email FROM users WHERE id = ?', Number(row.user_id));
  res.json({ token, user: user?.email ?? '', device: row.name });
}));

desktop.get('/whoami', wrap(async (req, res) => {
  const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const d = await deviceForToken(token);
  if (!d) throw new HttpError(401, t('Gerät nicht (mehr) gekoppelt.', 'Device not (or no longer) paired.'));
  res.json({ user: d.email, device: d.name, id: Number(d.id) });
}));

// Ab hier: angemeldet im Browser (Cookie, mit Herkunfts-Check)
const signedIn = wrap(async (req, res, next) => {
  req.user = await currentUser(req);
  if (!req.user) throw new HttpError(401, t('Bitte melde dich erneut an.', 'Please sign in again.'));
  next();
});

// 2. In ApeX: Code bestätigen
desktop.post('/pair/confirm', signedIn, wrap(async (req, res) => {
  limit(`confirm:${req.user.id}`, 8, 10 * 60 * 1000);
  const code = String(req.body?.code ?? '').replace(/\D/g, '');
  if (code.length !== 6) throw new HttpError(400, t('Bitte den 6-stelligen Code eingeben.', 'Please enter the 6-digit code.'));
  const row = await get('SELECT * FROM desktop_pairings WHERE code_hash = ? AND expires_at > ? AND user_id IS NULL', sha(code), Date.now());
  if (!row) throw new HttpError(400, t('Der Code stimmt nicht oder ist abgelaufen.', 'The code is wrong or has expired.'));
  const n = Number((await get('SELECT COUNT(*) n FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL', req.user.id))?.n ?? 0);
  if (n >= MAX_DEVICES) throw new HttpError(400, t(`Höchstens ${MAX_DEVICES} PCs. Trenne zuerst einen.`, `At most ${MAX_DEVICES} PCs. Disconnect one first.`));
  await run('UPDATE desktop_pairings SET user_id = ? WHERE id = ? AND user_id IS NULL', req.user.id, row.id);
  res.json({ ok: true, device: row.name });
}));

desktop.get('/devices', signedIn, wrap(async (req, res) => {
  const rows = await all('SELECT id, name, created_at, last_seen FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY id', req.user.id);
  res.json({ devices: rows.map((r) => ({ id: Number(r.id), name: r.name, created: Number(r.created_at), lastSeen: r.last_seen ? Number(r.last_seen) : null })) });
}));

desktop.post('/devices/revoke', signedIn, wrap(async (req, res) => {
  const id = Number(req.body?.id);
  const done = await run('UPDATE desktop_devices SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL', Date.now(), id, req.user.id);
  if (!done?.rowsAffected) throw new HttpError(404, t('Gerät nicht gefunden.', 'Device not found.'));
  res.json({ ok: true });
}));

desktop.use(errorHandler);
