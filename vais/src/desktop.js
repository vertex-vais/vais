// ApeX Desktop: PC koppeln, Chat vom Handy, Bildschirm-Vorschau, Warteschlange.
// Standard: an (abschalten mit DESKTOP_PAIRING=0).
//
// Kopplung:
// 1. Desktop-App POST /api/desktop/pair/start → 6-stelliger Code (10 Min.) + QR-Payload + geheime Abhol-ID.
// 2. In ApeX (Plus oder Admin): Code tippen oder QR scannen → POST /api/desktop/pair/confirm.
// 3. App holt GENAU EINMAL den Geräte-Schlüssel (POST /pair/poll). Gespeichert wird nur SHA-256.
// Verbindung: WebSocket /api/desktop/ws (Geräte-Schlüssel in der ersten Nachricht „hello“).
import { readFile } from 'node:fs/promises';
import { Router } from 'express';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { currentUser, HttpError, wrap, errorHandler } from './auth.js';
import { canUseApexBot, planOf } from './plans.js';
import { isAdmin } from './config.js';

export const desktopEnabled = () => process.env.DESKTOP_PAIRING !== '0';
export const PAIR_TTL_MS = 10 * 60 * 1000;
const MAX_DEVICES = 5;
const PREVIEW_MAX_CHARS = 180_000; // ~135 KB Base64, komprimiertes JPEG
const PREVIEW_TTL_MS = 8_000;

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
for (const col of [
  'preview_enabled INTEGER NOT NULL DEFAULT 0',
  'permission TEXT NOT NULL DEFAULT \'ask\'',
  'platform TEXT',
  'app_version TEXT',
]) {
  try { await run(`ALTER TABLE desktop_devices ADD COLUMN ${col}`); } catch { /* gibt es schon */ }
}

await run(`CREATE TABLE IF NOT EXISTS desktop_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text',
  meta TEXT,
  created_at INTEGER NOT NULL
)`);
await run('CREATE INDEX IF NOT EXISTS desktop_messages_dev ON desktop_messages (device_id, id)');

await run(`CREATE TABLE IF NOT EXISTS desktop_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
)`);

await run(`CREATE TABLE IF NOT EXISTS desktop_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  action_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
)`);

