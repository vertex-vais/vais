// Text-Vergleich ohne KI: Normalisieren, Sprache erkennen, „gleiche Frage?“ mit hoher Schwelle.
// Wird vom Antwort-Speicher (answerCache.js) und vom Grundwissen (knowledge.js) benutzt.

// Groß/klein, ß, Satzzeichen und Leerzeichen egal
export function normalize(text = '') {
  return String(text).toLowerCase()
    .normalize('NFC')
    .replace(/ß/g, 'ss')
    .replace(/[’`´']/g, '')
    .replace(/[^\p{L}\p{N}\s+\-*/=.,%]/gu, ' ')
    .replace(/(?<!\d)[.,]|[.,](?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export const tokens = (text = '') => normalize(text).split(' ').filter(Boolean);

// Füllwörter – Fragewörter bleiben bewusst drin („Wer war Einstein“ ≠ „Wo war Einstein“)
const FILLER = new Set(['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines', 'und', 'mal', 'bitte', 'denn', 'eigentlich',
  'so', 'doch', 'ja', 'halt', 'eben', 'genau', 'kurz', 'kurze', 'einfach', 'hey', 'hi', 'hallo', 'apex', 'yo', 'mir', 'kannst', 'du', 'könntest', 'konntest', 'kann', 'man',
  'sag', 'sage', 'sagen', 'weisst', 'wissen', 'gern', 'gerne', 'würde', 'wurde', 'möchte', 'mochte', 'ist', 'sind', 'war', 'waren', 'es', 'gibt',
  'the', 'a', 'an', 'please', 'can', 'could', 'you', 'tell', 'me', 'is', 'are', 'do', 'does', 'of', 'to', 'pls', 'plz']);
// Synonyme für Fragewörter
const SAME = new Map([['wieso', 'warum'], ['weshalb', 'warum'], ['weswegen', 'warum'], ['erklär', 'erkläre'], ['erklare', 'erkläre'], ['erklar', 'erkläre'],
  ['welcher', 'welche'], ['welches', 'welche'], ['welchen', 'welche'], ['welchem', 'welche']]);
const NEGATION = /\b(nicht|kein\w*|nie|niemals|ohne|not|no|never|without|don'?t|doesn'?t|isn'?t)\b/;

export function coreWords(text) {
  return tokens(text).map((w) => SAME.get(w) ?? w).filter((w) => !FILLER.has(w));
}
const numbersOf = (text) => (normalize(text).match(/\d+(?:[.,]\d+)?/g) ?? []).sort().join('|');

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// Kleine Tippfehler nur bei längeren Wörtern („Regenbogn“ = „Regenbogen“, aber „Hund“ ≠ „Mund“)
export const sameWord = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && !/\d/.test(a + b) && lev(a, b) <= 1);

function trigrams(s) {
  const p = ` ${s} `;
  const set = new Set();
  for (let i = 0; i < p.length - 2; i++) set.add(p.slice(i, i + 3));
  return set;
}
export function dice(a, b) {
  const A = trigrams(normalize(a)), B = trigrams(normalize(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const g of A) if (B.has(g)) n++;
  return (2 * n) / (A.size + B.size);
}

// Gleiche Frage? Hohe Schwelle: alle wichtigen Wörter gleich (Reihenfolge, Füllwörter, kleine Tippfehler egal),
// gleiche Zahlen, gleiche Verneinung. „Hauptstadt von Frankreich“ ≠ „Hauptstadt von Spanien“.
export function sameQuestion(a, b) {
  const na = normalize(a), nb = normalize(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (numbersOf(a) !== numbersOf(b)) return false;
  if (NEGATION.test(na) !== NEGATION.test(nb)) return false;
  const ca = [...new Set(coreWords(a))], cb = [...new Set(coreWords(b))];
  if (ca.length < 2 || cb.length < 2 || ca.length !== cb.length) return false;
  if (!ca.every((w) => cb.some((x) => sameWord(w, x))) || !cb.every((w) => ca.some((x) => sameWord(w, x)))) return false;
  return dice(na, nb) >= 0.5;
}

// Wörter-Überlappung (für die Absicherung beim Bedeutungs-Vergleich)
export function overlap(a, b) {
  const A = new Set(coreWords(a)), B = new Set(coreWords(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if ([...B].some((x) => sameWord(w, x))) n++;
  return n / new Set([...A, ...B]).size;
}
export const sameNumbers = (a, b) => numbersOf(a) === numbersOf(b);
export const sameNegation = (a, b) => NEGATION.test(normalize(a)) === NEGATION.test(normalize(b));

// Sprache grob erkennen (nur Deutsch/Englisch – alles andere: Sprache der Oberfläche)
const DE = new Set(['der', 'die', 'das', 'und', 'ist', 'ein', 'eine', 'nicht', 'was', 'wie', 'wer', 'warum', 'wieso', 'welche', 'wann', 'wo', 'ich', 'du', 'mit', 'von', 'für', 'fur', 'auf', 'den', 'dem', 'sind', 'gibt', 'erkläre', 'erklär', 'bitte', 'kann', 'kannst', 'zwischen', 'unterschied', 'bedeutet', 'heisst', 'macht', 'funktioniert', 'viele', 'viel', 'groß', 'gross', 'hoch', 'lange', 'im', 'zu', 'es']);
const EN = new Set(['the', 'and', 'is', 'are', 'a', 'an', 'not', 'what', 'how', 'who', 'why', 'which', 'when', 'where', 'i', 'you', 'with', 'of', 'for', 'on', 'does', 'do', 'explain', 'please', 'can', 'between', 'difference', 'mean', 'means', 'many', 'much', 'big', 'tall', 'long', 'in', 'to', 'it']);
export function detectLang(text, fallback = 'de') {
  let de = 0, en = 0;
  for (const w of tokens(text)) { if (DE.has(w)) de++; if (EN.has(w)) en++; }
  if (/[äöüß]/i.test(String(text))) de += 1;
  if (de > en) return 'de';
  if (en > de) return 'en';
  return fallback === 'en' ? 'en' : fallback === 'de' ? 'de' : fallback;
}
