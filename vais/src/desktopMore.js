// ApeX Bot 0.4 – weitere Server-Teile für die Desktop-App:
// Credits (nur für Bilder/Videos von Bots), Medien, Mobilverbindung (Telefone anmelden/trennen),
// Ordner und Kanäle, Marktplatz (Apps mit Token, Bot-Vorlagen).
import { createHash, randomBytes } from 'node:crypto';
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { HttpError, wrap, startSession } from './auth.js';
import { encryptSecret, decryptSecret } from './providerKeys.js';
import { templates, templateById, TEMPLATE_CATS } from './botTemplates.js';

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const WELCOME_CREDITS = 10;
const DEFAULT_PRICES = { image: 1, video: 5 };

await run(`CREATE TABLE IF NOT EXISTS apex_credits (
  user_id INTEGER PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0, welcome INTEGER NOT NULL DEFAULT 0,
  bots_may_use INTEGER NOT NULL DEFAULT 1, ask_first INTEGER NOT NULL DEFAULT 1, updated_at INTEGER)`);
await run('CREATE TABLE IF NOT EXISTS apex_credit_prices (kind TEXT PRIMARY KEY, price INTEGER NOT NULL)');
await run(`CREATE TABLE IF NOT EXISTS apex_credit_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, device_id INTEGER, bot_id INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL, prompt TEXT NOT NULL, price INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL)`);
await run(`CREATE TABLE IF NOT EXISTS apex_media (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL)`);
await run(`CREATE TABLE IF NOT EXISTS desktop_phone_codes (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, code_hash TEXT NOT NULL, kind TEXT NOT NULL,
  expires_at INTEGER NOT NULL, used_at INTEGER, revoked_at INTEGER, uses INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
await run('CREATE INDEX IF NOT EXISTS desktop_phone_codes_hash ON desktop_phone_codes (code_hash)');
await run(`CREATE TABLE IF NOT EXISTS apex_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, items TEXT NOT NULL DEFAULT '[]',
  collapsed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
await run(`CREATE TABLE IF NOT EXISTS apex_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, bot_ids TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL, deleted_at INTEGER)`);
try { await run('ALTER TABLE apex_channels ADD COLUMN lead_bot_id INTEGER'); } catch { /* gibt es schon */ }
try { await run('ALTER TABLE apex_channels ADD COLUMN thread_map TEXT'); } catch { /* gibt es schon */ }
await run(`CREATE TABLE IF NOT EXISTS apex_app_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, app TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
  secret_enc TEXT, url TEXT, created_at INTEGER NOT NULL)`);
try { await run('ALTER TABLE sessions ADD COLUMN via TEXT'); } catch { /* gibt es schon */ }

// ── Credits ──────────────────────────────────────
export async function creditsOf(userId) {
  let row = await get('SELECT * FROM apex_credits WHERE user_id = ?', userId);
  if (!row) {
    await run('INSERT OR IGNORE INTO apex_credits (user_id, balance, welcome, updated_at) VALUES (?, ?, 1, ?)', userId, WELCOME_CREDITS, Date.now());
    row = await get('SELECT * FROM apex_credits WHERE user_id = ?', userId);
  }
  return { balance: Number(row.balance), welcome: Number(row.welcome) ? WELCOME_CREDITS : 0, botsMayUse: !!Number(row.bots_may_use), askFirst: !!Number(row.ask_first) };
}
export async function priceOf(kind) {
  const r = await get('SELECT price FROM apex_credit_prices WHERE kind = ?', kind);
  return r ? Number(r.price) : (DEFAULT_PRICES[kind] ?? 1);
}
export async function chargeCredits(userId, amount) {
  await creditsOf(userId);
  const out = await run('UPDATE apex_credits SET balance = balance - ?, updated_at = ? WHERE user_id = ? AND balance >= ?', amount, Date.now(), userId, amount);
  return (out?.rowsAffected ?? 0) > 0;
}
export async function refundCredits(userId, amount) {
  await run('UPDATE apex_credits SET balance = balance + ?, updated_at = ? WHERE user_id = ?', amount, Date.now(), userId);
}
export async function grantCredits(userId, amount) { await creditsOf(userId); await refundCredits(userId, Math.trunc(amount)); return creditsOf(userId); }

export async function saveMedia(userId, kind, dataUrl) {
  const id = randomBytes(12).toString('base64url');
  await run('INSERT INTO apex_media (id, user_id, kind, data, created_at) VALUES (?, ?, ?, ?, ?)', id, userId, kind, dataUrl, Date.now());
  return id;
}

// Bild erzeugen (für Bot-Werkzeug und „Erlauben“ in der Karte): abbuchen, bei Fehler zurück.
let makeImageFn = null;
export function setImageMaker(fn) { makeImageFn = fn; }
async function defaultImage(prompt) {
  const { listModels, rankModels, generateImage } = await import('./models.js');
  const list = (await listModels()).filter((m) => m.caps.includes('image') && !m.busy && !m.paid);
  let lastErr = null;
  for (const m of rankModels('image', list, { cap: 'image' }).slice(0, 3)) {
    try { const img = await generateImage({ model: m.id, prompt }); if (img) return img; } catch (err) { lastErr = err; }
  }
  throw lastErr ?? new Error('no image');
}
export async function runMediaJob({ userId, deviceId, botId, kind, prompt, addMessage }) {
  const price = await priceOf(kind);
  if (kind === 'video') return { ok: false, error: t('Videos kommen bald.', 'Videos are coming soon.') };
  if (!(await chargeCredits(userId, price))) return { ok: false, error: t('Nicht genug Credits.', 'Not enough credits.'), needCredits: true };
  try {
    const img = await (makeImageFn ?? defaultImage)(prompt);
    if (!img) throw new Error('empty');
    const mediaId = await saveMedia(userId, kind, img);
    await addMessage({ deviceId, userId, role: 'assistant', text: clean(prompt, 300), kind: 'media', meta: { mediaId, type: kind, price }, botId });
    return { ok: true, mediaId, price };
  } catch {
    await refundCredits(userId, price);
    return { ok: false, error: t('Das Bild hat nicht geklappt. Die Credits sind zurück.', 'The image did not work. Credits were refunded.') };
  }
}
// Vom Bot-Werkzeug: fragt nach (Karte), wenn eingestellt oder nicht erlaubt/zu wenig
export async function botWantsMedia({ userId, deviceId, botId, kind, prompt, addMessage }) {
  const c = await creditsOf(userId);
  const price = await priceOf(kind);
  if (kind === 'video') return { ok: false, error: 'Videos sind noch nicht verfügbar.' };
  const sp = await botPrefs(userId, -1); const askAbove = Number.isInteger(sp.creditsAskAbove) ? sp.creditsAskAbove : 50;
  if (c.botsMayUse && !c.askFirst && c.balance >= price && price <= askAbove) return runMediaJob({ userId, deviceId, botId, kind, prompt, addMessage });
  const { lastInsertRowid } = await run("INSERT INTO apex_credit_requests (user_id, device_id, bot_id, kind, prompt, price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    userId, deviceId, botId, kind, clean(prompt, 1500), price, Date.now());
  const reqId = Number(lastInsertRowid);
  await addMessage({ deviceId, userId, role: 'assistant', text: clean(prompt, 300), kind: 'credit', meta: { requestId: reqId, type: kind, price, balance: c.balance }, botId });
  return { ok: true, waiting: true, hint: 'The person was asked to approve the credits. Tell them briefly that the image starts once they allow it.' };
}

const PLATFORM = (dev) => (/iPhone|iPad/.test(dev) ? 'ios' : /Android/.test(dev) ? 'android' : 'web');

await run(`CREATE TABLE IF NOT EXISTS apex_bot_prefs (user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL, prefs TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (user_id, bot_id))`);
await run(`CREATE TABLE IF NOT EXISTS apex_bot_memories (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL)`);
await run(`CREATE TABLE IF NOT EXISTS apex_bot_files (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'file', created_at INTEGER NOT NULL)`);

const PREF_KEYS = { chatColor: 20, fallback: 20, voiceTalk: 40, ttsVoice: 80, instructions: 4000 };
export async function botPrefs(userId, botId) {
  const r = await get('SELECT prefs FROM apex_bot_prefs WHERE user_id = ? AND bot_id = ?', userId, Number(botId) || 0);
  try { return JSON.parse(r?.prefs || '{}'); } catch { return {}; }
}
// Wissen für den Bot-Prompt: Erinnerungen, Dateien, Tabellen (gekürzt)
export async function botKnowledge(userId, botId) {
  const mem = await all('SELECT text FROM apex_bot_memories WHERE user_id = ? AND bot_id = ? ORDER BY id DESC LIMIT 30', userId, botId);
  const files = await all('SELECT name, content, kind FROM apex_bot_files WHERE user_id = ? AND bot_id = ? ORDER BY id DESC LIMIT 10', userId, botId);
  const prefs = await botPrefs(userId, botId);
  let out = '';
  if (prefs.instructions && !botId) out += `\nAnweisungen der Person:\n${prefs.instructions}`;
  if (mem.length) out += `\nErinnerungen:\n${mem.map((m) => `- ${m.text}`).join('\n')}`;
  let room = 12000;
  for (const f of files) { const isImg = /^data:image\//.test(String(f.content)); const part = isImg ? '(Bild, Inhalt nicht lesbar)' : String(f.content).slice(0, Math.max(0, room)); room -= part.length; if (part) out += `\n${f.kind === 'table' ? 'Tabelle' : 'Datei'} „${f.name}“:\n${part}`; }
  return out;
}
export async function addMemory(userId, botId, text) {
  const n = Number((await get('SELECT COUNT(*) n FROM apex_bot_memories WHERE user_id = ? AND bot_id = ?', userId, botId))?.n ?? 0);
  const sp = await botPrefs(userId, -1); const max = Number.isInteger(sp.memPerBot) ? sp.memPerBot : 256;
  if (n >= max) return false;
  await run('INSERT INTO apex_bot_memories (user_id, bot_id, text, created_at) VALUES (?, ?, ?, ?)', userId, botId, clean(text, 500), Date.now());
  return true;
}
export async function writeTable(userId, botId, name, csv) {
  const nm = clean(name, 60); const content = String(csv ?? '').slice(0, 50_000);
  const row = await get("SELECT id FROM apex_bot_files WHERE user_id = ? AND bot_id = ? AND kind = 'table' AND name = ?", userId, botId, nm);
  if (row) await run('UPDATE apex_bot_files SET content = ?, size = ? WHERE id = ?', content, Buffer.byteLength(content), row.id);
  else await run("INSERT INTO apex_bot_files (user_id, bot_id, name, content, size, kind, created_at) VALUES (?, ?, ?, ?, ?, 'table', ?)", userId, botId, nm, content, Buffer.byteLength(content), Date.now());
}

// ── Freunde einladen (Belohnung = Credits, keine Zahlungen) ──
export const REF_BONUS = 5;
await run('CREATE TABLE IF NOT EXISTS apex_ref_codes (user_id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL)');
await run('CREATE TABLE IF NOT EXISTS apex_ref_uses (friend_id INTEGER PRIMARY KEY, inviter_id INTEGER NOT NULL, ip TEXT, rewarded INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)');
export async function referralCode(userId) {
  const r = await get('SELECT code FROM apex_ref_codes WHERE user_id = ?', userId);
  if (r) return r.code;
  const code = randomBytes(6).toString('base64url');
  await run('INSERT OR IGNORE INTO apex_ref_codes (user_id, code) VALUES (?, ?)', userId, code);
  return (await get('SELECT code FROM apex_ref_codes WHERE user_id = ?', userId))?.code;
}
export async function noteReferral(friendId, code, ip) {
  if (!/^[\w-]{6,16}$/.test(String(code || ''))) return;
  const inv = await get('SELECT user_id FROM apex_ref_codes WHERE code = ?', String(code));
  if (!inv || Number(inv.user_id) === Number(friendId)) return;
  const fromIp = ip ? Number((await get('SELECT COUNT(*) n FROM apex_ref_uses WHERE inviter_id = ? AND ip = ?', inv.user_id, String(ip)))?.n ?? 0) : 0;
  const total = Number((await get('SELECT COUNT(*) n FROM apex_ref_uses WHERE inviter_id = ?', inv.user_id))?.n ?? 0);
  if (fromIp >= 1 || total >= 50) return; // gegen Missbrauch: ein Konto pro Netz, höchstens 50 Freunde
  await run('INSERT OR IGNORE INTO apex_ref_uses (friend_id, inviter_id, ip, created_at) VALUES (?, ?, ?, ?)', friendId, inv.user_id, ip ? String(ip) : null, Date.now());
}
export async function rewardReferral(friendId) {
  const r = await get('SELECT * FROM apex_ref_uses WHERE friend_id = ? AND rewarded = 0', friendId);
  if (!r) return;
  const done = await run('UPDATE apex_ref_uses SET rewarded = 1 WHERE friend_id = ? AND rewarded = 0', friendId);
  if ((done?.rowsAffected ?? 1) === 0) return;
  await grantCredits(Number(friendId), REF_BONUS);
  await grantCredits(Number(r.inviter_id), REF_BONUS);
}

// ── Marktplatz: Apps ─────────────────────────────
// real: Token wird geprüft, verschlüsselt gespeichert, als Werkzeug für Bots angeboten. soon: noch nicht verbindbar.
export const APPS = [
  { id: 'slack', cat: 'productivity', name: 'Slack', field: 'token', check: async (s) => { const r = await fetch('https://slack.com/api/auth.test', { headers: { Authorization: `Bearer ${s}` } }); const j = await r.json(); if (!j.ok) throw new Error(j.error); return j.team || 'Slack'; } },
  { id: 'discord', cat: 'productivity', name: 'Discord', field: 'token', check: async (s) => { const r = await fetch('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bot ${s}` } }); if (!r.ok) throw new Error(String(r.status)); return (await r.json()).username; } },
  { id: 'telegram', cat: 'productivity', name: 'Telegram', field: 'token', check: async (s) => { const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(s)}/getMe`); const j = await r.json(); if (!j.ok) throw new Error('token'); return `@${j.result.username}`; } },
  { id: 'github', cat: 'productivity', name: 'GitHub', field: 'token', check: async (s) => { const r = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${s}`, 'User-Agent': 'ApeX-Bot' } }); if (!r.ok) throw new Error(String(r.status)); return (await r.json()).login; } },
  { id: 'whatsapp', cat: 'productivity', name: 'WhatsApp', soon: true },
  { id: 'gcal', cat: 'productivity', name: 'Google Kalender', soon: true },
  { id: 'gmail', cat: 'productivity', name: 'Gmail', soon: true },
  { id: 'notion', cat: 'docs', name: 'Notion', field: 'token', check: async (s) => { const r = await fetch('https://api.notion.com/v1/users/me', { headers: { Authorization: `Bearer ${s}`, 'Notion-Version': '2022-06-28' } }); if (!r.ok) throw new Error(String(r.status)); return (await r.json()).name || 'Notion'; } },
  { id: 'gdrive', cat: 'docs', name: 'Google Drive', soon: true },
  { id: 'dropbox', cat: 'docs', name: 'Dropbox', soon: true },
  { id: 'onedrive', cat: 'docs', name: 'OneDrive', soon: true },
];
const safeUrl = (u) => { try { const x = new URL(String(u)); if (x.protocol !== 'https:') return null; if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(x.hostname) || x.hostname.endsWith('.internal')) return null; return x.toString(); } catch { return null; } };
let checkOverride = null;
export function setAppCheck(fn) { checkOverride = fn; }

export async function appsFor(userId) {
  return all('SELECT id, app, label, url FROM apex_app_links WHERE user_id = ? ORDER BY id', userId);
}
// Werkzeug für Bots: use_app
export async function useApp(userId, { app, action, args = {} }) {
  const row = await get('SELECT * FROM apex_app_links WHERE user_id = ? AND (app = ? OR (app = ? AND label = ?)) ORDER BY id DESC', userId, app, 'custom', app);
  if (!row) return { ok: false, error: 'App ist nicht verbunden. Bitte im Marktplatz verbinden.' };
  const s = decryptSecret(row.secret_enc) || '';
  const j = async (r) => { const txt = await r.text(); return { ok: r.ok, status: r.status, data: txt.slice(0, 6000) }; };
  try {
    if (row.app === 'telegram' && action === 'send_message') return j(await fetch(`https://api.telegram.org/bot${encodeURIComponent(s)}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: args.chat_id, text: clean(args.text, 4000) }) }));
    if (row.app === 'telegram' && action === 'get_updates') return j(await fetch(`https://api.telegram.org/bot${encodeURIComponent(s)}/getUpdates?limit=20`));
    if (row.app === 'discord' && action === 'send_message') return j(await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(args.channel_id)}/messages`, { method: 'POST', headers: { Authorization: `Bot ${s}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: clean(args.text, 1900) }) }));
    if (row.app === 'slack' && action === 'send_message') return j(await fetch('https://slack.com/api/chat.postMessage', { method: 'POST', headers: { Authorization: `Bearer ${s}`, 'content-type': 'application/json' }, body: JSON.stringify({ channel: args.channel, text: clean(args.text, 4000) }) }));
    if (row.app === 'github' && action === 'get') { const p = String(args.path || '/user'); if (!/^\/[\w\-./?=&%]*$/.test(p)) return { ok: false, error: 'bad path' }; return j(await fetch(`https://api.github.com${p}`, { headers: { Authorization: `Bearer ${s}`, 'User-Agent': 'ApeX-Bot' } })); }
    if (row.app === 'notion' && action === 'search') return j(await fetch('https://api.notion.com/v1/search', { method: 'POST', headers: { Authorization: `Bearer ${s}`, 'Notion-Version': '2022-06-28', 'content-type': 'application/json' }, body: JSON.stringify({ query: clean(args.query, 200), page_size: 10 }) }));
    if (row.app === 'custom' && action === 'request') {
      const url = safeUrl(row.url); if (!url) return { ok: false, error: 'bad url' };
      const target = args.path ? new URL(String(args.path).replace(/^\/*/, ''), url.endsWith('/') ? url : `${url}/`).toString() : url;
      if (!target.startsWith(new URL(url).origin)) return { ok: false, error: 'bad path' };
      return j(await fetch(target, { method: args.method === 'POST' ? 'POST' : 'GET', headers: { ...(s ? { Authorization: `Bearer ${s}` } : {}), 'content-type': 'application/json' }, body: args.method === 'POST' ? JSON.stringify(args.body ?? {}) : undefined }));
    }
    return { ok: false, error: 'Diese Aktion gibt es für die App nicht.' };
  } catch (err) { return { ok: false, error: String(err.message || err).slice(0, 200) }; }
}

await run(`CREATE TABLE IF NOT EXISTS apex_template_submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, instructions TEXT NOT NULL, color TEXT, face INTEGER, status TEXT NOT NULL DEFAULT 'review', created_at INTEGER NOT NULL)`);
await run(`CREATE TABLE IF NOT EXISTS apex_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL)`);
export async function audit(userId, text) { await run('INSERT INTO apex_audit (user_id, text, created_at) VALUES (?, ?, ?)', userId, clean(text, 300), Date.now()).catch(() => {}); }

// ApeX-eigene Modelle: nur eigene Namen, die Zuordnung bleibt auf dem Server.
export const APEX_MODELS = [
  { id: 'apex', task: 'agent', tag: 'free' }, { id: 'apex:fast', task: 'helper', tag: 'fast' }, { id: 'apex:strong', task: 'agent', tag: 'strong' },
  { id: 'apex:code', task: 'code', tag: 'code' }, { id: 'apex:vision', task: 'vision', tag: 'vision' }, { id: 'apex:think', task: 'reasoning', tag: 'strong' },
  { id: 'apex:long', task: 'agent', tag: 'long' }, { id: 'apex:image', task: 'image', tag: 'image' },
];
const PROVIDER_BASE = { openai: 'https://api.openai.com/v1', groq: 'https://api.groq.com/openai/v1', openrouter: 'https://openrouter.ai/api/v1', mistral: 'https://api.mistral.ai/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta/openai', cerebras: 'https://api.cerebras.ai/v1' };
const liveCache = new Map();
async function liveModels(userId, keyId) {
  const hit = liveCache.get(keyId); if (hit && Date.now() - hit.at < 10 * 60_000) return hit.list;
  const r = await get('SELECT provider, secret, base_url, model_name FROM user_api_keys WHERE id = ? AND user_id = ? AND enabled = 1', keyId, userId);
  if (!r) throw new HttpError(404, t('Verbindung nicht gefunden.', 'Connection not found.'));
  const base = r.base_url || PROVIDER_BASE[r.provider];
  let list = r.model_name ? [r.model_name] : [];
  if (base) {
    try {
      const key = decryptSecret(r.secret);
      const res = await fetch(`${String(base).replace(/\/$/, '')}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
      if (res.ok) { const j = await res.json(); list = [...new Set([...list, ...(j.data || j.models || []).map((m) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean)])].slice(0, 400); }
    } catch { /* nur gespeichertes Modell */ }
  }
  liveCache.set(keyId, { at: Date.now(), list });
  return list;
}
const PREF_ENUMS = { access: ['full', 'ask', 'read', 'none'], notify: ['default', 'all', 'mentions', 'none'], fallbackMode: ['auto', 'ask', 'off'], voiceTalk: ['default', 'off'] };