try { await run('ALTER TABLE desktop_queue ADD COLUMN flags TEXT'); } catch { /* gibt es schon */ }
for (const tbl of ['desktop_messages', 'desktop_queue']) {
  try { await run(`ALTER TABLE ${tbl} ADD COLUMN bot_id INTEGER NOT NULL DEFAULT 0`); } catch { /* gibt es schon */ }
  try { await run(`ALTER TABLE ${tbl} ADD COLUMN thread_id INTEGER NOT NULL DEFAULT 0`); } catch { /* gibt es schon */ }
}
try { await run('ALTER TABLE desktop_devices ADD COLUMN tz TEXT'); } catch { /* gibt es schon */ }
// Threads: 0 = Hauptchat eines Bots, weitere Threads pro Bot
await run(`CREATE TABLE IF NOT EXISTS apex_threads (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
export async function threadFor(userId, botId, raw) {
  const id = Number(raw) || 0;
  if (!id) return 0;
  const r = await get('SELECT id FROM apex_threads WHERE id = ? AND user_id = ? AND bot_id = ?', id, userId, Number(botId) || 0);
  if (!r) throw new HttpError(404, t('Thread nicht gefunden.', 'Thread not found.'));
  return id;
}
// Eigene Bots pro Konto (ApeX = Haupt-Bot mit id 0, nicht löschbar, nicht gespeichert)
await run(`CREATE TABLE IF NOT EXISTS apex_bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#6366f1',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
)`);
await run('CREATE INDEX IF NOT EXISTS apex_bots_user ON apex_bots (user_id, id)');
const MAX_BOTS = 30;
const BOT_COLORS = ['#6366f1', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#a855f7', '#ec4899'];

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'PC';
const cleanText = (v, max = 4000) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);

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

export async function deviceForToken(token) {
  if (!/^apxd_[\w-]{20,100}$/.test(String(token ?? ''))) return null;
  const row = await get('SELECT d.*, u.email FROM desktop_devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ? AND d.revoked_at IS NULL', sha(token));
  if (!row) return null;
  run('UPDATE desktop_devices SET last_seen = ? WHERE id = ?', Date.now(), row.id).catch(() => {});
  return row;
}

function assertApexBot(user) {
  if (!canUseApexBot(user)) {
    throw new HttpError(403, t('Bitte melde dich bei ApeX an.', 'Please sign in to ApeX.'));
  }
}

async function ownDevice(user, idRaw, device) {
  // Server-Wechsel in der App: anderes Gerät desselben Kontos (sonst das eigene)
  if (device && (idRaw == null || idRaw === '' || Number(idRaw) === Number(device.id))) return device;
  const id = Number(idRaw);
  const row = Number.isInteger(id)
    ? await get('SELECT * FROM desktop_devices WHERE id = ? AND user_id = ? AND revoked_at IS NULL', id, user.id)
    : null;
  if (!row) throw new HttpError(404, t('Gerät nicht gefunden.', 'Device not found.'));
  return row;
}

// ── Live-Verbindungen und letzte Vorschau (nur im Speicher) ────────
const sockets = new Map(); // deviceId → Set<ws>
const previews = new Map(); // deviceId → { mime, base64, width, height, at }
const approvalWait = new Map(); // approvalId → { resolve, timer }

export function deviceOnline(id) {
  const set = sockets.get(Number(id));
  if (!set) return false;
  for (const ws of set) if (ws.readyState === 1) return true;
  return false;
}

export function sendToDevice(id, msg) {
  const set = sockets.get(Number(id));
  if (!set) return false;
  const raw = typeof msg === 'string' ? msg : JSON.stringify(msg);
  let ok = false;
  for (const ws of set) {
    if (ws.readyState === 1) { ws.send(raw); ok = true; }
  }
  return ok;
}

export function latestPreview(id) {
  const p = previews.get(Number(id));
  if (!p || Date.now() - p.at > PREVIEW_TTL_MS) return null;
  return p;
}

export function dropPreview(id) { previews.delete(Number(id)); }

function attachSocket(deviceId, ws) {
  const id = Number(deviceId);
  if (!sockets.has(id)) sockets.set(id, new Set());
  sockets.get(id).add(ws);
  ws.on('close', () => {
    const set = sockets.get(id);
    if (!set) return;
    set.delete(ws);
    if (!set.size) sockets.delete(id);
  });
}

export function waitApproval(id, ms = 5 * 60 * 1000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      approvalWait.delete(id);
      resolve('timeout');
    }, ms);
    approvalWait.set(id, { resolve, timer });
  });
}

export function resolveApproval(id, decision) {
  const w = approvalWait.get(Number(id));
  if (!w) return false;
  clearTimeout(w.timer);
  approvalWait.delete(Number(id));
  w.resolve(decision);
  return true;
}

// Downloads: öffentliche GitHub-Releases, 5 Minuten merken.
// Wenn die API von Render aus nicht antwortet, die bekannte Version zeigen.
const GH_RELEASES = 'https://api.github.com/repos/vertex-vais/vais/releases';
const RELEASE_PAGE = 'https://github.com/vertex-vais/vais/releases';
export const FALLBACK_RELEASE = 'desktop-v0.3.0';
export const FALLBACK_VERSION = FALLBACK_RELEASE.replace('desktop-v', '');
const assetUrl = (name) => `https://github.com/vertex-vais/vais/releases/download/${FALLBACK_RELEASE}/${name}`;
const fb = (name) => ({ ok: true, url: assetUrl(name), name, version: FALLBACK_RELEASE });
// Windows ist vorne: 0.4.0 erscheint zuerst nur für Windows, Linux bleibt bis dahin auf FALLBACK_RELEASE.
export const FALLBACK_WIN_RELEASE = 'desktop-v0.4.2';
const WIN_VERSION = FALLBACK_WIN_RELEASE.replace('desktop-v', '');
const FALLBACK_DOWNLOADS = {
  windows: { ok: true, url: `https://github.com/vertex-vais/vais/releases/download/${FALLBACK_WIN_RELEASE}/ApeX-Setup-${WIN_VERSION}.exe`, name: `ApeX-Setup-${WIN_VERSION}.exe`, version: FALLBACK_WIN_RELEASE },
  mac: { ok: true, url: 'https://github.com/vertex-vais/vais/releases/download/desktop-v0.1.0/ApeX-0.1.0-arm64.dmg', name: 'ApeX-0.1.0-arm64.dmg', version: 'desktop-v0.1.0' },
  linux: fb(`ApeX-${FALLBACK_VERSION}-linux-x64.AppImage`),
  linuxDeb: fb(`ApeX-${FALLBACK_VERSION}-linux-x64.deb`),
  linuxArm64: fb(`ApeX-${FALLBACK_VERSION}-linux-arm64.AppImage`),
  linuxDebArm64: fb(`ApeX-${FALLBACK_VERSION}-linux-arm64.deb`),
  source: RELEASE_PAGE,
};
const cloneFallback = () => Object.fromEntries(Object.entries(FALLBACK_DOWNLOADS).map(([k, v]) => [k, typeof v === 'object' ? { ...v } : v]));
const isArm = (n) => /arm64|aarch64/i.test(n);
let downloadCache = { at: 0, data: null };
export async function listDesktopDownloads(fetchImpl = fetch) {
  if (Date.now() - downloadCache.at < 5 * 60 * 1000 && downloadCache.data) return downloadCache.data;
  const fallback = cloneFallback();
  try {
    const res = await fetchImpl(GH_RELEASES, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'apex-desktop' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) { downloadCache = { at: Date.now(), data: fallback }; return fallback; }
    const releases = await res.json();
    const pick = (test, fallbackItem) => {
      for (const rel of Array.isArray(releases) ? releases : []) {
        const asset = (rel.assets ?? []).find((a) => test(String(a.name)));
        if (asset?.browser_download_url) {
          return { ok: true, url: asset.browser_download_url, name: asset.name, size: Number(asset.size) || 0, version: rel.tag_name || rel.name || '' };
        }
      }
      return fallbackItem;
    };
    const data = {
      windows: pick((n) => /\.exe$/i.test(n), fallback.windows),
      mac: pick((n) => /\.dmg$/i.test(n), fallback.mac),
      linux: pick((n) => /\.AppImage$/i.test(n) && !isArm(n), fallback.linux),
      linuxDeb: pick((n) => /\.deb$/i.test(n) && !isArm(n), fallback.linuxDeb),
      linuxArm64: pick((n) => /\.AppImage$/i.test(n) && isArm(n), fallback.linuxArm64),
      linuxDebArm64: pick((n) => /\.deb$/i.test(n) && isArm(n), fallback.linuxDebArm64),
      source: RELEASE_PAGE,
    };
    downloadCache = { at: Date.now(), data };
    return data;
  } catch {
    downloadCache = { at: Date.now(), data: fallback };
    return fallback;
  }
}

// install.sh: ein Befehl für Linux (curl -fsSL <ApeX>/install.sh | bash). Adresse und Version werden eingesetzt.
let installScriptRaw = null;
export async function renderInstallScript(origin) {
  if (installScriptRaw == null) installScriptRaw = await readFile(new URL('../public/install.sh', import.meta.url), 'utf8');
  const safe = /^https?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?$/.test(String(origin)) ? String(origin) : 'https://apex-vertex.onrender.com';
  return installScriptRaw.replaceAll('__ORIGIN__', safe).replaceAll('__TAG__', FALLBACK_RELEASE).replaceAll('__VERSION__', FALLBACK_VERSION);
}

