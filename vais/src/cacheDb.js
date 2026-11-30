// Speicherort für den Antwort-Speicher (qa_cache).
// Ist MYSQL_URL gesetzt, liegt die Tabelle in MySQL/TiDB (phpMyAdmin-tauglich).
// Sonst – und wenn MySQL ausfällt – in der vorhandenen libSQL/Turso-Datenbank.
// Chat darf dadurch nie kaputtgehen: Fehler werden geloggt und es wird umgeschaltet.
import { createPool } from 'mysql2/promise';
import { lookup as dnsLookup } from 'node:dns/promises';
import { get, run, all } from './db.js';

const HOUR = 3600 * 1000;
const FAR_FUTURE = 4102444800000; // 2100-01-01 UTC, für festgehaltene/manuelle Einträge
const SINK_NET = /^(198\.(18|19)\.|0\.|127\.)/;

export const mysqlConfigured = () => Boolean(String(process.env.MYSQL_URL ?? '').trim());

let pool = null;
let mysqlReady = false;
let mysqlError = null;
let initTried = false;

export function usingMysql() { return mysqlReady && !!pool; }
export function mysqlState() {
  if (!mysqlConfigured()) return 'off';
  if (mysqlReady) return 'up';
  return mysqlError ? 'down' : 'starting';
}

function isSinkIp(ip) {
  return SINK_NET.test(String(ip || ''));
}

