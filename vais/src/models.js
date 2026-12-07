// Modelle von mehreren Anbietern (alle über OpenAI-kompatible Schnittstellen):
//   OPENROUTER_API_KEY  → kostenlose OpenRouter-Modelle (Endung ":free")
//   GEMINI_API_KEY      → Google Gemini / Gemma (Google AI Studio, kostenloses Kontingent)
//   GROQ_API_KEY        → Groq (gpt-oss-120b/20b mit Websuche, Qwen)
// Ohne Schlüssel läuft ApeX im Demo-Modus mit Platzhalter-Modellen.
//
// Optional: OPENROUTER_EXTRA_MODELS="anthropic/claude-sonnet-4.5,openai/gpt-5" schaltet
// zusätzlich kostenpflichtige OpenRouter-Modelle frei (braucht Guthaben bei OpenRouter).

import { randomBytes } from 'node:crypto';
import { t } from './i18n.js';
import { getSetting, setSetting } from './db.js';
import { keysForUser, noteFailureBySecret, peekProviderKey, getActiveProviderKey, cachedKeys, isAdminOnlyProvider, nvidiaFallbackOn } from './providerKeys.js';
import { publicOrigin } from './canonical.js';
import { ownKeysFor, noteOwnKeyResult, noteUsed, currentKeyContext, safeEndpoint, poolKeysFor, notePoolResult, poolKeysCached } from './userKeys.js';

// Kostenpflichtige OpenRouter-Modelle nur, wenn ausdrücklich freigeschaltet (fehlte: stündlicher Fehler „EXTRA is not defined“)
const EXTRA = String(process.env.OPENROUTER_EXTRA_MODELS ?? '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
const MAX_OUTPUT_TOKENS = 8192;
const IDLE_TIMEOUT = 10_000; // ohne erstes Token in 10 s: abbrechen, ApeX nimmt das nächste Modell
const GAP_TIMEOUT = 40_000; // so lange darf es mitten in der Antwort schweigen (danach: Selbstheilung)
const SEARCH_SUFFIX = '#search'; // Variante mit eingebauter Websuche (Groq gpt-oss)

// Schlüssel: pro Anbieter mehrere möglich – gespeichert im Admin-Bereich unter „API-Keys“
// (verschlüsselt, src/providerKeys.js) und als Ersatz aus Render (z. B. GROQ_API_KEY, auch mit Komma
// getrennt, sowie GROQ_API_KEY_2 … GROQ_API_KEY_9). Ist ein Schlüssel voll, springt der nächste ein.
function envKeys(name) {
  const raw = [process.env[name], ...Array.from({ length: 8 }, (_, i) => process.env[`${name}_${i + 2}`])];
  return [...new Set(raw.flatMap((v) => String(v ?? '').split(/[\s,]+/)).map((k) => k.trim()).filter(Boolean))];
}

const PROVIDER_LIST = {
  openrouter: { base: 'https://openrouter.ai/api/v1', label: 'OpenRouter', env: 'OPENROUTER_API_KEY' },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', label: 'Google AI Studio', env: 'GEMINI_API_KEY' },
  groq: { base: 'https://api.groq.com/openai/v1', label: 'Groq', env: 'GROQ_API_KEY' },
  openai: { base: 'https://api.openai.com/v1', label: 'OpenAI', env: 'OPENAI_API_KEY' },
  cerebras: { base: 'https://api.cerebras.ai/v1', label: 'Cerebras', env: 'CEREBRAS_API_KEY' },
  mistral: { base: 'https://api.mistral.ai/v1', label: 'Mistral', env: 'MISTRAL_API_KEY' },
  github: { base: 'https://models.github.ai/inference', label: 'GitHub Models', env: 'GITHUB_MODELS_TOKEN' },
  // NVIDIA bleibt adminOnly für normale Wege (providerKeys.js). Hier nur, wenn der Ersatz-Schalter an ist.
  nvidia: { base: 'https://integrate.api.nvidia.com/v1', label: 'NVIDIA', env: 'NVIDIA_API_KEY' },
};
// Panel-Schlüssel für den Chat. NVIDIA (adminOnly) nur, wenn der Ersatz-Schalter an ist.
function panelSecrets(name) {
  if (name === 'nvidia') return nvidiaFallbackOn() ? cachedKeys(name).map((k) => k.key) : [];
  if (isAdminOnlyProvider(name)) return [];
  return keysForUser(name);
}
const PROVIDERS = Object.fromEntries(Object.entries(PROVIDER_LIST).map(([name, p]) => {
  const fromEnv = envKeys(p.env);
  return [name, {
    ...p,
    name,
    fromEnv,
    // Gespeicherte Schlüssel zuerst. Sind sie alle in der Pause, gelten die Umgebungsvariablen.
    // adminOnly außer NVIDIA-Ersatz kommt hier nie an – auch nicht über eine Env-Variable.
    get keys() {
      if (name === 'nvidia' && !nvidiaFallbackOn()) return [];
      if (isAdminOnlyProvider(name) && name !== 'nvidia') return [];
      const panel = panelSecrets(name);
      const now = Date.now();
      if (panel.some((k) => (keyCooldown.get(`k:${name}:${k}`) ?? 0) <= now)) return [...new Set(panel)];
      return fromEnv.filter((k) => !panel.includes(k));
    },
    get roster() {
      if (name === 'nvidia' && !nvidiaFallbackOn()) return [];
      if (isAdminOnlyProvider(name) && name !== 'nvidia') return [];
      return [...new Set([...panelSecrets(name), ...fromEnv])];
    },
    get key() { return freeKeys(name)[0] ?? this.keys[0]; }, // ein gerade freier Schlüssel (Listen laden)
  }];
}));

// Wann ein Schlüssel wieder geht: 'k:<anbieter>:<schlüssel>' (ganzer Schlüssel) oder 'm:<modell>:<schlüssel>' (nur dieses Modell)
const keyCooldown = new Map();
const nextMidnightUtc = () => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.getTime(); };
function freeKeys(provider, model = null) {
  const now = Date.now();
  return PROVIDERS[provider].keys.filter((k) => (keyCooldown.get(`k:${provider}:${k}`) ?? 0) <= now
    && (!model || (keyCooldown.get(`m:${model}:${k}`) ?? 0) <= now));
}
// Admin-Alarm (wird von src/alarm.js gesetzt)
let alarmHandler = () => {};
export const setAlarmHandler = (fn) => { alarmHandler = fn; };
// Groq nennt das Modell und TPD/RPD: dann nur DIESES Modell bis Mitternacht sperren (Whisper bleibt nutzbar).
// Ein Tageslimit ohne Modellbezug sperrt den ganzen Schlüssel.
const perModelDaily = (msg = '') => /for model\b|\bTPD\b|\bRPD\b|tokens per day|requests per day/i.test(String(msg));
function noteQuota(provider, key, message) {
  const id = `${provider}:${key}`;
  let u = keyUsage.get(id);
  if (!u || u.day !== utcDay()) {
    u = { day: utcDay(), requests: 0, limited: 0, last: null, limits: null };
    keyUsage.set(id, u);
  }
  if (/\bTPD\b|tokens per day/i.test(message)) u.tpdExhausted = true;
  if (/\bRPD\b|requests per day/i.test(message)) u.rpdExhausted = true;
  saveKeyUsageSoon();
}
function markKey(provider, model, key, status, message) {
  const now = Date.now();
  const info = { provider, label: PROVIDERS[provider]?.label ?? provider, id: maskKey(key) };
  if (status === 429 && isDailyLimit(message)) {
    if (perModelDaily(message)) {
      const slot = `m:${model}:${key}`;
      keyCooldown.set(slot, Math.max(keyCooldown.get(slot) ?? 0, nextMidnightUtc()));
    } else keyCooldown.set(`k:${provider}:${key}`, nextMidnightUtc());
    noteQuota(provider, key, message);
    queueMicrotask(() => alarmHandler('key-full', info));
  } else if (status === 401 || status === 403) { keyCooldown.set(`k:${provider}:${key}`, now + 60 * 60 * 1000); queueMicrotask(() => alarmHandler('key-invalid', info)); }
  else if (status === 429) {
    const slot = `m:${model}:${key}`;
    const until = now + Math.min(90_000, (retryAfterMs(message) ?? 90_000) + 500);
    if (until > (keyCooldown.get(slot) ?? 0)) keyCooldown.set(slot, until);
  }
  if (status === 401 || status === 429) noteFailureBySecret(provider, key, status);
}
const maskKey = (k) => `${k.slice(0, 4)}…${k.slice(-4)}`;
// „Please try again in 7.9s“ / „in 1m3.5s“ / „in 450ms“ → Millisekunden
export function retryAfterMs(msg = '') {
  const m = String(msg).match(/try again in (?:(\d+)m)?([\d.]+)(ms|s)\b/i);
  if (!m) return null;
  return Math.round(Number(m[1] || 0) * 60_000 + Number(m[2]) * (m[3].toLowerCase() === 'ms' ? 1 : 1000));
}