export function resetDownloadCache() { downloadCache = { at: 0, data: null }; }

export const desktop = Router();
desktop.use((req, res, next) => {
  if (!desktopEnabled()) return next(new HttpError(404, t('Nicht gefunden.', 'Not found.')));
  res.set('Cache-Control', 'no-store');
  next();
});

desktop.get('/downloads', wrap(async (_req, res) => {
  res.json(await listDesktopDownloads());
}));

// Auto-Update (electron-updater, generischer Anbieter): latest*.yml und Installer kommen von GitHub-Releases (desktop-v*).
// stable = nur normale Releases, beta = auch Vorabversionen. Antwort ist eine Weiterleitung zur Datei auf GitHub.
let updCache = { at: 0, list: null };
desktop.get('/update/:channel/:file', wrap(async (req, res) => {
  const channel = req.params.channel === 'beta' ? 'beta' : 'stable';
  let file = String(req.params.file);
  if (!/^[\w.\-]{3,120}$/.test(file)) throw new HttpError(400, 'bad file');
  file = file.replace(/^beta(-linux(-arm64)?)?\.yml$/, (_m, l) => `latest${l || ''}.yml`);
  if (Date.now() - updCache.at > 5 * 60 * 1000 || !updCache.list) {
    try {
      const r = await fetch(GH_RELEASES, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'apex-desktop' }, signal: AbortSignal.timeout(8000) });
      if (r.ok) updCache = { at: Date.now(), list: await r.json() };
    } catch { /* alter Stand */ }
  }
  for (const rel of Array.isArray(updCache.list) ? updCache.list : []) {
    if (!/^desktop-v/.test(String(rel.tag_name)) || rel.draft || (rel.prerelease && channel !== 'beta')) continue;
    const a = (rel.assets ?? []).find((x) => x.name === file);
    if (a?.browser_download_url) return res.redirect(302, a.browser_download_url);
    if (/\.yml$/.test(file)) break; // neueste passende Version hat keine Update-Datei → kein Update
  }
  // GitHub-API nicht erreichbar (z. B. Ratenlimit von Render aus): Windows-Dateien der bekannten Version liefern,
  // damit die automatische Aktualisierung trotzdem funktioniert. Linux/macOS bleiben ohne Update.
  if (!Array.isArray(updCache.list) && channel === 'stable' && (file === 'latest.yml' || new RegExp(`^ApeX-Setup-${WIN_VERSION.replace(/\./g, '\\.')}\\.exe(\\.blockmap)?$`).test(file))) {
    return res.redirect(302, `https://github.com/vertex-vais/vais/releases/download/${FALLBACK_WIN_RELEASE}/${file}`);
  }
  throw new HttpError(404, t('Kein Update gefunden.', 'No update found.'));
}));

desktop.post('/pair/start', wrap(async (req, res) => {
  limit(`start:${req.ip}`, 10, 60 * 60 * 1000);
  await run('DELETE FROM desktop_pairings WHERE expires_at < ?', Date.now() - PAIR_TTL_MS);
  const code = await newCode();
  const id = randomBytes(12).toString('base64url');
  const pollSecret = randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + PAIR_TTL_MS;
  await run('INSERT INTO desktop_pairings (id, code_hash, poll_hash, name, user_id, delivered, expires_at, created_at) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)',
    id, sha(code), sha(pollSecret), cleanName(req.body?.name), expiresAt, Date.now());
  const qrPayload = `apex://pair/v1/${code}`;
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { margin: 1, width: 280, errorCorrectionLevel: 'M' });
  res.json({ pairId: id, pollSecret, code, expiresAt, qrPayload, qrDataUrl });
}));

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
  const done = await run('UPDATE desktop_pairings SET delivered = 1 WHERE id = ? AND delivered = 0', row.id);
  if (done?.rowsAffected === 0) throw new HttpError(410, t('Schon abgeholt.', 'Already collected.'));
  await run('INSERT INTO desktop_devices (user_id, name, token_hash, created_at, last_seen, revoked_at, preview_enabled, permission) VALUES (?, ?, ?, ?, ?, NULL, 0, ?)',
    Number(row.user_id), row.name, sha(token), Date.now(), Date.now(), 'ask');
  const user = await get('SELECT email FROM users WHERE id = ?', Number(row.user_id));
  res.json({ token, user: user?.email ?? '', device: row.name });
}));

desktop.get('/whoami', wrap(async (req, res) => {
  const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const d = await deviceForToken(token);
  if (!d) throw new HttpError(401, t('Gerät nicht (mehr) gekoppelt.', 'Device not (or no longer) paired.'));
  res.json({ user: d.email, device: d.name, id: Number(d.id), permission: d.permission || 'ask', preview: !!Number(d.preview_enabled) });
}));

const signedIn = wrap(async (req, res, next) => {
  req.user = await currentUser(req);
  if (!req.user) throw new HttpError(401, t('Bitte melde dich erneut an.', 'Please sign in again.'));
  next();
});

const botUser = wrap(async (req, res, next) => {
  req.user = await currentUser(req);
  if (!req.user) throw new HttpError(401, t('Bitte melde dich erneut an.', 'Please sign in again.'));
  assertApexBot(req.user);
  next();
});

