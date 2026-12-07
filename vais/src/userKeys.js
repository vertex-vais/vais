// Eigene API-Keys der Nutzer (Einstellungen → „Eigene API-Keys“).
// - Gespeichert wird nur Geheimtext (AES-256-GCM, gleiche Verschlüsselung wie der Admin-Bereich „API-Keys“).
//   An den Browser gehen nur Anbieter, Bezeichnung und die letzten 4 Zeichen.
// - Vor dem Speichern wird jeder Schlüssel getestet. Abgelehnte Schlüssel (400/401/403/404) werden nicht gespeichert.
// - Hat ein Nutzer einen funktionierenden eigenen Schlüssel, nehmen SEINE Anfragen zuerst diesen Schlüssel
//   (src/models.js → withKeys). Ist er voll oder ungültig, springen die Schlüssel von ApeX ein.
//   Läuft eine Antwort komplett über eigene Schlüssel, kostet sie keine Credits.
// - Admins sehen alle Nutzer-Schlüssel nur maskiert. Den ganzen Schlüssel zeigt erst ein ausdrücklicher Klick
//   aufs Auge (POST, nur Admins) – jeder solche Blick wird protokolliert (wer, wann, welcher Schlüssel).
// - Eigener Endpunkt (OpenAI-kompatibel): nur https, keine privaten/internen Adressen (auch nicht über DNS),
//   keine Weiterleitungen (SSRF-Schutz).
import { AsyncLocalStorage } from 'node:async_hooks';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { Router } from 'express';
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { encryptSecret, decryptSecret, maskKey, testPlainKey } from './providerKeys.js';
import { isUnlimited } from './config.js';
import { planOf as planOfUser, KEY_LIMITS as PLAN_KEY_LIMITS } from './plans.js';

export const USER_PROVIDERS = {
  groq: { label: 'Groq', hint: 'console.groq.com/keys' },
  openai: { label: 'OpenAI', hint: 'platform.openai.com/api-keys' },
  openrouter: { label: 'OpenRouter', hint: 'openrouter.ai/keys' },
  gemini: { label: 'Google AI Studio (Gemini)', hint: 'aistudio.google.com/apikey' },
  mistral: { label: 'Mistral', hint: 'console.mistral.ai/api-keys' },
  cerebras: { label: 'Cerebras', hint: 'cloud.cerebras.ai' },
  custom: { label: 'Eigener Endpunkt (OpenAI-kompatibel)', labelEn: 'Own endpoint (OpenAI-compatible)', needsEndpoint: true },
  // Cursor (Programmier-Agent): immer erlaubt, zählt nicht zur Grenze, höchstens einer, nie öffentlich
  cursor: { label: 'Cursor (Programmier-Agent)', labelEn: 'Cursor (coding agent)', hint: 'cursor.com/dashboard → Integrations', extra: true },
};
// Wie viele eigene Schlüssel pro Plan (ohne Cursor). Premium ist noch eine Demo → alle haben „free“.
// Admins im Testmodus: ohne Plan-Grenze (nur die technische Obergrenze MAX_KEYS_PER_USER).
export const KEY_LIMITS = PLAN_KEY_LIMITS;
export const MAX_KEYS_PER_USER = 25;
export const planOf = (user) => planOfUser(user);
export function keyLimitFor(user, unlimited = false) {
  if (unlimited) return MAX_KEYS_PER_USER;
  return KEY_LIMITS[planOf(user)] ?? KEY_LIMITS.free;
}
const KEY_RE = /^[\x21-\x7e]{16,400}$/;