// Anfrage schicken; bei „voll“ (429) oder „ungültig“ (401/403) sofort mit dem nächsten Schlüssel nochmal
// ── Verbrauch pro Schlüssel (für den Admin) ──────────────────────
// Eigene Zähler pro Tag (UTC) + was der Anbieter in den Antwort-Kopfzeilen über die Limits sagt
const keyUsage = new Map(); // 'anbieter:schlüssel' → { day, requests, limited, last, limits }
const utcDay = () => new Date().toISOString().slice(0, 10);
let usageLoaded = false;
async function loadKeyUsage() {
  if (usageLoaded) return;
  usageLoaded = true;
  try {
    const saved = JSON.parse(await getSetting('key_usage', '{}') || '{}');
    for (const [id, u] of Object.entries(saved)) if (u.day === utcDay()) keyUsage.set(id, u);
  } catch { /* egal */ }
}
let saveTimer = null;
function saveKeyUsageSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    setSetting('key_usage', JSON.stringify(Object.fromEntries(keyUsage))).catch(() => {});
  }, 30_000);
  saveTimer.unref?.();
}
const hdrNum = (h, name) => { const v = h.get(name); return v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v); };
function durationMs(v) {
  if (!v) return null;
  let ms = 0;
  for (const [, n, unit] of String(v).matchAll(/([\d.]+)(ms|h|m|s)/g)) ms += Number(n) * ({ ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[unit]);
  return ms || null;
}
function recordKey(provider, key, res) {
  const id = `${provider}:${key}`;
  let u = keyUsage.get(id);
  if (!u || u.day !== utcDay()) { u = { day: utcDay(), requests: 0, limited: 0, last: null, limits: null }; keyUsage.set(id, u); }
  u.requests++;
  if (res.status === 429) u.limited++;
  u.last = Date.now();
  const h = res.headers;
  const limits = {
    reqLimit: hdrNum(h, 'x-ratelimit-limit-requests'), reqLeft: hdrNum(h, 'x-ratelimit-remaining-requests'), reqReset: durationMs(h.get('x-ratelimit-reset-requests')),
    tokLimit: hdrNum(h, 'x-ratelimit-limit-tokens'), tokLeft: hdrNum(h, 'x-ratelimit-remaining-tokens'), tokReset: durationMs(h.get('x-ratelimit-reset-tokens')),
  };
  if (limits.reqLimit !== null || limits.tokLimit !== null) u.limits = { ...limits, at: Date.now() };
  saveKeyUsageSoon();
}
export function keyUsageOf(provider, key) {
  const u = keyUsage.get(`${provider}:${key}`);
  return u && u.day === utcDay() ? u : null;
}

// Schlüssel reihum benutzen (verteilt die Limits gleichmäßig), volle überspringen
const turnOf = new Map();
const isAbort = (err) => err?.name === 'AbortError' || err?.name === 'TimeoutError';
const ownKeysError = () => Object.assign(new Error(t('Deine eigenen API-Keys sind gerade voll oder ungültig, und dein Tagesbudget ist aufgebraucht. Prüfe die Keys in den Einstellungen oder warte bis Mitternacht.', 'Your own API keys are full or invalid right now, and your daily budget is used up. Check the keys in Settings or wait until midnight.')), { status: 429, raw: 'own keys' });
async function withKeys(provider, model, send) {
  const p = PROVIDERS[provider];
  await loadKeyUsage();
  // Eigene Schlüssel des Nutzers (Einstellungen → „Eigene API-Keys“) zuerst. Voll/ungültig → ApeX-Schlüssel.
  const own = ownKeysFor(provider);
  let ownRes = null;
  for (const k of own) {
    let res;
    try { res = await send(k.key); } catch (err) {
      if (isAbort(err)) throw err;
      noteOwnKeyResult(k, 0, err?.message);
      continue;
    }
    ownRes = res;
    if (res.ok || ![401, 403, 429].includes(res.status)) {
      noteOwnKeyResult(k, res.ok ? 200 : res.status);
      if (res.ok) noteUsed('own');
      return res;
    }
    const body = await res.clone().json().catch(() => ({}));
    const err = Array.isArray(body) ? body[0]?.error : body?.error;
    noteOwnKeyResult(k, res.status, err?.message);
  }
  if (currentKeyContext()?.ownOnly) {
    if (ownRes) return ownRes;
    throw ownKeysError();
  }
  // Gespendete Schlüssel anderer Nutzer (Pool) vor den ApeX-Schlüsseln – spart das ApeX-Budget
  let poolRes = null;
  for (const k of await poolKeysFor(provider).catch(() => [])) {
    let res;
    try { res = await send(k.key); } catch (err) {
      if (isAbort(err)) throw err;
      notePoolResult(k, 0, err?.message);
      continue;
    }
    poolRes = res;
    if (res.ok || ![401, 403, 429].includes(res.status)) {
      notePoolResult(k, res.ok ? 200 : res.status);
      if (res.ok) { noteUsed('pool'); return res; }
      break; // anderer Fehler (z. B. 400): nicht den Spender-Schlüssel schuld geben, normal weiter
    }
    const body = await res.clone().json().catch(() => ({}));
    const err = Array.isArray(body) ? body[0]?.error : body?.error;
    notePoolResult(k, res.status, err?.message);
  }
  if (!p.keys.length && (ownRes || poolRes)) return ownRes ?? poolRes;
  const tried = new Set();
  const start = turnOf.get(provider) ?? 0;
  turnOf.set(provider, start + 1);
  let lastRes = null;
  for (;;) {
    const free = freeKeys(provider, model).filter((k) => !tried.has(k));
    // Einen schon vollen Schlüssel nicht noch einmal anrufen (auch nicht keys[0]).
    if (!free.length) {
      if (lastRes) return lastRes;
      const err = new Error(t('Dieses Modell ist gerade nicht verfügbar.', 'This model is not available right now.'));
      err.status = 429;
      err.raw = 'per day';
      throw err;
    }
    const key = free[start % free.length];
    tried.add(key);
    noteUsed('platform');
    const res = await send(key);
    lastRes = res;
    recordKey(provider, key, res);
    if (res.ok || ![401, 403, 429].includes(res.status)) return res;
    const body = await res.clone().json().catch(() => ({}));
    const err = Array.isArray(body) ? body[0]?.error : body?.error;
    markKey(provider, model, key, res.status, err?.message);
    if (!freeKeys(provider, model).some((k) => !tried.has(k))) return res; // kein Ersatz mehr → normaler Fehler
    console.log(`${p.label}: Schlüssel ${maskKey(key)} ist voll/ungültig (${res.status}) – nehme den nächsten.`);
  }
}

// Zustand eines Schlüssels für den Admin-Bereich (ohne den Schlüssel selbst): frei/teilweise/voll + Verbrauch heute
export function keyRuntime(provider, key, now = Date.now()) {
  if (!key) return { state: 'ok', until: null, usage: null, tracked: !!PROVIDERS[provider] };
  const until = keyCooldown.get(`k:${provider}:${key}`) ?? 0;
  const limited = [...keyCooldown.entries()].some(([id, ts]) => id.startsWith('m:') && id.endsWith(`:${key}`) && ts > now);
  const u = keyUsageOf(provider, key);
  return {
    state: until > now ? 'full' : limited ? 'partly' : 'ok',
    until: until > now ? until : null,
    usage: u ? { requests: u.requests, limited: u.limited, last: u.last, limits: u.limits, tpdExhausted: !!u.tpdExhausted, rpdExhausted: !!u.rpdExhausted } : null,
    tracked: !!PROVIDERS[provider],
  };
}

// Für Alarme und Tests: Schlüssel (nur gekürzt) und ihr Zustand pro Chat-Anbieter
export function keyStatus() {
  return Object.values(PROVIDERS).map((p) => ({
    provider: p.name,
    label: p.label,
    env: p.env,
    keys: (p.roster ?? p.keys).map((k) => {
      const fromPanel = panelSecrets(p.name).includes(k);
      const r = keyRuntime(p.name, k);
      return { id: maskKey(k), source: fromPanel ? 'panel' : 'render', until: r.until, state: r.state, usage: r.usage };
    }),
  }));
}

// Nach Änderungen an den Schlüsseln die Modell-Liste dieses Anbieters neu laden
export function forgetModelCache(provider) {
  if (provider) delete cache[provider];
  else for (const k of Object.keys(cache)) delete cache[k];
}
export const demoMode = !Object.values(PROVIDERS).some((p) => p.keys.length);
export const hasProvider = (name) => !!PROVIDERS[name]?.keys.length;

// Sprache → Text mit Whisper bei Groq (kostenlos). Gibt null zurück, wenn es gerade nicht geht.
export async function transcribe(buf, type, language) {
  if (demoMode) return language?.startsWith('en') ? 'Hello, how are you?' : 'Hallo, wie geht es dir?';
  if (!PROVIDERS.groq.keys.length) return null;
  const ids = await rawModelIds('groq');
  const model = ids.find((id) => /whisper-large-v3-turbo/.test(id)) ?? ids.find((id) => /whisper/.test(id));
  if (!model) return null;
  const ext = /mp4|m4a|aac/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : /wav/.test(type) ? 'wav' : 'webm';
  const res = await withKeys('groq', `groq:${model}`, (key) => {
    const form = new FormData();
    form.append('file', new Blob([buf], { type: type || 'audio/webm' }), `sprache.${ext}`);
    form.append('model', model);
    form.append('response_format', 'json');
    form.append('temperature', '0');
    if (language) form.append('language', language.slice(0, 2));
    return fetch(`${PROVIDERS.groq.base}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(45_000) });
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw fail(`groq:${model}`, res.status, body?.error?.message, PROVIDERS.groq);
  }
  const data = await res.json();
  return String(data.text ?? '').trim();
}

// Alle Modell-IDs eines Anbieters ungefiltert (z. B. um ein Prüf-Modell zu finden), 30 Minuten gemerkt
const rawCache = {};
export async function rawModelIds(provider) {
  const p = PROVIDERS[provider];
  if (!p?.keys.length || provider === 'gemini') return [];
  const c = rawCache[provider];
  if (c && Date.now() - c.at < 30 * 60 * 1000) return c.ids;
  try {
    const { data } = await getJson(`${p.base}/models`, { Authorization: `Bearer ${p.key}` });
    rawCache[provider] = { at: Date.now(), ids: data.filter((m) => m.active !== false).map((m) => m.id) };
  } catch { rawCache[provider] = { at: Date.now() - 25 * 60 * 1000, ids: c?.ids ?? [] }; }
  return rawCache[provider].ids;
}

// Bilder: Pollinations funktioniert ohne Schlüssel (wenige Modelle); mit POLLINATIONS_API_KEY gibt es mehr.
// Mit DISABLE_FREE_IMAGES=true lässt sich der Bild-Modus abschalten.
const IMAGES = {
  get key() { return peekProviderKey('pollinations')?.key || ''; },
  enabled: process.env.DISABLE_FREE_IMAGES !== 'true',
  label: 'Pollinations',
  env: 'POLLINATIONS_API_KEY',
};
const IMAGE_MAKERS = [
  [/flux|kontext/i, 'Black Forest Labs', 'bfl'],
  [/sana|nvidia/i, 'NVIDIA', 'nvidia-color'],
  [/z-image|qwen|wan|tongyi/i, 'Alibaba', 'qwen-color'],
  [/gpt|openai/i, 'OpenAI', 'openai'],
  [/seedream|bytedance/i, 'ByteDance', 'bytedance-color'],
  [/gemini|imagen|nano/i, 'Google', 'google-color'],
];
function imageModel(name, publisher) {
  const hit = IMAGE_MAKERS.find(([re]) => re.test(name) || re.test(publisher || ''));
  return {
    id: `pollinations:${name}`, provider: 'pollinations', upstream: name,
    name: name.split('/').pop(), maker: hit?.[1] ?? publisher ?? 'Pollinations', icon: hit?.[2] ?? 'pollinations', caps: ['image'],
  };
}
async function listImageModels() {
  if (IMAGES.key) {
    const list = await getJson('https://gen.pollinations.ai/image/models', { Authorization: `Bearer ${IMAGES.key}` });
    return list
      .filter((m) => (m.output_modalities ?? ['image']).includes('image') && !m.paid_only)
      .map((m) => {
        const model = imageModel(m.name, m.publisher);
        if ((m.input_modalities ?? []).includes('image')) model.edit = true; // kann ein Bild als Vorlage nehmen
        return model;
      });
  }
  const names = await getJson('https://image.pollinations.ai/models');
  return (Array.isArray(names) ? names : []).filter((n) => typeof n === 'string').map((n) => imageModel(n));
}

// ── Logos & Hersteller ────────────────────────────────────────────
// Schlüssel = Präfix der Modell-ID beim Anbieter (z. B. "openai/gpt-oss-120b")
const MAKERS = {
  google: ['Google', 'google-color'],
  openai: ['OpenAI', 'openai'],
  anthropic: ['Anthropic', 'anthropic'],
  'meta-llama': ['Meta', 'meta-color'],
  meta: ['Meta', 'meta-color'],
  'x-ai': ['xAI', 'grok'],
  deepseek: ['DeepSeek', 'deepseek-color'],
  'deepseek-ai': ['DeepSeek', 'deepseek-color'],
  qwen: ['Qwen', 'qwen-color'],
  alibaba: ['Qwen', 'qwen-color'],
  mistralai: ['Mistral', 'mistral-color'],
  'mistral-ai': ['Mistral', 'mistral-color'],
  xai: ['xAI', 'grok'],
  'ai21-labs': ['AI21', 'ai21-brand-color'],
  nvidia: ['NVIDIA', 'nvidia-color'],
  'z-ai': ['Z.ai', 'zhipu'],
  thudm: ['Z.ai', 'zhipu'],
  zai: ['Z.ai', 'zhipu'],
  moonshotai: ['Moonshot', 'kimi-color'],
  liquid: ['LiquidAI', 'liquid'],
  cohere: ['Cohere', 'cohere-color'],
  microsoft: ['Microsoft', 'microsoft-color'],
  minimax: ['MiniMax', 'minimax-color'],
  'dots-studio': ['Dots Studio', 'dotsstudio'],
  xiaomi: ['Xiaomi', 'xiaomimimo'],
  ibm: ['IBM', 'ibm'],
  'ibm-granite': ['IBM', 'ibm'],
  'arcee-ai': ['Arcee', 'arcee-color'],
  inception: ['Inception', 'inception'],
  perplexity: ['Perplexity', 'perplexity-color'],
  stepfun: ['StepFun', 'stepfun-color'],
  'stepfun-ai': ['StepFun', 'stepfun-color'],
  tencent: ['Tencent', 'tencent-color'],
  baidu: ['Baidu', 'baidu-color'],
  bytedance: ['ByteDance', 'bytedance-color'],
  'bytedance-seed': ['ByteDance', 'bytedance-color'],
  nousresearch: ['Nous', 'nousresearch'],
  ai21: ['AI21', 'ai21-brand-color'],
  groq: ['Groq', 'groq'],
};

function maker(upstreamId, fallbackName) {
  const prefix = upstreamId.includes('/') ? upstreamId.split('/')[0].toLowerCase() : '';
  const hit = MAKERS[prefix];
  if (hit) return { maker: hit[0], icon: hit[1] };
  if (/^gemini|^gemma/i.test(upstreamId)) return { maker: 'Google', icon: 'google-color' };
  if (/^llama/i.test(upstreamId)) return { maker: 'Meta', icon: 'meta-color' };
  if (/^qwen/i.test(upstreamId)) return { maker: 'Qwen', icon: 'qwen-color' };
  if (/^gpt|^o\d/i.test(upstreamId)) return { maker: 'OpenAI', icon: 'openai' };
  if (/^kimi/i.test(upstreamId)) return { maker: 'Moonshot', icon: 'kimi-color' };
  if (/^(mistral|magistral|codestral|devstral|ministral|pixtral|open-mi)/i.test(upstreamId)) return { maker: 'Mistral', icon: 'mistral-color' };
  if (/glm/i.test(upstreamId)) return { maker: 'Z.ai', icon: 'zhipu' };
  if (/^deepseek/i.test(upstreamId)) return { maker: 'DeepSeek', icon: 'deepseek-color' };
  return { maker: fallbackName || prefix || 'KI', icon: null };
}

// Welche Modelle tauchen zusätzlich unter „Code“ auf (Text können alle)?
const CODE_RE = /(code|coder|gpt-4\.1|gpt-4o(?!-mini)|devstral|codestral|gpt-oss|gpt-[5-9]|claude|qwen3|kimi|glm|deepseek|gemini-[\d.]+-(pro|flash)|north|minimax|nemotron.*(super|ultra)|inkling|gemma-4-31b|llama-4|grok)/i;

// Modelle, die Bilder ansehen können (zusätzlich zu den Angaben der Anbieter)
const VISION_RE = /(llama-4|vision|-vl\b|-vl-|pixtral|gemma-[34]|gpt-4o|gpt-4\.1|omni|maverick|scout)/i;

function makeModel(provider, upstream, name, fallbackMaker, extraCaps = []) {
  const m = maker(upstream, fallbackMaker);
  const caps = extraCaps.length ? extraCaps : ['text', ...(CODE_RE.test(upstream) ? ['code'] : [])];
  const vision = !extraCaps.length && (provider === 'gemini' || VISION_RE.test(upstream));
  return { id: `${provider}:${upstream}`, provider, upstream, name, maker: m.maker, icon: m.icon, caps: vision ? [...caps, 'vision'] : caps };
}

// ── Modell-Listen der Anbieter ────────────────────────────────────
function tokenLimit() {
  return { max_tokens: MAX_OUTPUT_TOKENS };
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const LISTERS = {
  async openrouter(p) {
    const { data } = await getJson(`${p.base}/models`);
    return data
      .filter((m) => (m.id.endsWith(':free') || EXTRA.includes(m.id)) && !m.id.startsWith('openrouter/'))
      .filter((m) => !/(safety|guard|moderation)/i.test(m.id))
      .filter((m) => (m.architecture?.output_modalities ?? ['text']).includes('text'))
      .map((m) => {
        const model = makeModel('openrouter', m.id, m.id.split('/').pop().replace(/:free$/, ''), (m.name.split(':')[0] || '').trim());
        if ((m.architecture?.input_modalities ?? []).includes('image') && !model.caps.includes('vision')) model.caps.push('vision');
        return { ...model, paid: !m.id.endsWith(':free') }; // paid: kostet Guthaben (OPENROUTER_EXTRA_MODELS)
      });
  },

  async gemini(p) {
    const { models = [] } = await getJson(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(p.key)}`);
    return models
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, ''))
      .filter((id) => /^(gemini-(2\.5|[3-9])|gemma-[3-9])/.test(id))
      .filter((id) => !/(embedding|tts|image|live|audio|aqa|imagen|veo|robotics|computer-use|learnlm|-latest$|-\d{3}$)/i.test(id))
      .map((id) => makeModel('gemini', id, id, 'Google'));
  },

  async cerebras(p) {
    const { data } = await getJson(`${p.base}/models`, { Authorization: `Bearer ${p.key}` });
    return data.map((m) => makeModel('cerebras', m.id, m.id.split('/').pop(), m.owned_by));
  },

  async mistral(p) {
    const { data } = await getJson(`${p.base}/models`, { Authorization: `Bearer ${p.key}` });
    const chat = data
      .filter((m) => m.capabilities?.completion_chat !== false)
      .filter((m) => !/(embed|moderation|ocr|transcribe|voxtral|saba)/i.test(m.id));
    const latest = chat.filter((m) => m.id.endsWith('-latest'));
    return (latest.length ? latest : chat)
      .map((m) => makeModel('mistral', m.id, m.id.replace(/-latest$/, ''), 'Mistral'));
  },

  async nvidia(p) {
    const { data = [] } = await getJson(`${p.base}/models`, { Authorization: `Bearer ${p.key}` });
    return data
      .filter((m) => m.id && !/(embed|whisper|tts|guard|safety|jailbreak|gliner|riva|usdcode|pii|rerank)/i.test(m.id))
      .map((m) => makeModel('nvidia', m.id, String(m.id).split('/').pop(), m.owned_by));
  },

  async github(p) {
    const { data = [] } = await getJson(`${p.base}/models`, { Authorization: `Bearer ${p.key}` });
    return data
      .filter((m) => m.id && !/(embed|whisper|tts|moderation|audio)/i.test(m.id))
      .slice(0, 40)
      .map((m) => makeModel('github', m.id, String(m.id).split('/').pop(), m.owned_by || 'GitHub'));
  },

  async openai(p) {
    const defaults = [
      makeModel('openai', 'gpt-4o-mini', 'gpt-4o-mini', 'OpenAI', ['text', 'code', 'vision']),
      makeModel('openai', 'gpt-4o', 'gpt-4o', 'OpenAI', ['text', 'code', 'vision']),
    ];
    if (!p.key) return defaults;
    try {
      const { data = [] } = await getJson(`${p.base}/models`, { Authorization: `Bearer ${p.key}` });
      const list = data
        .map((m) => m.id)
        .filter((id) => typeof id === 'string' && /^(gpt-|o[1-9]|chatgpt)/i.test(id))
        .filter((id) => !/(embed|whisper|tts|audio|transcribe|moderation|dall-e|davinci|babbage|realtime|image|search|instruct)/i.test(id))
        .slice(0, 24)
        .map((id) => makeModel('openai', id, id, 'OpenAI', /gpt-4o|gpt-4\.1|gpt-5|o[1-9]/i.test(id) ? ['text', 'code', 'vision'] : ['text', 'code']));
      if (!list.some((m) => m.upstream === 'gpt-4o-mini')) list.unshift(defaults[0]);
      return list.length ? list : defaults;
    } catch {
      return defaults;
    }
  },

  async groq(p) {
    const { data } = await getJson(`${p.base}/models`, { Authorization: `Bearer ${p.key}` });
    return data
      .filter((m) => m.active !== false)
      .filter((m) => !/(whisper|tts|guard|playai|orpheus|distil|safeguard|allam)/i.test(m.id))
      .flatMap((m) => {
        const name = m.id.split('/').pop();
        if (/(^|\/)compound/i.test(m.id)) return [makeModel('groq', m.id, name, 'Groq', ['web'])];
        const base = makeModel('groq', m.id, name, m.owned_by);
        // gpt-oss kann bei Groq selbst im Web suchen (Werkzeug "browser_search")
        if (/gpt-oss/i.test(m.id)) return [base, { ...makeModel('groq', `${m.id}${SEARCH_SUFFIX}`, `${name}-search`, m.owned_by, ['web']) }];
        return [base];
      });
  },
};

