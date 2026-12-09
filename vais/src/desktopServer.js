// ApeX Bot 0.4 – Server-Seiten der App: Nutzung, Rollen, Websites, Export/Import, Speicher, Server-Einstellungen.
import { randomBytes } from 'node:crypto';
import express from 'express';
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { HttpError, wrap } from './auth.js';
import { botPrefs, audit } from './desktopMore.js';
import { makeZip, readZip } from './zipLite.js';

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const u = (req) => Number(req.user.id);
const day = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

await run(`CREATE TABLE IF NOT EXISTS apex_usage_log (
  user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL, day TEXT NOT NULL, label TEXT NOT NULL,
  input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
  user_msgs INTEGER NOT NULL DEFAULT 0, asst_msgs INTEGER NOT NULL DEFAULT 0, cost_micro INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, bot_id, day, label))`);
await run(`CREATE TABLE IF NOT EXISTS apex_roles (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, perms TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL)`);
await run(`CREATE TABLE IF NOT EXISTS apex_sites (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL DEFAULT 0, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, html TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`);

// Eigene Bezeichnungen für ApeX’ Modelle – nie echte Anbieter-/Modellnamen des ApeX-Pools.
const APEX_LABEL = { agent: 'ApeX', helper: 'ApeX Schnell', code: 'ApeX Code', 'agent-long': 'ApeX Lang' };
export function usageLabel(model) {
  const m = String(model || 'apex');
  if (m.startsWith('local:')) return `Lokal · ${m.split(':')[1]}`;
  if (m.startsWith('own:')) return 'own';
  return { apex: 'ApeX', 'apex:fast': 'ApeX Schnell', 'apex:strong': 'ApeX Stark', 'apex:code': 'ApeX Code', 'apex:vision': 'ApeX Vision', 'apex:think': 'ApeX Denken', 'apex:long': 'ApeX Lang' }[m] || APEX_LABEL[m] || 'ApeX';
}

// Kosten-Schätzung für eigene Schlüssel (USD je 1 Mio. Token, Listenpreise, gerundet). Unbekannt = 0.
const PRICES = [
  ['openrouter', /:free$/i, 0, 0],
  ['openai', /gpt-4o-mini/i, 0.15, 0.6], ['openai', /gpt-4\.1-nano/i, 0.1, 0.4], ['openai', /gpt-4\.1-mini/i, 0.4, 1.6], ['openai', /gpt-4\.1/i, 2, 8], ['openai', /gpt-4o/i, 2.5, 10], ['openai', /o[34]-mini/i, 1.1, 4.4], ['openai', /gpt-5-mini/i, 0.25, 2], ['openai', /gpt-5-nano/i, 0.05, 0.4], ['openai', /gpt-5/i, 1.25, 10], ['openai', /./, 0.4, 1.6],
  ['groq', /8b|instant/i, 0.05, 0.08], ['groq', /70b|versatile/i, 0.59, 0.79], ['groq', /./, 0.2, 0.4],
  ['mistral', /large/i, 2, 6], ['mistral', /medium/i, 0.4, 2], ['mistral', /./, 0.1, 0.3],
  ['gemini', /pro/i, 1.25, 10], ['gemini', /2\.5-flash-lite|flash-lite/i, 0.1, 0.4], ['gemini', /2\.5-flash/i, 0.3, 2.5], ['gemini', /./, 0.1, 0.4],
  ['cerebras', /./, 0.1, 0.1], ['deepseek', /./, 0.27, 1.1], ['xai', /mini|fast/i, 0.3, 0.5], ['xai', /./, 3, 15], ['anthropic', /haiku/i, 0.8, 4], ['anthropic', /opus/i, 15, 75], ['anthropic', /./, 3, 15],
  ['openrouter', /./, 0.5, 1.5],
];
export function estimateCostMicro(provider, model, input, output) {
  const p = String(provider || '').toLowerCase(); const m = String(model || '');
  const row = PRICES.find(([prov, re]) => prov === p && re.test(m || 'x'));
  if (!row) return 0;
  return Math.round((input * row[2] + output * row[3])); // USD/1M Token × Token = Mikro-USD
}

