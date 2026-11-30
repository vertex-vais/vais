import express, { Router } from 'express';
import { maintenance, maintenanceText, blockDuringMaintenance } from './maintenance.js';
import { isStaff, isAdmin, inTestMode, isUnlimited } from './config.js';

// ApeX ist die EINZIGE KI – für alle, auch für Admins und Mods im Testmodus (der bedeutet nur noch „keine Limits“ für Admins).
// Die alten Module (Battle, Side by Side, Direkt, Agentenchats) ruhen: Code bleibt, ist aber nicht mehr erreichbar.
// Nur die automatischen Tests schalten sie mit APEX_LEGACY_MODULES=1 ein, damit der ruhende Code geprüft bleibt –
// auf Render ist das NIE gesetzt (siehe test/apex-only.test.js: ohne die Variable gibt es für niemanden Module).
export const modulesEnabled = (user) => process.env.APEX_LEGACY_MODULES === '1' && inTestMode(user);
import { registerCache } from './stability.js';
import { helperQuota, ipAnswerQuota, undoIpAnswer } from './guard.js';
import { faqMatch } from './faq.js';
import { eligible as cacheEligible, storable as cacheStorable, lookup as cacheLookup, store as cacheStore, invalidate as cacheInvalidate, smallTalkReply, count as cacheCount, detectLang } from './answerCache.js';
import { knowledgeAnswer, knowledgeContext } from './knowledge.js';
import { randomBytes, createHash } from 'node:crypto';
import { get, run, all, purgeChats, getSetting, logEvent } from './db.js';
import { t, lang } from './i18n.js';
import { currentUser, HttpError, wrap, errorHandler } from './auth.js';
import { runAgent, quickReaction, isQuick } from './agent.js';
import { detectInstant, instantAnswer } from './localtools.js';
import { launchJob, jobsFor } from './jobs.js';
import { classifyTask } from './agentloop.js';
import { profile, personalFor, instructionsPrompt, remember } from './profile.js';
import { basePrompt } from './prompt.js';
import { ledger, ledgerOf, ledgerText, ledgerAddText } from './ledger.js';
import { searchWeb, resultsPrompt } from './search.js';
import { push, addReminder, notifyUser } from './push.js';
import { sites } from './sites.js';
import { checkText } from './safety.js';
import { limitSettings, costSettings, reserve, settle, refund, countImages, budgetOf, workCost, usageOf, usageHistory } from './limits.js';
import { sourcesFromText } from './models.js';
import { getActiveProviderKey, noteProviderKeyFailure } from './providerKeys.js';
import { pickAvailable, isBusy } from './models.js';
import { generateImage, editImage, helperModel, complete, transcribe } from './models.js';
import { listModels, findModel, streamChat, displayName, describeModel, modelKey, demoMode, rankModels } from './models.js';
import { extrasPrompt, cleanSuggestions, demoSuggestions } from './followups.js';
import { withUserKeys, currentKeyContext } from './userKeys.js';

const MAX_MESSAGES = 120;         // so viele Nachrichten nehmen wir an (ältere werden zusammengefasst)
const MAX_CHARS = 20_000;         // pro Nachricht
const WINNERS = new Set(['a', 'b', 'tie', 'bad']);
const MAX_IMAGES = 4;               // so viele Bilder gehen max. ans Modell (die neuesten)
const MAX_IMAGE_CHARS = 3_000_000;  // ~2,2 MB pro Bild (base64)
const IMAGE_URL = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;

// Nachricht prüfen: Text oder (nur vom Nutzer) eine Liste aus Text- und Bild-Teilen
function cleanMessage(m) {
  if (!m || !['user', 'assistant'].includes(m.role)) throw new HttpError(400, t('Ungültige Nachricht.', 'Invalid message.'));
  if (typeof m.content === 'string') return { role: m.role, content: m.content.slice(0, MAX_CHARS * 3) }; // Platz für Dateien/PDFs
  if (m.role !== 'user' || !Array.isArray(m.content) || m.content.length > 12) throw new HttpError(400, t('Ungültige Nachricht.', 'Invalid message.'));
  return {
    role: 'user',
    content: m.content.map((p) => {
      if (p?.type === 'text' && typeof p.text === 'string') return { type: 'text', text: p.text.slice(0, MAX_CHARS * 3) };
      const url = p?.image_url?.url;
      if (p?.type === 'image_url' && typeof url === 'string' && url.length <= MAX_IMAGE_CHARS && IMAGE_URL.test(url)) {
        return { type: 'image_url', image_url: { url } };
      }
      throw new HttpError(400, t('Dieses Bild kann nicht verarbeitet werden.', 'This image cannot be processed.'));
    }),
  };
}
const imageCount = (msgs) => msgs.reduce((n, m) => n + (Array.isArray(m.content) ? m.content.filter((p) => p.type === 'image_url').length : 0), 0);

// Nur die neuesten Bilder behalten, ältere durch einen Hinweis ersetzen
function limitImages(msgs) {
  let keep = MAX_IMAGES;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (!Array.isArray(msgs[i].content)) continue;
    msgs[i].content = msgs[i].content.map((p) => {
      if (p.type !== 'image_url') return p;
      if (keep > 0) { keep--; return p; }
      return { type: 'text', text: '[älteres Bild]' };
    });
  }
  return msgs;
}
// Für Modelle ohne Bilder: Teile zu reinem Text zusammenfügen
const flatten = (msgs) => msgs.map((m) => (Array.isArray(m.content)
  ? { ...m, content: m.content.map((p) => (p.type === 'text' ? p.text : '[Bild]')).join('\n') }
  : m));
// Art der Anfrage → welche Modelle passen
const MODALITY_CAP = { auto: 'text', text: 'text', code: 'code', web: 'web', image: 'image' };
const CODE_PROMPT = 'Code-Modus: Antworte wie ein erfahrener Entwickler. Wenn eine Webseite, ein Spiel oder eine App gewünscht ist, liefere eine vollständige, lauffähige einzelne HTML-Datei (CSS und JavaScript eingebettet) in genau einem ```html-Codeblock und erkläre danach kurz, was sie macht.';

export const chat = Router();

// Nur für angemeldete Nutzer
chat.use(wrap(async (req, res, next) => {
  req.user = await currentUser(req);
  if (!req.user) throw new HttpError(401, t('Bitte melde dich erneut an.', 'Please sign in again.'));
  next();
}));

chat.use(blockDuringMaintenance);
// Eigene API-Keys des Nutzers gelten für alles, was in dieser Anfrage passiert (auch Aufträge im Hintergrund)
chat.use(withUserKeys);
// Wartungsmodus für die App (Hinweis oben anzeigen)
chat.get('/maintenance', wrap(async (req, res) => {
  const m = await maintenance();
  res.json({ on: !!m.on, message: m.on ? maintenanceText(m) : '', staff: isStaff(req.user) });
}));

chat.use('/profile', profile);
chat.use('/ledger', ledger);
chat.use('/push', push);
chat.use('/sites', sites);

// Premium-Modelle (kosten Guthaben): höchstens „paidDaily“ Antworten pro Nutzer und Tag (im Admin-Bereich einstellbar)
const paidUse = new Map();
const today = () => new Date().toISOString().slice(0, 10);
function paidAllowed(userId, max) {
  return (paidUse.get(`${userId}:${today()}`) ?? 0) < max;
}
function countPaid(userId) {
  const key = `${userId}:${today()}`;
  paidUse.set(key, (paidUse.get(key) ?? 0) + 1);
  if (paidUse.size > 5000) for (const k of paidUse.keys()) if (!k.endsWith(today())) paidUse.delete(k);
}
const premiumError = (max) => Object.assign(
  new Error(t(`Du hast dein Tageslimit für Premium-Modelle erreicht (${max} pro Tag). Wähle ein kostenloses Modell.`, `You reached your daily limit for premium models (${max} per day). Choose a free model.`)),
  { status: 429, premium: true },
);

// Schutz vor Dauerfeuer: höchstens „burst“ Antworten in 5 Minuten (das Tageslimit steht in limits.js)
const usage = new Map();
function limit(user, burst) {
  if (isUnlimited(user)) return; // Admin im Testmodus: kein Rate-Limit
  const userId = user.id;
  const now = Date.now();
  const list = (usage.get(userId) || []).filter((ts) => now - ts < 5 * 60 * 1000);
  if (list.length >= burst) throw new HttpError(429, t('Du sendest gerade sehr viele Nachrichten. Warte kurz.', 'You are sending a lot of messages. Please wait a moment.'));
  list.push(now);
  usage.set(userId, list);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of usage) if (list.every((ts) => now - ts > 5 * 60 * 1000)) usage.delete(k);
}, 10 * 60 * 1000).unref();

// ApeX (intern „agent“): die eine KI für alle. Andere Module/Modelle gibt es nicht mehr.
const AGENT_MODEL = { id: 'agent', provider: 'vais', name: 'ApeX', maker: 'VERTEX', icon: 'vais', caps: ['text', 'code', 'web', 'vision'], agent: true };
// Alle chatten immer mit ApeX: alte Chats in anderen Modi werden beim Öffnen/Weiterschreiben umgestellt
export async function asApex(row, user) {
  if (!row || modulesEnabled(user) || row.mode === 'agent') return row;
  await run('UPDATE chats SET mode = ?, modality = ?, model_a = ?, model_b = NULL WHERE id = ?', 'agent', 'auto', 'agent', row.id);
  return Object.assign(row, { mode: 'agent', modality: 'auto', model_a: 'agent', model_b: null, winner: null });
}
const AUTO_MODEL = { id: 'auto', provider: 'vais', name: 'Automatisch', maker: 'ApeX', icon: 'vais', caps: ['text', 'code', 'web', 'vision', 'image'], auto: true };
chat.get('/models', wrap(async (req, res) => {
  if (!modulesEnabled(req.user)) return res.json({ models: [AGENT_MODEL], demo: demoMode, apexOnly: true });
  res.json({ models: [AGENT_MODEL, { ...AUTO_MODEL, name: t('Automatisch', 'Automatic') }, ...(await listModels())], demo: demoMode });
}));