const DEMO_MODELS = [
  { id: 'demo:aurora', provider: 'demo', upstream: 'aurora', name: 'aurora-demo', maker: 'ApeX Demo', icon: null, caps: ['text', 'code', 'vision'] },
  { id: 'demo:basalt', provider: 'demo', upstream: 'basalt', name: 'basalt-demo', maker: 'ApeX Demo', icon: null, caps: ['text', 'vision'] },
  { id: 'demo:cirrus', provider: 'demo', upstream: 'cirrus', name: 'cirrus-demo', maker: 'ApeX Demo', icon: null, caps: ['text', 'code'] },
  { id: 'demo:dune', provider: 'demo', upstream: 'dune', name: 'dune-demo', maker: 'ApeX Demo', icon: null, caps: ['text'] },
  { id: 'demo:echo', provider: 'demo', upstream: 'echo', name: 'echo-search-demo', maker: 'ApeX Demo', icon: null, caps: ['web'] },
  { id: 'demo:fjord', provider: 'demo', upstream: 'fjord', name: 'fjord-search-demo', maker: 'ApeX Demo', icon: null, caps: ['web'] },
  { id: 'demo:prisma', provider: 'demo', upstream: 'prisma', name: 'prisma-image-demo', maker: 'ApeX Demo', icon: null, caps: ['image'] },
  { id: 'demo:quarz', provider: 'demo', upstream: 'quarz', name: 'quarz-image-demo', maker: 'ApeX Demo', icon: null, caps: ['image'] },
];

const ORDER = { gemini: 0, groq: 1, openai: 2, cerebras: 3, mistral: 4, openrouter: 5, pollinations: 6, github: 7, custom: 8, nvidia: 9 };
const cache = {}; // provider → { at, list }