// Fähigkeiten (Werkzeuge) zählen – ohne Inhalte, nur wie oft.
await run(`CREATE TABLE IF NOT EXISTS apex_usage_caps (user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL, day TEXT NOT NULL, cap TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, bot_id, day, cap))`);
const CAP_OF = { screenshot: 'screen', click: 'pc', double_click: 'pc', type_text: 'pc', press_key: 'pc', scroll: 'pc', move_mouse: 'pc', publish_website: 'sites', generate_image: 'images', generate_video: 'videos', remember: 'memory', write_table: 'tables', use_app: 'apps', create_routine: 'routines', chat: 'chat' };
export async function recordCap(userId, botId, tool) {
  const cap = CAP_OF[tool] || 'other';
  await run(`INSERT INTO apex_usage_caps (user_id, bot_id, day, cap, n) VALUES (?, ?, ?, ?, 1) ON CONFLICT(user_id, bot_id, day, cap) DO UPDATE SET n = n + 1`, userId, Number(botId) || 0, day(), cap).catch(() => {});
}

// Token eines Durchgangs mitschreiben. usage = OpenAI-artiges usage-Objekt (falls vorhanden), sonst Schätzung.
export async function recordUsage(userId, botId, label, { usage = null, promptChars = 0, outChars = 0, userMsg = 0, asstMsg = 0, ownKey = null } = {}) {
  const input = Number(usage?.prompt_tokens ?? usage?.input_tokens ?? Math.round(promptChars / 4)) || 0;
  const output = Number(usage?.completion_tokens ?? usage?.output_tokens ?? Math.round(outChars / 4)) || 0;
  const cacheRead = Number(usage?.prompt_tokens_details?.cached_tokens ?? usage?.cache_read_input_tokens ?? 0) || 0;
  const cacheWrite = Number(usage?.cache_creation_input_tokens ?? 0) || 0;
  // ApeX selbst ist kostenlos (0). Eigene Schlüssel: geschätzte Kosten beim Anbieter.
  const cost = label === 'own' && ownKey ? estimateCostMicro(ownKey.provider, ownKey.model, input, output) : 0;
  await run(`INSERT INTO apex_usage_log (user_id, bot_id, day, label, input, output, cache_read, cache_write, user_msgs, asst_msgs, cost_micro) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, bot_id, day, label) DO UPDATE SET input = input + excluded.input, output = output + excluded.output, cache_read = cache_read + excluded.cache_read,
    cache_write = cache_write + excluded.cache_write, user_msgs = user_msgs + excluded.user_msgs, asst_msgs = asst_msgs + excluded.asst_msgs, cost_micro = cost_micro + excluded.cost_micro`,
  userId, Number(botId) || 0, day(), clean(label, 60) || 'ApeX', input, output, cacheRead, cacheWrite, userMsg, asstMsg, cost).catch(() => {});
}

