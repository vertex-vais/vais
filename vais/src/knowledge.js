// Grundwissen von ApeX: Markdown-Notizen in vais/knowledge/ (Obsidian-kompatibel: Frontmatter, [[Wikilinks]]).
// - Beim Start geladen, nach Abschnitten (## …) zerlegt und mit BM25 durchsuchbar.
// - Passt eine Frage zu einer Notiz-Frage (Frontmatter „questions“), kommt die Kurzantwort direkt – ohne KI.
// - Sonst werden die passendsten Abschnitte vor dem Modell-Aufruf als Kontext mitgegeben.
// Keine Modell- oder Anbieter-Namen in die Notizen schreiben (Test prüft das).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize, tokens, sameQuestion } from './textmatch.js';

const DIR = fileURLToPath(new URL('../knowledge/', import.meta.url));

// Ganz kleines YAML für Frontmatter: key: wert, key: [a, b], Listen mit „- eintrag“
export function parseFrontmatter(src) {
  const text = String(src ?? '').replace(/^\uFEFF/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = {};
  let key = null;
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s+-\s+(.*)$/.exec(line) || /^-\s+(.*)$/.exec(line);
    if (item && key) { (data[key] = Array.isArray(data[key]) ? data[key] : []).push(unquote(item[1])); continue; }
    const kv = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    key = kv[1];
    const v = kv[2].trim();
    if (!v) data[key] = [];
    else if (/^\[.*\]$/.test(v)) data[key] = v.slice(1, -1).split(',').map((x) => unquote(x)).filter(Boolean);
    else data[key] = unquote(v);
  }
  return { data, body: text.slice(m[0].length) };
}
const unquote = (s) => String(s).trim().replace(/^["']|["']$/g, '');
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(Boolean);

// [[Notiz]] → „Notiz“, [[Notiz|Text]] → „Text“, [[Notiz#Abschnitt]] → „Notiz“
export function stripLinks(text) {
  return String(text).replace(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, target, label) => (label || target).trim());
}
const linksOf = (text) => [...String(text).matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim());

// Tokens für die Suche: ohne Füllwörter, lange Wörter auf 5 Buchstaben gekürzt (installieren ≈ Installation)
const STOP = new Set(['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'und', 'oder', 'ist', 'sind', 'war', 'wie', 'was', 'wer', 'wo', 'wann',
  'ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'mir', 'mich', 'dir', 'dich', 'mein', 'dein', 'kann', 'kannst', 'man', 'mit', 'von', 'für', 'fur', 'auf', 'in', 'im', 'zu', 'zum', 'zur',
  'an', 'am', 'bei', 'nicht', 'auch', 'noch', 'nur', 'so', 'mal', 'bitte', 'gibt', 'hat', 'habe', 'hast', 'wird', 'werden', 'soll', 'muss', 'aus', 'über', 'uber', 'dann', 'wenn', 'als',
  'apex', 'the', 'a', 'an', 'is', 'are', 'what', 'how', 'who', 'can', 'i', 'you', 'to', 'of', 'and', 'or', 'it', 'do', 'does', 'my', 'your', 'for', 'on', 'with']);
export const searchTokens = (text) => tokens(stripLinks(text)).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (w.length >= 7 && w.startsWith('ge') ? w.slice(2) : w)).map((w) => (w.length > 5 ? w.slice(0, 5) : w));

// Worum es gehen muss, damit Grundwissen überhaupt passt (sonst nie einmischen):
// klar ApeX-bezogen – oder „du/dein …“ plus ein App-Thema („Kannst du dir Sachen merken?“)
const STRONG = /\b(apex|vertex|credit\w*|tageslimit\w*|tagesbudget|home[- ]?bildschirm|homescreen|inkognito|incognito|gedächtnis|gedachtnis|testmodus|test-modus|sofort-antwort\w*|wacht auf|meine statistik)\b/i;
const SELF = /\b(du|dich|dir|dein\w*|euch|eure\w*|you|your)\b/i;
const WEAK = /\b(limit\w*|budget|guthaben|app|iphone|ipad|android|handy|install\w*|pwa|datenschutz\w*|privacy|daten|konto\w*|account|passwort|password|anmeld\w*|login|registrier\w*|memory|merk\w*|einstellung\w*|settings|teilen|share|chat\w*|verlauf|push|mitteilung\w*|benachrichtig\w*|lösch\w*|losch\w*|export\w*|feedback|sprache\w*|vorles\w*|sprachmodus|spracheingabe|mikrofon|kostenlos|gratis|free|kosten|kostet|preis|premium|abo|bezahl\w*|offline|langsam|funktion\w*|features?|gemacht|entwickelt|erstellt|made|built|created|modell\w*|models?|bist|are)\b/i;
const aboutApex = (q) => STRONG.test(q) || (SELF.test(q) && WEAK.test(q));

let notes = [];
let chunks = [];
let df = new Map();
let avgLen = 1;

function readTree(dir) {
  const out = [];
  let entries = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    if (name.startsWith('.')) continue; // .obsidian, .git …
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) out.push(...readTree(p));
    else if (/\.md$/i.test(name)) out.push(p);
  }
  return out;
}