export async function listModels() {
  const sources = demoMode ? [] : Object.entries(PROVIDERS).map(([name, p]) => [name, p, (bound) => LISTERS[name](bound)]);
  if (!demoMode && IMAGES.enabled) sources.push(['pollinations', { ...IMAGES, key: 'free' }, listImageModels]);
  const lists = await Promise.all(sources.map(async ([name, p, lister]) => {
    const ownKey = ownKeysFor(name)[0]?.key;
    if (!p.key && !p.keys?.length && !ownKey) return [];
    const bound = { ...p, key: p.key || ownKey };
    const c = cache[name];
    if (c?.list.length && Date.now() - c.at < 30 * 60 * 1000) return c.list;
    try {
      const list = await lister(bound);
      if (list.length) cache[name] = { at: Date.now(), list };
    } catch (err) {
      console.error(`Modell-Liste von ${p.label} konnte nicht geladen werden:`, err.message);
    }
    return cache[name]?.list ?? [];
  }));
  const custom = cachedKeys('custom').filter((k) => k.baseUrl && k.model).map((k) => ({
    id: `custom:${k.id}`, provider: 'custom', upstream: String(k.id), name: k.model, maker: k.label || 'Custom', icon: null, caps: ['text', 'code'],
  }));
  // Eigene Endpunkte des Nutzers (nur für ihn sichtbar, nur in seiner Anfrage)
  const ownCustom = ownKeysFor('custom').filter((k) => k.baseUrl && k.model).map((k) => ({
    id: `ucustom:${k.id}`, provider: 'ucustom', upstream: String(k.id), name: k.model, maker: k.label || 'Custom', icon: null, caps: ['text', 'code'], own: true,
  }));
  const ownOpenAi = ownKeysFor('openai').length ? (await LISTERS.openai({ ...PROVIDERS.openai, key: ownKeysFor('openai')[0].key })).map((m) => ({ ...m, own: true })) : [];
  if (demoMode) return [...DEMO_MODELS, ...custom, ...ownCustom, ...ownOpenAi];
  const listed = lists.flat()
    .map((m) => (m.provider === 'openai' && ownKeysFor('openai').length ? { ...m, own: true } : m))
    .map((m) => ({ ...m, busy: isBusy(m.id) }))
    .sort((a, b) => (ORDER[a.provider] ?? 9) - (ORDER[b.provider] ?? 9) || a.name.localeCompare(b.name));
  const haveOai = new Set(listed.filter((m) => m.provider === 'openai').map((m) => m.id));
  return listed.concat(custom, ownCustom, ownOpenAi.filter((m) => !haveOai.has(m.id)));
}

// ── Ausgelastete Modelle merken und überspringen ─────────────────
const cooldown = new Map(); // 'p:<anbieter>' oder Modell-ID → bis wann
const providerOf = (id) => id.split(':')[0];
export function isBusy(id) {
  const now = Date.now();
  const provider = providerOf(id);
  const own = PROVIDERS[provider] ? ownKeysFor(provider).length > 0 || poolKeysCached(provider) > 0 : false;
  if (!own && PROVIDERS[provider] && PROVIDERS[provider].keys.length && !freeKeys(provider, id).length) return true; // alle Schlüssel voll
  return (cooldown.get(`p:${provider}`) ?? 0) > now || (cooldown.get(id) ?? 0) > now;
}
// „quota“ allein ist kein Tageslimit (das wäre auch ein Minuten-Fehler). TPD/RPD und „per day“ bleiben.
const isDailyLimit = (msg = '') => /per[- ]?day|daily|tageslimit|\bTPD\b|\bRPD\b/i.test(msg);
// Wann ein Modell zuletzt erfolgreich geantwortet hat (für den Gesundheits-Check)
const lastOk = new Map();
export const noteOk = (id) => lastOk.set(id, Date.now());
export const lastOkOf = (id) => lastOk.get(id) ?? 0;
// Gesundheits-Check: kaputtes Modell eine Weile ausblenden
export function markBroken(id, ms = 30 * 60 * 1000) { cooldown.set(id, Date.now() + ms); }
export const healthCooldown = (id) => Math.max(0, (cooldown.get(id) ?? 0) - Date.now());
function markFailed(id, status, message) {
  const now = Date.now();
  // Tageslimit und ungültige Schlüssel merkt sich die Schlüssel-Verwaltung (withKeys) pro Schlüssel
  if ((status === 429 && isDailyLimit(message)) || status === 401 || status === 403) return;
  if (status === 413) return; // nur diese eine Anfrage war zu groß – das Modell ist nicht kaputt
  if (status === 429) cooldown.set(id, now + Math.min(90_000, (retryAfterMs(message) ?? 90_000) + 500)); // Minuten-Limit: nur so lange wie nötig
  else if (status === 404) cooldown.set(id, now + 60 * 60 * 1000);
  else cooldown.set(id, now + 60 * 1000);
}
const providerErrors = [];
export function noteProviderError({ provider, model, status, message, tokens }) {
  providerErrors.push({
    at: Date.now(),
    provider: String(provider || model || '').split(':')[0],
    model: String(model || ''),
    status: status ?? null,
    message: String(message || '').replace(/\s+/g, ' ').trim().slice(0, 240),
    tokens: Number.isFinite(tokens) ? tokens : null,
  });
  if (providerErrors.length > 50) providerErrors.shift();
}
export function recentProviderErrors() { return [...providerErrors].reverse(); }

function fail(model, status, message, p) {
  markFailed(model, status, message);
  noteProviderError({ provider: p?.name || String(model).split(':')[0], model, status, message });
  return Object.assign(new Error(friendlyError(status, message, p)), { status, retryAfter: status === 429 && !isDailyLimit(message) ? retryAfterMs(message) : null, raw: message });
}

// Zufälliges freies Modell mit einer Fähigkeit (für Battle und als Ersatz)
export async function pickAvailable(cap, exclude = []) {
  const all = (await listModels()).filter((m) => m.caps.includes(cap) && !exclude.includes(m.id));
  const free = all.filter((m) => !m.busy);
  const pool = free.length ? free : [];
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

export async function findModel(id) {
  return (await listModels()).find((m) => m.id === id) ?? null;
}

// Name, Hersteller und Logo für jede Modell-ID – auch für Modelle, die es nicht mehr gibt
// (ältere Chats speichern OpenRouter-IDs noch ohne "openrouter:" davor).
export function modelKey(id) {
  return id.replace(/^openrouter:/, '').replace(/#search$/, '');
}
export async function describeModel(id) {
  if (id === 'agent') return { name: 'ApeX', maker: 'ApeX', icon: 'vais' };
  if (id === 'auto') return { name: t('Automatisch', 'Automatic'), maker: 'ApeX', icon: 'vais' };
  const live = await findModel(id) ?? await findModel(`openrouter:${id}`);
  if (live) return { name: live.name, maker: live.maker, icon: live.icon };
  const upstream = modelKey(id).replace(/^(gemini|groq|demo):/, '');
  return { name: upstream.split('/').pop().replace(/:free$/, ''), ...maker(upstream) };
}

export async function displayName(id) {
  if (id === 'agent') return 'ApeX';
  if (id === 'auto') return t('Automatisch', 'Automatic');
  return (await findModel(id))?.name ?? id.split(/[:/]/).pop().replace(/:free$/, '');
}

// ── Antwort streamen ──────────────────────────────────────────────
// ── Quellen (Websuche) ───────────────────────────────────────────
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
export function makeSource(url, title) {
  const clean = String(url).replace(/[.,;:!?)\]]+$/, '');
  if (!/^https?:\/\//i.test(clean) || !hostOf(clean)) return null;
  return { url: clean, title: String(title || '').trim().slice(0, 160) || hostOf(clean) };
}
// Links aus Text: [Titel](url) und nackte Adressen
export function sourcesFromText(text = '') {
  const out = [];
  for (const m of text.matchAll(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g)) out.push(makeSource(m[2], m[1]));
  for (const m of text.matchAll(/https?:\/\/[^\s<>()\]"'`]+/g)) out.push(makeSource(m[0]));
  return out.filter(Boolean);
}
// Suchergebnisse in Antwort-Daten der Anbieter finden (Groq executed_tools, OpenRouter annotations/citations)
function sourcesFromData(obj, out = [], depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return out;
  if (Array.isArray(obj)) { obj.forEach((x) => (typeof x === 'string' ? out.push(makeSource(x)) : sourcesFromData(x, out, depth + 1))); return out; }
  if (typeof obj.url === 'string') out.push(makeSource(obj.url, obj.title ?? obj.name));
  for (const [k, v] of Object.entries(obj)) if (k !== 'content' && k !== 'reasoning' && v && typeof v === 'object') sourcesFromData(v, out, depth + 1);
  return out.filter(Boolean);
}

// Trennt "<think>…</think>" am Anfang einer Antwort ab (z. B. Qwen, DeepSeek)
function thinkSplitter(onText, onReasoning) {
  let mode = 'start'; // start → think → text
  let buf = '';
  return (chunk) => {
    if (mode === 'text') return onText(chunk);
    buf += chunk;
    if (mode === 'start') {
      const trimmed = buf.trimStart();
      if (!trimmed) return;
      if ('<think>'.startsWith(trimmed) && trimmed.length < 7) return; // noch unklar
      if (!trimmed.startsWith('<think>')) { mode = 'text'; const out = buf; buf = ''; return onText(out); }
      mode = 'think';
      buf = trimmed.slice(7);
    }
    const end = buf.indexOf('</think>');
    if (end === -1) {
      // Rest behalten, falls "</think>" gerade über zwei Stücke geteilt ist
      const keep = 8;
      if (buf.length > keep) { onReasoning(buf.slice(0, -keep)); buf = buf.slice(-keep); }
      return;
    }
    if (end > 0) onReasoning(buf.slice(0, end));
    const rest = buf.slice(end + 8).replace(/^\s+/, '');
    mode = 'text';
    buf = '';
    if (rest) onText(rest);
  };
}

// „Denken“: passende Einstellung je Anbieter/Modell (nur wenn das Modell so etwas kann)
export function reasoningParams(provider, upstream, effort) {
  if (!effort) return {};
  if (/gpt-oss/i.test(upstream) && ['groq', 'cerebras'].includes(provider)) return { reasoning_effort: effort };
  if (provider === 'groq' && /qwen3/i.test(upstream)) return effort === 'low' ? { reasoning_effort: 'none' } : { reasoning_format: 'parsed', reasoning_effort: 'default' };
  if (provider === 'gemini' && /^gemini-/i.test(upstream)) return { reasoning_effort: effort };
  if (provider === 'openrouter') return { reasoning: { effort } };
  return {};
}

export async function streamChat({ model, messages, signal, think = false, onText, onReasoning = () => {}, onSources = () => {} }) {
  const [provider, ...rest] = model.split(':');
  let upstream = rest.join(':');
  const search = upstream.endsWith(SEARCH_SUFFIX);
  if (search) upstream = upstream.slice(0, -SEARCH_SUFFIX.length);
  if (provider === 'demo') return demoStream({ name: `${upstream}-demo`, messages, signal, think, onText, onReasoning });
  if (provider === 'ucustom') return streamOwnCustom({ model, upstream, messages, signal, onText });
  const p = PROVIDERS[provider];
  if (!p?.keys.length && !ownKeysFor(provider).length && !poolKeysCached(provider)) throw new Error(t('Dieses Modell ist gerade nicht verfügbar.', 'This model is not available right now.'));

  const headersFor = (key) => ({
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...(provider === 'openrouter' ? { 'HTTP-Referer': publicOrigin() || 'https://vais.onrender.com', 'X-Title': 'ApeX' } : {}),
  });
  // Abbrechen, wenn das Modell zu lange nichts liefert (hängt sonst ewig)
  const idle = new AbortController();
  let idleTimer;
  let started = false;
  const arm = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => idle.abort(), started ? GAP_TIMEOUT : IDLE_TIMEOUT); };
  arm();
  try {
    await streamFrom();
    noteOk(model);
  } catch (err) {
    if (idle.signal.aborted && !signal?.aborted) throw fail(model, 504, 'timeout', p);
    throw err;
  } finally {
    clearTimeout(idleTimer);
  }

  async function streamFrom() {
  const send = (reason) => withKeys(provider, model, (key) => fetch(`${p.base}/chat/completions`, {
    method: 'POST',
    signal: signal ? AbortSignal.any([signal, idle.signal]) : idle.signal,
    headers: headersFor(key),
    body: JSON.stringify({
      model: upstream,
      messages,
      stream: true,
      ...tokenLimit(provider, upstream),
      ...(search ? { tools: [{ type: 'browser_search' }], tool_choice: 'auto' } : {}),
      ...(reason ? reasoningParams(provider, upstream, 'high') : {}),
    }),
  }));
  let res = await send(think);
  if (!res.ok && think && res.status === 400) {
    // Modell kennt die Denk-Einstellung nicht → ohne nochmal (statt Fehler)
    const body = await res.clone().json().catch(() => ({}));
    const msg = (Array.isArray(body) ? body[0]?.error : body?.error)?.message ?? '';
    if (/reason|thinking|unsupported|unknown|not support/i.test(msg)) res = await send(false);
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = Array.isArray(body) ? body[0]?.error : body?.error;
    throw fail(model, res.status, err?.message, p);
  }

  const emit = thinkSplitter(onText, onReasoning);
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body) {
    started = true;
    arm();
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue; // Kommentare wie ": OPENROUTER PROCESSING"
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      let json;
      try { json = JSON.parse(data); } catch { continue; }
      if (json.error) throw fail(model, Number(json.error.code) || 500, json.error.message, p);
      const delta = json.choices?.[0]?.delta ?? {};
      if (json.citations || Object.keys(delta).some((k) => !['content', 'role', 'reasoning', 'reasoning_content'].includes(k))) {
        const found = sourcesFromData({ delta, citations: json.citations });
        if (found.length) onSources(found);
      }
      const thought = delta.reasoning ?? delta.reasoning_content;
      if (thought) onReasoning(thought);
      if (delta.content) emit(delta.content);
    }
  }
  }
}