// Server-Einstellungen (Bot-Standardwerte, Gedächtnis, Persönlichkeit, Fernsteuerung) – erlaubte Schlüssel
export const SERVER_DEFAULTS = {
  replyStyle: 'natural', timezone: 'auto', threadsMax: 'auto', threadsPerBot: 4, botsMax: 30, creditsAskAbove: 50,
  memPerBot: 256, memCheckEvery: 20, learnSkills: 'auto', learnBrowse: false, remoteWho: 'me', remoteAsk: true,
  defaultFallbacks: [], defaultAccess: 'full',
  browser: 'default', browserProfile: 'apex', botBrowser: false,
};
const SERVER_RULES = {
  replyStyle: (v) => ['natural', 'classic'].includes(v), timezone: (v) => v === 'auto' || /^[A-Za-z_]+\/[A-Za-z_\-/]+$/.test(v) || v === 'UTC',
  threadsMax: (v) => v === 'auto' || (Number.isInteger(v) && v >= 1 && v <= 16), threadsPerBot: (v) => Number.isInteger(v) && v >= 1 && v <= 16,
  botsMax: (v) => Number.isInteger(v) && v >= 1 && v <= 30, creditsAskAbove: (v) => Number.isInteger(v) && v >= 0 && v <= 100000,
  memPerBot: (v) => Number.isInteger(v) && v >= 0 && v <= 1000, memCheckEvery: (v) => Number.isInteger(v) && v >= 0 && v <= 200,
  learnSkills: (v) => ['auto', 'ask', 'off'].includes(v), learnBrowse: (v) => typeof v === 'boolean', remoteWho: (v) => ['all', 'admins', 'me', 'nobody'].includes(v),
  browser: (v) => ['default', 'edge', 'chrome', 'firefox', 'brave', 'opera', 'vivaldi'].includes(v), browserProfile: (v) => ['apex', 'own'].includes(v), botBrowser: (v) => typeof v === 'boolean',
  remoteAsk: (v) => typeof v === 'boolean', defaultAccess: (v) => ['full', 'ask', 'read', 'none'].includes(v),
  defaultFallbacks: (v) => Array.isArray(v) && v.length <= 5 && v.every((x) => /^(apex(:\w+)?|own:\d+(:[\w.\-/:]{1,120})?|local:\w+:[\w.\-/:@]{1,160})$/.test(String(x))),
};
export async function serverPrefs(userId) { return { ...SERVER_DEFAULTS, ...(await botPrefs(userId, -1)) }; }
async function saveServerPrefs(userId, patch) {
  const p = await botPrefs(userId, -1); const changed = [];
  for (const [k, ok] of Object.entries(SERVER_RULES)) if (patch[k] !== undefined && ok(patch[k]) && JSON.stringify(p[k]) !== JSON.stringify(patch[k])) { p[k] = patch[k]; changed.push(k); }
  await run('INSERT INTO apex_bot_prefs (user_id, bot_id, prefs) VALUES (?, -1, ?) ON CONFLICT(user_id, bot_id) DO UPDATE SET prefs = excluded.prefs', userId, JSON.stringify(p));
  for (const k of changed) await audit(userId, `settings:${k}=${JSON.stringify(p[k]).slice(0, 60)}`);
  return { ...SERVER_DEFAULTS, ...p };
}

// Websites: von Bots gebaute, statische Seiten unter /s/<slug>, 30 Tage gültig, höchstens 1 pro Konto.
export const SITE_LIMIT = 1; const SITE_DAYS = 30;
export async function publishSite(userId, botId, { title, html }) {
  const body = String(html ?? '');
  if (!body.trim()) return { ok: false, error: 'Leere Seite.' };
  if (Buffer.byteLength(body) > 500_000) return { ok: false, error: 'Seite zu groß (höchstens 500 KB).' };
  const now = Date.now(); const exp = now + SITE_DAYS * 86400_000;
  await run('DELETE FROM apex_sites WHERE expires_at < ?', now);
  const own = await get('SELECT id, slug FROM apex_sites WHERE user_id = ? ORDER BY id DESC', userId);
  if (own) {
    await run('UPDATE apex_sites SET title = ?, html = ?, bot_id = ?, updated_at = ?, expires_at = ? WHERE id = ?', clean(title, 80) || 'Website', body, Number(botId) || 0, now, exp, own.id);
    await audit(userId, `site:update:${own.slug}`);
    return { ok: true, url: `${process.env.PUBLIC_URL || 'https://apex-vertex.onrender.com'}/s/${own.slug}`, expiresAt: exp, updated: true };
  }
  const slug = randomBytes(6).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, 'x');
  await run('INSERT INTO apex_sites (user_id, bot_id, slug, title, html, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', userId, Number(botId) || 0, slug, clean(title, 80) || 'Website', body, now, now, exp);
  await audit(userId, `site:publish:${slug}`);
  return { ok: true, url: `${process.env.PUBLIC_URL || 'https://apex-vertex.onrender.com'}/s/${slug}`, expiresAt: exp };
}
// Öffentlicher Abruf: eigene, abgeschottete Herkunft (sandbox) – die Seite kommt nie an Cookies oder die API.
export const sitesRouter = express.Router();
sitesRouter.get('/:slug', wrap(async (req, res) => {
  const s = await get('SELECT html, expires_at FROM apex_sites WHERE slug = ?', String(req.params.slug).slice(0, 20));
  if (!s || Number(s.expires_at) < Date.now()) throw new HttpError(404, t('Diese Website ist abgelaufen oder gibt es nicht.', 'This website has expired or does not exist.'));
  res.set({
    'Content-Security-Policy': "sandbox allow-scripts allow-popups allow-forms; default-src 'none'; img-src data: https:; media-src data: https:; style-src 'unsafe-inline' https:; font-src data: https:; script-src 'unsafe-inline'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex',
  });
  res.removeHeader('Cross-Origin-Opener-Policy');
  res.type('html').send(s.html);
}));