await run(`CREATE TABLE IF NOT EXISTS user_api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  secret TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  last4 TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  admin_disabled INTEGER NOT NULL DEFAULT 0,
  base_url TEXT,
  model_name TEXT,
  status TEXT,
  last_error TEXT,
  requests INTEGER NOT NULL DEFAULT 0,
  last_used INTEGER,
  created_at INTEGER NOT NULL
)`);
await run('CREATE INDEX IF NOT EXISTS user_api_keys_user ON user_api_keys (user_id)');
try { await run('ALTER TABLE user_api_keys ADD COLUMN use_for TEXT'); } catch { /* gibt es schon */ }
// Öffentlich gespendete Schlüssel (Pool für alle) und ihr Verbrauch für andere
for (const col of ['visibility TEXT', 'consent_at INTEGER', 'pool_requests INTEGER NOT NULL DEFAULT 0', 'pool_day TEXT', 'pool_day_count INTEGER NOT NULL DEFAULT 0', 'pool_notice TEXT']) {
  try { await run(`ALTER TABLE user_api_keys ADD COLUMN ${col}`); } catch { /* gibt es schon */ }
}
// Pro Nutzer: „Nur API“ (direct=1, Standard) oder „API + gespeicherte Antworten“ (direct=0).
await run('CREATE TABLE IF NOT EXISTS user_key_prefs (user_id INTEGER PRIMARY KEY, direct INTEGER NOT NULL DEFAULT 1, updated_at INTEGER)');
// Protokoll: jeder Blick eines Admins auf einen vollständigen Nutzer-Schlüssel
await run(`CREATE TABLE IF NOT EXISTS user_key_reveals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id INTEGER NOT NULL,
  owner_id INTEGER,
  owner_email TEXT,
  provider TEXT,
  last4 TEXT,
  admin_id INTEGER NOT NULL,
  admin_email TEXT NOT NULL,
  at INTEGER NOT NULL
)`);

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
const hashKey = (userId, provider, key) => createHash('sha256').update(`${userId}\0${provider}\0${key}`).digest('hex');

