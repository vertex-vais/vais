// Antwort-Speicher für ApeX: allgemeine Wissensfragen ohne persönlichen Bezug werden einmal von der KI
// beantwortet und danach direkt aus der Datenbank geholt – spart API-Anfragen und Credits.
// Regeln (siehe README „Antwort-Speicher“):
// - nur in sich geschlossene Wissensfragen (keine Folgefragen zum Verlauf, keine Anhänge/Bilder,
//   nichts Persönliches, keine E-Mail/Telefon/Links, keine eigenen Anweisungen)
// - Zeitabhängiges (Nachrichten, Wetter, Preise, Sport, „heute/aktuell“, Jahreszahlen) nie
// - Antworten mit Websuche nur kurz (6 Std.), Amts-/Rollen-Fragen 1 Tag, sonst 14 Tage
// - nur gleiche Sprache; Fehler, Rückfragen und sehr kurze Antworten werden nie gespeichert
// - 👎 auf eine gespeicherte Antwort löscht sie; Größe begrenzt (älteste/unbenutzte fliegen zuerst raus)
// - Smalltalk („hi“, „danke“, „wie geht’s“) beantwortet ApeX lokal, ganz ohne KI
import { createHash } from 'node:crypto';
import { getSetting, setSetting } from './db.js';
import { usingMysql, mysqlState, insertOrUpdateAuto, insertOrUpdateManual, bumpHits, updateEmb, backfillRow, loadIndexRows, fetchAnswer, evictExpired, evictLru, deleteById, deleteAutoRows, statsRow, listTop, isPinnedRow, FAR_FUTURE } from './cacheDb.js';
import { getActiveProviderKey } from './providerKeys.js';
import { normalize, coreWords, tokens, sameQuestion, overlap, sameNumbers, sameNegation, detectLang } from './textmatch.js';


const HOUR = 3600 * 1000;
export const TTL = { normal: 14 * 24 * HOUR, web: 6 * HOUR, office: 24 * HOUR };
export const MAX_ROWS = Math.max(50, Number(process.env.ANSWER_CACHE_MAX_ROWS) || 1500);
const MAX_ANSWER = 8000;
const SEMANTIC_MIN = 0.95;
export const enabled = () => process.env.ANSWER_CACHE !== '0';