// Angemeldet im Browser (Cookie) ODER die Desktop-App mit ihrem Geräte-Schlüssel (Bearer apxd_…)
const botAccess = wrap(async (req, res, next) => {
  const bearer = String(req.headers.authorization ?? '').match(/^Bearer\s+(apxd_[\w-]{20,100})$/i)?.[1];
  if (bearer) {
    const d = await deviceForToken(bearer);
    if (!d) throw new HttpError(401, t('Dieser PC ist nicht (mehr) gekoppelt.', 'This PC is not (or no longer) paired.'));
    const user = await get('SELECT id, email, created_at, role, test_mode, plan, plan_until, train_off FROM users WHERE id = ? AND (blocked IS NULL OR blocked = 0)', d.user_id);
    if (!user) throw new HttpError(401, t('Konto nicht gefunden.', 'Account not found.'));
    req.user = user;
    req.device = d;
  } else {
    req.user = await currentUser(req);
    if (!req.user) throw new HttpError(401, t('Bitte melde dich erneut an.', 'Please sign in again.'));
    // Mitglied arbeitet im Server eines Besitzers – nur mit den Rechten seiner Rolle
    const srv = req.headers['x-apex-server'];
    if (srv) { const { actAsMember } = await import('./desktopMembers.js'); await actAsMember(req, srv); }
  }
  assertApexBot(req.user);
  next();
});

export const MAIN_BOT = Object.freeze({
  id: 0, name: 'ApeX', title: 'Haupt-Bot', description: 'Dein ApeX – arbeitet auf deinem PC, wenn du es erlaubst.',
  instructions: '', color: '#2563eb', main: true, face: 0,
});
const cleanFace = (v) => Math.max(0, Math.min(13, Number(v) || 0));
// Modell eines eigenen Bots: „apex“ oder eine eigene Verbindung des Kontos (own:<id>)
async function cleanModel(userId, v) {
  const m = String(v ?? 'apex');
  if (/^apex(:(fast|strong|code|vision|think|long))?$/.test(m)) return m;
  if (/^local:(opencode|gemini|claude|codex|qwen|ollama):[\w.\-/:@]{1,160}$/.test(m)) return m;
  const own = m.match(/^own:(\d+)(:[\w.\-/:]{1,120})?$/);
  if (!own) return 'apex';
  const row = await get("SELECT id FROM user_api_keys WHERE id = ? AND user_id = ? AND enabled = 1 AND provider != 'cursor'", Number(own[1]), userId);
  return row ? `own:${Number(row.id)}${own[2] || ''}` : 'apex';
}
const cleanColor = (v) => (/^#[0-9a-f]{6}$/i.test(String(v ?? '')) ? String(v).toLowerCase() : null);
function publicBot(r) {
  return {
    id: Number(r.id), name: r.name, title: r.title || '', description: r.description || '',
    instructions: r.instructions || '', color: r.color || '#6366f1', main: false,
    model: r.model || 'apex', face: Number(r.face) || 0,
    created: Number(r.created_at), updated: Number(r.updated_at),
  };
}
export async function listBots(userId) {
  const rows = await all('SELECT * FROM apex_bots WHERE user_id = ? AND deleted_at IS NULL ORDER BY id', userId);
  return [{ ...MAIN_BOT }, ...rows.map(publicBot)];
}
export async function botFor(userId, idRaw) {
  const id = Number(idRaw) || 0;
  if (id === 0) return { ...MAIN_BOT };
  const row = await get('SELECT * FROM apex_bots WHERE id = ? AND user_id = ? AND deleted_at IS NULL', id, userId);
  if (!row) throw new HttpError(404, t('Bot nicht gefunden.', 'Bot not found.'));
  return publicBot(row);
}

desktop.get('/bots', botAccess, wrap(async (req, res) => {
  res.json({ bots: await listBots(req.user.id) });
}));

// Handy-Übersicht: je Bot die letzte Nachricht (alle Threads) dieses PCs – für die Bot-Liste
desktop.get('/bot-overview', botAccess, wrap(async (req, res) => {
  const d = await ownDevice(req.user, req.query.deviceId, req.device);
  const last = await all(
    "SELECT bot_id, MAX(id) mid FROM desktop_messages WHERE device_id = ? AND user_id = ? AND role IN ('user','assistant') AND kind NOT IN ('log','approval') GROUP BY bot_id",
    d.id, req.user.id,
  );
  const overview = {};
  for (const r of last) {
    const m = await get('SELECT role, text, created_at FROM desktop_messages WHERE id = ?', Number(r.mid));
    if (m) overview[Number(r.bot_id)] = { role: m.role, text: String(m.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160), created: Number(m.created_at) };
  }
  res.json({ overview });
}));

desktop.post('/bots', botAccess, wrap(async (req, res) => {
  limit(`bots:${req.user.id}`, 30, 60 * 60 * 1000);
  const n = Number((await get('SELECT COUNT(*) n FROM apex_bots WHERE user_id = ? AND deleted_at IS NULL', req.user.id))?.n ?? 0);
  const { serverPrefs } = await import('./desktopServer.js');
  const cap = Math.min(MAX_BOTS, Number((await serverPrefs(req.user.id).catch(() => ({}))).botsMax) || MAX_BOTS);
  if (n >= cap) throw new HttpError(400, t(`Höchstens ${cap} eigene Bots.`, `At most ${cap} own bots.`));
  const name = cleanName(req.body?.name);
  if (!name || name === 'PC') throw new HttpError(400, t('Bitte gib dem Bot einen Namen.', 'Please give the bot a name.'));
  const now = Date.now();
  await run('INSERT INTO apex_bots (user_id, name, title, description, instructions, color, created_at, updated_at, model, face) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    req.user.id, name, cleanText(req.body?.title, 40), cleanText(req.body?.description, 400), cleanText(req.body?.instructions, 4000),
    cleanColor(req.body?.color) || BOT_COLORS[n % BOT_COLORS.length], now, now, await cleanModel(req.user.id, req.body?.model ?? (await (await import('./desktopMore.js')).botPrefs(req.user.id, -1)).defaultModel), cleanFace(req.body?.face));
  const row = await get('SELECT * FROM apex_bots WHERE user_id = ? ORDER BY id DESC', req.user.id);
  // Standardwerte für neue Bots (Servereinstellungen): Zugriff und Ersatzmodelle
  {
    const sp = await serverPrefs(req.user.id).catch(() => ({}));
    const init = {};
    if (sp.defaultAccess && sp.defaultAccess !== 'full') init.access = sp.defaultAccess;
    if (sp.defaultFallbacks?.length) { init.fallbacks = sp.defaultFallbacks; init.fallbackMode = 'auto'; }
    if (Object.keys(init).length) await run('INSERT INTO apex_bot_prefs (user_id, bot_id, prefs) VALUES (?, ?, ?) ON CONFLICT(user_id, bot_id) DO NOTHING', req.user.id, Number(row.id), JSON.stringify(init));
  }
  // Erste Nachricht des neuen Bots: Frage-Karte „Womit fangen wir an?“ (aus Name und Aufgabe)
  const dev = req.device ?? await get('SELECT * FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen DESC', req.user.id);
  if (dev) {
    const { startOptions } = await import('./desktopPlus.js');
    const q = startOptions(row.name, row.description || row.instructions);
    await run('INSERT INTO desktop_messages (device_id, user_id, role, text, kind, meta, created_at, bot_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      dev.id, req.user.id, 'assistant', q.intro, 'question', JSON.stringify(q), Date.now(), Number(row.id));
  }
  res.json({ bot: publicBot(row) });
}));

desktop.patch('/bots/:id', botAccess, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!id) throw new HttpError(400, t('ApeX ist der Haupt-Bot und lässt sich nicht ändern.', 'ApeX is the main bot and cannot be changed.'));
  const bot = await botFor(req.user.id, id);
  const b = req.body ?? {};
  const name = b.name !== undefined ? cleanName(b.name) : bot.name;
  await run('UPDATE apex_bots SET name = ?, title = ?, description = ?, instructions = ?, color = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    name,
    b.title !== undefined ? cleanText(b.title, 40) : bot.title,
    b.description !== undefined ? cleanText(b.description, 400) : bot.description,
    b.instructions !== undefined ? cleanText(b.instructions, 4000) : bot.instructions,
    (b.color !== undefined && cleanColor(b.color)) || bot.color,
    Date.now(), id, req.user.id);
  if (b.model !== undefined || b.face !== undefined) {
    await run('UPDATE apex_bots SET model = ?, face = ? WHERE id = ? AND user_id = ?',
      b.model !== undefined ? await cleanModel(req.user.id, b.model) : bot.model, b.face !== undefined ? cleanFace(b.face) : bot.face, id, req.user.id);
  }
  res.json({ bot: await botFor(req.user.id, id) });
}));