// ── Rangliste: welches Modell für welche Aufgabe zuerst (eine Stelle für alles) ──────────
// Stand November 2026, bei den Anbietern geprüft: Groq hat compound/compound-mini (21.09.2026),
// Kimi K2, Llama 3.x/4 und ältere Qwen nicht mehr frei → übrig sind gpt-oss-120b/20b und qwen3.8-27b.
// Google AI Studio (GEMINI_API_KEY): gemma-4-31b-it / gemma-4-26b-a4b-it, Gemini Flash.
// OpenRouter (kostenlos, ":free"): Inkling, Nemotron 3 Ultra, Nemotron 3.5 Super VL, Gemma 4.
// Pro Aufgabe gilt: erstes freies Modell gewinnt. Passen auf ein Muster mehrere Modelle
// (z. B. gemini-3-flash und gemini-2.5-flash), kommt die neueste Version zuerst.
const M = {
  gptoss120: /^(groq|cerebras):(openai\/)?gpt-oss-120b$/,
  gptoss20: /^(groq|cerebras):(openai\/)?gpt-oss-20b$/,
  qwen: /^groq:(qwen\/)?qwen3/,
  gemma31: /^gemini:gemma-4-31b/,
  gemma26: /^gemini:gemma-4-26b/,
  flash: /^gemini:gemini-[\d.]+-flash(?!-lite)/,
  flashLite: /^gemini:gemini-[\d.]+-flash-lite/,
  inkling: /^openrouter:thinkingmachines\/inkling:free$/,
  inklingSmall: /^openrouter:thinkingmachines\/inkling-small:free$/,
  inkling2: /^openrouter:thinkingmachines\/inkling-2[^:]*:free$/, // z. B. inkling-2-small:free
  nemoUltra: /^openrouter:nvidia\/nemotron-3-ultra[^:]*:free$/,
  nemoVL: /^openrouter:nvidia\/nemotron-3\.5-super-vl:free$/,
  orGemma: /^openrouter:google\/gemma-4-31b[^:]*:free$/,
  northCode: /^openrouter:cohere\/north[^:]*code[^:]*:free$/,
  orFree: /^openrouter:.*:free$/,
  hydrogen: /^gemini:gemini-4[.\d]*-hydrogen/, // Google AI Studio: gemini-4-hydrogen
  // gemini-3.8-flash trifft auch M.flash; die Lite-Variante trifft M.flashLite
  nvKimi: /^nvidia:.*kimi-k3(\.1)?(-pro)?$/, // moonshotai/kimi-k3.1-pro
  nvDeepseek: /^nvidia:.*deepseek-v4(\.1)?-flash$/, // nvidia/deepseek-v4.1-flash und deepseek-ai/deepseek-v4-flash
  nvNemo: /^nvidia:.*nemotron-3-ultra/, // nvidia/nemotron-3-ultra-550b-a55b
  nvGlm: /^nvidia:.*glm-5\.3-flash$/, // z-ai/glm-5.3-flash
  // Cloudflare Workers AI, schnell (Name steht bei eigenen Schlüsseln im Modellnamen, nicht in der ID)
  cfFast: /fp8-fast|@cf\/meta\/llama/,
  mistral: /^mistral:/,
  oaiMini: /^openai:gpt-4o-mini$/,
  oai: /^openai:/,
};
export const RANKING = {
  // Starke Allround-Antworten (Auto „Allgemein“, Experte, Notfall)
  smart: [M.gptoss120, M.gemma31, M.inkling, M.inkling2, M.nemoUltra, M.qwen, M.orGemma, M.flash, M.gptoss20, M.mistral, M.oaiMini, M.oai, M.orFree],
  // Kurze Fragen: schnell zuerst
  quick: [M.gptoss20, M.oaiMini, M.gemma26, M.flashLite, M.qwen, M.gptoss120, M.gemma31, M.inklingSmall, M.oai, M.orFree],
  code: [M.gptoss120, M.qwen, M.inkling, M.nemoUltra, M.gemma31, M.northCode, M.flash, M.gptoss20, /^mistral:.*(codestral|devstral)/, M.oai, M.orFree],
  math: [M.gptoss120, M.qwen, M.nemoUltra, M.inkling, M.gemma31, M.flash, M.gptoss20, M.oai],
  creative: [M.gemma31, M.inkling, M.gptoss120, M.nemoUltra, M.qwen, M.flash, M.oai, M.orFree],
  // Modelle mit eingebauter Websuche (Groq browser_search); die eigene Suche steht in search.js
  web: [/^groq:(openai\/)?gpt-oss-120b#search$/, /^groq:(openai\/)?gpt-oss-20b#search$/, /#search$/],
  vision: [M.gemma31, M.nemoVL, M.flash, M.oai, M.orGemma, M.inkling, M.mistral, M.orFree],
  // Titel, Vorschläge, Zusammenfassungen
  helper: [M.gptoss20, M.oaiMini, M.gemma26, M.flashLite, M.gemma31, M.qwen, M.gptoss120, M.oai, M.orFree],
  // ApeX: Groq-120b zuerst, wenn es frei ist. Danach schnelle Modelle, langsame Denker (Kimi) ganz hinten.
  agent: [M.gptoss120, M.gptoss20, M.qwen, M.flash, M.flashLite, M.cfFast, M.oaiMini, M.oai, M.orFree, M.gemma31, M.orGemma, M.hydrogen, M.inkling, M.inkling2, M.nemoUltra, M.nvDeepseek, M.nvNemo, M.nvGlm, M.nemoVL, M.nvKimi],
  // Ersatz und Smalltalk: schnell zuerst. Kimi ist kein Notfall für „Hallo“.
  agentFast: [M.gptoss20, M.oaiMini, M.qwen, M.flashLite, M.flash, M.cfFast, M.oai, M.orFree, M.gemma26, M.orGemma, M.inkling2, M.gptoss120],
  agentBackup: [M.gptoss20, M.oaiMini, M.qwen, M.flashLite, M.flash, M.cfFast, M.oai, M.orFree, M.gemma31, M.orGemma, M.inkling2, M.inkling, M.nemoVL, M.gptoss120, M.hydrogen, M.nvDeepseek, M.nvNemo, M.nvGlm, M.nemoUltra, M.nvKimi],
  translate: [M.gptoss120, M.gemma31, M.qwen, M.inkling, M.gptoss20, M.flash, M.oai, M.orFree],
  // Bilder (Pollinations): Flux zuerst, dann andere starke, kleine Modelle zuletzt
  image: [/^pollinations:.*flux/i, /^pollinations:.*(z-image|zimage)/i, /^pollinations:.*(gpt-?image|nano|seedream|qwen-image|kontext)/i, /^pollinations:(?!.*sana)/i, /^pollinations:/i],
  builder: [M.gptoss120, M.qwen, M.inkling, M.nemoUltra, M.gemma31, M.flash, M.gptoss20, M.mistral, M.oai],
};
const OWN_FIRST = new Set(['smart', 'quick', 'code', 'math', 'creative', 'helper', 'agent', 'agentFast', 'agentBackup', 'translate', 'builder']);
// Modelle für eine Aufgabe in der Reihenfolge der Rangliste (nur kostenlose; volle nur mit includeBusy)
export function rankModels(task, models, { cap = null, includeBusy = false, exclude = [] } = {}) {
  const out = [];
  const seen = new Set(exclude);
  // Eigener Endpunkt des Nutzers zuerst (nur Text-Aufgaben). Geht er nicht, kommt die normale Rangliste.
  if (OWN_FIRST.has(task)) {
    const ownModels = models.filter((m) => {
      const own = m.provider === 'ucustom' || (m.own && m.provider === 'openai');
      return own && !seen.has(m.id) && (!cap || m.caps.includes(cap)) && (includeBusy || !m.busy);
    }).sort((a, b) => Number(b.upstream === 'gpt-4o-mini') - Number(a.upstream === 'gpt-4o-mini'));
    for (const m of ownModels) { seen.add(m.id); out.push(m); }
  }
  for (const re of RANKING[task] ?? RANKING.smart) {
    const hits = models
      .filter((m) => !seen.has(m.id) && !m.paid && (re.test(m.id) || re.test(String(m.name ?? ''))) && (!cap || m.caps.includes(cap)) && (includeBusy || !m.busy))
      .sort((a, b) => String(b.upstream).localeCompare(String(a.upstream), 'en', { numeric: true }));
    for (const h of hits) { seen.add(h.id); out.push(h); }
  }
  return out;
}
// Das beste freie Modell für eine Aufgabe (oder null)
// Kurzer Smalltalk, ohne die Modellliste aus dem Netz zu holen (die kostet beim Aufwachen mehrere Sekunden).
function groqStub(upstream, name) {
  return { id: `groq:${upstream}`, name, provider: 'groq', upstream, maker: name.startsWith('llama') ? 'Meta' : 'OpenAI', icon: name.startsWith('llama') ? 'meta-color' : 'openai', caps: ['text', 'code'] };
}
// talk: kein Denker. search: mehr Tokens pro Minute als gpt-oss, ebenfalls ohne langes Nachdenken.
const GROQ_PREFER = {
  talk: [/llama-3\.1-8b-instant$/, /llama-3\.3-70b-versatile$/, /gpt-oss-20b$/],
  search: [/llama-3\.3-70b-versatile$/, /llama-3\.1-8b-instant$/, /gpt-oss-20b$/],
};
export function preferredGroq(kind = 'talk') {
  const list = (cache.groq?.list ?? []).filter((m) => !isBusy(m.id));
  for (const re of GROQ_PREFER[kind] ?? GROQ_PREFER.talk) {
    const hit = list.find((m) => re.test(String(m.upstream)) || re.test(String(m.id)));
    if (hit) return hit;
  }
  if (!PROVIDERS.groq?.keys?.length) return null;
  const upstream = kind === 'search' ? 'llama-3.3-70b-versatile' : 'llama-3.1-8b-instant';
  return groqStub(upstream, upstream);
}
export function quickGroqModel() { return preferredGroq('talk'); }

export async function pickRanked(task, opts = {}) {
  return rankModels(task, await listModels(), opts)[0] ?? null;
}

// Eine Anfrage an das beste freie Modell einer Aufgabe – bei Limit, Ausfall oder zu großer Anfrage
// automatisch das nächste aus der Rangliste (kurze Minuten-Limits werden abgewartet). Ergebnis enthält .model
const RETRYABLE = new Set([400, 404, 408, 413, 429, 500, 502, 503, 504]);
export async function completeBest(task, params, { signal, exclude = [], cap = 'text', tries = 5 } = {}) {
  const tried = new Set(exclude);
  let lastErr = null;
  let waits = 0;
  for (let i = 0; i < tries; i++) {
    const m = rankModels(task, await listModels(), { cap, exclude: [...tried] })[0];
    if (!m) break;
    try {
      const msg = await complete({ ...params, model: m.id, signal });
      if (!String(msg.content ?? '').trim() && !msg.tool_calls?.length) throw Object.assign(new Error('Leere Antwort'), { status: 502 });
      return Object.assign(msg, { model: m });
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      // nur das Minuten-Limit: kurz warten und dasselbe (beste) Modell nochmal
      if (err.status === 429 && err.retryAfter && err.retryAfter <= 10_000 && waits < 2) {
        waits++;
        await new Promise((ok) => setTimeout(ok, err.retryAfter + 300));
        continue;
      }
      tried.add(m.id);
      if (err.status && !RETRYABLE.has(err.status)) throw err;
      console.log(`${task}: ${m.id} geht nicht (${err.status ?? ''} ${String(err.message).slice(0, 80)}) – nehme das nächste Modell`);
    }
  }
  throw lastErr ?? new Error(t('Gerade ist kein passendes Modell frei.', 'No suitable model is free right now.'));
}

// ── Kleine Helfer-Aufgaben (Titel, Vorschläge, Zusammenfassungen) mit einem schnellen Modell ──
export async function helperModel() {
  return pickRanked('helper', { cap: 'text' });
}

// ── Bilder erstellen ──────────────────────────────────────────────
// Ohne Schlüssel erlaubt Pollinations nur wenige gleichzeitige Anfragen → nacheinander abarbeiten
let imageQueue = Promise.resolve();
// Vorlagen-Bilder kurz öffentlich bereitstellen, damit der Bild-Dienst sie abholen kann (10 Minuten, zufällige Adresse)
const tempImages = new Map();
export function tempImage(token) {
  const hit = tempImages.get(token);
  if (!hit || hit.until < Date.now()) { tempImages.delete(token); return null; }
  return hit;
}
function shareTemp(dataUrl) {
  const base = publicOrigin();
  const m = String(dataUrl).match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (!base || !m) return null;
  for (const [k, v] of tempImages) if (v.until < Date.now()) tempImages.delete(k);
  const token = randomBytes(18).toString('base64url');
  tempImages.set(token, { type: m[1], buf: Buffer.from(m[2], 'base64'), until: Date.now() + 10 * 60 * 1000 });
  return `${base}/tmpimg/${token}`;
}

// Bild bearbeiten: Modelle mit Vorlage bekommen das Bild direkt; sonst beschreibt ein Bildmodell
// das Bild genau, und das Bild wird mit der Änderung neu erzeugt.
export async function editImage({ model, prompt, image, signal, onStep = () => {} }) {
  const info = (await listModels()).find((m) => m.id === model);
  const url = info?.edit ? shareTemp(image) : null;
  if (url) {
    onStep({ kind: 'edit', text: t('mit deinem Bild als Vorlage', 'using your image as a template') });
    return generateImage({ model, prompt, signal, reference: url });
  }
  onStep({ kind: 'look', text: t('Sieht dein Bild an', 'Looking at your image') });
  let recipe = '';
  if (demoMode) recipe = `${prompt} (Demo-Bearbeitung)`;
  else {
    const all = (await listModels()).filter((m) => m.caps.includes('vision') && !m.busy && !m.paid);
    const seer = rankModels('vision', all)[0] ?? all[0];
    if (!seer) throw new Error(t('Gerade ist kein Modell frei, das Bilder ansehen kann.', 'No model that can see images is free right now.'));
    const msg = await complete({
      model: seer.id,
      signal,
      messages: [{ role: 'user', content: [
        { type: 'text', text: `You write prompts for an image generator. Describe this image so precisely that it can be recreated (subject, composition, colors, lighting, style, background, text in the image) and APPLY this change: "${String(prompt).slice(0, 500)}". Keep everything else the same. Answer with ONLY the final English prompt, max 120 words.` },
        { type: 'image_url', image_url: { url: image } },
      ] }],
    });
    recipe = String(msg.content ?? '').replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 1400);
    if (!recipe) throw new Error(t('Das Bild konnte nicht beschrieben werden.', 'The image could not be described.'));
  }
  onStep({ kind: 'edit', text: String(prompt).slice(0, 80) });
  return generateImage({ model, prompt: recipe, signal, rewrite: false });
}