// ── Auto-Modus: für jede Nachricht das passende Modell (ohne extra KI-Anfrage, nur nach dem Inhalt) ──
const AUTO_RULES = [
  { kind: 'code', label: () => t('Code', 'Code'), cap: 'code', test: /```|\b(code|programm\w*|funktion|function|javascript|typescript|python|html|css|sql|java|c\+\+|c#|rust|golang|php|bug|stack ?trace|regex|json|api|react|node|skript|script|compiler|debug)\b/i,
    task: 'code' },
  { kind: 'math', label: () => t('Mathe & Logik', 'Maths & logic'), cap: 'text', test: /\d\s*[+\-*/^×÷=]\s*\d|\b(rechne|berechne|gleichung|integral|ableitung|beweis\w*|wahrscheinlichkeit|prozent\w*|mathe\w*|logik|rätsel|knobel\w*|physik|chemie|formel)\b/i,
    task: 'math' },
  { kind: 'web', label: () => t('Aktuelles (Websuche)', 'Current info (web search)'), cap: 'web', test: /\b(heute|gestern|morgen|aktuell\w*|gerade|news|nachrichten|wetter|preis\w*|kostet|kurs|ergebnis\w*|neueste\w*|neu erschienen|termin\w*|wann spielt|tabelle)\b|\b20(2[5-9]|3\d)\b/i,
    task: 'web' },
  { kind: 'creative', label: () => t('Kreativ', 'Creative'), cap: 'text', test: /\b(geschichte|gedicht|story|witz|lied|songtext|reim\w*|märchen|fantasie|rollenspiel|kreativ|slogan|brief)\b/i,
    task: 'creative' },
];
export async function autoPick(text = '', { images = false, modality = 'auto', boost = false } = {}) {
  const all = (await listModels()).filter((m) => !m.paid);
  const free = all.filter((m) => !m.busy);
  const find = (task, cap) => rankModels(task, free, { cap })[0];
  const any = (cap) => free.find((m) => m.caps.includes(cap)) ?? all.find((m) => m.caps.includes(cap));
  if (modality === 'image') { const m = rankModels('image', free, { cap: 'image' })[0] ?? any('image'); return m && { model: m, kind: 'image', label: t('Bild', 'Image') }; }
  if (images) { const m = find('vision', 'vision') ?? any('vision'); return m && { model: m, kind: 'vision', label: t('Bild ansehen', 'Looking at an image') }; }
  if (modality === 'web') { const r = AUTO_RULES.find((x) => x.kind === 'web'); const m = find('web', 'web') ?? any('web'); return m && { model: m, kind: 'web', label: r.label() }; }
  const q = String(text).slice(0, 4000);
  for (const r of AUTO_RULES) {
    if (r.kind === 'web' && modality === 'code') continue;
    if (!r.test.test(q)) continue;
    const m = find(r.task, r.cap) ?? (r.cap !== 'text' ? any(r.cap) : null);
    if (m) return { model: m, kind: r.kind, label: r.label() };
  }
  if (boost) {
    // „Genauer“ / Experte: das stärkste freie Modell
    const m = find(modality === 'code' ? 'code' : 'smart', modality === 'code' ? 'code' : 'text');
    if (m) return { model: m, kind: 'boost', label: t('Genauer', 'More detail') };
  }
  if (q.length < 50 && !/\?.*\?/.test(q)) {
    const m = find('quick', 'text');
    if (m) return { model: m, kind: 'quick', label: t('Kurze Frage – schnell', 'Short question – fast') };
  }
  const m = find(modality === 'code' ? 'code' : 'smart', modality === 'code' ? 'code' : 'text') ?? any(modality === 'code' ? 'code' : 'text');
  return m && { model: m, kind: 'general', label: t('Allgemein', 'General') };
}

// ── Antwort-Speicher: gleiche erste Frage an dasselbe Modell → Antwort sofort, ohne KI-Anfrage ──
await run(`CREATE TABLE IF NOT EXISTS answer_cache (
  key TEXT PRIMARY KEY, model TEXT NOT NULL, text TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
)`);
const CACHE_TTL = 3 * 24 * 3600 * 1000;
const TIME_WORDS = /\b(heute|gestern|morgen|jetzt|gerade|aktuell\w*|uhr|uhrzeit|datum|wochentag|news|nachrichten|wetter|preis\w*|kurs|neueste\w*|zufall\w*|würfel\w*|random)\b|\b20\d\d\b/i;
const normQ = (q) => String(q).toLowerCase().replace(/[\s]+/g, ' ').replace(/[!?.,;:„“"'’`´]+/g, '').trim();
const answerKey = (model, modality, q) => createHash('sha256').update(`${model}\n${modality}\n${normQ(q)}`).digest('hex');
async function cachedAnswer(key) {
  const row = await get('SELECT text, created_at FROM answer_cache WHERE key = ?', key);
  if (!row || Date.now() - Number(row.created_at) > CACHE_TTL) return null;
  run('UPDATE answer_cache SET hits = hits + 1 WHERE key = ?', key).catch(() => {});
  return row.text;
}
const storeAnswer = (key, model, text) => run('INSERT INTO answer_cache (key, model, text, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET text = excluded.text, created_at = excluded.created_at', key, model, text.slice(0, 20000), Date.now()).catch(() => {});
setInterval(() => {
  run('DELETE FROM answer_cache WHERE created_at < ?', Date.now() - CACHE_TTL).catch(() => {});
  run('DELETE FROM answer_cache WHERE key NOT IN (SELECT key FROM answer_cache ORDER BY created_at DESC LIMIT 3000)').catch(() => {});
}, 6 * 3600 * 1000).unref();

// Neuen Chat anlegen. Im Battle wählt der Server zwei zufällige Modelle und verrät sie erst nach der Abstimmung.
chat.post('/start', wrap(async (req, res) => {
  const staff = modulesEnabled(req.user); // immer false: nur ApeX
  const { models = [], title } = req.body ?? {};
  // Alle: immer ApeX – egal, welcher Modus/welches Modell geschickt wird
  const mode = staff ? req.body?.mode : 'agent';
  const modality = staff && MODALITY_CAP[req.body?.modality] ? req.body.modality : 'auto';
  let picked;
  if (mode === 'agent') {
    picked = ['agent'];
  } else if (mode === 'life') {
    // Agentenchats (Beta): vorerst nur für Mods und Admins
    if (!modulesEnabled(req.user)) throw new HttpError(403, t('Agentenchats sind noch in der Beta und nur für Mods und Admins.', 'Agent chats are still in beta and only for mods and admins.'));
    picked = ['agent'];
  } else if (mode === 'battle') {
    const cap = modality === 'image' ? 'image' : req.body?.images ? 'vision' : MODALITY_CAP[modality];
    const first = await pickAvailable(cap);
    const second = first && await pickAvailable(cap, [first.id]);
    if ((!first || !second) && modality === 'image') throw new HttpError(503, t('Für ein Bild-Battle gibt es gerade nicht genug Bild-Modelle. Nutze „Direkt“.', 'There are not enough image models for an image battle right now. Use “Direct”.'));
    if (!first || !second) throw new HttpError(503, modality === 'web' ? t('Für ein Websuche-Battle sind gerade nicht genug Such-Modelle frei. Versuche es gleich noch einmal.', 'Not enough search models are free for a web search battle right now. Try again in a moment.') : t('Gerade sind nicht genug Modelle frei. Versuche es gleich noch einmal.', 'Not enough models are free right now. Try again in a moment.'));
    picked = [first.id, second.id];
  } else if (mode === 'sxs' || mode === 'direct') {
    const need = mode === 'sxs' ? 2 : 1;
    if (!Array.isArray(models) || models.length !== need) throw new HttpError(400, t('Bitte wähle die Modelle aus.', 'Please choose the models.'));
    for (const id of models) if (id !== 'agent' && id !== 'auto' && !(await findModel(id))) throw new HttpError(400, t('Dieses Modell ist nicht verfügbar.', 'This model is not available.'));
    if (mode === 'sxs' && models[0] === models[1]) throw new HttpError(400, t('Bitte wähle zwei verschiedene Modelle.', 'Please choose two different models.'));
    if (modality === 'image') {
      for (const id of models) if (id === 'agent' || (id !== 'auto' && !(await findModel(id))?.caps.includes('image'))) throw new HttpError(400, t('Bitte wähle ein Bild-Modell.', 'Please choose an image model.'));
    }
    picked = models;
  } else {
    throw new HttpError(400, t('Unbekannter Modus.', 'Unknown mode.'));
  }

  const incognito = req.body?.incognito ? 1 : null; // wird nicht gespeichert (verschwindet beim Verlassen)
  // Höchstens „maxChats“ gespeicherte Chats pro Person (Inkognito zählt nicht)
  const { maxChats } = await limitSettings();
  // Admin und Inhaber haben kein Chat-Limit. Sonst wird der älteste Chat still archiviert – nichts wird gelöscht.
  if (maxChats && !incognito && !isUnlimited(req.user) && !isAdmin(req.user)) {
    await run('DELETE FROM chats WHERE user_id = ? AND NOT EXISTS (SELECT 1 FROM messages WHERE messages.chat_id = chats.id) AND created_at < ?', req.user.id, Date.now() - 60_000);
    const open = Number((await get('SELECT COUNT(*) AS n FROM chats WHERE user_id = ? AND incognito IS NULL AND COALESCE(archived, 0) = 0 AND EXISTS (SELECT 1 FROM messages WHERE messages.chat_id = chats.id)', req.user.id))?.n ?? 0);
    if (open >= maxChats) {
      const oldest = await get(`SELECT id FROM chats WHERE user_id = ? AND incognito IS NULL AND COALESCE(archived, 0) = 0 AND pinned IS NULL AND EXISTS (SELECT 1 FROM messages WHERE messages.chat_id = chats.id) ORDER BY COALESCE(updated_at, created_at) ASC LIMIT 1`, req.user.id);
      if (oldest) await run('UPDATE chats SET archived = 1 WHERE id = ?', oldest.id);
    }
  }
  const id = randomBytes(12).toString('base64url');
  const now = Date.now(); // wird nicht gespeichert (verschwindet beim Verlassen)
  await run(
    'INSERT INTO chats (id, user_id, mode, modality, model_a, model_b, title, created_at, updated_at, incognito) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, req.user.id, mode, modality, picked[0], picked[1] ?? null, String(title ?? '').trim().slice(0, 80) || t('Neuer Chat', 'New chat'), now, now, incognito,
  );
  res.json({ id, models: mode === 'battle' ? null : await Promise.all(picked.map(displayName)) });
}));

// ── Lange Chats: ältere Nachrichten zusammenfassen, damit nichts zu groß wird ──
const HISTORY_BUDGET = 24_000; // Zeichen, die wir höchstens als Verlauf schicken
const sizeOf = (m) => (typeof m.content === 'string' ? m.content.length
  : (m.content ?? []).reduce((n, p) => n + (p.type === 'text' ? String(p.text ?? '').length : 1500), 0));
// Steht in der Antwort etwas aus dem Gedächtnis des Nutzers (z. B. sein Name), das nicht in der Frage stand? → nicht speichern
function mentionsMemory(text, personal, question) {
  if (!personal?.memoryOn || !personal.memories?.length) return false;
  const q = String(question).toLowerCase();
  const a = String(text).toLowerCase();
  const words = new Set(personal.memories.flatMap((m) => String(m.text).match(/\p{Lu}[\p{L}\p{N}-]{2,}/gu) ?? []).map((w) => w.toLowerCase()));
  for (const w of ['heißt', 'heisst', 'mag', 'ist', 'hat', 'der', 'die', 'das', 'apex']) words.delete(w);
  return [...words].some((w) => !q.includes(w) && new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(a));
}
const plain = (m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).filter((p) => p.type === 'text').map((p) => p.text).join(' ') + ' [Bild]');
async function fitHistory(row, messages) {
  const total = messages.reduce((n, m) => n + sizeOf(m), 0);
  if (total <= HISTORY_BUDGET || messages.length <= 3) return { messages, summary: null, summarized: 0 };
  // Die neuesten Nachrichten behalten (mind. die letzte Frage), den Rest zusammenfassen
  const keep = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const s = sizeOf(messages[i]);
    if (keep.length >= 1 && used + s > HISTORY_BUDGET * 0.6) break;
    keep.unshift(messages[i]);
    used += s;
  }
  while (keep.length > 1 && keep[0].role !== 'user') keep.shift();
  const older = messages.slice(0, messages.length - keep.length);
  if (!older.length) return { messages: keep, summary: null, summarized: 0 };
  const key = createHash('sha256').update(older.map((m) => `${m.role}:${plain(m).slice(0, 400)}`).join('|')).digest('base64url').slice(0, 24);
  if (row.summary && row.summary_key === key) return { messages: keep, summary: row.summary, summarized: older.length };
  const transcript = older.map((m) => `${m.role === 'user' ? 'Nutzer' : 'KI'}: ${plain(m).replace(/```[\s\S]*?(```|$)/g, '[Code]').slice(0, 2500)}`).join('\n').slice(-30_000);
  let summary = '';
  if (demoMode) summary = `Bisher ging es um: ${older.filter((m) => m.role === 'user').map((m) => plain(m).slice(0, 60)).join(' · ')}`;
  else {
    const model = await helperModel();
    if (model) {
      try {
        const msg = await complete({ model: model.id, messages: [{ role: 'user', content: `Fasse dieses bisherige Gespräch zwischen Nutzer und KI knapp zusammen (höchstens 200 Wörter, Stichpunkte). Behalte alle wichtigen Fakten, Entscheidungen, Namen, Zahlen, Wünsche und offene Aufgaben. Schreib in der Sprache des Gesprächs.\n\n${transcript}` }] });
        summary = String(msg.content ?? '').trim().slice(0, 4000);
      } catch (err) { console.error('Zusammenfassung fehlgeschlagen:', err.message); }
    }
  }
  if (!summary) summary = transcript.slice(-3000); // Notlösung: das Ende des Verlaufs
  await run('UPDATE chats SET summary = ?, summary_key = ? WHERE id = ?', summary, key, row.id).catch(() => {});
  return { messages: keep, summary, summarized: older.length };
}
const summaryPrompt = (summary) => (summary ? `Zusammenfassung des bisherigen Gesprächs (ältere Nachrichten, die nicht mehr mitgeschickt werden):\n${summary}` : null);