desktop.delete('/bots/:id', botAccess, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!id) throw new HttpError(400, t('ApeX ist der Haupt-Bot und kann nicht gelöscht werden.', 'ApeX is the main bot and cannot be deleted.'));
  await botFor(req.user.id, id);
  await run('UPDATE apex_bots SET deleted_at = ? WHERE id = ? AND user_id = ?', Date.now(), id, req.user.id);
  await run("UPDATE desktop_queue SET status = 'cancelled', finished_at = ? WHERE user_id = ? AND bot_id = ? AND status IN ('queued','paused')", Date.now(), req.user.id, id);
  res.json({ ok: true });
}));

// Die Desktop-App trennt sich selbst (Geräte-Schlüssel wird serverseitig ungültig)
desktop.post('/self/unpair', botAccess, wrap(async (req, res) => {
  if (!req.device) throw new HttpError(400, t('Nur aus der Desktop-App.', 'Only from the desktop app.'));
  await revokeDevice(req.user.id, req.device.id);
  res.json({ ok: true });
}));

async function revokeDevice(userId, id) {
  const done = await run('UPDATE desktop_devices SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL', Date.now(), id, userId);
  if (!done?.rowsAffected) throw new HttpError(404, t('Gerät nicht gefunden.', 'Device not found.'));
  await run("UPDATE desktop_queue SET status = 'cancelled', finished_at = ? WHERE device_id = ? AND status IN ('queued','running','paused')", Date.now(), id);
  sendToDevice(id, { type: 'revoked' });
  dropPreview(id);
  const set = sockets.get(id);
  if (set) for (const ws of set) try { ws.close(); } catch { /* egal */ }
}

desktop.post('/pair/confirm', signedIn, wrap(async (req, res) => {
  assertApexBot(req.user);
  limit(`confirm:${req.user.id}`, 8, 10 * 60 * 1000);
  let code = String(req.body?.code ?? '').replace(/\D/g, '');
  const payload = String(req.body?.qr ?? req.body?.payload ?? '');
  const fromQr = payload.match(/apex:\/\/pair\/v1\/(\d{6})/);
  if (fromQr) code = fromQr[1];
  if (code.length !== 6) throw new HttpError(400, t('Bitte den 6-stelligen Code eingeben oder den QR-Code scannen.', 'Please enter the 6-digit code or scan the QR code.'));
  const row = await get('SELECT * FROM desktop_pairings WHERE code_hash = ? AND expires_at > ? AND user_id IS NULL', sha(code), Date.now());
  if (!row) throw new HttpError(400, t('Der Code stimmt nicht oder ist abgelaufen. Hol auf dem PC einen neuen Code.', 'The code is wrong or has expired. Get a new code on the PC.'));
  const n = Number((await get('SELECT COUNT(*) n FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL', req.user.id))?.n ?? 0);
  if (n >= MAX_DEVICES) throw new HttpError(400, t(`Höchstens ${MAX_DEVICES} PCs. Trenne zuerst einen.`, `At most ${MAX_DEVICES} PCs. Disconnect one first.`));
  await run('UPDATE desktop_pairings SET user_id = ? WHERE id = ? AND user_id IS NULL', req.user.id, row.id);
  res.json({ ok: true, device: row.name });
}));