// ── Bild-Prompt: aus jeder Sprache ein präziser englischer Prompt, Hauptmotiv zuerst ──
// (Bildmodelle verstehen Englisch am besten; vorher ging der deutsche Text roh an ein kleines Modell
//  → falsches Motiv, z. B. Bus statt Sportwagen)
const IMAGE_PROMPT_SYS = 'You turn a user\'s image request (any language) into ONE precise English prompt for a text-to-image model. Start with the main subject exactly as requested (type of object, color, material – e.g. "a glossy red sports car"), then what it is doing, the setting, time of day and lighting, weather and surface details, camera angle, style, mood and colors. Keep EVERY detail the user gave and translate it faithfully. Never change the subject and never add new main objects. Drop phrases like "create an image of". Max 90 words. Answer with the prompt only.';
const IMAGE_EDIT_SYS = 'Translate this image edit instruction (any language) into ONE short, precise English instruction for an image editing model. Keep every detail, add nothing. Answer with the instruction only.';
const promptCache = new Map();
export async function imagePrompt(prompt, { signal, edit = false } = {}) {
  const text = String(prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500);
  if (!text || demoMode) return text;
  const key = `${edit ? 'e' : 'g'}|${text}`;
  if (promptCache.has(key)) return promptCache.get(key);
  try {
    const msg = await completeBest('helper', { maxTokens: 400, reasoningEffort: 'low', timeoutMs: 25_000, messages: [{ role: 'system', content: edit ? IMAGE_EDIT_SYS : IMAGE_PROMPT_SYS }, { role: 'user', content: text }] }, { signal, tries: 3 });
    let out = String(msg.content ?? '').replace(/^\s*(english )?prompt\s*:\s*/i, '').replace(/^["'„“\s]+|["'“”\s]+$/g, '').replace(/\s+/g, ' ').slice(0, 1200);
    if (out.length < 8) out = text;
    promptCache.set(key, out);
    if (promptCache.size > 300) promptCache.delete(promptCache.keys().next().value);
    return out;
  } catch (err) {
    if (signal?.aborted) throw err;
    return text; // Umschreiben ging nicht → Original
  }
}

export async function generateImage({ model, prompt, signal, reference, rewrite = true }) {
  const finalPrompt = rewrite ? await imagePrompt(prompt, { signal, edit: !!reference }) : prompt;
  const job = imageQueue.then(() => (signal?.aborted ? null : makeImage({ model, prompt: finalPrompt, signal, reference })));
  imageQueue = job.catch(() => {});
  return job;
}

// ── Stärkere Bild-Anbieter, falls ein Schlüssel da ist (sonst/bei Fehler: Pollinations) ──
const strongCooldown = new Map(); // Anbieter → bis wann übersprungen (kein Kontingent, Fehler)
const timed = (signal, ms) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));
let geminiImageModel = null;
const STRONG_IMAGE = [
  {
    name: 'gemini',
    available: () => !!PROVIDERS.gemini.keys.length,
    async make(prompt, signal) {
      const key = PROVIDERS.gemini.key;
      if (!geminiImageModel) {
        const wanted = String(process.env.GEMINI_IMAGE_MODEL ?? '').trim();
        if (wanted) geminiImageModel = wanted;
        else {
          const { models = [] } = await getJson(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(key)}`);
          const ids = models.filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => m.name.replace(/^models\//, '')).filter((id) => /^gemini-.*image/i.test(id) && !/tts|audio/i.test(id));
          geminiImageModel = ids.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0] ?? 'none';
        }
      }
      if (geminiImageModel === 'none') throw Object.assign(new Error('kein Gemini-Bildmodell'), { status: 404 });
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiImageModel)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', signal: timed(signal, 120_000), headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'] } }),
      });
      if (!res.ok) throw Object.assign(new Error(`Gemini ${res.status}`), { status: res.status });
      const data = await res.json();
      const part = (data.candidates?.[0]?.content?.parts ?? []).find((p) => p.inlineData?.data || p.inline_data?.data);
      const inline = part?.inlineData ?? part?.inline_data;
      if (!inline?.data) throw Object.assign(new Error('Gemini: kein Bild'), { status: 502 });
      return `data:${inline.mimeType ?? inline.mime_type ?? 'image/png'};base64,${inline.data}`;
    },
  },
  {
    name: 'together',
    available: () => !!peekProviderKey('together')?.key,
    async make(prompt, signal) {
      const got = await getActiveProviderKey('together');
      if (!got?.key) throw Object.assign(new Error('Together: kein Schlüssel'), { status: 401 });
      const res = await fetch('https://api.together.xyz/v1/images/generations', {
        method: 'POST', signal: timed(signal, 120_000),
        headers: { Authorization: `Bearer ${got.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: String(process.env.TOGETHER_IMAGE_MODEL ?? '').trim() || 'black-forest-labs/FLUX.1-schnell', prompt, width: 1024, height: 1024, steps: 4, n: 1, response_format: 'b64_json' }),
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 429) noteFailureBySecret('together', got.key, res.status);
        throw Object.assign(new Error(`Together ${res.status}`), { status: res.status });
      }
      const data = await res.json();
      const b64 = data.data?.[0]?.b64_json;
      if (b64) return `data:image/png;base64,${b64}`;
      const link = data.data?.[0]?.url;
      if (!link) throw Object.assign(new Error('Together: kein Bild'), { status: 502 });
      const img = await fetch(link, { signal: timed(signal, 60_000) });
      const type = img.headers.get('content-type') || 'image/png';
      return `data:${type.split(';')[0]};base64,${Buffer.from(await img.arrayBuffer()).toString('base64')}`;
    },
  },
];
export const strongImageProviders = () => STRONG_IMAGE.filter((p) => p.available()).map((p) => p.name);

