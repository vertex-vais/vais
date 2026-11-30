// Antwort-Speicher und Grundwissen: was gespeichert wird, was nie, Treffer, Ablauf, Größe, 👎, Smalltalk ohne KI
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'vais-qa-')), 'qa.db')}`;
delete process.env.MYSQL_URL;
process.env.ANSWER_CACHE_MAX_ROWS = '50';
delete process.env.GEMINI_API_KEY;

const qa = await import('../src/answerCache.js');
const tm = await import('../src/textmatch.js');
const kb = await import('../src/knowledge.js');
const { MODEL_NAMES } = await import('../src/secrecy.js');
const { run } = await import('../src/db.js');
const { cacheRun } = await import('../src/cacheDb.js');

test('Gleiche Frage erkennen – mit hoher Schwelle', () => {
  const same = [
    ['Was ist ein Regenbogen?', 'was ist ein regenbogen'],
    ['Was ist ein Regenbogen?', 'Was ist eigentlich ein Regenbogn?'],
    ['Warum ist der Himmel blau?', 'Wieso ist der Himmel blau'],
    ['Wie hoch ist der Mount Everest?', 'Wie hoch ist eigentlich der Mount Everest'],
  ];
  const different = [
    ['Was ist die Hauptstadt von Frankreich?', 'Was ist die Hauptstadt von Spanien?'],
    ['Was ist ein Hund?', 'Was ist ein Wal?'],
    ['Wer war Einstein?', 'Wo war Einstein?'],
    ['Was ist 2+2?', 'Was ist 3+3?'],
    ['Warum ist der Himmel blau?', 'Warum ist der Himmel nicht blau?'],
  ];
  for (const [a, b] of same) assert.equal(tm.sameQuestion(a, b), true, `${a} = ${b}`);
  for (const [a, b] of different) assert.equal(tm.sameQuestion(a, b), false, `${a} ≠ ${b}`);
  assert.equal(tm.detectLang('What is a black hole?'), 'en');
  assert.equal(tm.detectLang('Was ist ein schwarzes Loch?'), 'de');
});

test('Nur allgemeine, zeitlose Wissensfragen kommen in den Speicher', () => {
  for (const q of ['Was ist ein Regenbogen?', 'Erklär mir Photosynthese', 'Wie kann ich Python installieren?', 'What is a black hole?', 'Warum ist der Himmel blau?']) {
    assert.equal(qa.eligible(q).ok, true, q);
  }
  const never = {
    'Was ist mein Name?': 'personal',
    'Ich bin Tom, was ist Liebe?': 'personal',
    'Wie ist das Wetter heute?': 'time',
    'Was gibt es Neues in den Nachrichten?': 'time',
    'Was kostet ein iPhone?': 'time',
    'Wer hat das Spiel gestern gewonnen?': 'time',
    'Was ist der aktuelle Bitcoin-Kurs?': 'time',
    'Wer ist Weltmeister 2022?': 'time',
    'Erzähl mir einen Witz': 'creative',
    'Schreib eine Mail an Lisa': 'creative',
    'Was steht auf https://example.com?': 'pii',
    'Ist max@example.com eine gültige Adresse?': 'pii',
    'Photosynthese': 'not-question',
  };
  for (const [q, reason] of Object.entries(never)) assert.equal(qa.eligible(q).reason, reason, q);
  // Folgefragen hängen vom Verlauf ab
  assert.equal(qa.eligible('Und warum ist das so?', { history: 1 }).reason, 'context');
  assert.equal(qa.eligible('Erklär es einfacher', { history: 2 }).ok, false);
  // Anhänge, Bilder, eigene Anweisungen
  assert.equal(qa.eligible('Was ist ein Regenbogen?', { attachments: true }).ok, false);
  assert.equal(qa.eligible('Was ist ein Regenbogen?', { images: true }).ok, false);
  assert.equal(qa.eligible('Was ist ein Regenbogen?', { instructions: true }).ok, false);
  // Ämter ändern sich → nur kurz
  assert.equal(qa.eligible('Wer ist der Bundeskanzler?').ttl, qa.TTL.office);
});

test('Fehler, Rückfragen, Notfall-Antworten und Gebautes werden nie gespeichert', () => {
  const good = 'Ein Regenbogen entsteht, wenn Sonnenlicht in Regentropfen gebrochen und reflektiert wird.';
  assert.equal(qa.storable(good), true);
  assert.equal(qa.storable('Kurz.'), false);
  assert.equal(qa.storable('Ich konnte leider keine Antwort finden. Versuch es gleich noch einmal.'), false);
  assert.equal(qa.storable(`${good} Meinst du den Regenbogen am Himmel oder die Flagge?`), false);
  assert.equal(qa.storable(good, { fallback: { id: 'x' } }), false);
  assert.equal(qa.storable(good, { work: { sites: 1 } }), false);
  assert.equal(qa.storable(good, { images: 1 }), false);
  assert.equal(qa.storable(`${good}\n\n\`\`\`html\n<html></html>\n\`\`\``), false);
  assert.equal(qa.storable(`${good} Schreib an info@example.com.`), false);
});