const ROLE_PERMS = ['chat', 'bots', 'routines', 'pc', 'settings', 'members', 'credits'];

export function registerDesktopServer(desktop, { botAccess, limit }) {
  // Threads pro Bot: Hauptchat (id 0) + eigene Threads
  const botOk = async (req, botId) => { if (botId && !(await get('SELECT id FROM apex_bots WHERE id = ? AND user_id = ? AND deleted_at IS NULL', botId, u(req)))) throw new HttpError(404, t('Bot nicht gefunden.', 'Bot not found.')); };
  desktop.get('/bots/:id/threads', botAccess, wrap(async (req, res) => {
    const botId = Number(req.params.id) || 0;
    await botOk(req, botId);
    const rows = await all('SELECT t.id, t.title, t.created_at, t.updated_at, (SELECT COUNT(*) FROM desktop_messages m WHERE m.thread_id = t.id) n FROM apex_threads t WHERE t.user_id = ? AND t.bot_id = ? ORDER BY t.updated_at DESC LIMIT 50', u(req), botId);
    const running = await all("SELECT DISTINCT thread_id FROM desktop_queue WHERE user_id = ? AND bot_id = ? AND status IN ('queued','running')", u(req), botId);
    const busy = new Set(running.map((r) => Number(r.thread_id)));
    res.json({ threads: [{ id: 0, title: t('Hauptchat', 'Main chat'), main: true, busy: busy.has(0) }, ...rows.map((r) => ({ id: Number(r.id), title: r.title, created: Number(r.created_at), updated: Number(r.updated_at), messages: Number(r.n), busy: busy.has(Number(r.id)) }))] });
  }));
  desktop.post('/bots/:id/threads', botAccess, wrap(async (req, res) => {
    const botId = Number(req.params.id) || 0;
    await botOk(req, botId);
    limit(`threads:${u(req)}`, 60, 3600_000);
    if (Number((await get('SELECT COUNT(*) n FROM apex_threads WHERE user_id = ? AND bot_id = ?', u(req), botId))?.n ?? 0) >= 50) throw new HttpError(400, t('Höchstens 50 Threads pro Bot.', 'At most 50 threads per bot.'));
    const title = clean(req.body?.title, 80) || t('Neuer Thread', 'New thread');
    const ins = await run('INSERT INTO apex_threads (user_id, bot_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', u(req), botId, title, Date.now(), Date.now());
    res.json({ thread: { id: Number(ins.lastInsertRowid), title, created: Date.now(), updated: Date.now(), messages: 0 } });
  }));
  desktop.patch('/threads/:id', botAccess, wrap(async (req, res) => {
    const title = clean(req.body?.title, 80);
    if (!title) throw new HttpError(400, t('Bitte gib einen Namen ein.', 'Please enter a name.'));
    await run('UPDATE apex_threads SET title = ? WHERE id = ? AND user_id = ?', title, Number(req.params.id), u(req));
    res.json({ ok: true });
  }));
  desktop.delete('/threads/:id', botAccess, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const th = await get('SELECT id FROM apex_threads WHERE id = ? AND user_id = ?', id, u(req));
    if (!th) throw new HttpError(404, t('Thread nicht gefunden.', 'Thread not found.'));
    await run("UPDATE desktop_queue SET status = 'cancelled', finished_at = ? WHERE thread_id = ? AND user_id = ? AND status IN ('queued','paused')", Date.now(), id, u(req));
    await run('DELETE FROM desktop_messages WHERE thread_id = ? AND user_id = ?', id, u(req));
    await run('DELETE FROM apex_threads WHERE id = ?', id);
    res.json({ ok: true });
  }));

  desktop.get('/server-prefs', botAccess, wrap(async (req, res) => {
    const n = Number((await get('SELECT COUNT(*) n FROM apex_bots WHERE user_id = ? AND deleted_at IS NULL', u(req)))?.n ?? 0) + 1;
    res.json({ prefs: await serverPrefs(u(req)), bots: n });
  }));
  desktop.patch('/server-prefs', botAccess, wrap(async (req, res) => res.json({ prefs: await saveServerPrefs(u(req), req.body || {}) })));

  // Nutzung: Summen, pro Label (Anbieter), pro Tag, pro Bot
  desktop.get('/usage/stats', botAccess, wrap(async (req, res) => {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const since = day(Date.now() - (days - 1) * 86400_000);
    const bot = req.query.bot === undefined || req.query.bot === 'all' ? null : Number(req.query.bot) || 0;
    const rows = await all(`SELECT bot_id, day, label, input, output, cache_read, cache_write, user_msgs, asst_msgs, cost_micro FROM apex_usage_log WHERE user_id = ? AND day >= ?${bot === null ? '' : ' AND bot_id = ?'}`,
      ...(bot === null ? [u(req), since] : [u(req), since, bot]));
    const own = await all('SELECT id FROM user_api_keys WHERE user_id = ?', u(req)).catch(() => []);
    const first = await get('SELECT MIN(day) d FROM apex_usage_log WHERE user_id = ?', u(req));
    const lab = (l) => (l === 'own' ? 'Eigener Schlüssel' : l);
    const sum = (list) => list.reduce((a, r) => ({ input: a.input + Number(r.input), output: a.output + Number(r.output), cacheRead: a.cacheRead + Number(r.cache_read), cacheWrite: a.cacheWrite + Number(r.cache_write), userMsgs: a.userMsgs + Number(r.user_msgs), asstMsgs: a.asstMsgs + Number(r.asst_msgs), cost: a.cost + Number(r.cost_micro) / 1e6 }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, userMsgs: 0, asstMsgs: 0, cost: 0 });
    const group = (key) => { const m = new Map(); for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m].map(([k, list]) => ({ key: k, ...sum(list) })); };
    res.json({
      days, since, trackedSince: first?.d || null, totals: sum(rows),
      byLabel: group((r) => lab(r.label)), byBot: group((r) => Number(r.bot_id)), byDay: group((r) => r.day).sort((a, b) => a.key.localeCompare(b.key)),
      byCap: (await all(`SELECT cap, SUM(n) n FROM apex_usage_caps WHERE user_id = ? AND day >= ?${bot === null ? '' : ' AND bot_id = ?'} GROUP BY cap ORDER BY n DESC`, ...(bot === null ? [u(req), since] : [u(req), since, bot]))).map((r) => ({ key: r.cap, n: Number(r.n) })),
      ownKeys: own.length, costEstimated: true, now: Date.now(),
    });
  }));

  // Rollen (Berechtigungen)
  desktop.get('/roles', botAccess, wrap(async (req, res) => res.json({ roles: (await all('SELECT * FROM apex_roles WHERE user_id = ? ORDER BY id', u(req))).map((r) => ({ id: Number(r.id), name: r.name, color: r.color, perms: JSON.parse(r.perms || '[]') })), perms: ROLE_PERMS, members: [{ id: u(req), email: req.user.email, role: 'owner' }, ...(await all('SELECT m.member_id, us.email FROM apex_members m JOIN users us ON us.id = m.member_id WHERE m.owner_id = ?', u(req)).catch(() => [])).map((m) => ({ id: Number(m.member_id), email: m.email, role: 'member' }))] })));
  desktop.post('/roles', botAccess, wrap(async (req, res) => {
    limit(`roles:${u(req)}`, 30, 3600_000);
    const name = clean(req.body?.name, 40); if (!name) throw new HttpError(400, t('Bitte gib der Rolle einen Namen.', 'Please name the role.'));
    const color = /^#[0-9a-f]{6}$/i.test(req.body?.color) ? req.body.color : '#3b82f6';
    const perms = (Array.isArray(req.body?.perms) ? req.body.perms : []).filter((p) => ROLE_PERMS.includes(p));
    if (Number((await get('SELECT COUNT(*) n FROM apex_roles WHERE user_id = ?', u(req)))?.n ?? 0) >= 20) throw new HttpError(400, t('Höchstens 20 Rollen.', 'At most 20 roles.'));
    const ins = await run('INSERT INTO apex_roles (user_id, name, color, perms, created_at) VALUES (?, ?, ?, ?, ?)', u(req), name, color, JSON.stringify(perms), Date.now());
    await audit(u(req), `role:create:${name}`);
    res.json({ ok: true, id: Number(ins.lastInsertRowid ?? 0) || null });
  }));
  desktop.delete('/roles/:id', botAccess, wrap(async (req, res) => {
    const r = await get('SELECT name FROM apex_roles WHERE id = ? AND user_id = ?', Number(req.params.id), u(req));
    if (r) { await run('DELETE FROM apex_roles WHERE id = ? AND user_id = ?', Number(req.params.id), u(req)); await audit(u(req), `role:delete:${r.name}`); }
    res.json({ ok: true });
  }));

  // Websites
  desktop.get('/sites', botAccess, wrap(async (req, res) => {
    const rows = await all('SELECT id, bot_id, slug, title, created_at, updated_at, expires_at, LENGTH(html) size FROM apex_sites WHERE user_id = ? AND expires_at > ? ORDER BY id DESC', u(req), Date.now());
    const base = process.env.PUBLIC_URL || 'https://apex-vertex.onrender.com';
    res.json({ limit: SITE_LIMIT, days: SITE_DAYS, sites: rows.map((s) => ({ id: Number(s.id), botId: Number(s.bot_id), title: s.title, url: `${base}/s/${s.slug}`, created: Number(s.created_at), updated: Number(s.updated_at), expires: Number(s.expires_at), size: Number(s.size) })) });
  }));
  desktop.delete('/sites/:id', botAccess, wrap(async (req, res) => { await run('DELETE FROM apex_sites WHERE id = ? AND user_id = ?', Number(req.params.id), u(req)); await audit(u(req), 'site:delete'); res.json({ ok: true }); }));

  // Protokoll mit Filter
  desktop.get('/audit', botAccess, wrap(async (req, res) => {
    const f = ['settings', 'role', 'site', 'bot', 'member', 'import', 'export', 'remote'].includes(req.query.kind) ? req.query.kind : null;
    const rows = await all(`SELECT text, created_at FROM apex_audit WHERE user_id = ?${f ? ' AND text LIKE ?' : ''} ORDER BY id DESC LIMIT 200`, ...(f ? [u(req), `${f}:%`] : [u(req)]));
    res.json({ entries: rows.map((r) => ({ text: r.text, at: Number(r.created_at) })) });
  }));

  // Speicher pro Bot (Server-Seite): Dateien, Chats, Bytes
  desktop.get('/storage/details', botAccess, wrap(async (req, res) => {
    const files = await all('SELECT bot_id, COUNT(*) n, COALESCE(SUM(size),0) b FROM apex_bot_files WHERE user_id = ? GROUP BY bot_id', u(req));
    const msgs = await all('SELECT bot_id, device_id, COUNT(*) n, COALESCE(SUM(LENGTH(text)),0) b FROM desktop_messages WHERE user_id = ? GROUP BY bot_id, device_id', u(req));
    const media = await get('SELECT COALESCE(SUM(LENGTH(data)),0) b FROM apex_media WHERE user_id = ?', u(req));
    const by = new Map();
    const at = (id) => { if (!by.has(id)) by.set(id, { botId: id, files: 0, chats: 0, messages: 0, bytes: 0, chatBytes: 0 }); return by.get(id); };
    for (const f of files) { const x = at(Number(f.bot_id)); x.files += Number(f.n); x.bytes += Number(f.b); }
    for (const m of msgs) { const x = at(Number(m.bot_id)); x.chats += 1; x.messages += Number(m.n); x.bytes += Number(m.b); x.chatBytes += Number(m.b); }
    res.json({ bots: [...by.values()].sort((a, b) => b.bytes - a.bytes), media: Number(media?.b ?? 0), chatBytes: [...by.values()].reduce((n, x) => n + x.chatBytes, 0) });
  }));

  // Export als ZIP (nie Schlüssel, Anmeldungen, App-Verbindungen, Credits)
  desktop.get('/export', botAccess, wrap(async (req, res) => {
    limit(`export:${u(req)}`, 10, 3600_000);
    const bots = await all('SELECT id, name, title, description, instructions, color, model, face, created_at FROM apex_bots WHERE user_id = ? AND deleted_at IS NULL', u(req));
    const prefs = (await all('SELECT bot_id, prefs FROM apex_bot_prefs WHERE user_id = ?', u(req))).map((p) => { const x = JSON.parse(p.prefs || '{}'); delete x.apps; return { botId: Number(p.bot_id), prefs: x }; });
    const memories = await all('SELECT bot_id, text, created_at FROM apex_bot_memories WHERE user_id = ?', u(req));
    const files = await all('SELECT bot_id, name, content, kind, created_at FROM apex_bot_files WHERE user_id = ?', u(req));
    const routines = await all('SELECT bot_id, name, prompt, repeat, time, weekday, date FROM apex_routines WHERE user_id = ?', u(req));
    const folders = await all('SELECT name, items, collapsed FROM apex_folders WHERE user_id = ?', u(req));
    const channels = await all('SELECT name, bot_ids FROM apex_channels WHERE user_id = ? AND deleted_at IS NULL', u(req));
    const manifest = { format: 'apex-bot-export', version: 1, created: Date.now(), counts: { bots: bots.length, memories: memories.length, files: files.length, routines: routines.length } };
    const zip = makeZip([
      { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
      { name: 'bots.json', data: JSON.stringify(bots.map((b) => ({ ...b, id: Number(b.id) }))) },
      { name: 'prefs.json', data: JSON.stringify(prefs) },
      { name: 'memories.json', data: JSON.stringify(memories) },
      { name: 'files.json', data: JSON.stringify(files) },
      { name: 'routines.json', data: JSON.stringify(routines) },
      { name: 'folders.json', data: JSON.stringify(folders) },
      { name: 'channels.json', data: JSON.stringify(channels) },
    ]);
    await audit(u(req), 'export:zip');
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="apex-bot-export-${day()}.zip"`, 'Cache-Control': 'no-store' });
    res.send(zip);
  }));

  // Import: erst Vorschau (dry), dann übernehmen. Body: { zip: base64, apply: bool }
  desktop.post('/import', botAccess, wrap(async (req, res) => {
    limit(`import:${u(req)}`, 20, 3600_000);
    let entries;
    try { entries = readZip(Buffer.from(String(req.body?.zip ?? ''), 'base64')); } catch (e) { throw new HttpError(400, t('Das ist keine gültige ApeX-Exportdatei.', 'This is not a valid ApeX export file.')); }
    const J = (n, d = []) => { try { return JSON.parse(entries.get(n)?.toString('utf8') || JSON.stringify(d)); } catch { return d; } };
    const man = J('manifest.json', {});
    if (man.format !== 'apex-bot-export') throw new HttpError(400, t('Das ist keine gültige ApeX-Exportdatei.', 'This is not a valid ApeX export file.'));
    const bots = J('bots.json').slice(0, 100); const prefs = J('prefs.json'); const memories = J('memories.json').slice(0, 5000); const files = J('files.json').slice(0, 500);
    const routines = J('routines.json').slice(0, 200); const folders = J('folders.json').slice(0, 100); const channels = J('channels.json').slice(0, 100);
    const preview = { bots: bots.map((b) => clean(b.name, 60)), memories: memories.length, files: files.length, routines: routines.length, folders: folders.length, channels: channels.length };
    if (!req.body?.apply) return res.json({ preview });
    const have = Number((await get('SELECT COUNT(*) n FROM apex_bots WHERE user_id = ? AND deleted_at IS NULL', u(req)))?.n ?? 0);
    if (have + bots.length > 100) throw new HttpError(400, t('Zu viele Bots (höchstens 100).', 'Too many bots (at most 100).'));
    const map = new Map([[0, 0]]); const now = Date.now();
    for (const b of bots) {
      const r = await run('INSERT INTO apex_bots (user_id, name, title, description, instructions, color, created_at, updated_at, model, face) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        u(req), clean(b.name, 60) || 'Bot', clean(b.title, 40), clean(b.description, 400), clean(b.instructions, 4000), /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#3b82f6', now, now, /^(apex(:\w+)?)$/.test(String(b.model)) ? b.model : 'apex', Number(b.face) || 0);
      map.set(Number(b.id), Number(r.lastInsertRowid));
    }
    const B = (id) => map.get(Number(id));
    for (const p of prefs) { const id = B(p.botId); if (id === undefined || id === 0) continue; await run('INSERT INTO apex_bot_prefs (user_id, bot_id, prefs) VALUES (?, ?, ?) ON CONFLICT(user_id, bot_id) DO UPDATE SET prefs = excluded.prefs', u(req), id, JSON.stringify(p.prefs || {}).slice(0, 20000)); }
    for (const m of memories) { const id = B(m.bot_id); if (id === undefined) continue; await run('INSERT INTO apex_bot_memories (user_id, bot_id, text, created_at) VALUES (?, ?, ?, ?)', u(req), id, clean(m.text, 500), Number(m.created_at) || now); }
    let bytes = Number((await get('SELECT COALESCE(SUM(size),0) n FROM apex_bot_files WHERE user_id = ?', u(req)))?.n ?? 0);
    for (const f of files) {
      const id = B(f.bot_id); if (id === undefined) continue; const c = String(f.content ?? '').slice(0, 200_000); const sz = Buffer.byteLength(c);
      if (bytes + sz > 5_000_000) break; bytes += sz;
      await run('INSERT INTO apex_bot_files (user_id, bot_id, name, content, size, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', u(req), id, clean(f.name, 80) || 'Datei', c, sz, f.kind === 'table' ? 'table' : 'file', now);
    }
    // Routinen kommen ausgeschaltet an – du schaltest sie auf dem neuen Server bewusst wieder ein.
    for (const r of routines) { const id = B(r.bot_id); if (id === undefined) continue; await run('INSERT INTO apex_routines (user_id, bot_id, device_id, name, prompt, repeat, time, weekday, date, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)', u(req), id, req.device?.id ?? null, clean(r.name, 80) || 'Routine', clean(r.prompt, 2000), clean(r.repeat, 20) || 'daily', clean(r.time, 5) || '08:00', r.weekday ?? null, r.date ?? null, now); }
    for (const f of folders) { let items = []; try { items = JSON.parse(f.items || '[]').map((x) => { const m = String(x).match(/^b:(\d+)$/); if (!m) return null; const id = B(m[1]); return id === undefined ? null : `b:${id}`; }).filter(Boolean); } catch { /* leer */ } await run('INSERT INTO apex_folders (user_id, name, items, collapsed, created_at) VALUES (?, ?, ?, ?, ?)', u(req), clean(f.name, 60) || 'Ordner', JSON.stringify(items), Number(f.collapsed) ? 1 : 0, now); }
    for (const c of channels) { let ids = []; try { ids = JSON.parse(c.bot_ids || '[]').map(B).filter((x) => x !== undefined); } catch { /* leer */ } await run('INSERT INTO apex_channels (user_id, name, bot_ids, created_at) VALUES (?, ?, ?, ?)', u(req), clean(c.name, 60) || 'Kanal', JSON.stringify(ids), now); }
    await audit(u(req), `import:zip:${bots.length}`);
    res.json({ ok: true, preview });
  }));
}