await run(`CREATE TABLE IF NOT EXISTS apex_feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, version TEXT, log TEXT, created_at INTEGER NOT NULL)`);
// Neuigkeiten der App (neueste zuerst, einfache Sprache)
const NEWS = () => [
  { id: 4, date: '2026-12-07', title: t('ApeX Bot 0.4: neues Fenster', 'ApeX Bot 0.4: new window'), text: t('Neuer erster Start, Bots mit Gesichtern, Routinen, Aufgaben, Marktplatz, Credits für Bilder und viele neue Einstellungen.', 'New first start, bots with faces, routines, tasks, marketplace, credits for images and many new settings.') },
  { id: 3, date: '2026-12-07', title: t('Neue Einstellungen mit Suche', 'New settings with search'), text: t('Alle Einstellungen in Kategorien, mit Suchfeld.', 'All settings in categories, with a search field.') },
  { id: 2, date: '2026-12-07', title: t('Telefone verbinden', 'Connect phones'), text: t('Mit QR-Code oder Einmalcode meldest du dein Telefon an – und trennst es mit einem Klick.', 'Sign in your phone with a QR code or one-time code – and disconnect it with one click.') },
  { id: 1, date: '2026-12-02', title: t('ApeX Desktop 0.3: neu gebaut', 'ApeX Desktop 0.3: rebuilt'), text: t('Bots links, Chat in der Mitte, Einstellungen rechts.', 'Bots on the left, chat in the middle, settings on the right.') },
];