const IMAGE_RETRIES = 4;
const IMAGE_RETRY_SCALE = Number(process.env.IMAGE_RETRY_SCALE ?? 1); // Tests: 0 = nicht warten
async function makeImage({ model, prompt, signal, reference }) {
  const [provider, ...rest] = model.split(':');
  const upstream = rest.join(':');
  const text = String(prompt).replace(/\s+/g, ' ').trim().slice(0, 1500);
  if (provider === 'demo') return demoImage(upstream, text);
  // Mit Schlüssel: stärkeres Modell zuerst (nicht beim Bearbeiten mit Vorlage), sonst/bei Fehler Pollinations
  if (!reference) {
    for (const strong of STRONG_IMAGE) {
      if (!strong.available() || (strongCooldown.get(strong.name) ?? 0) > Date.now()) continue;
      try {
        const img = await strong.make(text, signal);
        if (img && Buffer.byteLength(img) < 6_000_000) return img;
      } catch (err) {
        if (signal?.aborted) throw err;
        if ([400, 401, 403, 404, 429].includes(err.status)) strongCooldown.set(strong.name, Date.now() + 60 * 60 * 1000);
        console.log(`Bild über ${strong.name} nicht möglich (${String(err.message).slice(0, 80)}) – nehme Pollinations`);
      }
    }
  }
  const seed = Math.floor(Math.random() * 1_000_000);
  const imageKey = await getActiveProviderKey('pollinations');
  // enhance=false: wir schreiben den Prompt schon selbst um; nologo/hohe Auflösung greifen mit Schlüssel
  const query = `model=${encodeURIComponent(upstream)}&width=1024&height=1024&seed=${seed}&nologo=true&private=true&enhance=false${reference ? `&image=${encodeURIComponent(reference)}` : ''}`;
  const url = imageKey?.key
    ? `https://gen.pollinations.ai/image/${encodeURIComponent(text)}?${query}`
    : `https://image.pollinations.ai/prompt/${encodeURIComponent(text)}?${query}`;
  // Die kostenlose „Classic“-Schnittstelle ist oft kurz voll (503/429 „Retry after 10s“) → kurz warten und
  // nochmal versuchen, statt das (einzige) Bildmodell gleich als kaputt auszublenden
  let res;
  let type = '';
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
      headers: imageKey?.key ? { Authorization: `Bearer ${imageKey.key}` } : {},
    });
    if (imageKey?.key && (res.status === 401 || res.status === 429)) noteFailureBySecret('pollinations', imageKey.key, res.status);
    type = res.headers.get('content-type') || '';
    if (res.ok && type.startsWith('image/')) break;
    const body = await res.text().catch(() => '');
    if ((res.status === 503 || res.status === 429) && attempt < IMAGE_RETRIES) {
      const wait = Math.min(15_000, Math.max(2_000, (Number(body.match(/retry after (\d+)\s*s/i)?.[1]) || 8) * 1000)) + Math.floor(Math.random() * 1500);
      await new Promise((r) => setTimeout(r, IMAGE_RETRY_SCALE * wait));
      if (signal?.aborted) throw signal.reason ?? new Error('aborted');
      continue;
    }
    // Voll (503/429) ist kein Defekt: nicht ausblenden, sonst ist beim nächsten Bild „kein Bildmodell frei“
    if (res.status === 503 || res.status === 429) throw Object.assign(new Error(friendlyError(429, body.slice(0, 200), IMAGES)), { status: 429, raw: body.slice(0, 200) });
    throw fail(model, res.ok ? 502 : res.status, body.slice(0, 200), IMAGES);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 4_000_000) throw new Error(t('Das Bild ist zu groß.', 'The image is too large.'));
  return `data:${type.split(';')[0]};base64,${buf.toString('base64')}`;
}