async function resolveViaDoh(hostname) {
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`;
  const res = await fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(2500) });
  if (!res.ok) return null;
  const answers = (await res.json())?.Answer ?? [];
  const ip = answers.find((a) => a.type === 1 && a.data && !isSinkIp(a.data))?.data;
  return ip || null;
}

// Manche Umgebungen lösen öffentliche Hosts auf eine interne Senke auf (z. B. 198.18.0.0/15).
// Dann verbinden wir zur echten IP und setzen den Hostnamen nur für TLS (SNI / Zertifikat).
export async function resolveMysqlHost(hostname) {
  try {
    const addrs = await dnsLookup(hostname, { all: true, family: 4 });
    if (addrs.length && !addrs.every((a) => isSinkIp(a.address))) return { host: hostname, servername: hostname };
  } catch { /* unten Fallback */ }
  try {
    const ip = await resolveViaDoh(hostname);
    if (ip) return { host: ip, servername: hostname };
  } catch { /* Hostname versuchen */ }
  return { host: hostname, servername: hostname };
}

export function parseMysqlUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('MYSQL_URL fehlt');
  const u = new URL(text);
  if (u.protocol !== 'mysql:' && u.protocol !== 'mysql2:') {
    throw new Error('MYSQL_URL muss mit mysql:// beginnen');
  }
  const sslParam = u.searchParams.get('ssl');
  const ssl = { minVersion: 'TLSv1.2', rejectUnauthorized: true };
  if (sslParam && sslParam !== '1' && sslParam !== 'true') {
    try { Object.assign(ssl, JSON.parse(sslParam)); } catch { /* Standard-TLS behalten */ }
  }
  return {
    hostname: decodeURIComponent(u.hostname),
    port: Number(u.port) || 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent((u.pathname || '/').replace(/^\//, '')),
    ssl,
  };
}

export async function createMysqlPool(url = process.env.MYSQL_URL) {
  const cfg = parseMysqlUrl(url);
  const { host, servername } = await resolveMysqlHost(cfg.hostname);
  if (cfg.ssl) cfg.ssl = { ...cfg.ssl, servername };
  return createPool({
    host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    ssl: cfg.ssl,
    waitForConnections: true,
    connectionLimit: 4,
    enableKeepAlive: true,
    connectTimeout: 15000,
  });
}

const MYSQL_SCHEMA = `
CREATE TABLE IF NOT EXISTS qa_cache (
  id BIGINT NOT NULL AUTO_INCREMENT,
  question TEXT NOT NULL COMMENT 'Die Frage, so wie Nutzer sie stellen',
  answer MEDIUMTEXT NOT NULL COMMENT 'Die fertige Antwort, die ApeX zeigen soll',
  lang VARCHAR(8) NOT NULL DEFAULT 'de' COMMENT 'de oder en',
  pinned TINYINT NOT NULL DEFAULT 1 COMMENT '1 = läuft nie ab und wird nie automatisch gelöscht (für Einträge per Hand)',
  source VARCHAR(16) NOT NULL DEFAULT 'manual' COMMENT 'manual = in phpMyAdmin angelegt, auto = von ApeX gespeichert',
  qkey VARCHAR(64) NULL COMMENT 'Wird automatisch aus Sprache + Frage gesetzt, kann leer bleiben',
  sources TEXT NULL COMMENT 'Optionale Quellen als JSON, z. B. [{"url":"...","title":"..."}]',
  web TINYINT NOT NULL DEFAULT 0 COMMENT '1 = Antwort stammt aus einer Websuche (kürzere Lebensdauer bei auto)',
  emb TEXT NULL COMMENT 'Vektor für Bedeutungs-Vergleich, wird automatisch ergänzt',
  hits INT NOT NULL DEFAULT 0 COMMENT 'Wie oft die Antwort aus dem Speicher kam',
  created_at BIGINT NOT NULL DEFAULT 0 COMMENT 'Zeitpunkt in Millisekunden (wird automatisch gesetzt, wenn 0)',
  last_hit BIGINT NULL COMMENT 'Zuletzt verwendet, Millisekunden',
  expires_at BIGINT NOT NULL DEFAULT ${FAR_FUTURE} COMMENT 'Ablauf in Millisekunden; bei pinned/manual wird ignoriert',
  PRIMARY KEY (id),
  UNIQUE KEY qa_cache_qkey (qkey),
  KEY qa_cache_used (last_hit, created_at),
  KEY qa_cache_expires (expires_at),
  KEY qa_cache_pinned (pinned, source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Antwort-Speicher von ApeX. Zum Anlegen: question + answer ausfüllen, lang=de oder en. pinned und source können so bleiben.';
`;

const LIBSQL_SCHEMA = `CREATE TABLE IF NOT EXISTS qa_cache (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  qkey TEXT NOT NULL UNIQUE,
  lang TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  sources TEXT,
  web INTEGER NOT NULL DEFAULT 0,
  emb TEXT,
  hits INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_hit INTEGER,
  expires_at INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'auto'
)`;

async function ensureLibsqlSchema() {
  await run(LIBSQL_SCHEMA);
  await run('CREATE INDEX IF NOT EXISTS qa_cache_used ON qa_cache (last_hit, created_at)');
  for (const sql of [
    'ALTER TABLE qa_cache ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE qa_cache ADD COLUMN source TEXT NOT NULL DEFAULT 'auto'",
  ]) {
    try { await run(sql); } catch { /* Spalte gibt es schon */ }
  }
}

async function ensureMysqlSchema(p) {
  await p.execute(MYSQL_SCHEMA);
}
export async function applyMysqlSchema(p) {
  await ensureMysqlSchema(p);
}

function wrapMysqlError(err) {
  const e = new Error(err?.message || String(err));
  e.code = err?.code;
  e.cause = err;
  return e;
}

async function mysqlExec(sql, args = []) {
  const params = args.map((v) => (v === undefined ? null : v));
  try {
    const [rows, fields] = await pool.execute(sql, params);
    if (Array.isArray(rows)) return { rows, rowsAffected: rows.length, insertId: 0 };
    return { rows: [], rowsAffected: Number(rows?.affectedRows ?? 0), insertId: Number(rows?.insertId ?? 0) };
  } catch (err) {
    throw wrapMysqlError(err);
  }
}

async function fallbackNotice(err, op) {
  console.error(`Antwort-Speicher MySQL (${op}):`, err.message);
  mysqlError = err.message;
}

// Eine Operation auf MySQL, bei Fehler auf libSQL.
async function preferMysql(op, mysqlFn, libsqlFn) {
  if (mysqlReady && pool) {
    try { return await mysqlFn(); }
    catch (err) {
      await fallbackNotice(err, op);
      mysqlReady = false;
    }
  }
  return libsqlFn();
}

export async function cacheGet(sql, ...args) {
  return preferMysql('get', async () => {
    const r = await mysqlExec(sql, args);
    return r.rows[0];
  }, () => get(sql, ...args));
}

export async function cacheAll(sql, ...args) {
  return preferMysql('all', async () => {
    const r = await mysqlExec(sql, args);
    return r.rows;
  }, () => all(sql, ...args));
}

export async function cacheRun(sql, ...args) {
  return preferMysql('run', async () => mysqlExec(sql, args), () => run(sql, ...args));
}

const AUTO = "pinned = 0 AND IFNULL(source, 'auto') <> 'manual'";
const VISIBLE = `(pinned = 1 OR IFNULL(source, 'auto') = 'manual' OR expires_at > ?)`;

export function isPinnedRow(r) {
  return Number(r?.pinned) === 1 || r?.source === 'manual';
}

export async function insertOrUpdateAuto({ qkey, lang, question, answer, sources, web, now, expires }) {
  if (usingMysql()) {
    return preferMysql('store', async () => {
      await mysqlExec(
        `INSERT INTO qa_cache (qkey, lang, question, answer, sources, web, hits, created_at, last_hit, expires_at, pinned, source)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, 0, 'auto')
         ON DUPLICATE KEY UPDATE
           answer = IF(pinned = 1 OR source = 'manual', answer, VALUES(answer)),
           sources = IF(pinned = 1 OR source = 'manual', sources, VALUES(sources)),
           web = IF(pinned = 1 OR source = 'manual', web, VALUES(web)),
           created_at = IF(pinned = 1 OR source = 'manual', created_at, VALUES(created_at)),
           expires_at = IF(pinned = 1 OR source = 'manual', expires_at, VALUES(expires_at)),
           emb = IF(pinned = 1 OR source = 'manual', emb, NULL)`,
        [qkey, lang, question, answer, sources, web ? 1 : 0, now, expires],
      );
      const row = (await mysqlExec('SELECT id, pinned, source FROM qa_cache WHERE qkey = ?', [qkey])).rows[0];
      return row;
    }, () => insertOrUpdateAutoLibsql({ qkey, lang, question, answer, sources, web, now, expires }));
  }
  return insertOrUpdateAutoLibsql({ qkey, lang, question, answer, sources, web, now, expires });
}

async function insertOrUpdateAutoLibsql({ qkey, lang, question, answer, sources, web, now, expires }) {
  await run(
    `INSERT INTO qa_cache (qkey, lang, question, answer, sources, web, hits, created_at, expires_at, pinned, source)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 'auto')
     ON CONFLICT(qkey) DO UPDATE SET
       answer = excluded.answer,
       sources = excluded.sources,
       web = excluded.web,
       created_at = excluded.created_at,
       expires_at = excluded.expires_at,
       emb = NULL
     WHERE qa_cache.pinned = 0 AND IFNULL(qa_cache.source, 'auto') <> 'manual'`,
    qkey, lang, question, answer, sources, web ? 1 : 0, now, expires,
  );
  return get('SELECT id, pinned, source FROM qa_cache WHERE qkey = ?', qkey);
}

export async function insertOrUpdateManual({ qkey, lang, question, answer, sources = null, now, expires = FAR_FUTURE }) {
  const src = sources;
  if (usingMysql()) {
    return preferMysql('storeManual', async () => {
      await mysqlExec(
        `INSERT INTO qa_cache (qkey, lang, question, answer, sources, web, hits, created_at, last_hit, expires_at, pinned, source)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?, NULL, ?, 1, 'manual')
         ON DUPLICATE KEY UPDATE
           answer = VALUES(answer), lang = VALUES(lang), question = VALUES(question),
           sources = VALUES(sources), expires_at = VALUES(expires_at), pinned = 1, source = 'manual'`,
        [qkey, lang, question, answer, src, now, expires],
      );
      return (await mysqlExec('SELECT id, pinned, source FROM qa_cache WHERE qkey = ?', [qkey])).rows[0];
    }, () => insertOrUpdateManualLibsql({ qkey, lang, question, answer, sources: src, now, expires }));
  }
  return insertOrUpdateManualLibsql({ qkey, lang, question, answer, sources: src, now, expires });
}

async function insertOrUpdateManualLibsql({ qkey, lang, question, answer, sources, now, expires }) {
  await run(
    `INSERT INTO qa_cache (qkey, lang, question, answer, sources, web, hits, created_at, expires_at, pinned, source)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, 1, 'manual')
     ON CONFLICT(qkey) DO UPDATE SET
       answer = excluded.answer, lang = excluded.lang, question = excluded.question,
       sources = excluded.sources, expires_at = excluded.expires_at, pinned = 1, source = 'manual'`,
    qkey, lang, question, answer, sources, now, expires,
  );
  return get('SELECT id, pinned, source FROM qa_cache WHERE qkey = ?', qkey);
}

export async function bumpHits(id, now) {
  return cacheRun('UPDATE qa_cache SET hits = hits + 1, last_hit = ? WHERE id = ?', now, id);
}

export async function updateEmb(id, emb) {
  return cacheRun('UPDATE qa_cache SET emb = ? WHERE id = ?', emb, id);
}

export async function backfillRow(id, { qkey, lang, createdAt, expiresAt, pinned, source }) {
  const sets = [];
  const args = [];
  if (qkey) { sets.push('qkey = COALESCE(NULLIF(qkey, \'\'), ?)'); args.push(qkey); }
  if (lang) { sets.push("lang = CASE WHEN lang IS NULL OR lang = '' THEN ? ELSE lang END"); args.push(lang); }
  if (createdAt) { sets.push('created_at = CASE WHEN created_at IS NULL OR created_at = 0 THEN ? ELSE created_at END'); args.push(createdAt); }
  if (expiresAt) { sets.push('expires_at = CASE WHEN expires_at IS NULL OR expires_at = 0 THEN ? ELSE expires_at END'); args.push(expiresAt); }
  if (pinned != null) { sets.push('pinned = CASE WHEN pinned IS NULL THEN ? ELSE pinned END'); args.push(pinned); }
  if (source) { sets.push("source = CASE WHEN source IS NULL OR source = '' THEN ? ELSE source END"); args.push(source); }
  if (!sets.length) return;
  args.push(id);
  return cacheRun(`UPDATE qa_cache SET ${sets.join(', ')} WHERE id = ?`, ...args);
}

export async function loadIndexRows(now) {
  return cacheAll(
    `SELECT id, qkey, lang, question, emb, expires_at, pinned, source, created_at
     FROM qa_cache
     WHERE ${VISIBLE}`,
    now,
  );
}

export async function fetchAnswer(id) {
  return cacheGet('SELECT id, answer, sources, web, expires_at, pinned, source FROM qa_cache WHERE id = ?', id);
}

export async function evictExpired(now) {
  return cacheRun(`DELETE FROM qa_cache WHERE expires_at <= ? AND ${AUTO}`, now);
}

export async function evictLru(maxAutoRows) {
  const n = Math.max(0, Number(maxAutoRows) || 0);
  if (usingMysql()) {
    const keep = Math.max(0, Number(n) || 0);
    return preferMysql('evict', async () => mysqlExec(
      `DELETE FROM qa_cache
       WHERE ${AUTO}
         AND id NOT IN (
           SELECT id FROM (
             SELECT id FROM qa_cache
             WHERE ${AUTO}
             ORDER BY COALESCE(last_hit, created_at) DESC
             LIMIT ${keep}
           ) keep_rows
         )`,
      [],
    ), () => evictLruLibsql(n));
  }
  return evictLruLibsql(n);
}

async function evictLruLibsql(n) {
  return run(
    `DELETE FROM qa_cache
     WHERE ${AUTO}
       AND id NOT IN (
         SELECT id FROM qa_cache
         WHERE ${AUTO}
         ORDER BY COALESCE(last_hit, created_at) DESC
         LIMIT ?
       )`,
    n,
  );
}

export async function deleteById(id) {
  return cacheRun('DELETE FROM qa_cache WHERE id = ?', id);
}

// „Speicher leeren“ entfernt nur automatisch gespeicherte Antworten. Von Hand angelegte bleiben.
export async function deleteAutoRows() {
  return cacheRun(`DELETE FROM qa_cache WHERE ${AUTO}`);
}

export async function statsRow(now) {
  return cacheGet(
    `SELECT COUNT(*) AS n,
            COALESCE(SUM(hits), 0) AS h,
            COALESCE(SUM(LENGTH(answer)), 0) AS bytes,
            COALESCE(SUM(emb IS NOT NULL AND emb <> ''), 0) AS e,
            COALESCE(SUM(CASE WHEN pinned = 1 OR IFNULL(source, 'auto') = 'manual' THEN 1 ELSE 0 END), 0) AS pinned
     FROM qa_cache
     WHERE ${VISIBLE}`,
    now,
  );
}

export async function listTop(now, limit = 25) {
  const n = Math.max(1, Math.min(200, Number(limit) || 25));
  return cacheAll(
    `SELECT id, lang, question, hits, web, created_at, last_hit, expires_at, pinned, source
     FROM qa_cache
     WHERE ${VISIBLE}
     ORDER BY (pinned = 1 OR IFNULL(source, 'auto') = 'manual') DESC, hits DESC, COALESCE(last_hit, created_at) DESC
     LIMIT ${n}`,
    now,
  );
}

export { FAR_FUTURE };

export async function initCacheDb() {
  if (initTried) return usingMysql();
  initTried = true;
  await ensureLibsqlSchema();
  if (!mysqlConfigured()) return false;
  try {
    pool = await createMysqlPool();
    const conn = await pool.getConnection();
    try {
      await ensureMysqlSchema(conn);
    } finally {
      conn.release();
    }
    mysqlReady = true;
    mysqlError = null;
    console.log('Antwort-Speicher: MySQL (TiDB)');
    return true;
  } catch (err) {
    mysqlReady = false;
    mysqlError = err.message;
    pool = null;
    console.error('Antwort-Speicher: MySQL nicht erreichbar, nutze libSQL:', err.message);
    return false;
  }
}

await initCacheDb();