export function registerDesktopMore(desktop, h) {
  const { botAccess, limit } = h;
  const u = (req) => req.user.id;

  desktop.get('/referral', botAccess, wrap(async (req, res) => {
    const code = await referralCode(u(req));
    const friends = await all('SELECT r.rewarded, r.created_at, u.email FROM apex_ref_uses r LEFT JOIN users u ON u.id = r.friend_id WHERE r.inviter_id = ? ORDER BY r.created_at DESC', u(req));
    const earned = friends.filter((f) => Number(f.rewarded)).length * REF_BONUS;
    res.json({ code, url: `${process.env.PUBLIC_URL || 'https://apex-vertex.onrender.com'}/?ref=${code}`, bonus: REF_BONUS, balance: (await creditsOf(u(req))).balance, earned,
      friends: friends.map((f) => ({ name: String(f.email || '').replace(/^(.{2}).*(@.*)$/, '$1…$2'), active: !!Number(f.rewarded), since: Number(f.created_at) })) });
  }));
  desktop.get('/news', botAccess, wrap(async (_req, res) => res.json({ news: NEWS() })));
  desktop.post('/feedback', botAccess, wrap(async (req, res) => {
    limit(`feedback:${u(req)}`, 10, 60 * 60 * 1000);
    const kind = req.body?.kind === 'problem' ? 'problem' : 'feedback';
    const text = String(req.body?.text ?? '').trim().slice(0, 4000);
    if (!text) throw new HttpError(400, t('Bitte schreib kurz, worum es geht.', 'Please write briefly what it is about.'));
    const log = Array.isArray(req.body?.log) ? req.body.log.map((l) => String(l).slice(0, 300)).slice(-60).join('\n') : null;
    await run('INSERT INTO apex_feedback (user_id, kind, text, version, log, created_at) VALUES (?, ?, ?, ?, ?, ?)', u(req), kind, text, clean(req.body?.version, 30), kind === 'problem' ? log : null, Date.now());
    res.json({ ok: true });
  }));
  // Credits
  desktop.get('/credits', botAccess, wrap(async (req, res) => res.json({ ...(await creditsOf(u(req))), prices: { image: await priceOf('image'), video: await priceOf('video') } })));
  desktop.patch('/credits', botAccess, wrap(async (req, res) => {
    await creditsOf(u(req));
    if (req.body?.botsMayUse !== undefined) await run('UPDATE apex_credits SET bots_may_use = ? WHERE user_id = ?', req.body.botsMayUse ? 1 : 0, u(req));
    if (req.body?.askFirst !== undefined) await run('UPDATE apex_credits SET ask_first = ? WHERE user_id = ?', req.body.askFirst ? 1 : 0, u(req));
    res.json(await creditsOf(u(req)));
  }));
  desktop.post('/credits/requests/:id', botAccess, wrap(async (req, res) => {
    const r = await get("SELECT * FROM apex_credit_requests WHERE id = ? AND user_id = ? AND status = 'pending'", Number(req.params.id), u(req));
    if (!r) throw new HttpError(404, t('Diese Anfrage gibt es nicht mehr.', 'This request is no longer available.'));
    const act = String(req.body?.action);
    if (act === 'skip') { await run("UPDATE apex_credit_requests SET status = 'skipped' WHERE id = ?", r.id); return res.json({ ok: true }); }
    if (act === 'never') await run('UPDATE apex_credits SET ask_first = 0, bots_may_use = 1 WHERE user_id = ?', u(req));
    await run("UPDATE apex_credit_requests SET status = 'approved' WHERE id = ?", r.id);
    const { addMessage } = await import('./desktopBot.js');
    const out = await runMediaJob({ userId: u(req), deviceId: r.device_id, botId: r.bot_id, kind: r.kind, prompt: r.prompt, addMessage });
    if (!out.ok) await addMessage({ deviceId: r.device_id, userId: u(req), role: 'assistant', text: out.error, botId: r.bot_id });
    res.json(out);
  }));
  desktop.get('/media/:id', botAccess, wrap(async (req, res) => {
    const m = await get('SELECT kind, data FROM apex_media WHERE id = ? AND user_id = ?', String(req.params.id), u(req));
    if (!m) throw new HttpError(404, t('Nicht gefunden.', 'Not found.'));
    res.json({ kind: m.kind, dataUrl: m.data });
  }));

  // Mobilverbindung
  desktop.get('/phones', botAccess, wrap(async (req, res) => {
    const rows = await all('SELECT token_hash, created_at, last_seen, device, via FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen, created_at, 0) DESC', u(req), Date.now());
    const links = await all("SELECT id, created_at, expires_at, uses FROM desktop_phone_codes WHERE user_id = ? AND kind = 'link' AND revoked_at IS NULL AND expires_at > ? ORDER BY id DESC", u(req), Date.now());
    res.json({
      phones: rows.map((r) => ({ id: String(r.token_hash).slice(0, 16), device: r.device || '', platform: PLATFORM(r.device || ''), lastSeen: Number(r.last_seen || r.created_at || 0), via: r.via || null })),
      links: links.map((l) => ({ id: l.id, created: Number(l.created_at), expiresAt: Number(l.expires_at), uses: Number(l.uses) })),
    });
  }));
  desktop.post('/phones/revoke', botAccess, wrap(async (req, res) => {
    const id = String(req.body?.id ?? '');
    if (!/^[0-9a-f]{16}$/.test(id)) throw new HttpError(400, t('Ungültiges Gerät.', 'Invalid device.'));
    await run('DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?', u(req), id);
    await audit(u(req), `Telefon getrennt (${id.slice(0, 6)})`);
    res.json({ ok: true });
  }));
  desktop.post('/phones/code', botAccess, wrap(async (req, res) => {
    limit(`phonecode:${u(req)}`, 20, 60 * 60 * 1000);
    const kind = req.body?.kind === 'link' ? 'link' : 'once';
    const id = randomBytes(9).toString('base64url');
    const code = `${kind === 'link' ? 'apxl' : 'apxm'}_${randomBytes(18).toString('base64url')}`;
    const expiresAt = Date.now() + (kind === 'link' ? 90 * 86400_000 : 10 * 60_000);
    await run('INSERT INTO desktop_phone_codes (id, user_id, code_hash, kind, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, u(req), sha(code), kind, expiresAt, Date.now());
    const base = process.env.PUBLIC_URL || 'https://apex-vertex.onrender.com';
    await audit(u(req), kind === 'link' ? 'Dauerhafter Telefon-Link erstellt' : 'Telefon-Code erstellt');
    const url = `${base}/api/desktop/phone/open?c=${encodeURIComponent(code)}`;
    const QRCode = (await import('qrcode')).default;
    const qrDataUrl = await QRCode.toDataURL(url, { margin: 1, width: 260, errorCorrectionLevel: 'M' }).catch(() => null);
    res.json({ id, kind, url, qrDataUrl, expiresAt });
  }));
  desktop.delete('/phones/links/:id', botAccess, wrap(async (req, res) => {
    const row = await get('SELECT id FROM desktop_phone_codes WHERE id = ? AND user_id = ?', String(req.params.id), u(req));
    if (row) { await run('UPDATE desktop_phone_codes SET revoked_at = ? WHERE id = ?', Date.now(), row.id); await run('DELETE FROM sessions WHERE user_id = ? AND via = ?', u(req), `link:${row.id}`); }
    res.json({ ok: true });
  }));
  // Öffnet das Telefon (kein Login nötig, nur der Code): meldet an und geht zur Web-App.
  desktop.get('/phone/open', wrap(async (req, res) => {
    limit(`phoneopen:${req.ip}`, 20, 10 * 60 * 1000);
    const code = String(req.query?.c ?? '');
    const row = /^apx[ml]_[\w-]{20,40}$/.test(code) ? await get('SELECT * FROM desktop_phone_codes WHERE code_hash = ?', sha(code)) : null;
    const bad = !row || row.revoked_at || Number(row.expires_at) < Date.now() || (row.kind === 'once' && row.used_at);
    if (bad) return res.status(410).type('html').send(`<!doctype html><meta name="viewport" content="width=device-width"><body style="font-family:sans-serif;background:#111;color:#eee;padding:40px;text-align:center"><h2>ApeX</h2><p>${t('Dieser Code ist abgelaufen oder wurde schon benutzt. Hol in ApeX Bot einen neuen.', 'This code has expired or was already used. Get a new one in ApeX Bot.')}</p></body>`);
    if (row.kind === 'once') {
      const done = await run('UPDATE desktop_phone_codes SET used_at = ? WHERE id = ? AND used_at IS NULL', Date.now(), row.id);
      if ((done?.rowsAffected ?? 1) === 0) return res.redirect('/');
    } else await run('UPDATE desktop_phone_codes SET uses = uses + 1 WHERE id = ?', row.id);
    await startSession(res, Number(row.user_id), req);
    const latest = await get('SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC', Number(row.user_id));
    if (latest) await run('UPDATE sessions SET via = ? WHERE token_hash = ?', `${row.kind}:${row.id}`, latest.token_hash);
    res.redirect('/');
  }));

  // Ordner und Kanäle
  desktop.get('/folders', botAccess, wrap(async (req, res) => {
    const f = await all('SELECT * FROM apex_folders WHERE user_id = ? ORDER BY id', u(req));
    const c = await all('SELECT * FROM apex_channels WHERE user_id = ? AND deleted_at IS NULL ORDER BY id', u(req));
    res.json({
      folders: f.map((x) => ({ id: Number(x.id), name: x.name, items: JSON.parse(x.items || '[]'), collapsed: !!Number(x.collapsed) })),
      channels: c.map((x) => { const ids = JSON.parse(x.bot_ids || '[]'); return { id: Number(x.id), name: x.name, botIds: ids, leadBotId: x.lead_bot_id != null && ids.includes(Number(x.lead_bot_id)) ? Number(x.lead_bot_id) : (ids[0] ?? 0), created: Number(x.created_at) }; }),
    });
  }));
  const items = (v) => (Array.isArray(v) ? v : []).map(String).filter((s) => /^(b|c):\d+$/.test(s)).slice(0, 200);
  desktop.post('/folders', botAccess, wrap(async (req, res) => {
    const name = clean(req.body?.name, 40); if (!name) throw new HttpError(400, t('Bitte gib einen Namen ein.', 'Please enter a name.'));
    if (Number((await get('SELECT COUNT(*) n FROM apex_folders WHERE user_id = ?', u(req)))?.n) >= 30) throw new HttpError(400, t('Höchstens 30 Ordner.', 'At most 30 folders.'));
    await run('INSERT INTO apex_folders (user_id, name, items, created_at) VALUES (?, ?, ?, ?)', u(req), name, JSON.stringify(items(req.body?.items)), Date.now());
    res.json({ ok: true });
  }));
  desktop.patch('/folders/:id', botAccess, wrap(async (req, res) => {
    const f = await get('SELECT * FROM apex_folders WHERE id = ? AND user_id = ?', Number(req.params.id), u(req));
    if (!f) throw new HttpError(404, t('Ordner nicht gefunden.', 'Folder not found.'));
    const b = req.body ?? {};
    if (b.items) { // ein Eintrag liegt immer nur in einem Ordner
      const its = items(b.items);
      for (const o of await all('SELECT id, items FROM apex_folders WHERE user_id = ? AND id != ?', u(req), f.id)) {
        const rest = JSON.parse(o.items || '[]').filter((x) => !its.includes(x)); await run('UPDATE apex_folders SET items = ? WHERE id = ?', JSON.stringify(rest), o.id);
      }
    }
    await run('UPDATE apex_folders SET name = ?, items = ?, collapsed = ? WHERE id = ?', b.name ? clean(b.name, 40) : f.name, b.items ? JSON.stringify(items(b.items)) : f.items, b.collapsed === undefined ? f.collapsed : (b.collapsed ? 1 : 0), f.id);
    res.json({ ok: true });
  }));
  desktop.delete('/folders/:id', botAccess, wrap(async (req, res) => { await run('DELETE FROM apex_folders WHERE id = ? AND user_id = ?', Number(req.params.id), u(req)); res.json({ ok: true }); }));
  desktop.post('/channels', botAccess, wrap(async (req, res) => {
    const name = clean(req.body?.name, 40); if (!name) throw new HttpError(400, t('Bitte gib einen Namen ein.', 'Please enter a name.'));
    const ids = [...new Set((req.body?.botIds || []).map(Number).filter((n) => Number.isInteger(n) && n >= 0))].slice(0, 10);
    if (!ids.length) throw new HttpError(400, t('Wähl mindestens einen Bot.', 'Pick at least one bot.'));
    if (Number((await get('SELECT COUNT(*) n FROM apex_channels WHERE user_id = ? AND deleted_at IS NULL', u(req)))?.n ?? 0) >= 30) throw new HttpError(400, t('Höchstens 30 Kanäle.', 'At most 30 channels.'));
    const lead = ids.includes(Number(req.body?.leadBotId)) ? Number(req.body.leadBotId) : ids[0];
    const ins = await run('INSERT INTO apex_channels (user_id, name, bot_ids, lead_bot_id, created_at) VALUES (?, ?, ?, ?, ?)', u(req), name, JSON.stringify(ids), lead, Date.now());
    res.json({ ok: true, id: Number(ins.lastInsertRowid) || null });
  }));
  desktop.patch('/channels/:id', botAccess, wrap(async (req, res) => {
    const c = await get('SELECT * FROM apex_channels WHERE id = ? AND user_id = ? AND deleted_at IS NULL', Number(req.params.id), u(req));
    if (!c) throw new HttpError(404, t('Kanal nicht gefunden.', 'Channel not found.'));
    const name = req.body?.name !== undefined ? clean(req.body.name, 40) : c.name;
    if (!name) throw new HttpError(400, t('Bitte gib einen Namen ein.', 'Please enter a name.'));
    let ids = JSON.parse(c.bot_ids || '[]');
    if (Array.isArray(req.body?.botIds)) ids = [...new Set(req.body.botIds.map(Number).filter((n) => Number.isInteger(n) && n >= 0))].slice(0, 10);
    if (!ids.length) throw new HttpError(400, t('Wähl mindestens einen Bot.', 'Pick at least one bot.'));
    const want = req.body?.leadBotId !== undefined ? Number(req.body.leadBotId) : Number(c.lead_bot_id);
    const lead = ids.includes(want) ? want : ids[0];
    await run('UPDATE apex_channels SET name = ?, bot_ids = ?, lead_bot_id = ? WHERE id = ?', name, JSON.stringify(ids), lead, c.id);
    res.json({ ok: true });
  }));
  desktop.delete('/channels/:id', botAccess, wrap(async (req, res) => { await run('UPDATE apex_channels SET deleted_at = ? WHERE id = ? AND user_id = ?', Date.now(), Number(req.params.id), u(req)); res.json({ ok: true }); }));

  // Marktplatz
  desktop.get('/market/templates', botAccess, wrap(async (req, res) => res.json({ cats: TEMPLATE_CATS, templates: templates(String(req.query.lang || 'de')) })));
  desktop.get('/market/templates/:id', botAccess, wrap(async (req, res) => {
    const tpl = templateById(String(req.params.id), String(req.query.lang || 'de'));
    if (!tpl) throw new HttpError(404, t('Vorlage nicht gefunden.', 'Template not found.'));
    res.json({ template: tpl });
  }));
  desktop.get('/market/apps', botAccess, wrap(async (req, res) => {
    const linked = await appsFor(u(req));
    res.json({ apps: APPS.map((a) => ({ id: a.id, cat: a.cat, name: a.name, soon: !!a.soon, connected: linked.filter((l) => l.app === a.id).map((l) => ({ id: l.id, label: l.label })) })), custom: linked.filter((l) => l.app === 'custom').map((l) => ({ id: l.id, label: l.label, url: l.url })) });
  }));
  desktop.post('/market/apps/:id', botAccess, wrap(async (req, res) => {
    limit(`apps:${u(req)}`, 30, 60 * 60 * 1000);
    const id = String(req.params.id); const secret = String(req.body?.token ?? '').trim().slice(0, 500);
    if (id === 'custom') {
      const url = safeUrl(req.body?.url); const label = clean(req.body?.name, 40);
      if (!url || !label) throw new HttpError(400, t('Bitte Name und eine https-Adresse angeben.', 'Please enter a name and an https address.'));
      await run('INSERT INTO apex_app_links (user_id, app, label, secret_enc, url, created_at) VALUES (?, ?, ?, ?, ?, ?)', u(req), 'custom', label, secret ? encryptSecret(secret) : null, url, Date.now());
      await audit(u(req), `App verbunden: ${label}`);
      return res.json({ ok: true });
    }
    const app = APPS.find((a) => a.id === id && !a.soon);
    if (!app) throw new HttpError(400, t('Diese App kommt bald.', 'This app is coming soon.'));
    if (!secret) throw new HttpError(400, t('Bitte gib den Token ein.', 'Please enter the token.'));
    let label;
    try { label = await (checkOverride ?? app.check)(secret, app.id); } catch { throw new HttpError(400, t('Der Token funktioniert nicht. Prüf ihn bitte.', 'The token does not work. Please check it.')); }
    await run('DELETE FROM apex_app_links WHERE user_id = ? AND app = ?', u(req), app.id);
    await run('INSERT INTO apex_app_links (user_id, app, label, secret_enc, created_at) VALUES (?, ?, ?, ?, ?)', u(req), app.id, clean(label, 60), encryptSecret(secret), Date.now());
    await audit(u(req), `App verbunden: ${app.name}`);
    res.json({ ok: true, label: clean(label, 60) });
  }));
  desktop.delete('/market/apps/link/:id', botAccess, wrap(async (req, res) => { await run('DELETE FROM apex_app_links WHERE id = ? AND user_id = ?', Number(req.params.id), u(req)); await audit(u(req), 'App getrennt'); res.json({ ok: true }); }));

  // Modelle für den Auswähler: ApeX-eigene (nur eigene Namen) + Live-Liste je eigenem Schlüssel
  desktop.get('/models/catalog', botAccess, wrap(async (req, res) => {
    const keys = await all("SELECT id, provider, label, model_name FROM user_api_keys WHERE user_id = ? AND enabled = 1 AND admin_disabled = 0 AND provider != 'cursor' AND use_for != 'chat' ORDER BY id", u(req));
    res.json({ apex: APEX_MODELS.map((m) => ({ id: m.id, tag: m.tag })), providers: keys.map((k) => ({ keyId: Number(k.id), provider: k.provider, label: k.label || k.provider, model: k.model_name || null })) });
  }));
  desktop.get('/models/live/:keyId', botAccess, wrap(async (req, res) => res.json({ models: await liveModels(u(req), Number(req.params.keyId)) })));

  // Bot-Einstellungen: Zusatzwerte, Wissen
  desktop.get('/bots/:id/prefs', botAccess, wrap(async (req, res) => {
    const bot = Number(req.params.id) || 0;
    const [mem, files, routines] = await Promise.all([
      get('SELECT COUNT(*) n FROM apex_bot_memories WHERE user_id = ? AND bot_id = ?', u(req), bot),
      all('SELECT kind, size FROM apex_bot_files WHERE user_id = ? AND bot_id = ?', u(req), bot),
      get('SELECT COUNT(*) n FROM apex_routines WHERE user_id = ? AND bot_id = ?', u(req), bot),
    ]);
    const jobs = await get("SELECT COUNT(*) n FROM desktop_queue WHERE user_id = ? AND bot_id = ? AND status = 'done'", u(req), bot).catch(() => ({ n: 0 }));
    const skills = await get("SELECT COUNT(*) n FROM apex_bot_skills WHERE user_id = ? AND bot_id = ? AND status = 'on'", u(req), bot).catch(() => ({ n: 0 }));
    res.json({ prefs: await botPrefs(u(req), bot), counts: { memories: Number(mem?.n ?? 0), files: files.filter((f) => f.kind === 'file').length, fileBytes: files.filter((f) => f.kind === 'file').reduce((a, f) => a + Number(f.size), 0), tables: files.filter((f) => f.kind === 'table').length, routines: Number(routines?.n ?? 0), tasksDone: Number(jobs?.n ?? 0), skills: Number(skills?.n ?? 0) } });
  }));
  desktop.patch('/bots/:id/prefs', botAccess, wrap(async (req, res) => {
    const bot = Number(req.params.id) || 0;
    const p = await botPrefs(u(req), bot); const b = req.body ?? {};
    for (const [k, max] of Object.entries(PREF_KEYS)) if (b[k] !== undefined) p[k] = clean(b[k], max);
    if (b.instructions !== undefined) p.instructions = String(b.instructions).slice(0, 4000);
    for (const [k, vals] of Object.entries(PREF_ENUMS)) if (b[k] !== undefined && vals.includes(b[k])) p[k] = b[k];
    if (Array.isArray(b.fallbacks)) p.fallbacks = b.fallbacks.map(String).filter((m) => /^(apex(:\w+)?|own:\d+(:[\w.\-/:]{1,120})?|local:\w+:[\w.\-/:@]{1,160})$/.test(m)).slice(0, 6);
    if (Array.isArray(b.apps)) p.apps = b.apps.map(String).slice(0, 30);
    if (b.apps === null) delete p.apps;
    if (Array.isArray(b.folders)) p.folders = b.folders.map((f) => String(f).slice(0, 300)).slice(0, 20);
    if (b.maxSteps !== undefined) p.maxSteps = Math.max(1, Math.min(30, Number(b.maxSteps) || 8));
    if (b.timeoutMin !== undefined) p.timeoutMin = Math.max(1, Math.min(60, Number(b.timeoutMin) || 10));
    if (b.internet !== undefined) p.internet = !!b.internet;
    await run('INSERT INTO apex_bot_prefs (user_id, bot_id, prefs) VALUES (?, ?, ?) ON CONFLICT(user_id, bot_id) DO UPDATE SET prefs = excluded.prefs', u(req), bot, JSON.stringify(p));
    res.json({ prefs: p });
  }));
  desktop.get('/bots/:id/memories', botAccess, wrap(async (req, res) => res.json({ memories: (await all('SELECT id, text, created_at FROM apex_bot_memories WHERE user_id = ? AND bot_id = ? ORDER BY id DESC', u(req), Number(req.params.id) || 0)).map((m) => ({ id: Number(m.id), text: m.text, created: Number(m.created_at) })) })));
  desktop.delete('/bots/:id/memories/:mid', botAccess, wrap(async (req, res) => { await run('DELETE FROM apex_bot_memories WHERE id = ? AND user_id = ?', Number(req.params.mid), u(req)); res.json({ ok: true }); }));
  desktop.get('/bots/:id/files', botAccess, wrap(async (req, res) => res.json({ files: (await all('SELECT id, name, size, kind, created_at FROM apex_bot_files WHERE user_id = ? AND bot_id = ? ORDER BY id DESC', u(req), Number(req.params.id) || 0)).map((f) => ({ id: Number(f.id), name: f.name, size: Number(f.size), kind: f.kind, created: Number(f.created_at) })) })));
  desktop.post('/bots/:id/files', botAccess, wrap(async (req, res) => {
    const bot = Number(req.params.id) || 0; const kind = req.body?.kind === 'table' ? 'table' : 'file';
    const content = String(req.body?.content ?? '').slice(0, kind === 'table' ? 50_000 : 200_000);
    const name = clean(req.body?.name, 80) || (kind === 'table' ? 'Tabelle' : 'Datei');
    const used = Number((await get('SELECT COALESCE(SUM(size),0) n FROM apex_bot_files WHERE user_id = ?', u(req)))?.n ?? 0);
    if (used + Buffer.byteLength(content) > 5_000_000) throw new HttpError(400, t('Speicher voll (5 MB).', 'Storage full (5 MB).'));
    if (kind === 'table') await writeTable(u(req), bot, name, content);
    else await run("INSERT INTO apex_bot_files (user_id, bot_id, name, content, size, kind, created_at) VALUES (?, ?, ?, ?, ?, 'file', ?)", u(req), bot, name, content, Buffer.byteLength(content), Date.now());
    res.json({ ok: true });
  }));
  desktop.delete('/bots/:id/files/:fid', botAccess, wrap(async (req, res) => { await run('DELETE FROM apex_bot_files WHERE id = ? AND user_id = ?', Number(req.params.fid), u(req)); res.json({ ok: true }); }));
  desktop.post('/bots/:id/publish', botAccess, wrap(async (req, res) => {
    limit(`publish:${u(req)}`, 5, 24 * 3600 * 1000);
    const b = await get('SELECT * FROM apex_bots WHERE id = ? AND user_id = ? AND deleted_at IS NULL', Number(req.params.id), u(req));
    if (!b) throw new HttpError(404, t('Bot nicht gefunden.', 'Bot not found.'));
    // Nur Name, Beschreibung, Anweisungen, Aussehen – nie Schlüssel, Dateien oder Erinnerungen.
    await run('INSERT INTO apex_template_submissions (user_id, bot_id, name, description, instructions, color, face, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', u(req), b.id, b.name, b.description || '', b.instructions || '', b.color, Number(b.face) || 0, Date.now());
    res.json({ ok: true });
  }));

  // Aufgaben (Threads): laufend / wartend / braucht dich / erledigt
  desktop.get('/tasks', botAccess, wrap(async (req, res) => {
    const q = await all('SELECT id, bot_id, text, status, created_at, started_at, finished_at, device_id FROM desktop_queue WHERE user_id = ? ORDER BY id DESC LIMIT 60', u(req));
    const appr = await all("SELECT a.id, a.summary, a.device_id FROM desktop_approvals a WHERE a.user_id = ? AND a.status = 'pending'", u(req));
    const credits = await all("SELECT id, bot_id, prompt FROM apex_credit_requests WHERE user_id = ? AND status = 'pending'", u(req));
    const out = [];
    for (const j of q) {
      let status = j.status === 'running' ? 'running' : j.status === 'queued' ? 'queued' : j.status === 'paused' ? 'needs_user' : 'done';
      let line = '';
      if (status === 'running') {
        const l = await get("SELECT text FROM desktop_messages WHERE user_id = ? AND bot_id = ? AND kind = 'log' AND created_at >= ? ORDER BY id DESC", u(req), Number(j.bot_id) || 0, Number(j.started_at || j.created_at));
        line = l?.text || '';
        if (appr.some((a) => Number(a.device_id) === Number(j.device_id))) status = 'needs_user';
      }
      out.push({ id: Number(j.id), botId: Number(j.bot_id) || 0, title: clean(j.text, 140), status, line: clean(line, 80), created: Number(j.created_at), finished: j.finished_at ? Number(j.finished_at) : null, raw: j.status });
    }
    for (const c of credits) out.unshift({ id: `c${c.id}`, botId: Number(c.bot_id) || 0, title: clean(c.prompt, 140), status: 'needs_user', line: 'credits', created: Date.now() });
    res.json({ tasks: out });
  }));

  // App-/Server-Einstellungen: Standardanbieter, Protokoll, Speicher
  desktop.get('/server-settings', botAccess, wrap(async (req, res) => {
    const p = await botPrefs(u(req), -1);
    const log = await all('SELECT text, created_at FROM apex_audit WHERE user_id = ? ORDER BY id DESC LIMIT 100', u(req));
    const store = await get('SELECT COALESCE(SUM(size),0) n FROM apex_bot_files WHERE user_id = ?', u(req));
    const media = await get('SELECT COALESCE(SUM(LENGTH(data)),0) n FROM apex_media WHERE user_id = ?', u(req));
    res.json({ defaultModel: p.defaultModel || 'apex', log: log.map((l) => ({ text: l.text, at: Number(l.created_at) })), storage: { files: Number(store?.n ?? 0), media: Number(media?.n ?? 0), limit: 5_000_000 } });
  }));
  desktop.patch('/server-settings', botAccess, wrap(async (req, res) => {
    const p = await botPrefs(u(req), -1);
    if (req.body?.defaultModel && /^(apex(:\w+)?|own:\d+(:[\w.\-/:]{1,120})?|local:\w+:[\w.\-/:@]{1,160})$/.test(String(req.body.defaultModel))) p.defaultModel = String(req.body.defaultModel);
    await run('INSERT INTO apex_bot_prefs (user_id, bot_id, prefs) VALUES (?, -1, ?) ON CONFLICT(user_id, bot_id) DO UPDATE SET prefs = excluded.prefs', u(req), JSON.stringify(p));
    res.json({ ok: true, defaultModel: p.defaultModel || 'apex' });
  }));
}

// Admin: Credits vergeben, Preise setzen, Vorlagen prüfen
export function registerAdminCredits(admin, { adminOnly }) {
  admin.post('/credits/grant', adminOnly, wrap(async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const user = await get('SELECT id FROM users WHERE lower(email) = ?', email);
    if (!user) throw new HttpError(404, t('Konto nicht gefunden.', 'Account not found.'));
    const amount = Math.trunc(Number(req.body?.amount));
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 100000) throw new HttpError(400, t('Ungültige Anzahl.', 'Invalid amount.'));
    res.json({ ok: true, credits: await grantCredits(Number(user.id), amount) });
  }));
  admin.get('/credits/prices', adminOnly, wrap(async (req, res) => res.json({ image: await priceOf('image'), video: await priceOf('video') })));
  admin.post('/credits/prices', adminOnly, wrap(async (req, res) => {
    for (const k of ['image', 'video']) if (req.body?.[k] !== undefined) { const v = Math.max(0, Math.min(1000, Math.trunc(Number(req.body[k])) || 0)); await run('INSERT INTO apex_credit_prices (kind, price) VALUES (?, ?) ON CONFLICT(kind) DO UPDATE SET price = excluded.price', k, v); }
    res.json({ image: await priceOf('image'), video: await priceOf('video') });
  }));
  admin.get('/desktop-feedback', wrap(async (req, res) => res.json({ feedback: await all('SELECT f.id, f.kind, f.text, f.version, f.log, f.created_at, u.email FROM apex_feedback f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.id DESC LIMIT 200') })));
  admin.get('/bot-submissions', adminOnly, wrap(async (req, res) => res.json({ submissions: await all("SELECT id, name, description, status, created_at FROM apex_template_submissions ORDER BY id DESC LIMIT 100") })));
}