// Platzhalter-Bild im Demo-Modus (SVG mit Farbverlauf und dem Text)
function demoImage(name, text) {
  const hue = [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, name === 'quarz' ? 200 : 20);
  const safe = text.replace(/[<>&"]/g, '').slice(0, 60);
  const svgText = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 55%)"/><stop offset="1" stop-color="hsl(${(hue + 80) % 360} 70% 35%)"/></linearGradient></defs><rect width="1024" height="1024" fill="url(#g)"/><text x="512" y="520" font-family="sans-serif" font-size="44" fill="#fff" text-anchor="middle">${safe}</text></svg>`;
  return new Promise((resolve) => setTimeout(() => resolve(`data:image/svg+xml;base64,${Buffer.from(svgText).toString('base64')}`), 900));
}

// Eine Antwort ohne Streaming, optional mit Werkzeugen (für ApeX)
const stallError = () => Object.assign(new Error(t('Das Modell hat zu lange geschwiegen.', 'The model was silent too long.')), { status: 504, raw: 'timeout' });

// stallMs gilt bis zum ersten Token. Danach darf das Modell in Ruhe fertig schreiben.
function stallGuard(stallMs, signal, timeoutMs) {
  const stall = new AbortController();
  let timer;
  const kick = (ms) => { clearTimeout(timer); timer = setTimeout(() => stall.abort(), ms); };
  if (stallMs > 0) kick(stallMs);
  const parts = [AbortSignal.timeout(timeoutMs)];
  if (signal) parts.push(signal);
  if (stallMs > 0) parts.push(stall.signal);
  return {
    signal: AbortSignal.any(parts),
    touch(delta) {
      const useful = delta?.content || delta?.reasoning || delta?.reasoning_content || delta?.tool_calls;
      if (!useful || !(stallMs > 0)) return;
      kick(40_000);
    },
    stop() { clearTimeout(timer); },
    stalled() { return stallMs > 0 && stall.signal.aborted && !signal?.aborted; },
  };
}

async function readAnswer(res, guard, signal, onDelta) {
  const ctype = res.headers.get('content-type') || '';
  if (!/event-stream/i.test(ctype)) {
    const json = await res.json();
    guard.touch({ content: json?.choices?.[0]?.message?.content || 'ok' });
    return json;
  }
  const dec = new TextDecoder();
  let buf = '';
  const message = { role: 'assistant', content: '', tool_calls: [] };
  let finish = null;
  try {
    const reader = res.body.getReader();
    while (true) {
      if (guard.stalled()) throw stallError();
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return { choices: [{ message: cleanTools(message), finish_reason: finish }] };
        let json;
        try { json = JSON.parse(data); } catch { continue; }
        if (json.error) throw fail('stream', Number(json.error.code) || 500, json.error.message, { label: 'KI', env: '' });
        const delta = json.choices?.[0]?.delta ?? {};
        guard.touch(delta);
        if (delta.content) {
          message.content += delta.content;
          if (onDelta && !message.tool_calls.some((tc) => tc?.function?.name)) onDelta(delta.content);
        }
        if (delta.reasoning) message.reasoning = (message.reasoning || '') + delta.reasoning;
        if (delta.reasoning_content) message.reasoning_content = (message.reasoning_content || '') + delta.reasoning_content;
        for (const tc of delta.tool_calls ?? []) {
          const i = tc.index ?? message.tool_calls.length;
          const cur = message.tool_calls[i] ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.function.name += tc.function.name;
          if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
          message.tool_calls[i] = cur;
        }
        finish = json.choices?.[0]?.finish_reason ?? finish;
      }
    }
    return { choices: [{ message: cleanTools(message), finish_reason: finish }] };
  } catch (err) {
    if (signal?.aborted) throw err;
    if (guard.stalled() || err?.status === 504) throw err?.status ? err : stallError();
    throw err;
  }
}
const cleanTools = (message) => {
  message.tool_calls = message.tool_calls.filter((tc) => tc?.function?.name);
  if (!message.tool_calls.length) delete message.tool_calls;
  return message;
};

function abortedByStall(err, signal) {
  if (signal?.aborted) return false;
  const msg = `${err?.name ?? ''} ${err?.message ?? ''}`;
  return err?.status === 504 || err?.name === 'TimeoutError' || err?.name === 'AbortError' || /aborted due to timeout|operation was aborted|zu lange geschwiegen/i.test(msg);
}

export async function complete({ model, messages, tools, signal, maxTokens, reasoningEffort, timeoutMs = 90_000, stallMs = 0, onDelta }) {
  // stallMs ist die Zeit bis zum ersten Token, nicht die ganze Antwort
  const guard = stallGuard(stallMs, signal, timeoutMs);
  const [provider, ...rest] = model.split(':');
  let upstream = rest.join(':');
  if (provider === 'custom') {
    const row = cachedKeys('custom').find((k) => String(k.id) === upstream);
    if (!row?.key || !row.baseUrl) throw new Error(t('Dieses Modell ist gerade nicht verfügbar.', 'This model is not available right now.'));
    let res;
    try {
      res = await fetch(`${row.baseUrl}/chat/completions`, {
        method: 'POST',
        signal: guard.signal,
        headers: { Authorization: `Bearer ${row.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: row.model, messages, stream: stallMs > 0, ...(maxTokens ? { max_tokens: maxTokens } : { max_tokens: MAX_OUTPUT_TOKENS }) }),
      });
    } catch (err) {
      guard.stop();
      if (abortedByStall(err, signal)) throw stallError();
      throw err;
    }
    if (res.status === 401 || res.status === 429) noteFailureBySecret('custom', row.key, res.status);
    if (!res.ok) {
      guard.stop();
      const body = await res.json().catch(() => ({}));
      const err = Array.isArray(body) ? body[0]?.error : body?.error;
      throw fail(model, res.status, err?.message, { label: row.label || 'Custom', env: 'CUSTOM_OPENAI_API_KEY' });
    }
    const json = await readAnswer(res, guard, signal, onDelta).finally(() => guard.stop());
    noteOk(model);
    const message = json.choices?.[0]?.message ?? { content: '' };
    message.finish = json.choices?.[0]?.finish_reason ?? null;
    if (json.usage) message.usage = json.usage;
    message.sources = sourcesFromData({ m: { ...message, content: undefined }, citations: json.citations });
    return message;
  }
  if (provider === 'ucustom') {
    try {
      const message = await completeOwnCustom({ upstream, messages, guard, signal, maxTokens, stream: stallMs > 0, onDelta });
      noteOk(model);
      return message;
    } finally { guard.stop(); }
  }
  const search = upstream.endsWith(SEARCH_SUFFIX);
  if (search) upstream = upstream.slice(0, -SEARCH_SUFFIX.length);
  const p = PROVIDERS[provider];
  if (!p?.keys.length && !ownKeysFor(provider).length && !poolKeysCached(provider)) throw new Error(t('Dieses Modell ist gerade nicht verfügbar.', 'This model is not available right now.'));
  const allTools = [...(tools ?? []), ...(search ? [{ type: 'browser_search' }] : [])];
  let res;
  try {
    res = await withKeys(provider, model, (key) => fetch(`${p.base}/chat/completions`, {
      method: 'POST',
      signal: guard.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(provider === 'openrouter' ? { 'HTTP-Referer': publicOrigin() || 'https://vais.onrender.com', 'X-Title': 'ApeX' } : {}),
      },
      body: JSON.stringify({
        model: upstream,
        messages,
        stream: stallMs > 0,
        ...(maxTokens ? { max_tokens: maxTokens } : tokenLimit(provider, upstream)),
        ...(allTools.length ? { tools: allTools, tool_choice: 'auto' } : {}),
        // wie viel das Modell vorher nachdenkt (Denken kostet Ausgabe-Tokens) – nur gpt-oss, wie bisher
        ...(reasoningEffort && /gpt-oss/.test(upstream) ? (provider === 'openrouter' ? { reasoning: { effort: reasoningEffort } } : reasoningParams(provider, upstream, reasoningEffort)) : {}),
      }),
    }));
  } catch (err) {
    guard.stop();
    if (abortedByStall(err, signal)) throw stallError();
    throw err;
  }
  if (!res.ok) {
    guard.stop();
    const body = await res.json().catch(() => ({}));
    const err = Array.isArray(body) ? body[0]?.error : body?.error;
    throw fail(model, res.status, err?.message, p);
  }
  const json = await readAnswer(res, guard, signal, onDelta).finally(() => guard.stop());
  noteOk(model);
  const message = json.choices?.[0]?.message ?? { content: '' };
  message.finish = json.choices?.[0]?.finish_reason ?? null; // 'length' = abgeschnitten
  if (json.usage) message.usage = json.usage;
  message.sources = sourcesFromData({ m: { ...message, content: undefined }, citations: json.citations });
  return message;
}

// Eigener OpenAI-kompatibler Endpunkt des Nutzers (ucustom:<id>). Ziel wird vor jedem Aufruf geprüft (SSRF),
// Weiterleitungen sind aus. Fehler kommen als 502, damit ApeX das nächste Modell nimmt.
function ownCustomKey(upstream) {
  const k = ownKeysFor('custom').find((x) => String(x.id) === String(upstream));
  if (!k?.baseUrl || !k.model) throw Object.assign(new Error(t('Dieses Modell ist gerade nicht verfügbar.', 'This model is not available right now.')), { status: 502 });
  return k;
}
async function ownCustomFetch(k, body, signal) {
  let res;
  try {
    const base = await safeEndpoint(k.baseUrl);
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${k.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: k.model, ...body }),
    });
  } catch (err) {
    if (isAbort(err) || signal?.aborted) throw err;
    noteOwnKeyResult(k, 0, err?.message);
    throw Object.assign(new Error(t('Dein eigener Endpunkt ist nicht erreichbar.', 'Your own endpoint cannot be reached.')), { status: 502 });
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    noteOwnKeyResult(k, res.status, err?.message);
    noteProviderError({ provider: 'ucustom', model: `ucustom:${k.id}`, status: res.status, message: err?.message });
    throw Object.assign(new Error(t(`Dein eigener Endpunkt meldet einen Fehler (${res.status}).`, `Your own endpoint returned an error (${res.status}).`)), { status: 502 });
  }
  noteOwnKeyResult(k, 200);
  noteUsed('own');
  return res;
}
async function completeOwnCustom({ upstream, messages, guard, signal, maxTokens, stream, onDelta }) {
  const k = ownCustomKey(upstream);
  let res;
  try { res = await ownCustomFetch(k, { messages, stream, max_tokens: maxTokens || MAX_OUTPUT_TOKENS }, guard.signal); } catch (err) {
    if (abortedByStall(err, signal)) throw stallError();
    throw err;
  }
  const json = await readAnswer(res, guard, signal, onDelta);
  const message = json.choices?.[0]?.message ?? { content: '' };
  message.finish = json.choices?.[0]?.finish_reason ?? null;
  if (json.usage) message.usage = json.usage;
  message.sources = [];
  return message;
}
async function streamOwnCustom({ upstream, messages, signal, onText }) {
  const k = ownCustomKey(upstream);
  const res = await ownCustomFetch(k, { messages, stream: true, max_tokens: MAX_OUTPUT_TOKENS }, signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000));
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      let json;
      try { json = JSON.parse(data); } catch { continue; }
      const delta = json.choices?.[0]?.delta?.content;
      if (delta) onText(delta);
    }
  }
}

function friendlyError(status, message = '', p) {
  if (status === 429 && isDailyLimit(message)) return t(`Das kostenlose Tageslimit von ${p.label} ist für heute aufgebraucht. ApeX versucht ein anderes Modell. Sonst geht es nach Mitternacht (UTC) wieder.`, `The free daily limit of ${p.label} is used up for today. ApeX will try another model. Otherwise it resets at midnight (UTC).`);
  if (status === 429) return t('Dieses Modell ist gerade ausgelastet. Versuch es gleich noch einmal.', 'This model is busy right now. Try again in a moment.');
  if (status === 504) return t('Das Modell antwortet nicht mehr (Zeitüberschreitung). Versuche es noch einmal.', 'The model stopped responding (timeout). Please try again.');
  if (status === 401 || status === 403 || /api key/i.test(message)) return t(`Der Schlüssel für ${p.label} wurde abgelehnt. Bitte ${p.env} prüfen.`, `The key for ${p.label} was rejected. Please check ${p.env}.`);
  if (status === 413 || /too large|tokens_limit_reached|max.*tokens/i.test(message)) return t('Die Anfrage war zu groß für das kostenlose Limit dieses Modells. Tippe auf „Erneut versuchen“.', 'The request was too large for this model’s free limit. Tap “Try again”.');
  if (status === 404) return t('Dieses Modell ist gerade nicht verfügbar. Versuch es noch einmal.', 'This model is not available right now. Please try again.');
  if (status === 400 && /context|token/i.test(message)) return t('Der Chat ist zu lang für dieses Modell. Starte einen neuen Chat.', 'The chat is too long for this model. Start a new chat.');
  return t(`Das Modell konnte nicht antworten${message ? `: ${message}` : '.'}`, `The model could not answer${message ? `: ${message}` : '.'}`);
}

// ── Demo-Modus ────────────────────────────────────────────────────
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
});

async function demoStream({ name, messages, signal, think = false, onText, onReasoning = () => {} }) {
  const lastRaw = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const images = Array.isArray(lastRaw) ? lastRaw.filter((p) => p.type === 'image_url').length : 0;
  const last = (Array.isArray(lastRaw) ? lastRaw.filter((p) => p.type === 'text').map((p) => p.text).join(' ') : lastRaw)
    + (images ? ` [ich sehe ${images} Bild${images > 1 ? 'er' : ''}]` : '');
  const quote = last.length > 120 ? `${last.slice(0, 120)}…` : last;
  const code = messages[0]?.role === 'system' && /Code-Modus/.test(String(messages[0].content));
  const text = code
    ? `Gern! Hier ist eine schlichte Login-Seite:\n\n\`\`\`html\n<!doctype html>\n<html lang="de">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Login</title>\n<style>\n  * { box-sizing: border-box; }\n  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui, sans-serif; background: linear-gradient(135deg, #1e1b4b, #312e81); color: #fff; }\n  form { width: min(360px, 90vw); padding: 32px; border-radius: 20px; background: rgba(255,255,255,.08); backdrop-filter: blur(12px); }\n  h1 { margin: 0 0 24px; font-size: 28px; }\n  label { display: block; margin: 14px 0 6px; font-size: 14px; opacity: .8; }\n  input { width: 100%; padding: 12px 14px; border: 0; border-radius: 10px; font-size: 16px; }\n  button { width: 100%; margin-top: 22px; padding: 13px; border: 0; border-radius: 10px; background: #818cf8; color: #fff; font-size: 16px; font-weight: 600; }\n  p { margin: 16px 0 0; text-align: center; font-size: 14px; opacity: .8; }\n</style>\n</head>\n<body>\n<form onsubmit="event.preventDefault(); alert('Angemeldet als ' + this.email.value)">\n  <h1>Willkommen 👋</h1>\n  <label for="email">E-Mail</label>\n  <input id="email" name="email" type="email" placeholder="du@beispiel.de" required>\n  <label for="pw">Passwort</label>\n  <input id="pw" type="password" placeholder="••••••••" required>\n  <button>Anmelden</button>\n  <p>Erstellt von ${name}</p>\n</form>\n</body>\n</html>\n\`\`\`\n\nDie Seite hat ein E-Mail- und Passwort-Feld und zeigt beim Absenden eine kurze Meldung. Tippe auf **Vorschau**, um sie anzusehen.`
    : messages[0]?.role === 'system' && /Web search results/.test(String(messages[0].content))
      ? 'Laut aktueller Suche hat Berlin rund **3,8 Millionen Einwohner** [1]. Morgen wird es bewölkt bei etwa 8 °C, Regen ist kaum zu erwarten [2].'
    : /^(echo|fjord)/.test(name)
      ? `Laut aktueller Suche wird es morgen in Berlin bewölkt bei etwa 8 °C 【1†L1-L3】. Regen ist kaum zu erwarten 【2†L4】.\n\n**Quellen**\n- [Wetter Berlin morgen | wetter.com](https://www.wetter.com/deutschland/berlin/)\n- [Berlin – Wikipedia](https://de.wikipedia.org/wiki/Berlin)`
      : name.startsWith('dune')
        ? `Ein Beispiel mit **Formeln** und **Code**:\n\nDie bekannteste Formel ist $E = mc^2$, und es gilt\n\n$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$\n\nIn Python:\n\n\`\`\`python\ndef quadrat(x):\n    # gibt x hoch 2 zurück\n    return x ** 2\n\nprint(quadrat(5))  # 25\n\`\`\`\n\nUnd ein Preis bleibt normal: 5 $ und 10 $.`
        : `Hallo! Ich bin **${name}**, ein Platzhalter-Modell.\n\nDu hast geschrieben: „${quote}“\n\nSobald ein API-Schlüssel eingetragen ist, antworten hier echte KI-Modelle.`;
  await sleep(300 + Math.random() * 500, signal);
  if (name.startsWith('basalt') || code || think) {
    const plan = `Der Nutzer möchte: „${quote}“. Ich überlege kurz, wie ich das am besten beantworte: zuerst die Kernaussage, dann Details, am Ende eine kurze Zusammenfassung. Formatierung mit Markdown, freundlich und klar.`;
    for (const piece of plan.match(/\S+\s*/g)) { await sleep(25, signal); onReasoning(piece); }
  }
  for (const piece of text.match(/\S+\s*|\s+/g)) {
    await sleep(18 + Math.random() * 40, signal);
    onText(piece);
  }
}