test('Smalltalk beantwortet ApeX lokal – „ok“ später nicht (kann eine echte Antwort sein)', () => {
  for (const s of ['Hi', 'hallo!', 'Guten Morgen', 'Hey ApeX 👋', 'moin', 'wie gehts?', 'Danke', 'ok']) assert.ok(qa.smallTalkReply(s), s);
  assert.match(qa.smallTalkReply('hello', 'en'), /help|do for you|Ask/);
  assert.equal(qa.smallTalkReply('Hi, was ist Photosynthese?'), null);
  assert.equal(qa.smallTalkReply('Hallo, bau mir eine Webseite'), null);
  assert.equal(qa.smallTalkReply('ok', 'de', { first: false }), null);
  assert.equal(qa.smallTalkReply('danke', 'de', { first: false }), null);
  assert.ok(qa.smallTalkReply('Hi', 'de', { first: false }));
});

test('Speichern und finden: genau, ähnlich, nur gleiche Sprache, Ablauf, 👎', async () => {
  await qa.clearCache();
  const id = await qa.store('Was ist ein Regenbogen?', 'de', 'Ein Regenbogen entsteht durch Brechung von Licht in Tropfen.', { sources: [{ url: 'https://de.wikipedia.org/wiki/Regenbogen', title: 'Regenbogen' }] });
  assert.ok(id > 0);
  const exact = await qa.lookup('was ist ein regenbogen', 'de');
  assert.equal(exact.how, 'exact');
  assert.equal(exact.sources[0].title, 'Regenbogen');
  assert.equal((await qa.lookup('Was ist eigentlich ein Regenbogn?', 'de')).how, 'fuzzy');
  assert.equal(await qa.lookup('Was ist ein Regenbogen?', 'en'), null, 'andere Sprache');
  assert.equal(await qa.lookup('Was ist ein Wal?', 'de'), null);
  // Websuche → kurze Lebensdauer
  await qa.store('Wie funktioniert ein Motor?', 'de', 'Ein Verbrennungsmotor wandelt chemische Energie in Bewegung um.', { web: true });
  await run("UPDATE qa_cache SET expires_at = ? WHERE question = 'Wie funktioniert ein Motor?'", Date.now() - 1);
  await qa.evict();
  assert.equal(await qa.lookup('Wie funktioniert ein Motor?', 'de'), null, 'abgelaufen');
  // 👎 → weg
  assert.equal(await qa.invalidate(id), true);
  assert.equal(await qa.lookup('Was ist ein Regenbogen?', 'de'), null);
});

test('Speicher bleibt begrenzt (älteste/unbenutzte fliegen raus)', async () => {
  await qa.clearCache();
  for (let i = 0; i < 60; i++) await qa.store(`Was ist Begriff Nummer ${i}?`, 'de', `Begriff ${i} ist ein Beispiel mit genug Text für den Speicher.`);
  await qa.evict();
  const s = await qa.cacheStats();
  assert.ok(s.rows <= 50, `höchstens 50, sind ${s.rows}`);
  assert.equal(s.maxRows, 50);
  assert.equal(await qa.lookup('Was ist Begriff Nummer 0?', 'de'), null, 'ältester Eintrag ist weg');
  assert.ok(await qa.lookup('Was ist Begriff Nummer 59?', 'de'));
  await qa.clearCache();
  assert.equal((await qa.cacheStats()).rows, 0);
});