export function loadKnowledge(dir = DIR) {
  const next = [];
  for (const file of readTree(dir).sort()) {
    const { data, body } = parseFrontmatter(readFileSync(file, 'utf8'));
    if (String(data.publish ?? 'true') === 'false') continue;
    const title = String(data.title || basename(file, '.md'));
    const sections = [];
    let head = title, buf = [];
    const push = () => { const text = stripLinks(buf.join('\n')).trim(); if (text) sections.push({ heading: head, text }); };
    for (const line of body.split(/\r?\n/)) {
      const h = /^#{1,3}\s+(.+)$/.exec(line);
      if (h) { push(); head = h[1].trim(); buf = []; continue; }
      buf.push(line);
    }
    push();
    const short = sections.find((s) => /^(kurzantwort|antwort|short answer|answer)$/i.test(s.heading))?.text || String(data.answer || '').trim() || null;
    next.push({ file: relative(dir, file), title, aliases: list(data.aliases), tags: list(data.tags), questions: list(data.questions), audience: String(data.audience || 'alle'), lang: String(data.lang || 'de'), short, sections, links: linksOf(body) });
  }
  notes = next;
  chunks = notes.flatMap((n) => n.sections.map((s, i) => {
    const isShort = /^(kurzantwort|antwort|short answer|answer)$/i.test(s.heading);
    const text = s.text.slice(0, 1600);
    // Fragen und Tags zählen nur beim ersten Abschnitt bzw. bei der Kurzantwort
    const meta = isShort || i === 0 ? `${n.questions.join(' ')} ${n.tags.join(' ')}` : '';
    const toks = searchTokens(`${n.title} ${n.aliases.join(' ')} ${meta} ${isShort ? '' : s.heading} ${text}`);
    return { note: n, heading: isShort ? '' : s.heading, text, toks, len: toks.length };
  }));
  df = new Map();
  for (const c of chunks) for (const w of new Set(c.toks)) df.set(w, (df.get(w) ?? 0) + 1);
  avgLen = chunks.reduce((s, c) => s + c.len, 0) / (chunks.length || 1);
  return { notes: notes.length, chunks: chunks.length };
}

export const knowledgeInfo = () => ({ notes: notes.length, chunks: chunks.length, files: notes.map((n) => ({ file: n.file, title: n.title, questions: n.questions.length })) });

// BM25 über alle Abschnitte
export function searchKnowledge(question, { top = 3 } = {}) {
  const q = [...new Set(searchTokens(question))];
  if (!q.length || !chunks.length) return [];
  const N = chunks.length, k1 = 1.2, b = 0.75;
  const scored = chunks.map((c) => {
    let score = 0, matched = 0;
    for (const w of q) {
      const f = c.toks.filter((x) => x === w).length;
      if (!f) continue;
      matched++;
      const idf = Math.log(1 + (N - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * c.len) / avgLen)));
    }
    return { chunk: c, score, matched };
  }).filter((s) => s.score > 0).sort((x, y) => y.score - x.score);
  return scored.slice(0, top);
}

// Direkte Antwort (FAQ aus den Notizen), nur wenn die Frage praktisch gleich ist
export function knowledgeAnswer(question, lang = 'de') {
  const q = String(question ?? '').trim();
  if (!q || q.length > 200) return null;
  for (const n of notes) {
    if (!n.short || !n.questions.length || (n.lang !== lang && n.lang !== 'all')) continue;
    if (n.questions.some((x) => normalize(x) === normalize(q) || sameQuestion(q, x))) return { title: n.title, file: n.file, answer: n.short };
  }
  return null;
}

// Kontext fürs Modell – nur wenn die Frage wirklich um ApeX geht
export function knowledgeContext(question, { max = 2400 } = {}) {
  const q = String(question ?? '').trim();
  if (!q || !aboutApex(q)) return null;
  const hits = searchKnowledge(q, { top: 4 }).filter((h) => h.score >= 1.5 && (h.matched >= 2 || h.score >= 3));
  if (!hits.length) return null;
  const parts = [];
  let size = 0;
  const seen = new Set();
  const add = (title, heading, text) => {
    const key = `${title}#${heading}`;
    if (seen.has(key)) return;
    const block = `[${title}${heading && heading !== title ? ` › ${heading}` : ''}]\n${text.trim()}`;
    if (size + block.length > max) return;
    seen.add(key);
    parts.push(block);
    size += block.length;
  };
  for (const h of hits) add(h.chunk.note.title, h.chunk.heading, h.chunk.text);
  // Verlinkte Notizen ([[…]]) des besten Treffers: deren Kurzantwort, wenn noch Platz ist
  for (const link of hits[0].chunk.note.links) {
    const n = notes.find((x) => x.title.toLowerCase() === link.toLowerCase() || basename(x.file, '.md').toLowerCase() === link.toLowerCase());
    if (n?.short) add(n.title, '', n.short);
  }
  return parts.length ? parts.join('\n\n') : null;
}

loadKnowledge();