desktop.get('/access', signedIn, wrap(async (req, res) => {
  res.json({ ok: true, ...{ plan: planOf(req.user), apexBot: canUseApexBot(req.user), admin: isAdmin(req.user) || undefined } });
}));

function publicDevice(r) {
  return {
    id: Number(r.id),
    name: r.name,
    created: Number(r.created_at),
    lastSeen: r.last_seen ? Number(r.last_seen) : null,
    online: deviceOnline(r.id),
    preview: !!Number(r.preview_enabled),
    permission: r.permission || 'ask',
    platform: r.platform || null,
    kind: r.kind || 'pc',
  };
}

desktop.get('/devices', botAccess, wrap(async (req, res) => {
  const rows = await all('SELECT * FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY id', req.user.id);
  res.json({ devices: rows.map(publicDevice) });
}));

desktop.post('/devices/revoke', botUser, wrap(async (req, res) => {
  await revokeDevice(req.user.id, Number(req.body?.id));
  res.json({ ok: true });
}));

desktop.get('/state', botAccess, wrap(async (req, res) => {
  const d = await ownDevice(req.user, req.query.deviceId, req.device);
  const after = Number(req.query.after) || 0;
  const botId = Number(req.query.botId) || 0;
  const threadId = await threadFor(req.user.id, botId, req.query.threadId);
  const messages = (await all(
    'SELECT id, role, text, kind, meta, created_at FROM desktop_messages WHERE device_id = ? AND user_id = ? AND bot_id = ? AND thread_id = ? AND id > ? ORDER BY id DESC LIMIT 80',
    d.id, req.user.id, botId, threadId, after,
  )).reverse().map((m) => ({
    id: Number(m.id), role: m.role, text: m.text, kind: m.kind, meta: m.meta ? JSON.parse(m.meta) : null, created: Number(m.created_at),
  }));
  const queue = (await all('SELECT id, text, status, created_at FROM desktop_queue WHERE device_id = ? AND status IN (\'queued\',\'running\',\'paused\') ORDER BY id', d.id))
    .map((q) => ({ id: Number(q.id), text: q.text, status: q.status, created: Number(q.created_at) }));
  const approvals = (await all('SELECT id, summary, status, created_at FROM desktop_approvals WHERE device_id = ? AND status = \'pending\' ORDER BY id', d.id))
    .map((a) => ({ id: Number(a.id), summary: a.summary, created: Number(a.created_at) }));
  const paused = queue.some((q) => q.status === 'paused') || !!((await get('SELECT id FROM desktop_queue WHERE device_id = ? AND status = \'paused\'', d.id)));
  const frame = Number(d.preview_enabled) && latestPreview(d.id);
  const busy = await all("SELECT DISTINCT bot_id FROM desktop_queue WHERE device_id = ? AND status IN ('queued','running')", d.id);
  res.json({
    device: publicDevice(d),
    botId,
    threadId,
    working: busy.map((r) => Number(r.bot_id)),
    messages,
    queue,
    approvals,
    paused,
    preview: frame ? { at: frame.at, width: frame.width, height: frame.height } : null,
  });
}));

desktop.get('/preview', botAccess, wrap(async (req, res) => {
  const d = await ownDevice(req.user, req.query.deviceId, req.device);
  if (!Number(d.preview_enabled)) throw new HttpError(404, t('Die Bildschirm-Vorschau ist auf dem PC aus.', 'Screen preview is off on the PC.'));
  const frame = latestPreview(d.id);
  if (!frame) throw new HttpError(404, t('Noch kein Bild. Der PC muss verbunden und die Vorschau an sein.', 'No picture yet. The PC must be connected and preview turned on.'));
  const buf = Buffer.from(frame.base64, 'base64');
  res.set('Content-Type', frame.mime || 'image/jpeg');
  res.set('Cache-Control', 'no-store');
  res.send(buf);
}));

desktop.post('/queue', botAccess, wrap(async (req, res) => {
  const d = await ownDevice(req.user, req.body?.deviceId, req.device);
  const action = String(req.body?.action ?? '');
  const id = Number(req.body?.id);
  if (action === 'pause') {
    await run("UPDATE desktop_queue SET status = 'paused' WHERE device_id = ? AND status IN ('queued','running')", d.id);
    sendToDevice(d.id, { type: 'queue', action: 'pause' });
  } else if (action === 'continue' || action === 'resume') {
    await run("UPDATE desktop_queue SET status = 'queued' WHERE device_id = ? AND status = 'paused'", d.id);
    sendToDevice(d.id, { type: 'queue', action: 'resume' });
    const { kickQueue } = await import('./desktopBot.js');
    kickQueue(d.id).catch(() => {});
  } else if (action === 'cancel') {
    if (Number.isInteger(id)) {
      await run("UPDATE desktop_queue SET status = 'cancelled', finished_at = ? WHERE id = ? AND device_id = ? AND status IN ('queued','running','paused')", Date.now(), id, d.id);
    } else {
      await run("UPDATE desktop_queue SET status = 'cancelled', finished_at = ? WHERE device_id = ? AND status IN ('queued','running','paused')", Date.now(), d.id);
    }
    sendToDevice(d.id, { type: 'queue', action: 'cancel', id: Number.isInteger(id) ? id : undefined });
    sendToDevice(d.id, { type: 'control.end' });
  } else {
    throw new HttpError(400, t('Unbekannte Aktion.', 'Unknown action.'));
  }
  res.json({ ok: true });
}));