// ── Was darf in den Speicher? ─────────────────────────────────────────
const URL_RE = /https?:\/\/|www\.|\b[\w-]+\.(com|de|net|org|io|app|at|ch)\b/i;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const PHONE_RE = /(\+?\d[\d\s/()-]{6,}\d)/;
const IBAN_RE = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}/i;
const HANDLE_RE = /(^|\s)@\w{2,}/;
// Persönliches: ich/mein/wir … (außer allgemeine How-to-Form „Wie kann ich …“)
const PERSONAL_RE = /\b(mich|mein\w*|meins|wir|uns|unser\w*|my|mine|myself|we|our|ours|us|i'?m|i've|i'd|ich\s+(bin|heisse|heiße|habe|hab|war|will|möchte|mochte|brauche|wohne|lebe|arbeite|gehe|fühle|fuhle|glaube|denke|finde|mag|liebe|hasse|suche|plane|kenne))\b/i;
const HOWTO_I = /\b(wie|was|wo|womit|wann|welche\w*|warum)\s+(kann|könnte|konnte|soll|sollte|muss|mache|schreibe|koche|berechne|finde|bekomme|lerne|werde|installiere|benutze|nutze|lösche|loesche|starte)\s+ich\b|\bhow\s+(do|can|should|would)\s+i\b/i;
// Folgefragen zum bisherigen Gespräch
const ANAPHORA_RE = /\b(das|dies\w*|davon|dazu|darüber|daruber|damit|daran|dafür|dafur|es|er|sie|ihn|ihm|ihr|oben|vorher|eben|weiter|nochmal|noch mal|mehr|genauer|kürzer|kurzer|länger|langer|ausführlicher|einfacher|beispiel\w*|übersetz\w*|it|this|that|those|these|them|they|above|more|again|shorter|longer|simpler|translate)\b/i;
// Zeitabhängig → nie speichern
const TIME_RE = /\b(heute\w*|gestern|morgen|übermorgen|jetzt|gerade|aktuell\w*|momentan\w*|derzeit\w*|zurzeit|zur zeit|neueste\w*|neuste\w*|letzte[nrs]?|nächste[nrs]?|nachste[nrs]?|diese[nrs]? (woche|monat|jahr)|news|nachrichten|schlagzeile\w*|wetter\w*|weather|temperatur|regnet|preis\w*|price\w*|kostet|kosten|cost\w*|kurs\w*|aktie\w*|börse|borse|stock\w*|bitcoin|btc|krypto\w*|crypto\w*|euro in|dollar in|wechselkurs|spielstand|ergebnis\w*|score\w*|tabelle|bundesliga|champions league|liga|spieltag|tor\w*schütze|live\w*|uhr|uhrzeit|datum|wochentag|date|time|today|tonight|now|yesterday|tomorrow|latest|current\w*|recent\w*|this (week|month|year)|release\w*|erscheint|erschienen|update|version|stau|verkehr|öffnungszeit\w*|offnungszeit\w*|geöffnet|geoffnet|wahl\w*|election\w*|umfrage\w*|trend\w*|20\d\d|19\d\d)\b/i;
// Kreativ oder Zufall → jedes Mal neu
const CREATIVE_RE = /\b(witz\w*|joke\w*|gedicht\w*|poem\w*|reim\w*|geschichte|story|stories|lied\w*|song\w*|rap\w*|idee\w*|ideas?|random|zufall\w*|zufällig\w*|würfel\w*|wurfel\w*|münze|munze|erfinde\w*|ausdenk\w*|denk dir|schreib\w*|write|verfass\w*|formulier\w*|generier\w*|generate|erstell\w*|create|mach mir|mache mir|bild\w*|image|foto|logo|zeichne\w*|draw|bau\w*|build|website|webseite|homepage|app|spiel\w*|game|präsentation|prasentation|folien|slides|referat|vortrag|übersetz\w*|translate|zusammenfass\w*|summar\w*|rollenspiel|roleplay|tu so|pretend|empfiehl|empfehl\w*|recommend\w*|vorschl\w*|tipps? für mich|plan für|essensplan|trainingsplan|lernplan|quiz)\b/i;
// Personen in Ämtern: Antwort kann sich ändern → nur 1 Tag
const OFFICE_RE = /(kanzler\w*|präsident\w*|prasident\w*|president|minister\w*|bürgermeister\w*|burgermeister\w*|ceo|chef von|papst|pope|könig\w*|konig\w*|king|queen|trainer von|regier\w*|weltmeister\w*|rekord\w*|record|champion|meister)\b/i;
// Sieht aus wie eine Wissensfrage?
const QUESTION_RE = /^(was|wer|wie|wo|woher|wohin|warum|wieso|weshalb|wann|welche\w*|wozu|womit|wodurch|worin|wofür|wofur|ist|sind|gibt es|kann man|erklär\w*|erkläre|erklare|definier\w*|beschreib\w*|nenne|nenn|unterschied|vergleich zwischen|what|who|how|where|why|when|which|is|are|does|do|can|explain|define|describe|difference)\b/i;

export function eligible(question, { history = 0, attachments = false, images = false, instructions = false, mode = 'agent' } = {}) {
  const q = String(question ?? '').trim();
  const no = (reason) => ({ ok: false, reason });
  if (!enabled()) return no('off');
  if (images || attachments) return no('attachments');
  if (instructions) return no('instructions');
  if (mode === 'life') return no('life');
  if (q.length < 6 || q.length > 300 || /\n\s*\n|```/.test(q)) return no('length');
  if (tokens(q).length > 40) return no('length');
  if (URL_RE.test(q) || EMAIL_RE.test(q) || PHONE_RE.test(q) || IBAN_RE.test(q) || HANDLE_RE.test(q)) return no('pii');
  if (PERSONAL_RE.test(q) || (/\b(ich|i)\b/i.test(q) && !HOWTO_I.test(q))) return no('personal');
  if (history > 0 && ANAPHORA_RE.test(q)) return no('context');
  if (TIME_RE.test(q)) return no('time');
  if (CREATIVE_RE.test(q)) return no('creative');
  if (!(QUESTION_RE.test(q) || /\?\s*$/.test(q))) return no('not-question');
  if (coreWords(q).length < 2) return no('short');
  return { ok: true, ttl: OFFICE_RE.test(q) ? TTL.office : TTL.normal };
}

const BAD_ANSWER = /(konnte leider keine antwort|could not find an answer|nicht erreichbar|not reachable|versuch es gleich|try again|stehen geblieben|stopped here|tageslimit|daily limit|credits|fehler:|error:|ich weiss es nicht|ich weiß es nicht|i don'?t know|keine ahnung|als ki habe ich keinen zugriff|i can'?t browse)/i;
// Darf diese Antwort gespeichert werden?
export function storable(answer, { fallback = null, images = 0, reaction = null, work = {}, knowledge = false } = {}) {
  const a = String(answer ?? '').trim();
  if (a.length < 30 || a.length > MAX_ANSWER) return false;
  if (fallback || images || reaction || knowledge) return false;
  if (work.sites || work.siteEdits || work.agentMode || work.images) return false;
  if (BAD_ANSWER.test(a.slice(0, 400)) || BAD_ANSWER.test(a.slice(-200))) return false;
  if (/```html?\b|<\/html>|```slides/i.test(a)) return false;
  if (EMAIL_RE.test(a) || IBAN_RE.test(a)) return false;
  if (/\?\s*$/.test(a.slice(-120))) return false; // Rückfrage am Ende → hängt von der Antwort des Nutzers ab
  return true;
}

// ── Statistik (für den Admin-Bereich) ─────────────────────────────────
const ZERO = { hits: 0, exact: 0, fuzzy: 0, semantic: 0, misses: 0, stored: 0, skipped: 0, smalltalk: 0, knowledgeDirect: 0, knowledgeContext: 0, invalidated: 0, since: Date.now() };
let stats = { ...ZERO };
let dirty = false;
try { stats = { ...ZERO, ...JSON.parse(await getSetting('qa_stats', '{}')) }; } catch { /* neu */ }
export function count(key, n = 1) { stats[key] = (stats[key] ?? 0) + n; dirty = true; }
const flush = async () => { if (!dirty) return; dirty = false; await setSetting('qa_stats', JSON.stringify(stats)).catch(() => { dirty = true; }); };
setInterval(() => flush(), 30_000).unref();

// ── Bedeutungs-Vergleich (nur mit kostenlosem Gemini-Schlüssel) ───────
const embedMemo = new Map(); // normierte Frage → Vektor (kurz, damit Speichern den Vektor wiederverwendet)
function toB64(vec) { return Buffer.from(new Float32Array(vec).buffer).toString('base64'); }
function fromB64(s) { try { const b = Buffer.from(String(s), 'base64'); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); } catch { return null; } }
function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d; // beide schon auf Länge 1 gebracht
}
export const embeddingsOn = () => process.env.ANSWER_CACHE_EMBEDDINGS !== '0';
async function embed(text, fetchImpl = globalThis.fetch) {
  if (!embeddingsOn()) return null;
  const norm = normalize(text);
  if (embedMemo.has(norm)) return embedMemo.get(norm);
  const key = await getActiveProviderKey('gemini').catch(() => null);
  if (!key?.key) return null;
  try {
    const res = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key.key },
      body: JSON.stringify({ model: 'models/gemini-embedding-001', content: { parts: [{ text: String(text).slice(0, 600) }] }, taskType: 'SEMANTIC_SIMILARITY', outputDimensionality: 256 }),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const values = (await res.json())?.embedding?.values;
    if (!Array.isArray(values) || values.length < 16) return null;
    const len = Math.hypot(...values) || 1;
    const vec = Float32Array.from(values, (v) => v / len);
    embedMemo.set(norm, vec);
    if (embedMemo.size > 200) embedMemo.delete(embedMemo.keys().next().value);
    return vec;
  } catch { return null; }
}

// ── Speicher im RAM (nur Fragen + Vektoren, die Antworten bleiben in der Datenbank) ─
let index = null;
const qkeyOf = (lang, question) => createHash('sha256').update(`${lang}\n${normalize(question)}`).digest('hex');
function isPinned(entry) { return !!(entry && (entry.pinned || isPinnedRow(entry))); }

function rememberEmb(entry, fetchImpl) {
  if (!entry || entry.emb || !embeddingsOn()) return;
  embed(entry.question, fetchImpl).then((vec) => {
    if (!vec) return;
    entry.emb = vec;
    return updateEmb(entry.id, toB64(vec));
  }).catch(() => {});
}

async function load() {
  if (index) return index;
  const now = Date.now();
  const rows = await loadIndexRows(now);
  index = new Map();
  for (const r of rows) {
    const question = String(r.question ?? '').trim();
    if (!question) continue;
    const lang = r.lang === 'en' ? 'en' : (r.lang || 'de');
    const pinned = isPinnedRow(r);
    let qkey = String(r.qkey ?? '').trim();
    const needsKey = !qkey;
    if (!qkey) qkey = qkeyOf(lang, question);
    const createdAt = Number(r.created_at) || now;
    const expires = pinned ? FAR_FUTURE : Number(r.expires_at);
    if (needsKey || !r.lang || !Number(r.created_at) || (pinned && Number(r.expires_at) <= now)) {
      backfillRow(Number(r.id), {
        qkey: needsKey ? qkey : null,
        lang: r.lang ? null : lang,
        createdAt: Number(r.created_at) ? null : now,
        expiresAt: pinned ? FAR_FUTURE : null,
        pinned: r.pinned == null ? (pinned ? 1 : 0) : null,
        source: r.source ? null : (pinned ? 'manual' : 'auto'),
      }).catch(() => {});
    }
    const prev = index.get(qkey);
    if (prev && !pinned && isPinned(prev)) continue; // festgehaltener Eintrag hat Vorrang
    const entry = { id: Number(r.id), qkey, lang, question, emb: r.emb ? fromB64(r.emb) : null, expires, pinned };
    index.set(qkey, entry);
    rememberEmb(entry);
  }
  return index;
}

export async function reloadIndex() { index = null; return load(); }
setInterval(() => { index = null; }, 60_000).unref(); // phpMyAdmin-Änderungen zeitnah übernehmen


// Gespeicherte Antwort suchen: erst genau gleich, dann fast gleich, dann (mit Schlüssel) gleiche Bedeutung
export async function lookup(question, lang, { fetchImpl } = {}) {
  const idx = await load();
  const now = Date.now();
  const l = lang === 'en' ? 'en' : lang;
  let entry = idx.get(qkeyOf(l, question));
  let how = entry ? 'exact' : null;
  if (!entry) {
    for (const e of idx.values()) {
      if (e.lang === l && e.expires > now && sameQuestion(question, e.question)) { entry = e; how = 'fuzzy'; break; }
    }
  }
  if (!entry && [...idx.values()].some((e) => e.emb && e.lang === l)) {
    const vec = await embed(question, fetchImpl);
    if (vec) {
      let best = null, score = 0;
      for (const e of idx.values()) {
        if (e.lang !== l || !e.emb || e.expires <= now) continue;
        const s = cosine(vec, e.emb);
        if (s > score) { score = s; best = e; }
      }
      // Absicherung: gleiche Zahlen, gleiche Verneinung und genug gemeinsame Wörter
      if (best && score >= SEMANTIC_MIN && sameNumbers(question, best.question) && sameNegation(question, best.question) && overlap(question, best.question) >= 0.34) { entry = best; how = 'semantic'; }
    }
  }
  if (!entry || (!isPinned(entry) && entry.expires <= now)) return null;
  const row = await fetchAnswer(entry.id);
  if (!row || (!isPinnedRow(row) && Number(row.expires_at) <= now)) { idx.delete(entry.qkey); return null; }
  bumpHits(entry.id, now).catch(() => {});
  rememberEmb(entry);
  let sources = [];
  try { sources = row.sources ? JSON.parse(row.sources) : []; } catch { /* egal */ }
  return { id: Number(row.id), answer: row.answer, sources, web: !!row.web, how, pinned: isPinnedRow(row) };
}

let stores = 0;
function packSources(sources) {
  return Array.isArray(sources) && sources.length ? JSON.stringify(sources.slice(0, 12).map(({ url, title }) => ({ url, title }))) : null;
}

export async function store(question, lang, answer, { ttl = TTL.normal, web = false, sources = [], fetchImpl } = {}) {
  const idx = await load();
  const now = Date.now();
  const l = lang === 'en' ? 'en' : lang;
  const qkey = qkeyOf(l, question);
  const existing = idx.get(qkey);
  if (existing && isPinned(existing)) return existing.id; // von Hand gesetzte Antwort nicht überschreiben
  const life = web ? Math.min(ttl, TTL.web) : ttl;
  const textQ = String(question).trim().slice(0, 300);
  const row = await insertOrUpdateAuto({ qkey, lang: l, question: textQ, answer: String(answer).trim(), sources: packSources(sources), web, now, expires: now + life });
  if (row && isPinnedRow(row)) {
    // In der Datenbank liegt ein manueller Eintrag, den wir nicht angefasst haben
    const keep = { id: Number(row.id), qkey, lang: l, question: existing?.question ?? textQ, emb: existing?.emb ?? null, expires: FAR_FUTURE, pinned: true };
    idx.set(qkey, keep);
    return keep.id;
  }
  const entry = { id: Number(row.id), qkey, lang: l, question: textQ, emb: existing?.emb ?? null, expires: now + life, pinned: false };
  idx.set(qkey, entry);
  count('stored');
  if (!entry.emb) rememberEmb(entry, fetchImpl);
  if (++stores % 25 === 0 || idx.size > MAX_ROWS) await evict();
  return entry.id;
}

// Feste Antwort anlegen (phpMyAdmin oder Admin): läuft nie ab und wird nicht verdrängt.
export async function storeManual(question, lang, answer, { sources = [] } = {}) {
  const idx = await load();
  const now = Date.now();
  const l = lang === 'en' ? 'en' : lang;
  const textQ = String(question).trim().slice(0, 300);
  const qkey = qkeyOf(l, textQ);
  const row = await insertOrUpdateManual({ qkey, lang: l, question: textQ, answer: String(answer).trim(), sources: packSources(sources), now, expires: FAR_FUTURE });
  const entry = { id: Number(row.id), qkey, lang: l, question: textQ, emb: idx.get(qkey)?.emb ?? null, expires: FAR_FUTURE, pinned: true };
  idx.set(qkey, entry);
  rememberEmb(entry);
  return entry.id;
}

// Begrenzt halten: Abgelaufenes weg, dann die am längsten nicht benutzten
export async function evict() {
  const now = Date.now();
  await evictExpired(now);
  await evictLru(MAX_ROWS);
  index = null;
  await load();
}
setInterval(() => evict().catch(() => {}), 6 * HOUR).unref();

// 👎 auf eine gespeicherte Antwort → sie kommt nicht wieder
export async function invalidate(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return false;
  const r = await deleteById(n);
  if (index) for (const [k, e] of index) if (e.id === n) index.delete(k);
  if (r.rowsAffected) count('invalidated');
  return r.rowsAffected > 0;
}
export async function clearCache() {
  await deleteAutoRows();
  index = null;
  embedMemo.clear();
  await load();
}
export async function removeEntry(id) { return invalidate(id); }

export async function cacheStats() {
  await flush();
  const now = Date.now();
  const rows = await statsRow(now);
  const top = await listTop(now, 25);
  const semanticKey = embeddingsOn() && !!(await getActiveProviderKey('gemini').catch(() => null))?.key;
  const saved = (stats.hits ?? 0) + (stats.smalltalk ?? 0) + (stats.knowledgeDirect ?? 0);
  const asked = saved + (stats.misses ?? 0);
  return {
    ...stats,
    saved,
    hitRate: asked ? Math.round((saved / asked) * 1000) / 10 : 0,
    rows: Number(rows?.n ?? 0),
    maxRows: MAX_ROWS,
    bytes: Number(rows?.bytes ?? 0),
    withVectors: Number(rows?.e ?? 0),
    pinned: Number(rows?.pinned ?? 0),
    engine: usingMysql() ? 'mysql' : 'libsql',
    engineState: mysqlState(),
    semantic: semanticKey,
    top: top.map((r) => ({
      id: Number(r.id),
      lang: r.lang,
      question: r.question,
      hits: Number(r.hits),
      web: !!r.web,
      pinned: isPinnedRow(r),
      source: r.source || (isPinnedRow(r) ? 'manual' : 'auto'),
      created: Number(r.created_at),
      lastHit: r.last_hit ? Number(r.last_hit) : null,
      expires: isPinnedRow(r) ? FAR_FUTURE : Number(r.expires_at),
    })),
  };
}
export async function resetStats() { stats = { ...ZERO, since: Date.now() }; dirty = true; await flush(); }

// ── Smalltalk lokal (ohne KI) ─────────────────────────────────────────
const GREET_WORDS = ['hi', 'hallo', 'hello', 'hey', 'heyy', 'heyyy', 'hallöchen', 'hallochen', 'moin', 'moinsen', 'servus', 'huhu', 'yo', 'na', 'sup', 'hola', 'salut', 'grüß', 'gruss', 'grüss', 'guten', 'morgen', 'good', 'tach', 'nabend', 'abend'];
const GREET = new Set([...GREET_WORDS, 'gott', 'tag', 'abend', 'morning', 'evening', 'afternoon', 'apex', 'du', 'there', 'leute', 'zusammen', 'alle', 'all']);
const HOW_ARE_YOU = /^(hi |hallo |hey |moin |na )?(wie gehts?|wie geht es dir|wie gehts dir|alles gut( bei dir)?|alles klar bei dir|was geht( ab)?|how are you( doing)?|hows it going|whats up|wassup|na wie gehts?)( dir)?( apex)?$/;
const THANKS = /^(danke( dir| schön| schon| sehr| vielmals)?|dankeschön|vielen dank|thx|thanks|thank you|ty|merci)( apex)?$/;
const BYE = /^(tschüss|tschuss|tschau|ciao|bye|bis dann|bis später|bis spater|gute nacht|n8|good night|see you)( apex)?$/;
const OKAY = /^(ok|okay|oki|okey|k|kk|alles klar|passt|super|cool|nice|top|perfekt|verstanden|got it)$/;
const pick = (list) => list[Math.floor(Math.random() * list.length)];
// first = erste Nachricht im Chat. Später nur Grüße – „ok“ oder „danke“ kann dann eine echte Antwort sein.
export function smallTalkReply(text, lang = 'de', { first = true } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw || raw.length > 60) return null;
  const s = normalize(raw.replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, ' ')).replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const en = lang === 'en';
  const words = s.split(' ');
  if (words.every((w) => GREET.has(w)) && words.some((w) => GREET_WORDS.includes(w))) {
    return en
      ? pick(['Hey! 👋 What can I do for you?', 'Hi! 👋 How can I help you today?', 'Hello! 👋 Ask me anything – or tell me what I should build for you.'])
      : pick(['Hey! 👋 Was kann ich für dich tun?', 'Hi! 👋 Wobei kann ich dir helfen?', 'Hallo! 👋 Frag mich einfach etwas – oder sag mir, was ich für dich bauen soll.']);
  }
  if (HOW_ARE_YOU.test(s)) return en ? 'I’m doing great, thanks! 😊 What can I help you with?' : 'Mir geht’s super, danke! 😊 Was kann ich für dich tun?';
  if (!first) return null;
  if (THANKS.test(s)) return en ? 'You’re welcome! 😊' : 'Gern geschehen! 😊';
  if (BYE.test(s)) return /nacht|night|n8/.test(s) ? (en ? 'Good night! 🌙' : 'Gute Nacht! 🌙') : (en ? 'See you! 👋' : 'Bis bald! 👋');
  if (OKAY.test(s)) return en ? '👍 Just tell me what you need.' : '👍 Sag einfach, wenn du etwas brauchst.';
  return null;
}

export { detectLang };
