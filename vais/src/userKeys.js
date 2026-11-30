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

export const USER_PROVIDERS = {
  groq: { label: 'Groq', hint: 'console.groq.com/keys' },
  openrouter: { label: 'OpenRouter', hint: 'openrouter.ai/keys' },
  gemini: { label: 'Google AI Studio (Gemini)', hint: 'aistudio.google.com/apikey' },
  mistral: { label: 'Mistral', hint: 'console.mistral.ai/api-keys' },
  cerebras: { label: 'Cerebras', hint: 'cloud.cerebras.ai' },
  custom: { label: 'Eigener Endpunkt (OpenAI-kompatibel)', labelEn: 'Own endpoint (OpenAI-compatible)', needsEndpoint: true },
};
export const MAX_KEYS_PER_USER = 10;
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
const plainByUser = new Map(); // userId → { at, keys: [{ id, provider, key, baseUrl, model, label }] }
const COOL = new Map(); // key id → bis wann pausiert (voll/ungültig)
const CACHE_MS = 60_000;

function forget(userId) { plainByUser.delete(Number(userId)); }

async function plainKeysOf(userId) {
  const id = Number(userId);
  const hit = plainByUser.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.keys;
  const rows = await all('SELECT id, provider, label, secret, base_url, model_name FROM user_api_keys WHERE user_id = ? AND enabled = 1 AND admin_disabled = 0 ORDER BY id', id);
  const keys = [];
  for (const r of rows) {
    const key = decryptSecret(r.secret);
    if (key && USER_PROVIDERS[r.provider]) keys.push({ id: Number(r.id), provider: r.provider, key, label: r.label, baseUrl: r.base_url || null, model: r.model_name || null });
  }
  plainByUser.set(id, { at: Date.now(), keys });
  if (plainByUser.size > 2000) plainByUser.delete(plainByUser.keys().next().value);
  return keys;
}

// Kontext für eine Anfrage. ownOnly = keine ApeX-Schlüssel als Ersatz (z. B. wenn die Credits leer sind).
export async function contextFor(userId) {
  const keys = userId ? await plainKeysOf(userId).catch(() => []) : [];
  return { userId: Number(userId) || null, keys, usedOwn: false, usedPlatform: false, ownOnly: false };
}
export const currentKeyContext = () => userKeyStore.getStore() ?? null;
// Express-Middleware: nach der Anmeldung (req.user) – alles Weitere läuft mit den eigenen Schlüsseln
export function withUserKeys(req, res, next) {
  if (!req.user?.id) return next();
  contextFor(req.user.id).then((ctx) => userKeyStore.run(ctx, () => next()), () => next());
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
  else ctx.usedPlatform = true;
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
  };
}
export const providersPublic = () => Object.entries(USER_PROVIDERS).map(([id, p]) => ({ id, label: p.label, labelEn: p.labelEn ?? p.label, hint: p.hint ?? null, needsEndpoint: !!p.needsEndpoint }));

export async function listOwnKeys(userId) {
  const rows = await all('SELECT * FROM user_api_keys WHERE user_id = ? ORDER BY id', Number(userId));
  return { providers: providersPublic(), keys: rows.map(rowForUser), max: MAX_KEYS_PER_USER };
}

export async function addOwnKey(userId, { provider, label: labelRaw, key: keyRaw, baseUrl, model } = {}, { fetchImpl = globalThis.fetch, resolve = lookup } = {}) {
  const spec = USER_PROVIDERS[provider];
  if (!spec) throw fail(t('Diesen Anbieter gibt es hier nicht.', 'This provider is not supported here.'));
  const key = String(keyRaw ?? '').trim();
  if (!KEY_RE.test(key)) throw fail(t('Das sieht nicht wie ein Schlüssel aus.', 'That does not look like a key.'));
  const count = Number((await get('SELECT COUNT(*) n FROM user_api_keys WHERE user_id = ?', Number(userId)))?.n ?? 0);
  if (count >= MAX_KEYS_PER_USER) throw fail(t(`Du kannst höchstens ${MAX_KEYS_PER_USER} eigene Schlüssel speichern.`, `You can save at most ${MAX_KEYS_PER_USER} own keys.`));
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
    `INSERT INTO user_api_keys (user_id, provider, label, secret, key_hash, last4, enabled, admin_disabled, base_url, model_name, status, last_error, requests, last_used, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, NULL, 0, NULL, ?)`,
    Number(userId), provider, label, secret, keyHash, maskKey(key).last4, base, modelName, result.ok ? 'ok' : result.status === 429 ? 'full' : 'ok', Date.now(),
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
export async function setOwnKeyEnabled(userId, idRaw, enabled) {
  const row = await ownRow(userId, idRaw);
  if (enabled && Number(row.admin_disabled) === 1) throw fail(t('Dieser Schlüssel wurde vom Admin deaktiviert.', 'This key was disabled by an admin.'), 403);
  await run('UPDATE user_api_keys SET enabled = ? WHERE id = ?', enabled ? 1 : 0, row.id);
  COOL.delete(Number(row.id));
  forget(userId);
}
// Endgültig löschen (keine Kopie, kein Papierkorb). Das Einsichts-Protokoll behält nur Anbieter und letzte 4 Zeichen.
export async function removeOwnKey(userId, idRaw) {
  const row = await ownRow(userId, idRaw);
  await run('DELETE FROM user_api_keys WHERE id = ?', row.id);
  COOL.delete(Number(row.id));
  forget(userId);
}
export async function removeAllOwnKeys(userId) {
  await run('DELETE FROM user_api_keys WHERE user_id = ?', Number(userId));
  forget(userId);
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
  r.get('/', wrapErr(async (req, res) => res.json(await listOwnKeys(req.user.id))));
  r.post('/', wrapErr(async (req, res) => {
    const out = await addOwnKey(req.user.id, { provider: String(req.body?.provider ?? ''), label: req.body?.label, key: req.body?.key, baseUrl: req.body?.baseUrl, model: req.body?.model });
    res.json({ ok: true, warning: out.warning, added: { id: out.key.id, masked: out.key.masked }, ...(await listOwnKeys(req.user.id)) });
  }));
  r.post('/toggle', wrapErr(async (req, res) => {
    await setOwnKeyEnabled(req.user.id, req.body?.id, req.body?.enabled === true);
    res.json({ ok: true, ...(await listOwnKeys(req.user.id)) });
  }));
  r.post('/remove', wrapErr(async (req, res) => {
    await removeOwnKey(req.user.id, req.body?.id);
    res.json({ ok: true, ...(await listOwnKeys(req.user.id)) });
  }));
  if (errorHandler) r.use(errorHandler);
  return r;
}

export function resetOwnKeyState() { COOL.clear(); plainByUser.clear(); }