test('Bedeutungs-Vergleich nur mit Gemini-Key und mit Absicherung', async () => {
  await qa.clearCache();
  process.env.GEMINI_API_KEY = 'test-gemini-key-000000000000';
  // Vektor je nach Thema: Regenbogen-Fragen zeigen in dieselbe Richtung
  const vec = (text) => (/regenbogen|farbbogen/i.test(text) ? [1, 0.01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] : [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push(url);
    const text = JSON.parse(opts.body).content.parts[0].text;
    return new Response(JSON.stringify({ embedding: { values: vec(text) } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  await qa.store('Wie entsteht ein Regenbogen?', 'de', 'Ein Regenbogen entsteht durch Brechung und Reflexion von Licht.', { fetchImpl });
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(calls.length >= 1 && /embedContent/.test(calls[0]));
  const hit = await qa.lookup('Wodurch entsteht so ein Regenbogen?', 'de', { fetchImpl });
  assert.equal(hit?.how, 'semantic');
  // gleiche Richtung, aber kaum gemeinsame Wörter → kein Treffer
  assert.equal(await qa.lookup('Erzeugt ein Farbbogen Musik?', 'de', { fetchImpl }), null);
  delete process.env.GEMINI_API_KEY;
  await qa.clearCache();
});

test('Grundwissen: Notizen geladen, FAQ direkt, Kontext nur bei ApeX-Fragen', () => {
  const info = kb.knowledgeInfo();
  assert.ok(info.notes >= 8, `Notizen: ${info.notes}`);
  assert.ok(!info.files.some((f) => f.file.startsWith('_')), 'Anleitung (publish: false) wird nicht geladen');
  assert.match(kb.knowledgeAnswer('Wer hat dich gemacht?').answer, /VERTEX/);
  assert.match(kb.knowledgeAnswer('welches modell bist du').answer, /ApeX von VERTEX/);
  assert.match(kb.knowledgeAnswer('Wie installiere ich ApeX auf dem iPhone?').answer, /Home-Bildschirm/);
  assert.match(kb.knowledgeAnswer('Was ist der Testmodus?').answer, /intern/);
  assert.equal(kb.knowledgeAnswer('Was ist ein Regenbogen?'), null);
  assert.match(kb.knowledgeContext('Wie viele Credits kostet eine Webseite bei ApeX?'), /Credits/);
  assert.match(kb.knowledgeContext('Wie bekomme ich ApeX aufs iPhone?'), /Home-Bildschirm/);
  assert.equal(kb.knowledgeContext('Was ist ein Regenbogen?'), null);
  assert.equal(kb.knowledgeContext('Wie funktioniert eine App?'), null);
});

test('Grundwissen: Obsidian-Format (Frontmatter, [[Links]]) und keine Modell-/Anbieter-Namen', () => {
  const { data, body } = kb.parseFrontmatter('---\ntitle: Test\ntags: [a, b]\nquestions:\n  - Eins?\n  - "Zwei?"\n---\n# Hallo [[ApeX|die KI]] und [[Credits]]');
  assert.equal(data.title, 'Test');
  assert.deepEqual(data.tags, ['a', 'b']);
  assert.deepEqual(data.questions, ['Eins?', 'Zwei?']);
  assert.equal(kb.stripLinks(body), '# Hallo die KI und Credits');
  const dir = new URL('../knowledge/', import.meta.url).pathname;
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  for (const file of walk(dir).filter((f) => f.endsWith('.md'))) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, MODEL_NAMES, `${file} nennt ein Modell oder einen Anbieter`);
  }
});

test('Manuell gesetzte Antworten laufen nicht ab, werden nicht verdrängt und nicht überschrieben', async () => {
  await qa.clearCache();
  const id = await qa.storeManual('Was ist die Antwort auf alles?', 'de', 'Zweiundvierzig ist die Antwort auf alles, klar und ohne Umschweife.');
  assert.ok(id > 0);
  // Ablaufdatum in der Vergangenheit – trotzdem finden, weil festgehalten
  await run('UPDATE qa_cache SET expires_at = ? WHERE id = ?', Date.now() - 1, id);
  await qa.reloadIndex();
  await qa.evict();
  const kept = await qa.lookup('Was ist die Antwort auf alles?', 'de');
  assert.ok(kept, 'manueller Eintrag bleibt nach Ablauf und evict');
  assert.equal(kept.pinned, true);
  // Automatisches Speichern darf die feste Antwort nicht ersetzen
  const sameId = await qa.store('Was ist die Antwort auf alles?', 'de', 'Diese automatische Antwort darf die feste nicht überschreiben, auch wenn sie lang genug ist.');
  assert.equal(sameId, id);
  assert.match((await qa.lookup('Was ist die Antwort auf alles?', 'de')).answer, /Zweiundvierzig/);
  // LRU: viele neue auto-Einträge dürfen den manuellen nicht verdrängen
  for (let i = 0; i < 60; i++) await qa.store(`Was ist Begriff Nummer ${i}?`, 'de', `Begriff ${i} ist ein Beispiel mit genug Text für den Speicher.`);
  await qa.evict();
  assert.ok(await qa.lookup('Was ist die Antwort auf alles?', 'de'), 'manueller Eintrag überlebt LRU');
  const s = await qa.cacheStats();
  assert.equal(s.engine, 'libsql');
  assert.ok(s.pinned >= 1);
  // Speicher leeren entfernt nur automatische Einträge
  await qa.clearCache();
  assert.ok(await qa.lookup('Was ist die Antwort auf alles?', 'de'), 'clearCache behält manuelle Einträge');
  assert.equal((await qa.cacheStats()).rows, 1);
  await qa.invalidate(id);
  assert.equal(await qa.lookup('Was ist die Antwort auf alles?', 'de'), null);
});

test('Einträge ohne Schlüssel und ohne Vektor treffen trotzdem genau und ähnlich', async () => {
  await qa.clearCache();
  await cacheRun(
    `INSERT INTO qa_cache (qkey, lang, question, answer, sources, web, hits, created_at, expires_at, pinned, source)
     VALUES (?, ?, ?, ?, NULL, 0, 0, ?, ?, 1, 'manual')`,
    '', 'de', 'Was ist Photosynthese?', 'Photosynthese ist die Umwandlung von Lichtenergie in chemische Energie in Pflanzen.', Date.now(), 0,
  );
  await qa.reloadIndex();
  const exact = await qa.lookup('was ist photosynthese', 'de');
  assert.equal(exact?.how, 'exact');
  assert.match(exact.answer, /Photosynthese/);
  assert.equal((await qa.lookup('Was ist eigentlich Photosynthese?', 'de'))?.how, 'fuzzy');
  await qa.invalidate(exact.id);
  await qa.clearCache();
});
