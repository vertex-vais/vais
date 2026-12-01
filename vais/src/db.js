import { createClient } from '@libsql/client';
import { mkdirSync } from 'node:fs';

// Online: Turso-Datenbank (DATABASE_URL + DATABASE_TOKEN).
// Lokal ohne Einstellungen: Datei data/vais.db
const url = process.env.DATABASE_URL || 'file:data/vais.db';
if (url.startsWith('file:')) mkdirSync('data', { recursive: true });

const client = createClient({ url, authToken: process.env.DATABASE_TOKEN || undefined });

export const get = async (sql, ...args) => (await client.execute({ sql, args })).rows[0];
export const run = (sql, ...args) => client.execute({ sql, args });

await client.batch([
  `CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT    NOT NULL UNIQUE,
    password_hash TEXT    NOT NULL,
    verified      INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL
  )`,
  // Einmal-Codes für E-Mail-Bestätigung ('verify') und Passwort-Reset ('reset')
  `CREATE TABLE IF NOT EXISTS codes (
    email      TEXT    NOT NULL,
    purpose    TEXT    NOT NULL,
    code_hash  TEXT    NOT NULL,
    expires_at INTEGER NOT NULL,
    sent_at    INTEGER NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (email, purpose)
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT    PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  // Ein Chat: 'battle' (2 anonyme Modelle), 'sxs' (2 gewählte), 'direct' (1 Modell)
  // winner: 'a' | 'b' | 'tie' | 'bad' – Grundlage für eine spätere Bestenliste
  `CREATE TABLE IF NOT EXISTS chats (
    id         TEXT    PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    mode       TEXT    NOT NULL,
    model_a    TEXT    NOT NULL,
    model_b    TEXT,
    winner     TEXT,
    voted_at   INTEGER,
    created_at INTEGER NOT NULL
  )`,
  // Verlauf: eine Zeile pro Nachricht. side = -1 für deine Frage, 0/1 für Antwort A/B
  `CREATE TABLE IF NOT EXISTS messages (
    chat_id    TEXT    NOT NULL,
    turn       INTEGER NOT NULL,
    side       INTEGER NOT NULL,
    content    TEXT    NOT NULL,
    status     TEXT    NOT NULL DEFAULT 'done',
    error      TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, turn, side)
  )`,
  'CREATE INDEX IF NOT EXISTS chats_by_user ON chats (user_id, created_at)',
], 'write');

// Spalten, die später dazugekommen sind (bestehende Datenbanken nachrüsten)
for (const [column, type] of [['title', 'TEXT'], ['updated_at', 'INTEGER'], ['modality', 'TEXT'], ['share_id', 'TEXT'], ['renamed', 'INTEGER'], ['pinned', 'INTEGER'], ['folder', 'TEXT'], ['summary', 'TEXT'], ['summary_key', 'TEXT'], ['incognito', 'INTEGER'], ['archived', 'INTEGER']]) {
  try { await client.execute(`ALTER TABLE chats ADD COLUMN ${column} ${type}`); } catch { /* gibt es schon */ }
}

await client.execute('CREATE UNIQUE INDEX IF NOT EXISTS chats_share ON chats (share_id) WHERE share_id IS NOT NULL');
try { await client.execute('ALTER TABLE messages ADD COLUMN meta TEXT'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE messages ADD COLUMN feedback INTEGER'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE messages ADD COLUMN attachments TEXT'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE messages ADD COLUMN feedback_reason TEXT'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE messages ADD COLUMN feedback_text TEXT'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE messages ADD COLUMN feedback_at INTEGER'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN blocked INTEGER'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN daily_limit INTEGER'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN instructions TEXT'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN memory_off INTEGER'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN plan_off INTEGER'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN test_mode INTEGER'); } catch { /* gibt es schon */ } // Testmodus für Admins/Mods (NULL/0 = aus)
// Willkommens-Paket nur einmal pro Konto. Wer schon da war, als es das gab, bekommt es nicht nachträglich.
try {
  await client.execute('ALTER TABLE users ADD COLUMN welcomed INTEGER');
  await client.execute('UPDATE users SET welcomed = 1');
} catch { /* gibt es schon */ }
// Einführungs-Tour nur ein einziges Mal – direkt nach der Registrierung. Alle, die es schon gibt, haben sie gesehen.
try {
  await client.execute('ALTER TABLE users ADD COLUMN tour_seen INTEGER');
  await client.execute('UPDATE users SET tour_seen = 1');
} catch { /* gibt es schon */ }
// Geräte-Liste: wann angemeldet, zuletzt aktiv, welches Gerät (grob, z. B. „iPhone · Safari“)
for (const col of ['created_at INTEGER', 'last_seen INTEGER', 'device TEXT']) {
  try { await client.execute(`ALTER TABLE sessions ADD COLUMN ${col}`); } catch { /* gibt es schon */ }
}
try { await client.execute('ALTER TABLE users ADD COLUMN role TEXT'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN plan TEXT'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN plan_until INTEGER'); } catch { /* gibt es schon */ }
try { await client.execute('ALTER TABLE users ADD COLUMN train_off INTEGER'); } catch { /* gibt es schon */ }

// Mitteilungen vom Admin an alle oder bestimmte Nutzer
await client.execute(`CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`);
await client.execute(`CREATE TABLE IF NOT EXISTS announcement_reads (
  user_id INTEGER NOT NULL,
  ann_id INTEGER NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, ann_id)
)`);

// Gedächtnis von Agent X: kurze Fakten über den Nutzer
await client.execute(`CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`);
await client.execute('CREATE INDEX IF NOT EXISTS memories_user ON memories (user_id)');

// Verbrauch pro Nutzer und Tag (alte Punkte-Tabelle, nur noch zum Aufräumen)
await client.execute(`CREATE TABLE IF NOT EXISTS usage (
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
)`);

// Antworten, die beim letzten Neustart noch liefen, als unterbrochen markieren.
// Bei einem Update läuft der alte Server noch ein paar Minuten weiter und schreibt seine Antworten fertig –
// deshalb nur sehr alte Einträge sofort, den Rest später nachsehen.
const STALE = 12 * 60 * 1000;
const markStale = () => client.execute({ sql: "UPDATE messages SET status = 'error', error = 'Unterbrochen (Server-Neustart).' WHERE status = 'streaming' AND created_at < ?", args: [Date.now() - STALE] }).catch(() => {});
await markStale();
setInterval(markStale, 5 * 60 * 1000).unref();

// Ereignisse für die Admin-Seite (Fehler, Modell-Nutzung) – wird klein gehalten
await client.execute(`CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  model TEXT,
  detail TEXT,
  created_at INTEGER NOT NULL
)`);
await client.execute('CREATE INDEX IF NOT EXISTS events_time ON events (created_at)');
await client.execute('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)');

export async function getSetting(key, fallback = null) {
  const row = await get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : fallback;
}
export const setSetting = (key, value) => run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));

// Ereignis merken (Fehler, Ausfälle …). Alte Einträge räumen wir gelegentlich auf.
let logged = 0;
export async function logEvent(kind, model = null, detail = null) {
  try {
    await run('INSERT INTO events (kind, model, detail, created_at) VALUES (?, ?, ?, ?)', kind, model, detail ? String(detail).slice(0, 500) : null, Date.now());
    if (++logged % 200 === 0) await run('DELETE FROM events WHERE created_at < ?', Date.now() - 30 * 24 * 3600 * 1000);
  } catch { /* Protokoll darf nie stören */ }
}

// Chats eines Nutzers löschen. Abgestimmte Battles bleiben (ohne Inhalt) für die Bestenliste erhalten.
export async function purgeChats(userId, chatId = null) {
  const filter = chatId ? 'id = ? AND user_id = ?' : 'user_id = ?';
  const args = chatId ? [chatId, userId] : [userId];
  await run(`DELETE FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE ${filter})`, ...args);
  await run(`UPDATE chats SET user_id = 0, title = NULL, share_id = NULL WHERE ${filter} AND winner IS NOT NULL`, ...args);
  await run(`DELETE FROM chats WHERE ${filter} AND winner IS NULL`, ...args);
}

export const all = async (sql, ...args) => (await client.execute({ sql, args })).rows;

// Abgelaufene Einträge regelmäßig aufräumen
const cleanup = async () => {
  const now = Date.now();
  await run('DELETE FROM sessions WHERE expires_at < ?', now);
  await run('DELETE FROM codes WHERE expires_at < ?', now);
};
await cleanup();
setInterval(() => cleanup().catch((e) => console.error('Aufräumen fehlgeschlagen:', e.message)), 60 * 60 * 1000).unref();
