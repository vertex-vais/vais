#!/usr/bin/env node
// Kopiert vorhandene qa_cache-Einträge von Turso/libSQL (DATABASE_URL) nach MySQL (MYSQL_URL).
// Idempotent (upsert über qkey). Gibt nur Zahlen aus, keine Fragen, Antworten oder Geheimnisse.
import { createClient } from '@libsql/client';
import { createMysqlPool, parseMysqlUrl, applyMysqlSchema } from '../src/cacheDb.js';

const srcUrl = process.env.DATABASE_URL;
const srcToken = process.env.DATABASE_TOKEN;
const destUrl = process.env.MYSQL_URL;

if (!srcUrl) {
  console.error('DATABASE_URL fehlt – Quelle (Turso/libSQL) ist nicht gesetzt.');
  process.exit(1);
}
if (!destUrl) {
  console.error('MYSQL_URL fehlt – Ziel (MySQL/TiDB) ist nicht gesetzt.');
  process.exit(1);
}

const srcHost = (() => {
  try { return new URL(srcUrl.replace(/^libsql:/, 'https:')).host; } catch { return '(lokal)'; }
})();
const destHost = parseMysqlUrl(destUrl).hostname;
console.log(`Quelle: ${srcUrl.startsWith('file:') ? 'lokale Datei' : srcHost}`);
console.log(`Ziel-Host: ${destHost} / ${parseMysqlUrl(destUrl).database}`);

const src = createClient({ url: srcUrl, authToken: srcToken || undefined });
const pool = await createMysqlPool(destUrl);
await applyMysqlSchema(pool);

const cols = 'qkey, lang, question, answer, sources, web, emb, hits, created_at, last_hit, expires_at, pinned, source';
let sourceRows;
try {
  const rs = await src.execute(`SELECT id, ${cols} FROM qa_cache`);
  sourceRows = rs.rows;
} catch (err) {
  if (/no such table|doesn't exist/i.test(err.message)) {
    console.log('Quelle hat noch keine Tabelle qa_cache. Nichts zu kopieren.');
    await pool.end();
    process.exit(0);
  }
  throw err;
}

console.log(`Quelle: ${sourceRows.length} Einträge`);
let copied = 0;
let skipped = 0;
let failed = 0;

const upsert = `
  INSERT INTO qa_cache (${cols})
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON DUPLICATE KEY UPDATE
    lang = VALUES(lang),
    question = VALUES(question),
    answer = VALUES(answer),
    sources = VALUES(sources),
    web = VALUES(web),
    emb = COALESCE(VALUES(emb), emb),
    hits = GREATEST(hits, VALUES(hits)),
    created_at = LEAST(NULLIF(created_at, 0), NULLIF(VALUES(created_at), 0)),
    last_hit = CASE
      WHEN last_hit IS NULL THEN VALUES(last_hit)
      WHEN VALUES(last_hit) IS NULL THEN last_hit
      ELSE GREATEST(last_hit, VALUES(last_hit))
    END,
    expires_at = GREATEST(expires_at, VALUES(expires_at)),
    pinned = IF(VALUES(pinned) = 1 OR pinned = 1, 1, 0),
    source = IF(VALUES(source) = 'manual' OR source = 'manual', 'manual', 'auto')
`;

for (const r of sourceRows) {
  const qkey = String(r.qkey ?? '').trim();
  const question = String(r.question ?? '').trim();
  if (!qkey && !question) { skipped += 1; continue; }
  const pinned = Number(r.pinned) === 1 || r.source === 'manual' ? 1 : 0;
  const source = pinned ? 'manual' : (r.source || 'auto');
  try {
    await pool.execute(upsert, [
      qkey || null,
      r.lang === 'en' ? 'en' : (r.lang || 'de'),
      question,
      String(r.answer ?? ''),
      r.sources ?? null,
      r.web ? 1 : 0,
      r.emb ?? null,
      Number(r.hits) || 0,
      Number(r.created_at) || Date.now(),
      r.last_hit != null ? Number(r.last_hit) : null,
      Number(r.expires_at) || 0,
      pinned,
      source,
    ]);
    copied += 1;
  } catch (err) {
    failed += 1;
    console.error('Eintrag nicht kopiert:', err.message);
  }
}

const [countRows] = await pool.execute('SELECT COUNT(*) AS n FROM qa_cache');
console.log(`Kopiert/aktualisiert: ${copied}, übersprungen: ${skipped}, Fehler: ${failed}`);
console.log(`Einträge jetzt in MySQL: ${countRows[0].n}`);
await pool.end();
if (failed) process.exit(1);
process.exit(0);