// ── SSRF-Schutz für eigene Endpunkte ────────────────────────────────
function privateV4(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))
    || a >= 224;
}
function privateV6(ip) {
  const s = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (s === '::' || s === '::1') return true;
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  if (/^::ffff:/.test(s)) return true; // ::ffff:7f00:1 usw.
  return /^(fc|fd|fe[89ab]|ff)/.test(s) || /^64:ff9b:/.test(s) || /^2001:db8:/.test(s);
}
export function isPrivateAddress(ip) {
  const v = isIP(ip);
  if (v === 4) return privateV4(ip);
  if (v === 6) return privateV6(ip);
  return true;
}
// Prüft Form und Ziel einer Basis-URL. Liefert die bereinigte URL (ohne / am Ende).
export async function safeEndpoint(raw, resolve = lookup) {
  let url;
  try { url = new URL(String(raw ?? '').trim()); } catch { throw fail(t('Die Basis-URL ist ungültig.', 'The base URL is invalid.')); }
  if (url.protocol !== 'https:') throw fail(t('Die Basis-URL muss mit https:// beginnen.', 'The base URL must start with https://.'));
  if (url.username || url.password) throw fail(t('Die Basis-URL darf keinen Schlüssel enthalten.', 'The base URL must not contain a secret.'));
  if (url.port && url.port !== '443') throw fail(t('Bitte den Standard-Port (443) verwenden.', 'Please use the default port (443).'));
  if (url.search || url.hash) throw fail(t('Die Basis-URL darf keine Parameter enthalten.', 'The base URL must not contain parameters.'));
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const blocked = t('Diese Basis-URL ist nicht erlaubt.', 'This base URL is not allowed.');
  if (!host || host === 'localhost' || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(host) || host === 'metadata.google.internal' || !host.includes('.') && !isIP(host)) throw fail(blocked);
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw fail(blocked);
  } else {
    let addrs = [];
    try { addrs = await resolve(host, { all: true, verbatim: true }); } catch { throw fail(t('Diese Adresse ist nicht erreichbar.', 'This address cannot be reached.')); }
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw fail(blocked);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

// ── Test vor dem Speichern ─────────────────────────────────────────
export async function testOwnKey({ provider, key, baseUrl, model }, fetchImpl = globalThis.fetch, resolve = lookup) {
  if (provider !== 'custom') return testPlainKey({ provider, key }, fetchImpl);
  const root = await safeEndpoint(baseUrl, resolve);
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
  try {
    const res = await fetchImpl(`${root}/models`, { headers, redirect: 'error', signal: AbortSignal.timeout(12_000) });
    if (res.ok || (res.status !== 404 && res.status !== 405)) return { ok: res.ok, status: res.status };
    const chatRes = await fetchImpl(`${root}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 1 }),
      signal: AbortSignal.timeout(12_000),
    });
    return { ok: chatRes.ok, status: chatRes.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

// ── Laufzeit: welche eigenen Schlüssel gelten für die aktuelle Anfrage ─────
// Pro Anfrage ein eigenes Objekt (usedOwn/usedPlatform), die entschlüsselten Schlüssel kurz zwischengespeichert.
export const userKeyStore = new AsyncLocalStorage();
const plainByUser = new Map(); // userId → { at, keys: [{ id, provider, key, baseUrl, model, label }], direct }
const COOL = new Map(); // key id → bis wann pausiert (voll/ungültig)
const CACHE_MS = 60_000;

function forget(userId) { plainByUser.delete(Number(userId)); }

// Standard: Nur API (gespeicherte Antworten nicht ausliefern). Nur ein gespeichertes direct=0 schaltet den Speicher-Abruf ein.
function wantsDirect(pref) {
  if (!pref || pref.direct == null) return true;
  return Number(pref.direct) !== 0;
}

async function plainKeysOf(userId) {
  const id = Number(userId);
  const hit = plainByUser.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  const rows = await all('SELECT id, provider, label, secret, base_url, model_name, use_for FROM user_api_keys WHERE user_id = ? AND enabled = 1 AND admin_disabled = 0 ORDER BY id', id);
  const keys = [];
  for (const r of rows) {
    const key = decryptSecret(r.secret);
    if (key && USER_PROVIDERS[r.provider]) keys.push({ id: Number(r.id), provider: r.provider, key, label: r.label, baseUrl: r.base_url || null, model: r.model_name || null, useFor: r.use_for === 'chat' || r.use_for === 'bot' ? r.use_for : 'all' });
  }
  const pref = await get('SELECT direct FROM user_key_prefs WHERE user_id = ?', id).catch(() => null);
  const entry = { at: Date.now(), keys, direct: wantsDirect(pref) };
  plainByUser.set(id, entry);
  if (plainByUser.size > 2000) plainByUser.delete(plainByUser.keys().next().value);
  return entry;
}

// Kontext für eine Anfrage. ownOnly = keine ApeX-Schlüssel als Ersatz (z. B. wenn die Credits leer sind).
// scope: 'chat' (Webseite, Telegram …) oder 'bot' (ApeX Bot auf dem PC). Schlüssel mit use_for gelten nur dort.
export function keyFitsScope(k, scope = 'chat') {
  const use = k?.useFor === 'chat' || k?.useFor === 'bot' ? k.useFor : 'all';
  return use === 'all' || use === scope;
}
export async function contextFor(userId, { scope = 'chat' } = {}) {
  const entry = userId ? await plainKeysOf(userId).catch(() => ({ keys: [], direct: true })) : { keys: [], direct: false };
  // direct / „Nur API“: gespeicherte Antworten nicht ausliefern. Gilt nur mit mindestens einem eigenen Chat-Schlüssel.
  const usable = entry.keys.filter((k) => !USER_PROVIDERS[k.provider]?.extra); // Cursor-Key nur für den Programmier-Agenten
  const keys = usable.filter((k) => keyFitsScope(k, scope));
  const otherScope = usable.length - keys.length; // Schlüssel, die nur für den anderen Bereich freigegeben sind
  return { userId: Number(userId) || null, scope, keys, otherScope, direct: !!entry.direct && keys.length > 0, usedOwn: false, usedPlatform: false, usedPool: false, ownOnly: false };
}
export const currentKeyContext = () => userKeyStore.getStore() ?? null;
// Eigener Cursor-Key des Nutzers (für seinen Programmier-Agenten, auf seine eigenen Kosten)
export async function ownCursorKey(userId) {
  if (!userId) return null;
  const entry = await plainKeysOf(userId).catch(() => null);
  const k = entry?.keys?.find((x) => x.provider === 'cursor' && (COOL.get(x.id) ?? 0) <= Date.now());
  return k ? { key: k.key, ownId: k.id } : null;
}
// Express-Middleware: nach der Anmeldung (req.user) – alles Weitere läuft mit den eigenen Schlüsseln
export function withUserKeys(req, res, next) {
  if (!req.user?.id) return next();
  contextFor(req.user.id).then((ctx) => userKeyStore.run(ctx, () => next()), () => next());
}
// Für Arbeit nach der HTTP-Antwort (z. B. ApeX-Bot-Warteschlange)
export async function runWithUserKeys(userId, fn, { scope = 'chat' } = {}) {
  const ctx = await contextFor(userId, { scope });
  return userKeyStore.run(ctx, fn);
}

// Eigene Schlüssel eines Anbieters, die gerade nicht pausiert sind
export function ownKeysFor(provider, now = Date.now()) {
  const ctx = currentKeyContext();
  if (!ctx?.keys?.length) return [];
  return ctx.keys.filter((k) => k.provider === provider && (COOL.get(k.id) ?? 0) <= now);
}
export function hasOwnKeys() {
  return !!currentKeyContext()?.keys?.length;
}
export function noteUsed(kind) {
  const ctx = currentKeyContext();
  if (!ctx) return;
  if (kind === 'own') ctx.usedOwn = true;
  else if (kind === 'pool') { ctx.usedPool = true; ctx.usedPlatform = true; } // Spender-Schlüssel: kostet normal Credits
  else ctx.usedPlatform = true;
}
// Antwort-Speicher für diese Anfrage aus? (eigene Schlüssel + „Immer direkt über meine API“)
export const directMode = () => !!currentKeyContext()?.direct;

// ── Pool: öffentlich gespendete Schlüssel ─────────────────────────
// Andere Nutzer dürfen sie nutzen (nach den eigenen Schlüsseln, vor den ApeX-Schlüsseln).
// Fair: pro Schlüssel höchstens POOL_DAILY Anfragen pro Tag, der am wenigsten genutzte zuerst.
// Eigene Endpunkte (custom) sind nie öffentlich: Nachrichten anderer gingen sonst an einen fremden Server.
export const POOL_PROVIDERS = ['groq', 'openrouter', 'gemini', 'mistral', 'cerebras'];
export const POOL_DAILY = Math.max(1, Number(process.env.POOL_DAILY_PER_KEY) || 150);
const POOL_TRIES = 2;
let poolCache = { at: 0, keys: [] };
const POOL_COOL = new Map(); // key id → Pause bis
const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
async function poolKeys() {
  if (Date.now() - poolCache.at < 60_000) return poolCache.keys;
  const rows = await all(`SELECT id, user_id, provider, secret, pool_day, pool_day_count FROM user_api_keys
    WHERE visibility = 'public' AND enabled = 1 AND admin_disabled = 0 ORDER BY id`).catch(() => []);
  const keys = [];
  for (const r of rows) {
    if (!POOL_PROVIDERS.includes(r.provider)) continue;
    const key = decryptSecret(r.secret);
    if (key) keys.push({ id: Number(r.id), userId: Number(r.user_id), provider: r.provider, key, day: r.pool_day, count: Number(r.pool_day_count) || 0, pool: true });
  }
  poolCache = { at: Date.now(), keys };
  return keys;
}
const forgetPool = () => { poolCache = { at: 0, keys: [] }; };
// Gespendete Schlüssel für einen Anbieter, die gerade dran sein dürfen (nie die eigenen des Anfragenden)
export async function poolKeysFor(provider, userId = currentKeyContext()?.userId, now = Date.now()) {
  if (!POOL_PROVIDERS.includes(provider) || !Number(userId)) return []; // nur für Anfragen von angemeldeten Nutzern (nicht für Prüfungen im Hintergrund)
  const today = utcDay(now);
  return (await poolKeys())
    .filter((k) => k.provider === provider && k.userId !== Number(userId) && (POOL_COOL.get(k.id) ?? 0) <= now)
    .map((k) => ({ ...k, today: k.day === today ? k.count : 0 }))
    .filter((k) => k.today < POOL_DAILY)
    .sort((a, b) => a.today - b.today)
    .slice(0, POOL_TRIES);
}
export async function hasPoolKeys(provider) { return (await poolKeysFor(provider)).length > 0; }
export const poolKeysCached = (provider, userId = currentKeyContext()?.userId) => (Date.now() - poolCache.at >= 60_000 && poolKeys().catch(() => {}), POOL_PROVIDERS.includes(provider)
  ? poolCache.keys.filter((k) => k.provider === provider && k.userId !== Number(userId) && (POOL_COOL.get(k.id) ?? 0) <= Date.now()).length : 0);
// Ergebnis eines Aufrufs mit einem gespendeten Schlüssel: zählen, bei Problemen pausieren oder aus dem Pool nehmen (mit Hinweis an den Spender)
export function notePoolResult(k, status, message = '', now = Date.now()) {
  const today = utcDay(now);
  const cached = poolCache.keys.find((x) => x.id === k.id);
  if (cached) { if (cached.day !== today) { cached.day = today; cached.count = 0; } cached.count += 1; }
  const msg = String(message || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  let notice = null;
  let makePrivate = false;
  if (status === 401 || status === 403) {
    makePrivate = true;
    notice = t(`Dein Schlüssel wurde vom Anbieter abgelehnt (${status}) und ist deshalb wieder privat. Prüfe ihn und schalte ihn danach wieder auf öffentlich.`, `Your key was rejected by the provider (${status}) and is private again. Check it and switch it back to public afterwards.`);
    POOL_COOL.set(k.id, now + 24 * 3600_000);
  } else if (status === 429) {
    const daily = /per[- ]?day|daily|TPD|RPD|quota/i.test(msg);
    POOL_COOL.set(k.id, daily ? nextMidnightUtc() : now + 5 * 60_000);
    if (daily) notice = t('Dein gespendeter Schlüssel war für heute voll. Er pausiert im Pool bis Mitternacht (UTC) – für dich selbst funktioniert er weiter, sobald der Anbieter wieder freigibt.', 'Your donated key was full for today. It pauses in the pool until midnight (UTC).');
  } else if (status === 0) {
    POOL_COOL.set(k.id, now + 60_000);
  }
  run(`UPDATE user_api_keys SET pool_requests = pool_requests + 1,
      pool_day_count = CASE WHEN pool_day = ? THEN pool_day_count + 1 ELSE 1 END, pool_day = ?,
      pool_notice = COALESCE(?, pool_notice)${makePrivate ? ", visibility = 'private', status = 'error'" : ''} WHERE id = ?`,
  today, today, notice, k.id).then(() => { if (makePrivate) { forgetPool(); } }).catch(() => {});
}

const nextMidnightUtc = () => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.getTime(); };
// Ergebnis eines Aufrufs mit einem eigenen Schlüssel merken (Zustand + Verbrauch für Nutzer und Admin)
export function noteOwnKeyResult(k, status, message = '') {
  const now = Date.now();
  const msg = String(message || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let state = 'ok';
  let error = null;
  if (status === 401 || status === 403) {
    state = 'error';
    error = t(`Schlüssel abgelehnt (${status})`, `Key rejected (${status})`) + (msg ? `: ${msg}` : '');
    COOL.set(k.id, now + 60 * 60 * 1000);
  } else if (status === 429) {
    state = 'full';
    error = t('Limit erreicht (429)', 'Limit reached (429)') + (msg ? `: ${msg}` : '');
    COOL.set(k.id, /per[- ]?day|daily|TPD|RPD/i.test(msg) ? nextMidnightUtc() : now + 60_000);
  } else if (status === 0) {
    state = 'error';
    error = t('Keine Verbindung', 'No connection') + (msg ? `: ${msg}` : '');
    COOL.set(k.id, now + 60_000);
  } else if (status >= 400) {
    state = 'error';
    error = t(`Fehler (${status})`, `Error (${status})`) + (msg ? `: ${msg}` : '');
  }
  run('UPDATE user_api_keys SET requests = requests + 1, last_used = ?, status = ?, last_error = COALESCE(?, last_error) WHERE id = ?', now, state, error, k.id).catch(() => {});
}

// ── Verwaltung (Nutzer) ────────────────────────────────────────────
function rowForUser(r) {
  const spec = USER_PROVIDERS[r.provider] ?? { label: r.provider };
  return {
    id: Number(r.id),
    provider: r.provider,
    providerLabel: spec.label,
    providerLabelEn: spec.labelEn ?? spec.label,
    label: r.label,
    masked: `••••${r.last4}`,
    enabled: Number(r.enabled) === 1 && Number(r.admin_disabled) !== 1,
    adminDisabled: Number(r.admin_disabled) === 1,
    baseUrl: r.base_url || null,
    model: r.model_name || null,
    status: Number(r.admin_disabled) === 1 ? 'admin' : r.status || 'ok',
    lastError: r.last_error || null,
    requests: Number(r.requests) || 0,
    lastUsed: r.last_used ? Number(r.last_used) : null,
    created: Number(r.created_at),
    visibility: r.visibility === 'public' ? 'public' : 'private',
    canPublic: POOL_PROVIDERS.includes(r.provider),
    poolRequests: Number(r.pool_requests) || 0,
    poolToday: r.pool_day === utcDay() ? Number(r.pool_day_count) || 0 : 0,
    poolDaily: POOL_DAILY,
    poolNotice: r.pool_notice || null,
    useFor: r.use_for === 'chat' || r.use_for === 'bot' ? r.use_for : 'all',
  };
}
export const providersPublic = () => Object.entries(USER_PROVIDERS).map(([id, p]) => ({ id, label: p.label, labelEn: p.labelEn ?? p.label, hint: p.hint ?? null, needsEndpoint: !!p.needsEndpoint }));

export async function listOwnKeys(userId, limit = KEY_LIMITS.free) {
  const rows = await all('SELECT * FROM user_api_keys WHERE user_id = ? ORDER BY id', Number(userId));
  const pref = await get('SELECT direct FROM user_key_prefs WHERE user_id = ?', Number(userId)).catch(() => null);
  const u = await get('SELECT plan, plan_until FROM users WHERE id = ?', Number(userId)).catch(() => null);
  const keys = rows.map(rowForUser);
  const counted = keys.filter((k) => !USER_PROVIDERS[k.provider]?.extra).length;
  return { providers: providersPublic(), keys, max: limit, used: counted, plan: planOf(u), limits: KEY_LIMITS, direct: wantsDirect(pref), supporter: keys.some((k) => k.visibility === 'public' && k.enabled), poolDaily: POOL_DAILY };
}

export async function addOwnKey(userId, { provider, label: labelRaw, key: keyRaw, baseUrl, model, useFor: useForRaw } = {}, { fetchImpl = globalThis.fetch, resolve = lookup, limit = KEY_LIMITS.free } = {}) {
  const spec = USER_PROVIDERS[provider];
  if (!spec) throw fail(t('Diesen Anbieter gibt es hier nicht.', 'This provider is not supported here.'));
  const key = String(keyRaw ?? '').trim();
  if (!KEY_RE.test(key)) throw fail(t('Das sieht nicht wie ein Schlüssel aus.', 'That does not look like a key.'));
  if (spec.extra) {
    // Cursor: immer erlaubt (zählt nicht mit), aber nur einer
    const has = await get('SELECT id FROM user_api_keys WHERE user_id = ? AND provider = ?', Number(userId), provider);
    if (has) throw fail(t('Du hast schon einen Cursor-Key gespeichert. Lösche ihn zuerst, wenn du einen neuen willst.', 'You already saved a Cursor key. Delete it first if you want a new one.'));
  } else {
    const extras = Object.keys(USER_PROVIDERS).filter((p) => USER_PROVIDERS[p].extra);
    const count = Number((await get(`SELECT COUNT(*) n FROM user_api_keys WHERE user_id = ? AND provider NOT IN (${extras.map(() => '?').join(', ')})`, Number(userId), ...extras))?.n ?? 0);
    const max = Math.min(Number(limit) || KEY_LIMITS.free, MAX_KEYS_PER_USER);
    if (count >= max) {
      throw fail(t(`Du hast schon ${count} von ${max} Keys – mehr geht im Free-Plan nicht. Mit Premium kannst du bald mehr Keys hinzufügen (Plus 5, Pro 10, Ultra 20). Einen Cursor-Key kannst du immer zusätzlich speichern.`,
        `You already have ${count} of ${max} keys – that is the Free plan limit. With Premium you will soon be able to add more (Plus 5, Pro 10, Ultra 20). You can always add a Cursor key on top.`), 403);
    }
  }
  const useFor = ['chat', 'bot', 'all'].includes(String(useForRaw ?? '').toLowerCase()) ? String(useForRaw).toLowerCase() : 'all';
  let label = String(labelRaw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!label) label = `${spec.label.replace(/\s*\(.*\)$/, '')} ••••${key.slice(-4)}`.slice(0, 40);
  let base = null;
  let modelName = null;
  if (spec.needsEndpoint) {
    base = await safeEndpoint(baseUrl, resolve);
    modelName = String(model ?? '').trim();
    if (!/^[\w.\-:/@]{1,120}$/.test(modelName)) throw fail(t('Bitte einen Modellnamen eintragen.', 'Please enter a model name.'));
  }
  const keyHash = hashKey(userId, provider, key);
  if (await get('SELECT id FROM user_api_keys WHERE user_id = ? AND key_hash = ?', Number(userId), keyHash)) throw fail(t('Diesen Schlüssel hast du schon gespeichert.', 'You already saved this key.'));
  // Vor dem Speichern testen
  const result = await testOwnKey({ provider, key, baseUrl: base, model: modelName }, fetchImpl, resolve);
  if (!result.ok && [400, 401, 403, 404].includes(result.status)) {
    throw fail(t(`Der Schlüssel funktioniert nicht (Fehler ${result.status}) – bitte prüfen.`, `The key does not work (error ${result.status}) – please check it.`));
  }
  if (!result.ok && result.status === 0) throw fail(t('Der Anbieter ist gerade nicht erreichbar. Bitte später nochmal versuchen.', 'The provider cannot be reached right now. Please try again later.'));
  const warning = result.ok ? null : result.status === 429
    ? t('Gespeichert. Der Schlüssel ist gültig, aber gerade voll (429).', 'Saved. The key is valid but currently full (429).')
    : t(`Gespeichert, aber der Test war nicht eindeutig (${result.status}).`, `Saved, but the test was inconclusive (${result.status}).`);
  const secret = encryptSecret(key);
  if (decryptSecret(secret) !== key) throw fail(t('Speichern fehlgeschlagen.', 'Saving failed.'), 500);
  await run(
    `INSERT INTO user_api_keys (user_id, provider, label, secret, key_hash, last4, enabled, admin_disabled, base_url, model_name, status, last_error, requests, last_used, created_at, use_for)
     VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, NULL, 0, NULL, ?, ?)`,
    Number(userId), provider, label, secret, keyHash, maskKey(key).last4, base, modelName, result.ok ? 'ok' : result.status === 429 ? 'full' : 'ok', Date.now(), useFor,
  );
  forget(userId);
  const row = await get('SELECT * FROM user_api_keys WHERE user_id = ? AND key_hash = ?', Number(userId), keyHash);
  return { key: rowForUser(row), warning };
}

async function ownRow(userId, idRaw) {
  const id = Number(idRaw);
  const row = Number.isInteger(id) ? await get('SELECT * FROM user_api_keys WHERE id = ? AND user_id = ?', id, Number(userId)) : null;
  if (!row) throw fail(t('Schlüssel nicht gefunden.', 'Key not found.'), 404);
  return row;
}
// „Immer direkt über meine API“: kein Antwort-Speicher (weder lesen noch schreiben)
export async function setDirectMode(userId, direct) {
  await run('INSERT INTO user_key_prefs (user_id, direct, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET direct = excluded.direct, updated_at = excluded.updated_at', Number(userId), direct ? 1 : 0, Date.now());
  forget(userId);
}
// Privat ↔ öffentlich (spenden). Öffentlich nur mit ausdrücklicher Zustimmung, nie für eigene Endpunkte.
export async function setOwnKeyVisibility(userId, idRaw, visibility, consent = false) {
  const row = await ownRow(userId, idRaw);
  const pub = visibility === 'public';
  if (pub) {
    if (!POOL_PROVIDERS.includes(row.provider)) throw fail(t('Eigene Endpunkte können nicht öffentlich geteilt werden.', 'Own endpoints cannot be shared publicly.'));
    if (consent !== true) throw fail(t('Bitte bestätige zuerst, dass andere deinen Schlüssel nutzen dürfen.', 'Please confirm first that others may use your key.'));
    if (Number(row.admin_disabled) === 1) throw fail(t('Dieser Schlüssel wurde vom Admin deaktiviert.', 'This key was disabled by an admin.'), 403);
  }
  await run(`UPDATE user_api_keys SET visibility = ?, consent_at = ?, pool_notice = NULL WHERE id = ?`, pub ? 'public' : 'private', pub ? Date.now() : null, row.id);
  POOL_COOL.delete(Number(row.id));
  forgetPool(); // wirkt sofort
}
export async function setOwnKeyEnabled(userId, idRaw, enabled) {
  const row = await ownRow(userId, idRaw);
  if (enabled && Number(row.admin_disabled) === 1) throw fail(t('Dieser Schlüssel wurde vom Admin deaktiviert.', 'This key was disabled by an admin.'), 403);
  await run('UPDATE user_api_keys SET enabled = ? WHERE id = ?', enabled ? 1 : 0, row.id);
  COOL.delete(Number(row.id));
  forget(userId);
  forgetPool();
}
// Endgültig löschen (keine Kopie, kein Papierkorb). Das Einsichts-Protokoll behält nur Anbieter und letzte 4 Zeichen.
export async function removeOwnKey(userId, idRaw) {
  const row = await ownRow(userId, idRaw);
  await run('DELETE FROM user_api_keys WHERE id = ?', row.id);
  COOL.delete(Number(row.id));
  forget(userId);
  forgetPool();
}
export async function removeAllOwnKeys(userId) {
  await run('DELETE FROM user_api_keys WHERE user_id = ?', Number(userId));
  forget(userId);
  forgetPool();
}

// ── Admin ──────────────────────────────────────────────────────────
export async function listAllUserKeys() {
  const rows = await all(`SELECT k.*, u.email AS email FROM user_api_keys k LEFT JOIN users u ON u.id = k.user_id ORDER BY k.user_id, k.id`);
  const reveals = await all('SELECT id, key_id, owner_email, provider, last4, admin_email, at FROM user_key_reveals ORDER BY id DESC LIMIT 100');
  return {
    keys: rows.map((r) => ({ ...rowForUser(r), userId: Number(r.user_id), user: r.email || `#${r.user_id}`, userEnabled: Number(r.enabled) === 1 })),
    reveals: reveals.map((r) => ({ id: Number(r.id), keyId: Number(r.key_id), user: r.owner_email, provider: r.provider, masked: `••••${r.last4}`, admin: r.admin_email, at: Number(r.at) })),
  };
}
export async function revealUserKey(idRaw, adminUser) {
  const id = Number(idRaw);
  const row = Number.isInteger(id) ? await get('SELECT k.*, u.email AS email FROM user_api_keys k LEFT JOIN users u ON u.id = k.user_id WHERE k.id = ?', id) : null;
  if (!row) throw fail(t('Schlüssel nicht gefunden.', 'Key not found.'), 404);
  const key = decryptSecret(row.secret);
  if (!key) throw fail(t('Der Schlüssel lässt sich nicht lesen.', 'The key cannot be read.'));
  // Erst protokollieren, dann zeigen
  await run('INSERT INTO user_key_reveals (key_id, owner_id, owner_email, provider, last4, admin_id, admin_email, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, Number(row.user_id), row.email || null, row.provider, row.last4, Number(adminUser.id), String(adminUser.email), Date.now());
  return { id, key };
}
export async function adminSetUserKeyDisabled(idRaw, disabled) {
  const id = Number(idRaw);
  const row = Number.isInteger(id) ? await get('SELECT id, user_id, provider, last4 FROM user_api_keys WHERE id = ?', id) : null;
  if (!row) throw fail(t('Schlüssel nicht gefunden.', 'Key not found.'), 404);
  await run('UPDATE user_api_keys SET admin_disabled = ? WHERE id = ?', disabled ? 1 : 0, id);
  COOL.delete(id);
  forget(row.user_id);
  forgetPool();
  return { id, userId: Number(row.user_id), provider: row.provider, masked: `••••${row.last4}` };
}

// ── API für Nutzer: /api/own-keys ─────────────────────────────────
// Anmeldung prüft der Aufrufer (server.js hängt das hinter currentUser).
export function ownKeysRouter({ currentUser, HttpError, wrap, errorHandler }) {
  const r = Router();
  r.use(wrap(async (req, res, next) => {
    req.user = await currentUser(req);
    if (!req.user) throw new HttpError(401, t('Bitte melde dich erneut an.', 'Please sign in again.'));
    res.set('Cache-Control', 'no-store');
    next();
  }));
  const wrapErr = (fn) => wrap(async (req, res) => {
    try { await fn(req, res); } catch (err) { if (err instanceof HttpError || !err?.status || err.status >= 500) throw err; throw new HttpError(err.status, err.message); }
  });
  const lim = (req) => keyLimitFor(req.user, isUnlimited(req.user));
  const list = (req) => listOwnKeys(req.user.id, lim(req));
  r.get('/', wrapErr(async (req, res) => res.json(await list(req))));
  r.post('/', wrapErr(async (req, res) => {
    const out = await addOwnKey(req.user.id, { provider: String(req.body?.provider ?? ''), label: req.body?.label, key: req.body?.key, baseUrl: req.body?.baseUrl, model: req.body?.model, useFor: req.body?.useFor }, { limit: lim(req) });
    res.json({ ok: true, warning: out.warning, added: { id: out.key.id, masked: out.key.masked }, ...(await list(req)) });
  }));
  r.post('/toggle', wrapErr(async (req, res) => {
    await setOwnKeyEnabled(req.user.id, req.body?.id, req.body?.enabled === true);
    res.json({ ok: true, ...(await list(req)) });
  }));
  r.post('/direct', wrapErr(async (req, res) => {
    await setDirectMode(req.user.id, req.body?.direct === true);
    res.json({ ok: true, ...(await list(req)) });
  }));
  r.post('/visibility', wrapErr(async (req, res) => {
    await setOwnKeyVisibility(req.user.id, req.body?.id, req.body?.visibility === 'public' ? 'public' : 'private', req.body?.consent === true);
    res.json({ ok: true, ...(await list(req)) });
  }));
  r.post('/remove', wrapErr(async (req, res) => {
    await removeOwnKey(req.user.id, req.body?.id);
    res.json({ ok: true, ...(await list(req)) });
  }));
  if (errorHandler) r.use(errorHandler);
  return r;
}

export function resetOwnKeyState() { COOL.clear(); plainByUser.clear(); POOL_COOL.clear(); forgetPool(); }