desktop.post('/approvals', botAccess, wrap(async (req, res) => {
  const d = await ownDevice(req.user, req.body?.deviceId, req.device);
  const id = Number(req.body?.id);
  const decision = req.body?.allow === true || req.body?.decision === 'allow' ? 'allow' : 'deny';
  const row = await get("SELECT * FROM desktop_approvals WHERE id = ? AND device_id = ? AND user_id = ? AND status = 'pending'", id, d.id, req.user.id);
  if (!row) throw new HttpError(404, t('Diese Freigabe gibt es nicht mehr.', 'This approval is no longer available.'));
  await run('UPDATE desktop_approvals SET status = ?, resolved_at = ? WHERE id = ?', decision, Date.now(), id);
  resolveApproval(id, decision);
  sendToDevice(d.id, { type: 'approval', id, decision });
  res.json({ ok: true, decision });
}));

desktop.post('/messages', botAccess, wrap(async (req, res) => {
  const d = await ownDevice(req.user, req.body?.deviceId, req.device);
  const text = cleanText(req.body?.text, 4000);
  if (!text) throw new HttpError(400, t('Bitte schreib eine Nachricht.', 'Please write a message.'));
  if (!deviceOnline(d.id)) throw new HttpError(409, t('Der PC ist gerade nicht verbunden. Öffne ApeX auf dem Computer und prüfe, dass er online ist.', 'The PC is not connected right now. Open ApeX on the computer and check that it is online.'));
  const { enqueueBotMessage } = await import('./desktopBot.js');
  const bot = await botFor(req.user.id, req.body?.botId);
  const threadId = await threadFor(req.user.id, Number(bot?.id) || 0, req.body?.threadId);
  const out = await enqueueBotMessage({ user: req.user, device: d, text, bot, threadId, actor: req.actor, noPc: req.asMember && !req.memberPerms.includes('pc') });
  res.json(out);
}));

// ── Kanäle: ein Chat mit mehreren Bots. Ohne @Name antwortet die Leitung, @Name den Genannten, @alle allen.
// Jeder Bot hat für den Kanal einen eigenen Thread („# Name“), damit seine anderen Chats sauber bleiben.
async function channelOf(userId, id) {
  const c = await get('SELECT * FROM apex_channels WHERE id = ? AND user_id = ? AND deleted_at IS NULL', Number(id), userId);
  if (!c) throw new HttpError(404, t('Kanal nicht gefunden.', 'Channel not found.'));
  const ids = JSON.parse(c.bot_ids || '[]').map(Number);
  const lead = ids.includes(Number(c.lead_bot_id)) ? Number(c.lead_bot_id) : ids[0];
  let map = {}; try { map = JSON.parse(c.thread_map || '{}') || {}; } catch { map = {}; }
  return { c, ids, lead, map };
}
export function channelTargets(text, bots, ids, lead) {
  const low = ` ${String(text).toLowerCase()} `;
  if (/(^|\s)@(alle|all|everyone)\b/.test(low)) return [...ids];
  const named = ids.filter((id) => { const b = bots.find((x) => x.id === id); return b && low.includes(`@${String(b.main ? 'apex' : b.name).toLowerCase()}`); });
  return named.length ? named : [lead];
}
desktop.get('/channels/:id/messages', botAccess, wrap(async (req, res) => {
  const d = await ownDevice(req.user, req.query.deviceId, req.device);
  const { c, ids, lead, map } = await channelOf(req.user.id, req.params.id);
  const rows = [];
  for (const bid of ids) {
    const th = Number(map[bid]) || 0; if (!th) continue;
    for (const m of await all("SELECT id, role, text, kind, meta, created_at FROM desktop_messages WHERE device_id = ? AND user_id = ? AND bot_id = ? AND thread_id = ? AND kind IN ('text','update','media') ORDER BY id DESC LIMIT 80", d.id, req.user.id, bid, th)) {
      rows.push({ id: Number(m.id), role: m.role, text: m.text, kind: m.kind, meta: m.meta ? JSON.parse(m.meta) : null, created: Number(m.created_at), botId: bid });
    }
  }
  rows.sort((a, b) => a.created - b.created || a.id - b.id);
  // Die eigene Nachricht an mehrere Bots nur einmal zeigen
  const out = []; for (const m of rows) { const dup = m.role === 'user' && out.some((o) => o.role === 'user' && o.text === m.text && Math.abs(o.created - m.created) < 5000); if (!dup) out.push(m); }
  const busy = (await all("SELECT DISTINCT bot_id FROM desktop_queue WHERE device_id = ? AND status IN ('queued','running')", d.id)).map((r) => Number(r.bot_id)).filter((x) => ids.includes(x));
  res.json({ channel: { id: Number(c.id), name: c.name, botIds: ids, leadBotId: lead }, messages: out.slice(-120), working: busy });
}));
desktop.post('/channels/:id/messages', botAccess, wrap(async (req, res) => {
  const d = await ownDevice(req.user, req.body?.deviceId, req.device);
  const text = cleanText(req.body?.text, 4000);
  if (!text) throw new HttpError(400, t('Bitte schreib eine Nachricht.', 'Please write a message.'));
  if (!deviceOnline(d.id)) throw new HttpError(409, t('Der PC ist gerade nicht verbunden. Öffne ApeX auf dem Computer und prüfe, dass er online ist.', 'The PC is not connected right now. Open ApeX on the computer and check that it is online.'));
  const { c, ids, lead, map } = await channelOf(req.user.id, req.params.id);
  const bots = await listBots(req.user.id);
  const nameOf = (id) => { const b = bots.find((x) => x.id === id); return b ? (b.main ? 'ApeX' : b.name) : '?'; };
  const targets = channelTargets(text, bots, ids.filter((id) => bots.some((b) => b.id === id)), lead);
  const { enqueueBotMessage } = await import('./desktopBot.js');
  const queued = [];
  for (const bid of targets) {
    let th = Number(map[bid]) || 0;
    if (!th || !(await get('SELECT id FROM apex_threads WHERE id = ? AND user_id = ? AND bot_id = ?', th, req.user.id, bid))) {
      const ins = await run('INSERT INTO apex_threads (user_id, bot_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', req.user.id, bid, `# ${c.name}`.slice(0, 80), Date.now(), Date.now());
      th = Number(ins.lastInsertRowid); map[bid] = th;
      await run('UPDATE apex_channels SET thread_map = ? WHERE id = ?', JSON.stringify(map), c.id);
    }
    const bot = await botFor(req.user.id, bid);
    const r = await enqueueBotMessage({ user: req.user, device: d, text, bot, threadId: th, actor: req.actor, noPc: req.asMember && !req.memberPerms.includes('pc'),
      channel: { id: Number(c.id), name: c.name, bots: ids.map(nameOf), lead: nameOf(lead), me: nameOf(bid) } });
    queued.push({ botId: bid, queued: r.queued });
  }
  res.json({ ok: true, targets, queued });
}));