// Suchbegriff: die Frage selbst – bei Nachfragen („und morgen?“) mit dem Verlauf zu einer eigenständigen Suche gemacht
async function searchQuery(messages, question, signal) {
  const q = String(question ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const earlier = messages.slice(0, -1).filter((m) => m.role === 'user').slice(-3).map((m) => plain(m).slice(0, 300));
  if (demoMode || !earlier.length || q.split(' ').length > 9) return q;
  const model = await helperModel();
  if (!model) return q;
  try {
    const msg = await complete({ model: model.id, signal, maxTokens: 60, timeoutMs: 6000, reasoningEffort: 'low', messages: [{ role: 'user', content:
      `Earlier questions:\n${earlier.map((e) => `- ${e}`).join('\n')}\n\nNew question: ${q}\n\nWrite ONE standalone web search query (in the language of the new question, max 12 words) for the new question. Only the query.` }] });
    const out = String(msg.content ?? '').replace(/^["'„\s]+|["'“\s]+$/g, '').split('\n')[0].slice(0, 200);
    return out.length > 2 ? out : q;
  } catch { return q; }
}

// Eine einzige Systemnachricht vorne (manche Anbieter mögen keine mehreren)
function withSystem(parts, messages) {
  const text = parts.filter(Boolean).join('\n\n');
  return text ? [{ role: 'system', content: text }, ...messages] : messages;
}

// Notfall-Modelle: ist das gewählte Modell voll, antwortet ein starkes freies Modell (bevorzugt Groq)
const NOTFALL_STATUS = new Set([401, 403, 404, 429, 500, 502, 503, 504]);
const EMERGENCY = { text: 'smart', code: 'code', web: 'web', vision: 'vision' };
async function pickEmergency(cap, exclude) {
  const all = (await listModels()).filter((m) => m.caps.includes(cap) && !m.busy && !exclude.includes(m.id));
  if (cap === 'image') return all.find((m) => m.provider === 'pollinations') ?? all[0] ?? null;
  return rankModels(EMERGENCY[cap] ?? 'smart', all)[0] ?? all.find((m) => !m.paid) ?? null;
}

const running = new Map(); // 'chat:turn:side' → { controller, userId }
export const runningCount = () => running.size;

// Vergessene Inkognito-Chats (Seite einfach zugemacht) nach 2 Stunden ohne Aktivität löschen
setInterval(async () => {
  try {
    const old = await all('SELECT id, user_id FROM chats WHERE incognito = 1 AND COALESCE(updated_at, created_at) < ?', Date.now() - 2 * 3600 * 1000);
    for (const r of old) await purgeChats(Number(r.user_id), r.id);
  } catch { /* egal */ }
}, 15 * 60 * 1000).unref();

// Antwort einer Seite (0 = A, 1 = B) als NDJSON-Stream
chat.post('/stream', wrap(async (req, res) => {
  const sentAt = Date.now();
  const { chatId, side = 0, messages, turn, display } = req.body ?? {};
  const row = await asApex(await get('SELECT * FROM chats WHERE id = ? AND user_id = ?', String(chatId ?? ''), req.user.id), req.user);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden. Starte einen neuen Chat.', 'Chat not found. Start a new chat.'));
  let model = side === 1 ? row.model_b : row.model_a;
  if (!model) throw new HttpError(400, t('Ungültige Seite.', 'Invalid side.'));

  if (!Array.isArray(messages) || !messages.length) throw new HttpError(400, t('Keine Nachricht.', 'No message.'));
  let clean = limitImages(messages.slice(-MAX_MESSAGES).map(cleanMessage));
  if (clean.at(-1).role !== 'user') throw new HttpError(400, t('Die letzte Nachricht muss von dir sein.', 'The last message must be yours.'));
  const hasImages = imageCount(clean) > 0;
  // Websuche pro Nachricht (Schalter im Eingabefeld) – ohne neuen Chat; nicht bei Bildern und ApeX
  const webAsk = !!req.body?.web && row.modality !== 'image' && model !== 'agent';
  let auto = null; // Auto-Modus: welches Modell und warum
  if (model === 'auto') {
    const ask = typeof display?.text === 'string' && display.text.trim() ? display.text : plain(clean.at(-1));
    const pick = await autoPick(ask, { images: hasImages, modality: webAsk ? 'web' : row.modality, boost: !!req.body?.boost || !!req.body?.think || !!req.body?.expert });
    if (!pick) throw new HttpError(503, t('Gerade ist kein passendes Modell frei. Versuche es gleich noch einmal.', 'No suitable model is free right now. Try again in a moment.'));
    model = pick.model.id;
    auto = { id: pick.model.id, name: pick.model.name, maker: pick.model.maker, icon: pick.model.icon, kind: pick.kind, why: pick.label };
  }
  if (hasImages && model !== 'agent' && row.modality !== 'image' && !(await findModel(model))?.caps.includes('vision')) {
    if (row.mode === 'battle') {
      // Im Battle still ein Modell nehmen, das Bilder sehen kann
      const fresh = await get('SELECT model_a, model_b FROM chats WHERE id = ?', row.id);
      const next = await pickAvailable('vision', [side === 1 ? fresh.model_a : fresh.model_b]);
      if (!next) throw new HttpError(503, t('Gerade ist kein Modell frei, das Bilder ansehen kann.', 'No model that can see images is free right now.'));
      model = next.id;
      await run(`UPDATE chats SET ${side === 1 ? 'model_b' : 'model_a'} = ? WHERE id = ?`, model, row.id);
    } else {
      throw new HttpError(400, t('Dieses Modell kann keine Bilder ansehen. Wähle ein Modell mit 👁-Symbol.', 'This model cannot see images. Choose a model with the 👁 icon.'));
    }
  }
  // Ältere Bilder für Modelle ohne Bild-Fähigkeit nicht mitschicken
  if (!hasImages) clean = flatten(clean);
  // Sehr lange Chats: ältere Nachrichten zusammenfassen
  const fitted = row.modality === 'image' ? { messages: clean, summary: null, summarized: 0 } : await fitHistory(row, clean);
  clean = fitted.messages;
  const turnNo = Number.isInteger(turn) && turn >= 0 && turn < 1000 ? turn : null;
  const L = await limitSettings();
  limit(req.user, L.burst);
  // Tagesbudget (Credits): vorab nur der Mindestpreis, abgerechnet wird am Ende nach der wirklichen Arbeit
  const info = model === 'agent' ? null : await findModel(model);
  const quick = model === 'agent' ? quickReaction(clean) : null; // „ok“, „danke“ … → nur Emoji, kostet nichts
  const imageTurn = model !== 'agent' && row.modality === 'image';
  const kind = quick ? null : model === 'agent' ? 'agent'
    : imageTurn ? 'image'
      : row.modality === 'web' || webAsk || info?.caps.includes('web') ? 'web'
        : 'text';
  // Jugendschutz: die neue Nachricht prüfen, bevor ein Modell sie bekommt (nicht bei „ok“ usw.)
  const lastText = typeof display?.text === 'string' && display.text.trim() ? display.text : plain(clean.at(-1));
  const trivial = model === 'agent' && (isQuick(lastText) || !!classifyTask(lastText));
  const lap = (stage) => console.log(`ApeX Zeit ${stage}: ${Date.now() - sentAt} ms`);
  lap('eingang');
  // Sparen ohne KI (nur ApeX, ohne Bilder/Anhänge): Smalltalk lokal, Grundwissen-FAQ direkt, Antwort-Speicher
  const userTurns = clean.filter((m) => m.role === 'user').length;
  const firstTurn = userTurns === 1 && !clean.some((m) => m.role === 'assistant') && !fitted.summary;
  const attached = (Array.isArray(display?.attachments) && display.attachments.length > 0) || plain(clean.at(-1)).trim() !== String(lastText).trim();
  const qLang = detectLang(lastText, lang());
  const apexPlain = model === 'agent' && !quick && !hasImages && !attached && row.mode !== 'life';
  // „Immer direkt über meine API“ (eigene Schlüssel): keine gespeicherten oder vorgefertigten Antworten –
  // weder Antwort-Speicher noch Admin-FAQ, Wissenssammlung oder Smalltalk-Vorlagen. Live-Werkzeuge (Rechner, Wetter …) bleiben.
  const direct = !!currentKeyContext()?.direct;
  const local = apexPlain && !direct ? smallTalkReply(lastText, qLang, { first: firstTurn }) : null;
  // Werkzeuge ohne KI: Rechnen, Einheiten, Währungen, Wetter, QR-Code, Datum/Uhrzeit → sofort, ohne Credits
  const instantKind = apexPlain && !local ? detectInstant(lastText)?.tool ?? null : null;
  const instantP = instantKind ? instantAnswer(lastText, ['de', 'en'].includes(lang()) ? lang() : qLang).catch(() => null) : Promise.resolve(null);
  const kbHit = apexPlain && !direct && !local && !instantKind && !req.body?.fresh ? knowledgeAnswer(lastText, qLang) : null;
  const cacheRule = apexPlain && !direct && !local && !kbHit && !instantKind
    ? cacheEligible(lastText, { history: firstTurn ? 0 : userTurns - 1, attachments: attached, images: hasImages, mode: row.mode })
    : { ok: false };
  // Kurze Nachrichten: keine Prüf- oder FAQ-Runde vor dem Modell. Sonst läuft das parallel.
  const safetyP = (quick || trivial || local || (instantKind && instantKind !== 'qr')) ? Promise.resolve(null) : checkText(lastText, row.modality === 'image' ? 'image' : 'prompt');
  const faqP = quick || direct || req.body?.fresh || !['direct', 'agent'].includes(row.mode) || row.modality === 'image' || hasImages ? Promise.resolve(null) : faqMatch(lastText).catch(() => null);
  const personalP = personalFor(req.user.id);
  // Eigene Anweisungen verändern die Antwort → dann nie aus dem Speicher
  const cacheP = cacheRule.ok && !req.body?.fresh
    ? personalP.then((p) => (String(p?.instructions ?? '').trim() ? null : cacheLookup(lastText, qLang))).catch(() => null)
    : Promise.resolve(null);
  const blocked = await safetyP;
  lap('pruefung');
  // Eigene Antwort vom Admin (FAQ): passt die Frage, kommt sofort diese Antwort – ohne KI, kostet nichts
  const faq = blocked ? null : await faqP;
  const instant = blocked || faq ? null : await instantP;
  const cacheHit = blocked || faq || instant ? null : await cacheP;
  const free = !!(faq || local || kbHit || cacheHit || instant); // kostet keine Credits und keine KI-Anfrage
  // Viele Konten aus demselben Netz (Limit-Diebstahl): großzügige Grenze pro Netz und Tag
  if (!blocked && !free && kind && !isUnlimited(req.user)) ipAnswerQuota(req.ip, 'answer', L.budget);
  // „Denken“: gründlicher nachdenken lassen – kostet den Zuschlag für lange Antworten (nicht bei ApeX und Bildern)
  const think = !!req.body?.think && (kind === 'text' || kind === 'web');
  const costs = await costSettings();
  const work = { think }; // was wirklich passiert ist → Kosten
  const minCost = imageTurn ? costs.answer + costs.image : costs.answer;
  let reserved = 0;
  let charged = false;
  // Eigene API-Keys: Antworten darüber kosten nichts. Ist das Tagesbudget leer, antwortet ApeX trotzdem –
  // dann aber NUR über die eigenen Schlüssel (kein Ersatz durch ApeX-Schlüssel).
  const keyCtx = currentKeyContext();
  try {
    if (!blocked && !free && kind) { reserved = await reserve(req.user, minCost, { images: imageTurn ? 1 : 0 }); charged = true; }
  } catch (err) {
    if (keyCtx?.keys?.length && err?.extra?.usage && !imageTurn) keyCtx.ownOnly = true;
    else { if (kind) undoIpAnswer(req.ip, 'answer'); throw err; }
  }
  // Kosten am Ende: lief alles über eigene Schlüssel (und kein Bild), ist die Antwort kostenlos
  const ownFree = () => !!keyCtx?.usedOwn && !keyCtx.usedPlatform && !images.length;
  const giveBack = async () => { if (!charged) return; charged = false; await refund(req.user, reserved); undoIpAnswer(req.ip, 'answer'); }; // nichts geantwortet → kostet nichts
  const budget = charged ? await budgetOf(req.user) : null;
  let cost = 0; // am Ende abgerechnete Credits
  const personal = await personalP;
  lap('gedaechtnis');
  // Agentenchats (Beta): nutzen das Gedächtnis auch, wenn es sonst aus ist
  if (row.mode === 'life' && !personal.memoryOn && !row.incognito) {
    personal.memories = (await all('SELECT id, text FROM memories WHERE user_id = ? ORDER BY id', req.user.id)).map((m) => ({ id: Number(m.id), text: m.text }));
  }
  if (row.incognito) { personal.memoryOn = false; personal.memories = []; } // Inkognito: nichts merken
  const custom = row.modality === 'image' ? null : instructionsPrompt(personal.instructions);

  // Verlauf speichern: deine Frage sofort, die Antwort am Ende
  const steps = [];
  const images = [];
  let thinking = '';
  const sources = new Map();
  const onSources = (list) => {
    let added = false;
    for (const src of list) {
      if (!src?.url || sources.has(src.url) || sources.size >= 12) continue;
      sources.set(src.url, src);
      added = true;
    }
    if (added) out(`${JSON.stringify({ sources: [...sources.values()] })}\n`);
  };
  let thinkStart = 0;
  let thinkMs = 0;
  let waitMs = 0;
  let reaction = null; // Emoji-Reaktion von ApeX auf deine Nachricht
  let fallback = null; // Notfall-Modell, falls das gewählte voll war
  let cached = false; // Antwort kam aus dem Antwort-Speicher
  let faqHit = false; // Antwort kam aus den eigenen Antworten des Admins
  let qaId = null; // Eintrag im Antwort-Speicher (für 👎 → löschen)
  const summarized = fitted.summarized || null;
  const save = (s, content, status = 'done', error = null, attachments = null) => (turnNo === null ? null : run(
    `INSERT INTO messages (chat_id, turn, side, content, status, error, meta, attachments, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(chat_id, turn, side) DO UPDATE SET content = excluded.content, status = excluded.status, error = excluded.error,
       meta = excluded.meta, attachments = COALESCE(excluded.attachments, messages.attachments)`,
    row.id, turnNo, s, content, status, error,
    s >= 0 && (steps.length || thinking || sources.size || images.length || reaction || fallback || summarized || auto || cached || faqHit || cost || qaId || ownFree())
      ? JSON.stringify({ steps, thinking: thinking.slice(0, 20_000), thinkMs, waitMs, sources: [...sources.values()], images, reaction, fallback, summarized, auto: faqHit ? undefined : auto, cached: cached || undefined, faq: faqHit || undefined, cost: cost || undefined, qa: qaId || undefined, ownKey: ownFree() || undefined }) : null,
    attachments, Date.now(),
  ).catch((e) => console.error('Verlauf speichern fehlgeschlagen:', e.message)));
  // Deine Frage so speichern, wie sie angezeigt wird (Text + Anhänge), nicht als Modell-Format
  const shown = typeof display?.text === 'string' ? display.text.slice(0, MAX_CHARS) : (typeof clean.at(-1).content === 'string' ? clean.at(-1).content : '');
  const files = Array.isArray(display?.attachments) ? display.attachments.slice(0, 8).map((a) => (a?.kind === 'image' && typeof a.url === 'string' && a.url.length <= MAX_IMAGE_CHARS && IMAGE_URL.test(a.url)
    ? { kind: 'image', name: String(a.name ?? 'Bild').slice(0, 120), url: a.url }
    : { kind: 'file', name: String(a?.name ?? 'Datei').slice(0, 120), text: String(a?.text ?? '').slice(0, MAX_CHARS * 3) })) : [];
  await save(-1, shown, 'done', null, files.length ? JSON.stringify(files) : null);
  await run('UPDATE chats SET updated_at = ? WHERE id = ?', Date.now(), row.id);

  res.set({
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  // Schreiben nur, solange die Verbindung offen ist (ApeX arbeitet notfalls ohne weiter)
  function out(line) { if (!res.destroyed && !res.writableEnded) res.write(line); }
  if (summarized) out(`${JSON.stringify({ summarized })}\n`);
  if (auto) out(`${JSON.stringify({ auto })}\n`);

  if (blocked) {
    // Freundlich ablehnen, ohne ein Modell zu fragen
    out(`${JSON.stringify({ t: blocked.message })}\n`);
    out(`${JSON.stringify({ done: true })}\n`);
    await save(side === 1 ? 1 : 0, blocked.message, 'done');
    return res.end();
  }

  if (faq) {
    faqHit = true;
    out(`${JSON.stringify({ faq: true })}\n`);
    for (let i = 0; i < faq.answer.length; i += 24) {
      out(`${JSON.stringify({ t: faq.answer.slice(i, i + 24) })}\n`);
      if (i % 240 === 0) await new Promise((ok) => setTimeout(ok, 8));
    }
    out(`${JSON.stringify({ done: true })}\n`);
    await save(side === 1 ? 1 : 0, faq.answer, 'done');
    return res.end();
  }

  // Ohne KI: Smalltalk, Grundwissen-FAQ oder gespeicherte Antwort – sofort, ohne Credits
  if (local || kbHit || cacheHit || instant) {
    let answer;
    if (local) { answer = local; cacheCount('smalltalk'); }
    else if (instant) {
      answer = instant.answer;
      cacheCount('tools');
      steps.push({ kind: { weather: 'search', currency: 'calc', units: 'calc', calc: 'calc', time: 'time', qr: 'other' }[instant.tool] ?? 'other', text: { weather: t('Wetter', 'Weather'), currency: t('Währungsrechner', 'Currency converter'), units: t('Einheiten umrechnen', 'Unit converter'), calc: t('Rechner', 'Calculator'), time: t('Datum und Uhrzeit', 'Date and time'), qr: t('QR-Code', 'QR code') }[instant.tool] ?? t('Werkzeug', 'Tool') });
      out(`${JSON.stringify({ step: steps.at(-1) })}\n`);
      if (instant.sources?.length) onSources(instant.sources);
      if (instant.image) { images.push(instant.image); out(`${JSON.stringify({ image: instant.image })}\n`); }
    }
    else if (kbHit) { answer = kbHit.answer; faqHit = true; cacheCount('knowledgeDirect'); out(`${JSON.stringify({ faq: true })}\n`); }
    else {
      answer = cacheHit.answer;
      cached = true;
      qaId = cacheHit.id;
      cacheCount('hits');
      cacheCount(cacheHit.how);
      out(`${JSON.stringify({ cached: true })}\n`);
      if (cacheHit.sources?.length) onSources(cacheHit.sources);
    }
    for (let i = 0; i < answer.length; i += 24) {
      out(`${JSON.stringify({ t: answer.slice(i, i + 24) })}\n`);
      if (i % 240 === 0) await new Promise((ok) => setTimeout(ok, 8));
    }
    out(`${JSON.stringify({ done: true })}\n`);
    await save(side === 1 ? 1 : 0, answer, 'done');
    return res.end();
  }
  if (cacheRule.ok) cacheCount('misses');
  // Grundwissen über ApeX als Kontext (nur wenn die Frage um ApeX geht)
  const kbContext = model === 'agent' && !hasImages ? knowledgeContext(lastText) : null;
  if (kbContext) cacheCount('knowledgeContext');
  // Antwort-Speicher: nur erste Frage, ohne Bilder, ohne eigene Anweisungen, nichts Zeitabhängiges, nicht im Battle
  const firstQuestion = clean.length === 1 && typeof clean[0].content === 'string' ? clean[0].content : null;
  const cacheKey = !direct && model !== 'agent' && row.mode !== 'battle' && ['auto', 'text', 'code'].includes(row.modality ?? 'auto') && firstQuestion
    && firstQuestion.length <= 400 && !custom && !fitted.summary && !(personal.memoryOn && personal.memories.length) && !TIME_WORDS.test(firstQuestion) && !row.incognito
    ? answerKey(model, row.modality ?? 'auto', firstQuestion) : null;
  const hit = cacheKey && !req.body?.fresh ? await cachedAnswer(cacheKey) : null;
  if (hit) {
    await giveBack(); // zählt nicht
    cached = true;
    out(`${JSON.stringify({ cached: true })}\n`);
    for (let i = 0; i < hit.length; i += 24) {
      out(`${JSON.stringify({ t: hit.slice(i, i + 24) })}\n`);
      if (i % 240 === 0) await new Promise((ok) => setTimeout(ok, 8)); // fühlt sich wie Tippen an, nur schneller
    }
    out(`${JSON.stringify({ done: true })}\n`);
    await save(side === 1 ? 1 : 0, hit, 'done');
    return res.end();
  }

  const controller = new AbortController();
  const runKey = `${row.id}:${turnNo}:${side === 1 ? 1 : 0}`;
  const inbox = []; // Nachträge des Nutzers, während ApeX arbeitet
  running.set(runKey, { controller, userId: req.user.id, inbox: model === 'agent' ? inbox : null });
  // Verbindung weg (App zu, Funkloch): die Antwort wird trotzdem fertig geschrieben und gespeichert –
  // die App holt sie dann nach (ApeX meldet sich zusätzlich per Push)
  let detached = false;
  res.on('close', () => {
    if (res.writableFinished) return;
    if (turnNo !== null && !controller.signal.aborted) detached = true;
    else controller.abort();
  });
  if (turnNo !== null) await save(side === 1 ? 1 : 0, '', 'streaming');

  let text = '';
  let lastPartial = Date.now();
  try {
    const onText = (t) => {
      if (thinkStart && !thinkMs) thinkMs = Date.now() - thinkStart;
      if (!waitMs) {
        waitMs = Math.max(1, Date.now() - sentAt);
        out(`${JSON.stringify({ wait: waitMs })}\n`);
      }
      text += t;
      out(`${JSON.stringify({ t })}\n`);
      // Ohne Verbindung: Zwischenstand speichern, damit die App ihn schon zeigen kann
      if (detached && Date.now() - lastPartial > 3000) { lastPartial = Date.now(); save(side === 1 ? 1 : 0, text, 'streaming').catch(() => {}); }
    };
    const onReasoning = (r) => {
      if (!thinkStart) thinkStart = Date.now();
      thinking += r;
      out(`${JSON.stringify({ r })}\n`);
    };
    const onReact = (emoji) => { reaction = emoji || null; out(`${JSON.stringify({ react: reaction ?? '' })}\n`); };
    lap('modell');
    if (model === 'agent') {
      if (quick) onReact(quick);
      else {
        await runAgent({
          messages: clean,
          signal: controller.signal,
          onText,
          onReasoning,
          onSources,
          onReact,
          onImage: (img) => { images.push(img); out(`${JSON.stringify({ image: img })}\n`); },
          // Agentenchats: Gedächtnis immer an (außer Inkognito), offener und persönlicher
          personal: { ...personal, summary: fitted.summary, ledger: true, knowledge: kbContext, ...(row.mode === 'life' && !row.incognito ? { life: true, memoryOn: true } : {}) },
          ledger: { read: () => ledgerText(req.user.id), add: (args) => ledgerAddText(req.user.id, args) },
          inbox,
          onRemember: (fact) => remember(req.user.id, fact, { force: row.mode === 'life' && !row.incognito }),
          onReminder: (args) => addReminder(req.user.id, args.text, args.when, args.in_minutes),
          onStep: (step) => { steps.push(step); out(`${JSON.stringify({ step })}\n`); },
          onFallback: ({ from, to, message }) => {
            logEvent('fallback', from?.id ?? model, message);
            fallback = { id: to.id, name: to.name, maker: to.maker, icon: to.icon, message: String(message || '').slice(0, 240) };
            out(`${JSON.stringify({ fallback })}\n`);
          },
          work,
          credits: budget ? { left: budget.left, imagesLeft: budget.imagesLeft, costs } : null,
          // für den Programmier-Agenten: Tageslimit pro Person, Name „username – Thema“, Testmodus
          user: { id: req.user.id, email: req.user.email, role: req.user.role, test_mode: req.user.test_mode },
          onBackground: (spec) => {
            const job = launchJob({
              userId: req.user.id,
              chatId: row.id,
              turn: turnNo,
              title: spec.title,
              run: spec.run,
              onDone: (done) => saveJobOnTurn(row.id, turnNo, done),
            });
            out(`${JSON.stringify({ job })}\n`);
          },
        });
      }
    } else {
      // Websuche: erst selbst suchen (Tavily → Exa → Groq → Wikipedia), dann antwortet ein starkes
      // Text-Modell mit den nummerierten Ergebnissen und zitiert sie als [1], [2] …
      let webResults = null;
      if (row.modality !== 'image' && (row.modality === 'web' || webAsk || auto?.kind === 'web' || model.endsWith('#search'))) {
        const query = await searchQuery(clean, typeof display?.text === 'string' ? display.text : plain(clean.at(-1)), controller.signal);
        out(`${JSON.stringify({ searching: query })}\n`);
        const found = await searchWeb(query, { signal: controller.signal, max: 6 }).catch(() => null);
        work.searches = (work.searches ?? 0) + 1;
        if (found?.results.length) {
          webResults = { query, results: found.results };
          onSources(found.results.map(({ url, title }) => ({ url, title })));
          // Such-Modell (#search) nicht nochmal suchen lassen – das normale Modell reicht jetzt
          if (model.endsWith('#search') && (await findModel(model.slice(0, -7)))) model = model.slice(0, -7);
        }
      }
      // Im Battle springt bei einem Ausfall still ein anderes Modell ein (Namen sind ja geheim)
      const tried = [model];
      for (let attempt = 0; ; attempt++) {
        try {
          if ((await findModel(model))?.paid) {
            if (!(isUnlimited(req.user) || paidAllowed(req.user.id, L.paidDaily))) throw premiumError(L.paidDaily);
            countPaid(req.user.id);
          }
          if (row.modality === 'image') {
            // Bild erstellen: Beschreibung = deine letzte Nachricht
            const last = clean.at(-1).content;
            const prompt = (typeof display?.text === 'string' && display.text.trim())
              || (Array.isArray(last) ? last.filter((x) => x.type === 'text').map((x) => x.text).join(' ') : last);
            // Hängt ein Bild an deiner Nachricht, wird es bearbeitet statt neu erfunden
            const source = Array.isArray(last) ? last.find((x) => x.type === 'image_url')?.image_url?.url : null;
            const img = source
              ? await editImage({ model, prompt, image: source, signal: controller.signal, onStep: (step) => { steps.push(step); out(`${JSON.stringify({ step })}\n`); } })
              : await generateImage({ model, prompt, signal: controller.signal });
            if (img) { images.push(img); out(`${JSON.stringify({ image: img })}\n`); }
            break;
          }
          work.calls = (work.calls ?? 0) + 1;
          await streamChat({
            model,
            messages: withSystem([
              basePrompt({ battle: row.mode === 'battle', model: row.mode === 'battle' ? null : await findModel(model), memories: personal.memoryOn ? personal.memories : [] }),
              row.modality === 'code' ? CODE_PROMPT : null, custom, summaryPrompt(fitted.summary),
              webResults ? resultsPrompt(webResults.results, { query: webResults.query }) : null,
            ], clean),
            signal: controller.signal,
            think,
            onText,
            onReasoning,
            onSources,
          });
          break;
        } catch (err) {
          // Selbstheilung: Modell bleibt mitten in der Antwort hängen → das Geschriebene behalten statt Fehler
          if (!controller.signal.aborted && text && err.status === 504) {
            const note = t('\n\n*(Das Modell ist hier stehen geblieben – tippe auf ↻ für eine neue Antwort.)*', '\n\n*(The model stopped here – tap ↻ for a new answer.)*');
            onText(note);
            logEvent('fallback', model, 'hängen geblieben – Teilantwort behalten');
            break;
          }
          if (controller.signal.aborted || text || images.length || attempt >= 3 || err.premium) throw err;
          const battle = row.mode === 'battle';
          // In „Direkt“ und „Nebeneinander“ nur, wenn das Modell voll/nicht erreichbar ist – nicht bei anderen Fehlern
          if (!battle && !NOTFALL_STATUS.has(err.status) && !isBusy(model)) throw err;
          const fresh = await get('SELECT model_a, model_b FROM chats WHERE id = ?', row.id);
          const other = side === 1 ? fresh.model_a : fresh.model_b;
          const premiumIds = (isUnlimited(req.user) || paidAllowed(req.user.id, L.paidDaily)) ? [] : (await listModels()).filter((m) => m.paid).map((m) => m.id);
          const needCap = row.modality === 'image' ? 'image' : hasImages ? 'vision' : (MODALITY_CAP[row.modality] ?? 'text');
          const next = battle ? await pickAvailable(needCap, [...tried, other, ...premiumIds]) : await pickEmergency(needCap, [...tried, ...premiumIds]);
          if (!next) throw err;
          console.log(`${battle ? 'Battle-Ersatz' : 'Notfall-Modell'}: ${model} → ${next.id} (${err.message})`);
          logEvent('fallback', model, err.message);
          model = next.id;
          tried.push(model);
          thinking = '';
          if (battle) await run(`UPDATE chats SET ${side === 1 ? 'model_b' : 'model_a'} = ? WHERE id = ?`, model, row.id);
          else {
            // Dein gewähltes Modell bleibt im Chat – diese eine Antwort kommt vom Notfall-Modell
            fallback = { id: next.id, name: next.name, maker: next.maker, icon: next.icon };
            out(`${JSON.stringify({ fallback })}\n`);
          }
        }
      }
      // Websuche: zusätzlich Links aus der Antwort als Quellen sammeln
      if (!webResults && (row.modality === 'web' || /#search$/.test(model))) onSources(sourcesFromText(text));
    }
    // Emoji-Reaktion nur, wenn sie die ganze Antwort ist – mit Text keine Reaktion
    if (reaction && text.trim()) { reaction = null; out(`${JSON.stringify({ react: '' })}\n`); }
    const got = text || images.length || reaction;
    if (!got) await giveBack();
    else if (charged) {
      // Abrechnen nach dem, was wirklich gemacht wurde (Suchen, Bilder, Webseiten, Schritte …)
      cost = await settle(req.user, reserved, ownFree() ? 0 : workCost({ ...work, answered: !!text.trim(), chars: text.length, reasoning: thinking.length > 4000, images: images.length }, costs));
      if (images.length) await countImages(req.user, images.length);
      const now = await budgetOf(req.user);
      out(`${JSON.stringify({ usage: { cost, left: now.left, limit: now.limit, ownKey: ownFree() || undefined } })}\n`);
    } else if (ownFree()) out(`${JSON.stringify({ usage: { cost: 0, ownKey: true } })}\n`);
    // Antwort-Speicher: allgemeine Wissensfrage gut beantwortet → für das nächste Mal merken
    if (cacheRule.ok && !direct && model === 'agent' && text && !row.incognito && !controller.signal.aborted && !String(personal.instructions ?? '').trim()
      && cacheStorable(text, { fallback, images: images.length, reaction, work, knowledge: !!kbContext }) && !mentionsMemory(text, personal, lastText)) {
      qaId = await cacheStore(lastText, qLang, text, { ttl: cacheRule.ttl, web: !!(work.searches || work.reads || work.deep || sources.size), sources: [...sources.values()] }).catch((e) => { console.error('Antwort-Speicher:', e.message); return null; });
    } else if (cacheRule.ok) cacheCount('skipped');
    out(`${JSON.stringify({ done: true })}\n`);
    if (cacheKey && text && !fallback && !/stehen geblieben|stopped here/.test(text.slice(-160))) storeAnswer(cacheKey, model, text);
    await save(side === 1 ? 1 : 0, text, got ? 'done' : 'error', got ? null : t('Das Modell hat keine Antwort geliefert.', 'The model returned no answer.'));
  } catch (err) {
    if (!text && !images.length && !reaction) await giveBack(); // keine Antwort → kostet nichts
    else if (charged) {
      // abgebrochen oder Fehler mitten drin: nur das Geleistete zählt
      cost = await settle(req.user, reserved, ownFree() ? 0 : workCost({ ...work, answered: !!text.trim(), chars: text.length, images: images.length }, costs)).catch(() => reserved);
      if (images.length) await countImages(req.user, images.length);
    }
    if (controller.signal.aborted) {
      await save(side === 1 ? 1 : 0, text, text || images.length ? 'done' : 'stopped');
    } else {
      console.error(`Stream-Fehler (${model}):`, err.message);
      logEvent('error', model, err.message);
      const rawMsg = err.message || '';
      const message = /operation was aborted|aborted due to timeout/i.test(rawMsg)
        ? t('Gerade antwortet kein Modell. Versuch es gleich noch einmal.', 'No model can answer right now. Please try again in a moment.')
        : (rawMsg || t('Das Modell konnte nicht antworten.', 'The model could not answer.'));
      out(`${JSON.stringify({ error: message })}\n`);
      await save(side === 1 ? 1 : 0, text, 'error', message);
    }
  } finally {
    running.delete(runKey);
  }
  if (detached && !controller.signal.aborted) {
    const chatTitle = (await get('SELECT title FROM chats WHERE id = ?', row.id))?.title || 'ApeX';
    notifyUser(req.user.id, {
      title: text || reaction ? t('ApeX ist fertig ✓', 'ApeX is done ✓') : t('ApeX hatte ein Problem', 'ApeX ran into a problem'),
      body: `${chatTitle}: ${text.replace(/```[\s\S]*?(```|$)/g, '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || reaction || ''}`,
      tag: `agent-${row.id}`,
      url: `/#c/${row.id}`,
    }).catch(() => {});
  }
  if (!res.writableEnded) res.end();
}));

// Nachricht in die laufende Arbeit von ApeX einbringen (statt zu warten)
chat.post('/inject', wrap(async (req, res) => {
  const { chatId, turn } = req.body ?? {};
  const text = String(req.body?.text ?? '').trim().slice(0, 4000);
  if (!text || !Number.isInteger(turn)) throw new HttpError(400, t('Keine Nachricht.', 'No message.'));
  let n = 0;
  for (const side of [0, 1]) {
    const job = running.get(`${chatId}:${turn}:${side}`);
    if (job && job.userId === req.user.id && job.inbox && !job.controller.signal.aborted) { job.inbox.push(text); n++; }
  }
  if (n) {
    // Im Verlauf an deine Frage anhängen, damit es später nachvollziehbar ist
    await run("UPDATE messages SET content = content || ? WHERE chat_id = ? AND turn = ? AND side = -1", `\n\n➕ ${text}`, String(chatId), turn).catch(() => {});
  }
  res.json({ ok: true, injected: n });
}));

// Laufende Antworten (für „Stopp“ – auch wenn die Verbindung schon weg ist)
chat.post('/stop', wrap(async (req, res) => {
  const { chatId, turn, side } = req.body ?? {};
  const job = running.get(`${chatId}:${turn}:${side === 1 ? 1 : 0}`);
  if (job && job.userId === req.user.id) job.controller.abort();
  res.json({ ok: true, stopped: !!job });
}));

// „Gedacht“: kurze Zusammenfassung der Gedanken in der Sprache des Nutzers (erst beim Antippen, dann gespeichert)
chat.post('/think-summary', wrap(async (req, res) => {
  const { chatId, turn, side } = req.body ?? {};
  const row = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', String(chatId ?? ''), req.user.id);
  if (!row || !Number.isInteger(turn)) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  const msg = await get('SELECT meta FROM messages WHERE chat_id = ? AND turn = ? AND side = ?', row.id, turn, side === 1 ? 1 : 0);
  let meta = {};
  try { meta = JSON.parse(msg?.meta || '{}'); } catch { /* egal */ }
  if (meta.thinkSummary) return res.json({ summary: meta.thinkSummary });
  const thoughts = String(meta.thinking ?? '').trim();
  if (!thoughts) return res.json({ summary: null });
  let summary = '';
  if (demoMode) summary = t('- Hat die Frage eingeordnet\n- Den Aufbau der Antwort geplant', '- Understood the question\n- Planned the structure of the answer');
  else {
    helperQuota(req, 'summary');
    const model = await helperModel();
    if (!model) throw new HttpError(503, t('Gerade ist kein Modell frei.', 'No model is free right now.'));
    const out = await complete({ model: model.id, maxTokens: 300, reasoningEffort: 'low', messages: [{ role: 'user', content:
      `Summarize these internal reasoning notes of an AI in ${t('German (use informal "du" if addressing the user)', 'English')} as 1–3 very short bullet points (max 12 words each): what it considered and decided. No preamble.\n\n${thoughts.slice(0, 8000)}` }] });
    summary = String(out.content ?? '').trim().slice(0, 600);
  }
  if (summary) {
    meta.thinkSummary = summary;
    await run('UPDATE messages SET meta = ? WHERE chat_id = ? AND turn = ? AND side = ?', JSON.stringify(meta), row.id, turn, side === 1 ? 1 : 0);
  }
  res.json({ summary: summary || null });
}));

// ── Verlauf ───────────────────────────────────────────────────────
chat.get('/list', wrap(async (req, res) => {
  const rows = await all(
    `SELECT id, title, mode, pinned, folder, COALESCE(archived, 0) AS archived, COALESCE(updated_at, created_at) AS updated FROM chats
     WHERE user_id = ? AND incognito IS NULL AND EXISTS (SELECT 1 FROM messages WHERE messages.chat_id = chats.id)
     ORDER BY updated DESC LIMIT 300`,
    req.user.id,
  );
  res.json({ maxChats: isAdmin(req.user) ? 0 : (await limitSettings()).maxChats, chats: rows.map((r) => ({ id: r.id, title: r.title || t('Chat', 'Chat'), mode: r.mode, updated: r.updated, pinned: !!r.pinned, folder: r.folder || null, archived: !!Number(r.archived) })) });
}));

chat.get('/jobs', wrap(async (req, res) => {
  const chatId = String(req.query.chatId || '');
  if (chatId) {
    const row = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', chatId, req.user.id);
    if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  }
  res.json({ jobs: jobsFor(req.user.id, chatId) });
}));

async function saveJobOnTurn(chatId, turn, job) {
  if (turn === null || turn === undefined) return;
  const row = await get('SELECT meta FROM messages WHERE chat_id = ? AND turn = ? AND side = 0', chatId, turn);
  let meta = {};
  try { meta = JSON.parse(row?.meta || '{}'); } catch { meta = {}; }
  meta.job = {
    id: job.id, status: job.status, title: job.title, engine: job.engine, url: job.url, note: job.note,
    detail: job.detail, startedAt: job.startedAt, text: job.text, error: job.error,
  };
  await run('UPDATE messages SET meta = ? WHERE chat_id = ? AND turn = ? AND side = 0', JSON.stringify(meta), chatId, turn, 0);
}

// Anheften und Ordner
chat.post('/organize', wrap(async (req, res) => {
  const { chatId, pinned, folder } = req.body ?? {};
  const row = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', String(chatId ?? ''), req.user.id);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  if (pinned !== undefined) {
    if (pinned) {
      const n = await get('SELECT COUNT(*) AS n FROM chats WHERE user_id = ? AND pinned = 1', req.user.id);
      if (Number(n?.n ?? 0) >= 20) throw new HttpError(400, t('Höchstens 20 angeheftete Chats.', 'At most 20 pinned chats.'));
    }
    await run('UPDATE chats SET pinned = ? WHERE id = ?', pinned ? 1 : null, row.id);
  }
  if (folder !== undefined) {
    const name = folder === null ? null : String(folder).replace(/\s+/g, ' ').trim().slice(0, 40) || null;
    if (name) {
      const known = await all('SELECT DISTINCT folder FROM chats WHERE user_id = ? AND folder IS NOT NULL', req.user.id);
      if (!known.some((f) => f.folder === name) && known.length >= 30) throw new HttpError(400, t('Höchstens 30 Ordner.', 'At most 30 folders.'));
    }
    await run('UPDATE chats SET folder = ? WHERE id = ?', name, row.id);
  }
  res.json({ ok: true });
}));

// ── Bestenliste (Elo aus den Battle-Stimmen) ──────────────────────
// Kategorien: all, text (Auto/Text), code, web
const BOARD_CATS = {
  all: '',
  text: "AND (modality IS NULL OR modality IN ('auto', 'text'))",
  code: "AND modality = 'code'",
  web: "AND modality = 'web'",
  image: "AND modality = 'image'",
};
const boards = new Map();
export const clearBoards = () => boards.clear();
registerCache('boards', clearBoards);
chat.get('/leaderboard', wrap(async (req, res) => {
  if (!modulesEnabled(req.user)) throw new HttpError(404, t('Nicht gefunden.', 'Not found.')); // keine Modell-Bestenliste mehr (nur ApeX)
  const cat = BOARD_CATS[req.query.cat] !== undefined ? req.query.cat : 'all';
  const cached = boards.get(cat);
  if (cached && Date.now() - cached.at < 60_000) return res.json(cached.data);
  const since = Number(await getSetting('board_reset_at', 0)) || 0;
  const rows = await all(`SELECT model_a, model_b, winner FROM chats
    WHERE mode = 'battle' AND winner IS NOT NULL AND model_b IS NOT NULL AND COALESCE(voted_at, 0) >= ? ${BOARD_CATS[cat]} ORDER BY voted_at`, since);
  const stats = new Map();
  const entry = (id) => {
    const key = modelKey(id);
    if (!stats.has(key)) stats.set(key, { id, rating: 1000, votes: 0, wins: 0, losses: 0, ties: 0 });
    return stats.get(key);
  };
  for (const r of rows) {
    const a = entry(r.model_a);
    const b = entry(r.model_b);
    const expectedA = 1 / (1 + 10 ** ((b.rating - a.rating) / 400));
    const scoreA = r.winner === 'a' ? 1 : r.winner === 'b' ? 0 : 0.5; // Unentschieden & „beide schlecht“ = halbe Punkte
    a.rating += 32 * (scoreA - expectedA);
    b.rating -= 32 * (scoreA - expectedA);
    a.votes++; b.votes++;
    if (r.winner === 'a') { a.wins++; b.losses++; } else if (r.winner === 'b') { b.wins++; a.losses++; } else { a.ties++; b.ties++; }
  }
  const models = await Promise.all([...stats.values()].map(async (m) => ({
    ...(await describeModel(m.id)),
    rating: Math.round(m.rating),
    votes: m.votes,
    wins: m.wins,
    losses: m.losses,
    ties: m.ties,
    winRate: m.votes ? Math.round(((m.wins + m.ties / 2) / m.votes) * 100) : 0,
  })));
  models.sort((x, y) => y.rating - x.rating || y.votes - x.votes);
  const data = { cat, models, totalVotes: rows.length };
  boards.set(cat, { at: Date.now(), data });
  res.json(data);
}));

// ── Extras nach einer Antwort: Titel (beim ersten Mal) und 3 Folgefragen ──
const extrasDone = new Map(); // 'chat:turn' → Ergebnis (pro Antwort nur EINE Modell-Anfrage, auch wenn jemand dauernd fragt)
registerCache('extras', () => extrasDone.clear());
setInterval(() => { const now = Date.now(); for (const [k, v] of extrasDone) if (now - v.at > 30 * 60 * 1000) extrasDone.delete(k); }, 10 * 60 * 1000).unref();
chat.post('/extras', wrap(async (req, res) => {
  const { chatId, turn } = req.body ?? {};
  const row = await get('SELECT id, mode, modality, title, renamed, incognito FROM chats WHERE id = ? AND user_id = ?', String(chatId ?? ''), req.user.id);
  if (!row || !Number.isInteger(turn)) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  const memoKey = `${row.id}:${turn}`;
  const memo = extrasDone.get(memoKey);
  if (memo) return res.json(memo.data);
  if (!demoMode) helperQuota(req, 'extras');
  const realJson = res.json.bind(res);
  res.json = (data) => { if (res.statusCode < 400) extrasDone.set(memoKey, { at: Date.now(), data }); return realJson(data); };
  const msgs = await all('SELECT side, content FROM messages WHERE chat_id = ? AND turn = ? ORDER BY side', row.id, turn);
  const question = msgs.find((m) => m.side === -1)?.content ?? '';
  const answer = msgs.find((m) => m.side === 0)?.content ?? '';
  if (!question) return res.json({ suggestions: [] });
  // Titel: beim ersten Mal immer; später nur, wenn das Thema deutlich wechselt (gleiche Anfrage, keine Extrakosten)
  const wantTitle = !row.renamed && !row.incognito;
  const firstTurn = turn === 0;
  const imageMode = row.modality === 'image';

  if (demoMode) {
    const demo = demoSuggestions(imageMode);
    const s = t(demo.de, demo.en);
    const title = wantTitle && firstTurn ? question.split(/\s+/).slice(0, 4).join(' ').slice(0, 60) : undefined;
    if (title) await run('UPDATE chats SET title = ? WHERE id = ? AND renamed IS NULL', title, row.id);
    return res.json({ title, suggestions: s });
  }
  const model = await helperModel();
  if (!model) return res.json({ suggestions: [] });

  const prompt = extrasPrompt({ imageMode, wantTitle, firstTurn, currentTitle: row.title, question, answer });
  try {
    const msg = await complete({ model: model.id, messages: [{ role: 'user', content: prompt }] });
    const raw = String(msg.content ?? '').replace(/^[\s\S]*?(\{[\s\S]*\})[\s\S]*$/, '$1');
    const data = JSON.parse(raw);
    const suggestions = cleanSuggestions(data.suggestions);
    let title;
    if (wantTitle && typeof data.title === 'string') {
      title = data.title.replace(/["„“”]/g, '').replace(/[.\s]+$/, '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (title && title.toLowerCase() === String(row.title ?? '').toLowerCase()) title = undefined;
      if (title) await run('UPDATE chats SET title = ? WHERE id = ? AND renamed IS NULL', title, row.id);
    }
    res.json({ title: title || undefined, suggestions });
  } catch (err) {
    console.error('Extras fehlgeschlagen:', err.message);
    res.json({ suggestions: [] });
  }
}));

// ── Teilen ────────────────────────────────────────────────────────
chat.post('/share', wrap(async (req, res) => {
  const row = await get('SELECT id, share_id FROM chats WHERE id = ? AND user_id = ?', String(req.body?.chatId ?? ''), req.user.id);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  let shareId = row.share_id;
  if (!shareId) {
    shareId = randomBytes(9).toString('base64url');
    await run('UPDATE chats SET share_id = ? WHERE id = ?', shareId, row.id);
  }
  res.json({ shareId, url: `/s/${shareId}` });
}));

chat.post('/unshare', wrap(async (req, res) => {
  const row = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', String(req.body?.chatId ?? ''), req.user.id);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  await run('UPDATE chats SET share_id = NULL WHERE id = ?', row.id);
  res.json({ ok: true });
}));

// ── Meine Statistik ───────────────────────────────────────────────
// ── Mitteilungen vom Admin: ungelesene anzeigen ──────────────────
chat.get('/announcements', wrap(async (req, res) => {
  const rows = await all(`SELECT a.id, a.title, a.body, a.target, a.created_at FROM announcements a
    WHERE a.created_at > ? AND NOT EXISTS (SELECT 1 FROM announcement_reads r WHERE r.ann_id = a.id AND r.user_id = ?)
    ORDER BY a.id LIMIT 20`, Math.max(Number(req.user.created_at) - 7 * 24 * 3600 * 1000, Date.now() - 60 * 24 * 3600 * 1000), req.user.id);
  const mine = rows.filter((a) => a.target === 'all' || JSON.parse(a.target).includes(Number(req.user.id)));
  res.json({ announcements: mine.slice(0, 5).map((a) => ({ id: Number(a.id), title: a.title, body: a.body, created: Number(a.created_at) })) });
}));
chat.post('/announcements/read', wrap(async (req, res) => {
  const id = Number(req.body?.id);
  if (Number.isInteger(id)) await run('INSERT OR IGNORE INTO announcement_reads (user_id, ann_id, read_at) VALUES (?, ?, ?)', req.user.id, id, Date.now());
  res.json({ ok: true });
}));

// ── Text → Sprache: natürliche Stimme als Audiodatei (Pollinations, kostenlos) ──
// Zuverlässiger als die Vorlese-Stimme des iPhones. Ohne Schlüssel nacheinander abarbeiten (Limit des Dienstes).
const TTS_VOICES = ['nova', 'shimmer', 'alloy', 'echo', 'fable', 'onyx'];
let ttsQueue = Promise.resolve();
const ttsCache = new Map();
registerCache('tts', () => ttsCache.clear());
chat.post('/tts', wrap(async (req, res) => {
  const text = String(req.body?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  const voice = TTS_VOICES.includes(req.body?.voice) ? req.body.voice : 'nova';
  if (!text) throw new HttpError(400, t('Kein Text.', 'No text.'));
  const L = await limitSettings();
  limit(req.user, L.burst * 4);
  helperQuota(req, 'tts');
  const key = `${voice}:${text}`;
  let buf = ttsCache.get(key);
  const pollinations = await getActiveProviderKey('pollinations');
  const apiKey = pollinations?.key || '';
  // Pollinations verlangt für Sprache inzwischen einen (kostenlosen) Schlüssel
  if (!buf && !apiKey) throw new HttpError(501, t('Für die Online-Stimme fehlt der Pollinations-Schlüssel (POLLINATIONS_API_KEY).', 'The online voice needs a Pollinations key (POLLINATIONS_API_KEY).'));
  if (!buf) {
    const fetchIt = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const r = await fetch(`https://gen.pollinations.ai/audio/${encodeURIComponent(text)}?voice=${voice}`, {
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
          signal: AbortSignal.timeout(30_000),
        });
        if (r.ok && /audio/.test(r.headers.get('content-type') ?? '')) return Buffer.from(await r.arrayBuffer());
        if (r.status === 401 || r.status === 402 || r.status === 403) {
          if (r.status === 401 || r.status === 429) noteProviderKeyFailure(pollinations?.id, r.status);
          throw Object.assign(new Error(t('Der Pollinations-Schlüssel wird nicht akzeptiert oder das Guthaben ist aufgebraucht.', 'The Pollinations key was rejected or its credit is used up.')), { status: 501 });
        }
        if (r.status !== 429) throw new Error(`Sprachausgabe fehlgeschlagen (${r.status}).`);
        await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1)));
      }
      throw new Error(t('Die Online-Stimme ist gerade ausgelastet.', 'The online voice is busy right now.'));
    };
    const job = ttsQueue.then(fetchIt, fetchIt);
    ttsQueue = job.catch(() => {});
    try { buf = await job; } catch (err) { throw new HttpError(err.status ?? 503, err.message); }
    ttsCache.set(key, buf);
    if (ttsCache.size > 20) ttsCache.delete(ttsCache.keys().next().value);
  }
  res.set('Cache-Control', 'private, max-age=3600').type('audio/mpeg').send(buf);
}));

// ── Sprache → Text (Sprach-Modus, Übersetzer, Mikrofon) ──────────
chat.post('/transcribe', express.raw({ type: ['audio/*', 'video/webm', 'video/mp4', 'application/octet-stream'], limit: '15mb' }), wrap(async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 500) return res.json({ text: '' }); // zu kurz/leer
  const L = await limitSettings();
  limit(req.user, L.burst * 2);
  helperQuota(req, 'transcribe');
  const lang = String(req.query.lang ?? '').slice(0, 5);
  try {
    const text = await transcribe(buf, String(req.headers['content-type'] ?? ''), lang);
    if (text === null) return res.status(501).json({ error: t('Spracherkennung ist gerade nicht verfügbar.', 'Speech recognition is not available right now.') });
    // Whisper erfindet bei Stille gern Floskeln – die filtern wir raus
    const junk = /^(untertitel(ung)? (im auftrag|von|der)|vielen dank( fürs zuschauen)?\.?|thank you\.?|thanks for watching!?|\.+|♪+)$/i;
    res.json({ text: junk.test(text) ? '' : text.slice(0, 4000) });
  } catch (err) {
    throw new HttpError(502, err.message);
  }
}));

// ── Prompt-Verbesserer (✨): macht aus einer kurzen Frage eine klare, gute Anfrage ──
chat.post('/improve', wrap(async (req, res) => {
  const text = String(req.body?.text ?? '').trim().slice(0, 4000);
  const mode = String(req.body?.mode ?? '');
  const modality = String(req.body?.modality ?? '');
  if (text.length < 2) throw new HttpError(400, t('Schreib zuerst etwas.', 'Write something first.'));
  const L = await limitSettings();
  limit(req.user, L.burst);
  helperQuota(req, 'improve');
  if (demoMode) return res.json({ text: `${text}\n\nBitte antworte klar gegliedert, mit einem kurzen Beispiel und einer Zusammenfassung am Ende.` });
  const all = (await listModels()).filter((m) => m.caps.includes('text') && !m.paid && !m.busy);
  const model = rankModels('translate', all)[0] ?? (await helperModel());
  if (!model) throw new HttpError(503, t('Gerade ist kein Modell frei.', 'No model is free right now.'));
  const goal = modality === 'image' ? 'eine detaillierte Bildbeschreibung (Motiv, Stil, Licht, Farben, Perspektive)'
    : modality === 'code' || /webseite|website|app|spiel|game|html|code/i.test(text) ? 'eine klare Programmier-/Webseiten-Anfrage (Ziel, Funktionen, Aussehen, Handy-tauglich)'
      : 'eine klare, präzise Frage an eine KI (Ziel, wichtige Details, gewünschte Form der Antwort)';
  try {
    const msg = await complete({
      model: model.id,
      maxTokens: 1500,
      messages: [
        { role: 'system', content: `Du verbesserst Eingaben für KI-Modelle. Mach aus der Nachricht des Nutzers ${goal}. Behalte die Absicht, die Sprache und die Du-Form des Nutzers bei, erfinde keine neuen Wünsche dazu, höchstens 120 Wörter.${mode === 'agent' ? ' Es geht an einen Agenten mit Websuche und Werkzeugen.' : ''} Antworte NUR mit der verbesserten Nachricht, ohne Anführungszeichen oder Erklärung.` },
        { role: 'user', content: text },
      ],
    });
    const out = String(msg.content ?? '').replace(/^["„“«\s]+|["„“»\s]+$/g, '').trim();
    if (!out) throw new Error(t('Keine Verbesserung erhalten.', 'No improvement received.'));
    res.json({ text: out.slice(0, 4000) });
  } catch (err) {
    throw err instanceof HttpError ? err : new HttpError(502, err.message);
  }
}));

// ── Live-Übersetzer ──────────────────────────────────────────────
chat.post('/translate', wrap(async (req, res) => {
  const text = String(req.body?.text ?? '').trim().slice(0, 2000);
  const from = String(req.body?.from ?? '').slice(0, 40);
  const to = String(req.body?.to ?? '').slice(0, 40);
  if (!text || !to) throw new HttpError(400, t('Nichts zu übersetzen.', 'Nothing to translate.'));
  const L = await limitSettings();
  limit(req.user, L.burst);
  const unsafe = await checkText(text, 'prompt');
  if (unsafe) throw new HttpError(400, unsafe.message.replace(/\*\*/g, ''));
  if (!isUnlimited(req.user)) ipAnswerQuota(req.ip, 'answer', L.budget);
  const charged = await reserve(req.user, (await costSettings()).answer); // eine einfache Antwort
  try {
    if (demoMode) return res.json({ text: `[${to}] ${text}` });
    const all = (await listModels()).filter((m) => m.caps.includes('text') && !m.paid && !m.busy);
    const model = rankModels('translate', all)[0] ?? (await helperModel());
    if (!model) throw new HttpError(503, t('Gerade ist kein Modell frei.', 'No model is free right now.'));
    const msg = await complete({
      model: model.id,
      messages: [
        { role: 'system', content: `Du bist ein Dolmetscher. Übersetze die Nachricht von ${from || 'der erkannten Sprache'} nach ${to}. Natürlich und so, wie man es gesprochen sagen würde. Antworte NUR mit der Übersetzung – keine Erklärungen, keine Anführungszeichen.` },
        { role: 'user', content: text },
      ],
    });
    const out = String(msg.content ?? '').replace(/^["„“«»\s]+|["„“«»\s]+$/g, '').trim();
    if (!out) throw new Error(t('Keine Übersetzung erhalten.', 'No translation received.'));
    res.json({ text: out.slice(0, 4000) });
  } catch (err) {
    await refund(req.user, charged);
    throw err instanceof HttpError ? err : new HttpError(502, err.message);
  }
}));

// Alle eigenen Daten als Datei (Recht auf Auskunft/Datenübertragbarkeit, Art. 15 und 20 DSGVO)
chat.get('/export', wrap(async (req, res) => {
  const uid = req.user.id;
  const user = await get('SELECT email, created_at, instructions, memory_off, daily_limit FROM users WHERE id = ?', uid);
  const chats = await all('SELECT * FROM chats WHERE user_id = ? AND incognito IS NULL ORDER BY created_at', uid);
  const out = [];
  for (const row of chats) {
    const data = await loadChatData(row);
    out.push({ id: row.id, title: data.title, mode: data.mode, modality: data.modality, created: new Date(Number(row.created_at)).toISOString(), models: data.labels ?? null, winner: data.winner ?? null, shared: data.shared, turns: data.turns });
  }
  const [memories, reminders, usage, konto] = await Promise.all([
    all('SELECT text, created_at FROM memories WHERE user_id = ? ORDER BY id', uid).catch(() => []),
    all('SELECT text, due_at, sent_at FROM reminders WHERE user_id = ? ORDER BY due_at', uid).catch(() => []),
    usageHistory(uid).catch(() => []),
    ledgerOf(uid).catch(() => null),
  ]);
  const file = {
    exportedAt: new Date().toISOString(),
    service: 'ApeX',
    account: { email: user.email, created: new Date(Number(user.created_at)).toISOString() },
    settings: { instructions: user.instructions ?? '', memory: !user.memory_off, ownDailyLimit: user.daily_limit ?? null },
    memories: memories.map((m) => ({ text: m.text, created: new Date(Number(m.created_at)).toISOString() })),
    reminders: reminders.map((r) => ({ text: r.text, due: new Date(Number(r.due_at)).toISOString(), sent: r.sent_at ? new Date(Number(r.sent_at)).toISOString() : null })),
    usagePerDay: usage,
    kontostand: konto?.count ? { balanceEuro: konto.balance / 100, entries: [...konto.entries].reverse().map((e) => ({ day: e.day, amountEuro: e.amount / 100, note: e.note, kind: e.kind })) } : null,
    chats: out,
  };
  res.set('Content-Disposition', `attachment; filename="apex-daten-${new Date().toISOString().slice(0, 10)}.json"`);
  res.type('application/json').send(JSON.stringify(file, null, 2));
}));

// Eigener Verbrauch heute (0–100 %)
async function usageWithCosts(user) {
  return usageOf(user);
}
chat.get('/usage', wrap(async (req, res) => res.json(await usageWithCosts(req.user))));

chat.get('/stats', wrap(async (req, res) => {
  const uid = req.user.id;
  const one = async (sql, ...args) => Number(Object.values((await get(sql, ...args)) ?? { n: 0 })[0] ?? 0);
  const chats = await one('SELECT COUNT(*) AS n FROM chats WHERE user_id = ? AND EXISTS (SELECT 1 FROM messages WHERE messages.chat_id = chats.id)', uid);
  const questions = await one('SELECT COUNT(*) AS n FROM messages m JOIN chats c ON c.id = m.chat_id WHERE c.user_id = ? AND m.side = -1', uid);
  const votes = await one("SELECT COUNT(*) AS n FROM chats WHERE user_id = ? AND mode = 'battle' AND winner IS NOT NULL", uid);
  const likes = await one('SELECT COUNT(*) AS n FROM messages m JOIN chats c ON c.id = m.chat_id WHERE c.user_id = ? AND m.feedback = 1', uid);
  const byMode = await all('SELECT mode, COUNT(*) AS n FROM chats WHERE user_id = ? GROUP BY mode', uid);

  // Lieblinge: welche Modelle haben bei deinen Battles gewonnen?
  const battles = await all("SELECT model_a, model_b, winner FROM chats WHERE user_id = ? AND mode = 'battle' AND winner IN ('a', 'b')", uid);
  const wins = new Map();
  for (const b of battles) {
    const id = modelKey(b.winner === 'a' ? b.model_a : b.model_b);
    wins.set(id, (wins.get(id) ?? 0) + 1);
  }
  // Meistgenutzt: Direkt und Side by Side
  const used = new Map();
  for (const r of await all("SELECT model_a, model_b FROM chats WHERE user_id = ? AND mode IN ('direct', 'sxs')", uid)) {
    for (const id of [r.model_a, r.model_b].filter(Boolean)) used.set(modelKey(id), (used.get(modelKey(id)) ?? 0) + 1);
  }
  const top = async (map) => Promise.all([...map.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5)
    .map(async ([id, n]) => ({ ...(await describeModel(id)), n })));

  res.json({
    chats, questions, votes, likes,
    modes: Object.fromEntries(byMode.map((r) => [r.mode, Number(r.n)])),
    // Modellnamen bleiben intern: normale Nutzer sehen nur ApeX
    favorites: modulesEnabled(req.user) ? await top(wins) : [],
    mostUsed: modulesEnabled(req.user) ? await top(used) : [],
    since: req.user.created_at,
    usage: await usageWithCosts(req.user),
  });
}));

// ── Verlauf bearbeiten ────────────────────────────────────────────
// Ab einer Frage alles löschen (zum Bearbeiten einer Nachricht)
chat.post('/truncate', wrap(async (req, res) => {
  const { chatId, fromTurn } = req.body ?? {};
  const row = await get('SELECT id, mode, winner FROM chats WHERE id = ? AND user_id = ?', String(chatId ?? ''), req.user.id);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  if (!Number.isInteger(fromTurn) || fromTurn < 0) throw new HttpError(400, t('Ungültige Nachricht.', 'Invalid message.'));
  if (row.mode === 'battle' && row.winner) throw new HttpError(400, t('Nach der Abstimmung kann das Battle nicht mehr geändert werden.', 'The battle cannot be changed after voting.'));
  await run('DELETE FROM messages WHERE chat_id = ? AND turn >= ?', row.id, fromTurn);
  res.json({ ok: true });
}));

// Chat umbenennen
chat.post('/rename', wrap(async (req, res) => {
  const { chatId } = req.body ?? {};
  const title = String(req.body?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!title) throw new HttpError(400, t('Der Name darf nicht leer sein.', 'The name cannot be empty.'));
  const row = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', String(chatId ?? ''), req.user.id);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  await run('UPDATE chats SET title = ?, renamed = 1 WHERE id = ?', title, row.id);
  res.json({ ok: true, title });
}));

// Alle eigenen Chats löschen
chat.post('/clear', wrap(async (req, res) => {
  await purgeChats(req.user.id);
  res.json({ ok: true });
}));

// Gespeicherten Chat für die Anzeige zusammenbauen (eigene Chats und geteilte Links)
async function loadChatData(row, { forShare = false } = {}) {
  const msgs = await all('SELECT turn, side, content, status, error, meta, feedback, attachments FROM messages WHERE chat_id = ? ORDER BY turn, side', row.id);
  const sides = row.mode === 'direct' || row.mode === 'agent' ? 1 : 2;
  const turns = [];
  for (const m of msgs) {
    turns[m.turn] ??= { user: '', answers: Array.from({ length: sides }, () => ({ text: '', status: 'stopped', error: null })) };
    if (m.side < 0) {
      turns[m.turn].user = m.content;
      let att = [];
      try { att = JSON.parse(m.attachments || '[]'); } catch { /* egal */ }
      // Beim Teilen keine Dateiinhalte mitschicken, nur Namen (Bilder bleiben sichtbar)
      turns[m.turn].attachments = forShare ? att.map((a) => (a.kind === 'file' ? { kind: 'file', name: a.name } : a)) : att;
    } else if (m.side < sides) {
      let meta = {};
      try { meta = JSON.parse(m.meta || '{}'); } catch { /* egal */ }
      turns[m.turn].answers[m.side] = {
        text: m.content, status: m.status, error: m.error,
        steps: meta.steps ?? [], thinking: forShare ? '' : meta.thinking ?? '', thinkMs: meta.thinkMs ?? 0, waitMs: meta.waitMs ?? 0, thinkSummary: forShare ? null : meta.thinkSummary ?? null,
        feedback: forShare ? 0 : m.feedback ?? 0, reasons: forShare || !m.feedback_reason ? [] : String(m.feedback_reason).split(','), sources: meta.sources ?? [], images: meta.images ?? [],
        reaction: meta.reaction ?? null, fallback: meta.fallback ?? null, summarized: meta.summarized ?? null, auto: meta.auto ?? null, cached: !!meta.cached, faq: !!meta.faq, cost: Number(meta.cost) || 0, ownKey: !!meta.ownKey,
        job: meta.job || null,
      };
      if (meta.jobId) turns[m.turn].jobId = meta.jobId;
    }
  }
  const ids = [row.model_a, row.model_b].filter(Boolean);
  const names = await Promise.all(ids.map(displayName));
  const reveal = row.mode !== 'battle' || row.winner;
  return {
    id: forShare ? undefined : row.id,
    mode: row.mode,
    modality: row.modality || 'auto',
    title: row.title || t('Chat', 'Chat'),
    winner: row.winner,
    models: forShare || row.mode === 'battle' || row.mode === 'agent' || row.mode === 'life' ? null : ids,
    labels: reveal ? names : null,
    shared: forShare ? undefined : Boolean(row.share_id),
    incognito: forShare ? undefined : Boolean(row.incognito),
    turns: turns.filter((x) => x && (x.user || x.attachments?.length)),
  };
}

// Einen gespeicherten Chat laden (Battle-Modelle bleiben geheim, bis abgestimmt wurde)
chat.get('/:id', wrap(async (req, res) => {
  const row = await asApex(await get('SELECT * FROM chats WHERE id = ? AND user_id = ?', req.params.id, req.user.id), req.user);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  res.json(await loadChatData(row));
}));

// 👍 / 👎 zu einer Antwort (1, -1 oder 0 zum Zurücknehmen)
export const FEEDBACK_REASONS = ['wrong', 'long', 'short', 'misunderstood', 'code', 'outdated', 'rude', 'language'];
chat.post('/feedback', wrap(async (req, res) => {
  const { chatId, turn, side, value } = req.body ?? {};
  if (![1, -1, 0].includes(value) || !Number.isInteger(turn) || ![0, 1].includes(side)) throw new HttpError(400, t('Ungültige Bewertung.', 'Invalid rating.'));
  const row = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', String(chatId ?? ''), req.user.id);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  // Gründe beim 👎 (mehrere möglich)
  const reasons = value === -1 && Array.isArray(req.body?.reasons)
    ? [...new Set(req.body.reasons.map(String).filter((r) => FEEDBACK_REASONS.includes(r)))].join(',') || null : null;
  await run('UPDATE messages SET feedback = ?, feedback_reason = ? WHERE chat_id = ? AND turn = ? AND side = ?', value || null, reasons, row.id, turn, side);
  // 👎 auf eine Antwort aus dem Antwort-Speicher (oder die dort gespeicherte Antwort) → sie kommt nicht wieder
  if (value === -1) {
    const msg = await get('SELECT meta FROM messages WHERE chat_id = ? AND turn = ? AND side = ?', row.id, turn, side);
    let qa = null;
    try { qa = JSON.parse(msg?.meta || '{}').qa; } catch { /* egal */ }
    if (qa) await cacheInvalidate(qa).catch(() => {});
  }
  res.json({ ok: true });
}));

// Inkognito-Chat beim Verlassen löschen (auch per sendBeacon beim Schließen der Seite)
chat.post('/forget', express.text({ type: '*/*', limit: '2kb' }), wrap(async (req, res) => {
  let id = req.body?.chatId;
  if (!id && typeof req.body === 'string') { try { id = JSON.parse(req.body).chatId; } catch { /* egal */ } }
  const row = await get('SELECT id FROM chats WHERE id = ? AND user_id = ? AND incognito = 1', String(id ?? ''), req.user.id);
  if (row) await purgeChats(req.user.id, row.id);
  res.json({ ok: true });
}));

chat.delete('/:id', wrap(async (req, res) => {
  const row = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  if (!row) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  await purgeChats(req.user.id, row.id); // Battle-Stimmen bleiben für die Bestenliste erhalten
  res.json({ ok: true });
}));

// Abstimmen (einmal pro Chat). Gibt die Modellnamen zurück → Auflösung im Battle.
chat.post('/vote', wrap(async (req, res) => {
  const { chatId, winner } = req.body ?? {};
  if (!modulesEnabled(req.user)) throw new HttpError(404, t('Nicht gefunden.', 'Not found.')); // kein Battle mehr (nur ApeX)
  if (!WINNERS.has(winner)) throw new HttpError(400, t('Ungültige Stimme.', 'Invalid vote.'));
  const row = await get('SELECT * FROM chats WHERE id = ? AND user_id = ?', String(chatId ?? ''), req.user.id);
  if (!row || !row.model_b) throw new HttpError(404, t('Chat nicht gefunden.', 'Chat not found.'));
  if (!row.winner) {
    await run('UPDATE chats SET winner = ?, voted_at = ? WHERE id = ?', winner, Date.now(), row.id);
    boards.clear(); // Bestenliste neu berechnen
  }
  res.json({ models: [await displayName(row.model_a), await displayName(row.model_b)], winner: row.winner ?? winner });
}));

chat.use(errorHandler);

// ── Öffentlich: geteilte Chats (ohne Anmeldung lesbar) ────────────
export const share = Router();
share.get('/:id', wrap(async (req, res) => {
  const row = await get('SELECT * FROM chats WHERE share_id = ?', String(req.params.id));
  if (!row || !row.user_id) throw new HttpError(404, t('Dieser Link ist nicht (mehr) gültig.', 'This link is not valid (anymore).'));
  res.set('Cache-Control', 'no-store');
  res.json(await loadChatData(row, { forShare: true }));
}));
share.use(errorHandler);