const { registerDesktopPlus } = await import('./desktopPlus.js');
registerDesktopPlus(desktop, { botAccess, botUser, limit, cleanName, sendToDevice, deviceOnline, publicDeviceRow: publicDevice });
const { registerDesktopMore } = await import('./desktopMore.js');
registerDesktopMore(desktop, { botAccess, limit });
const { registerDesktopServer } = await import('./desktopServer.js');
registerDesktopServer(desktop, { botAccess, limit });
const { registerDesktopMembers } = await import('./desktopMembers.js');
registerDesktopMembers(desktop, { botAccess, limit });
const { registerDesktopLearn } = await import('./desktopLearn.js');
registerDesktopLearn(desktop, { botAccess });
const { registerDesktopVault } = await import('./desktopVault.js');
registerDesktopVault(desktop, { botAccess, limit });
const { registerDesktopRemote, onRemoteMessage, endRemoteForDevice } = await import('./desktopRemote.js');
registerDesktopRemote(desktop, { botAccess, limit, sendToDevice, deviceOnline });

desktop.use(errorHandler);

function parseClientMessage(raw) {
  let msg;
  try { msg = JSON.parse(String(raw)); } catch { return null; }
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return null;
  return msg;
}

export function attachDesktopWs(server) {
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/api/desktop/ws') return;
      if (!desktopEnabled()) { socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    } catch {
      socket.destroy();
    }
  });
  wss.on('connection', (ws) => {
    let device = null;
    const timer = setTimeout(() => { if (!device) ws.close(); }, 10_000);
    ws.on('message', (data) => {
      const msg = parseClientMessage(data);
      if (!msg) return;
      if (!device) {
        if (msg.type !== 'hello' || typeof msg.token !== 'string') { ws.close(); return; }
        deviceForToken(msg.token).then((d) => {
          if (!d) { ws.send(JSON.stringify({ type: 'revoked' })); ws.close(); return; }
          clearTimeout(timer);
          device = d;
          const permission = ['workspace', 'ask', 'full'].includes(msg.permission) ? msg.permission : (d.permission || 'ask');
          const previewOn = !!msg.previewEnabled;
          const tz = /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/.test(String(msg.tz ?? '')) ? String(msg.tz).slice(0, 60) : null;
          run(
            'UPDATE desktop_devices SET last_seen = ?, permission = ?, preview_enabled = ?, platform = ?, app_version = ?, tz = COALESCE(?, tz) WHERE id = ?',
            Date.now(), permission, previewOn ? 1 : 0, String(msg.platform ?? '').slice(0, 20), String(msg.version ?? '').slice(0, 20), tz, d.id,
          ).catch(() => {});
          d.permission = permission;
          d.preview_enabled = previewOn ? 1 : 0;
          attachSocket(d.id, ws);
          ws.send(JSON.stringify({ type: 'welcome', user: d.email, device: d.name, permission }));
        }).catch(() => ws.close());
        return;
      }
      onDeviceMessage(device, ws, msg);
    });
    ws.on('close', () => { clearTimeout(timer); if (device && !deviceOnline(device.id)) endRemoteForDevice(device.id); });
    ws.on('error', () => {});
  });
  return wss;
}

function onDeviceMessage(device, ws, msg) {
  if (msg.type === 'pong') return;
  if (msg.type.startsWith('remote.')) { onRemoteMessage(device, msg); return; }
  if (msg.type === 'preview.state') {
    const on = !!msg.enabled;
    run('UPDATE desktop_devices SET preview_enabled = ? WHERE id = ?', on ? 1 : 0, device.id).catch(() => {});
    device.preview_enabled = on ? 1 : 0;
    if (!on) dropPreview(device.id);
    return;
  }
  if (msg.type === 'preview.frame') {
    if (!device.preview_enabled) return;
    const b64 = String(msg.base64 ?? '');
    if (!b64 || b64.length > PREVIEW_MAX_CHARS) return;
    if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) return;
    previews.set(Number(device.id), {
      mime: msg.mime === 'image/png' ? 'image/png' : 'image/jpeg',
      base64: b64.replace(/\s/g, ''),
      width: Number(msg.width) || 0,
      height: Number(msg.height) || 0,
      at: Date.now(),
    });
    return;
  }
  if (msg.type === 'control.stop') {
    import('./desktopBot.js').then((m) => m.onDeviceStop(device, String(msg.reason ?? 'Not-Aus'))).catch(() => {});
    return;
  }
  if (msg.type === 'result') {
    import('./desktopBot.js').then((m) => m.onDeviceResult(device, msg)).catch(() => {});
    return;
  }
  if (msg.type === 'log') {
    const text = cleanText(msg.text, 250);
    if (!text) return;
    run(
      "INSERT INTO desktop_messages (device_id, user_id, role, text, kind, meta, created_at) VALUES (?, ?, 'system', ?, 'log', NULL, ?)",
      device.id, device.user_id, text, Date.now(),
    ).catch(() => {});
    return;
  }
}

export const _test = { sockets, previews, attachSocket, PREVIEW_MAX_CHARS };
