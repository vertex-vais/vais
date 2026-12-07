// ApeX Bot 0.4: Anmelden in der App (E-Mail + Passwort oder Code), Modelle pro Bot, Start-Frage eines neuen Bots,
// Routinen (Zeitplan pro Bot), Server hinzufügen (einmaliger Befehl mit --claim), Nutzung.
// Antworten nennen nie Modelle oder Anbieter. Geheimnisse (Schlüssel, Tokens) verlassen den Server nie im Klartext.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { HttpError, wrap, verifyLogin, sendLoginCode, verifyLoginCode } from './auth.js';
import { canUseApexBot } from './plans.js';

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const clean = (v, max = 4000) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const MAX_DEVICES = 5;
export const CLAIM_TTL_MS = 15 * 60 * 1000;

for (const col of ["model TEXT NOT NULL DEFAULT 'apex'", 'face INTEGER NOT NULL DEFAULT 0']) {
  try { await run(`ALTER TABLE apex_bots ADD COLUMN ${col}`); } catch { /* gibt es schon */ }
}
try { await run("ALTER TABLE desktop_devices ADD COLUMN kind TEXT NOT NULL DEFAULT 'pc'"); } catch { /* gibt es schon */ }
try { await run('ALTER TABLE desktop_queue ADD COLUMN routine_id INTEGER NOT NULL DEFAULT 0'); } catch { /* gibt es schon */ }

await run(`CREATE TABLE IF NOT EXISTS apex_routines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  bot_id INTEGER NOT NULL DEFAULT 0,
  device_id INTEGER,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  repeat TEXT NOT NULL,
  time TEXT NOT NULL,
  weekday INTEGER,
  date TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run INTEGER,
  last_run INTEGER,
  created_at INTEGER NOT NULL
)`);
await run('CREATE INDEX IF NOT EXISTS apex_routines_due ON apex_routines (enabled, next_run)');
await run(`CREATE TABLE IF NOT EXISTS desktop_claims (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  device_id INTEGER,
  created_at INTEGER NOT NULL
)`);

// ── Zeitplan (deutsche Zeit) ──────────────────────────────────────
const TZ = 'Europe/Berlin';
const validTz = (tz) => { try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true; } catch { return false; } };
// Zeitzone eines Kontos für Routinen: Servereinstellung, bei „auto“ die gemeldete Zeitzone des PCs, sonst Berlin.
export async function userTz(userId) {
  const { serverPrefs } = await import('./desktopServer.js');
  const tz = (await serverPrefs(userId).catch(() => ({}))).timezone;
  if (tz && tz !== 'auto' && validTz(tz)) return tz;
  const d = await get("SELECT tz FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL AND tz IS NOT NULL AND tz != '' ORDER BY last_seen DESC", userId).catch(() => null);
  return d?.tz && validTz(d.tz) ? d.tz : TZ;
}
function berlinParts(ms, tz = TZ) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, wd };
}
// Wandelt Datum + Uhrzeit in Berlin in einen Zeitstempel um (Sommer-/Winterzeit eingerechnet)
export function berlinToMs(y, m, d, h, min, tz = TZ) {
  let guess = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 3; i++) {
    const p = berlinParts(guess, tz);
    const diff = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Date.UTC(y, m - 1, d, h, min);
    if (!diff) break;
    guess -= diff;
  }
  return guess;
}
export const cleanTime = (v) => (/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(v ?? '').trim()) ? String(v).trim().padStart(5, '0') : null);
export function nextRun(r, now = Date.now(), tz = TZ) {
  const time = cleanTime(r.time);
  if (!time) return null;
  const [h, min] = time.split(':').map(Number);
  if (r.repeat === 'once') {
    const m = String(r.date ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const at = berlinToMs(+m[1], +m[2], +m[3], h, min, tz);
    return at > now ? at : null;
  }
  const today = berlinParts(now, tz);
  for (let add = 0; add < 8; add++) {
    const base = new Date(Date.UTC(today.y, today.m - 1, today.d + add, 12));
    const at = berlinToMs(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, min, tz);
    if (at <= now) continue;
    if (r.repeat === 'weekly' && berlinParts(at, tz).wd !== Number(r.weekday)) continue;
    return at;
  }
  return null;
}
const WD = () => [t('Sonntag', 'Sunday'), t('Montag', 'Monday'), t('Dienstag', 'Tuesday'), t('Mittwoch', 'Wednesday'), t('Donnerstag', 'Thursday'), t('Freitag', 'Friday'), t('Samstag', 'Saturday')];
export function routineCard(r) {
  const pills = r.repeat === 'once'
    ? [t('Einmal', 'Once'), t('am', 'on'), String(r.date || ''), t('um', 'at'), r.time]
    : r.repeat === 'weekly'
      ? [t('Wöchentlich', 'Weekly'), t('an', 'on'), WD()[Number(r.weekday) || 0], t('um', 'at'), r.time]
      : [t('Täglich', 'Daily'), t('an', 'on'), t('Jeden Tag', 'Every day'), t('um', 'at'), r.time];
  return { routineId: Number(r.id), name: r.name, pills, nextRun: r.next_run ? Number(r.next_run) : null, enabled: !!Number(r.enabled ?? 1) };
}
function publicRoutine(r) {
  return {
    id: Number(r.id), botId: Number(r.bot_id) || 0, name: r.name, prompt: r.prompt, repeat: r.repeat, time: r.time,
    weekday: r.weekday == null ? null : Number(r.weekday), date: r.date || null, enabled: !!Number(r.enabled),
    nextRun: r.next_run ? Number(r.next_run) : null, lastRun: r.last_run ? Number(r.last_run) : null, card: routineCard(r),
  };
}
export async function createRoutine(userId, input = {}) {
  const repeat = ['once', 'daily', 'weekly'].includes(input.repeat) ? input.repeat : 'daily';
  const time = cleanTime(input.time);
  if (!time) throw new HttpError(400, t('Bitte gib eine Uhrzeit wie 7:00 an.', 'Please give a time like 7:00.'));
  const name = clean(input.name, 60);
  const prompt = clean(input.prompt, 2000);
  if (!name || !prompt) throw new HttpError(400, t('Name und Aufgabe der Routine fehlen.', 'Routine name and task are missing.'));
  const date = repeat === 'once' ? String(input.date ?? '').slice(0, 10) : null;
  const weekday = repeat === 'weekly' ? Math.max(0, Math.min(6, Number(input.weekday) || 0)) : null;
  const n = Number((await get('SELECT COUNT(*) n FROM apex_routines WHERE user_id = ?', userId))?.n ?? 0);
  if (n >= 50) throw new HttpError(400, t('Höchstens 50 Routinen.', 'At most 50 routines.'));
  const draft = { repeat, time, date, weekday };
  const next = nextRun(draft, Date.now(), await userTz(userId));
  if (!next) throw new HttpError(400, t('Dieser Zeitpunkt liegt in der Vergangenheit.', 'That time is in the past.'));
  await run('INSERT INTO apex_routines (user_id, bot_id, device_id, name, prompt, repeat, time, weekday, date, enabled, next_run, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
    userId, Number(input.botId) || 0, Number(input.deviceId) || null, name, prompt, repeat, time, weekday, date, next, Date.now());
  const row = await get('SELECT * FROM apex_routines WHERE user_id = ? ORDER BY id DESC', userId);
  return publicRoutine(row);
}

// Fällige Routinen starten: als Auftrag an den Bot auf dem verbundenen PC/Server.
let ticking = false;
export async function tickRoutines(now = Date.now(), { deviceOnline, enqueue } = {}) {
  if (ticking) return 0;
  ticking = true;
  let started = 0;
  try {
    const due = await all('SELECT * FROM apex_routines WHERE enabled = 1 AND next_run IS NOT NULL AND next_run <= ? ORDER BY next_run LIMIT 20', now);
    for (const r of due) {
      const next = r.repeat === 'once' ? null : nextRun(r, now + 60_000, await userTz(r.user_id));
      await run('UPDATE apex_routines SET last_run = ?, next_run = ?, enabled = ? WHERE id = ?', now, next, next ? 1 : 0, r.id);
      const devices = await all("SELECT d.*, u.email FROM desktop_devices d JOIN users u ON u.id = d.user_id WHERE d.user_id = ? AND d.revoked_at IS NULL ORDER BY (d.id = ?) DESC, d.last_seen DESC", r.user_id, Number(r.device_id) || 0);
      const device = devices.find((d) => deviceOnline(d.id)) ?? devices[0];
      if (!device) continue;
      const user = await get('SELECT id, email, role, plan, plan_until, test_mode FROM users WHERE id = ?', r.user_id);
      if (!user || !canUseApexBot(user)) continue;
      await enqueue({ user, device, bot: { id: Number(r.bot_id) || 0 }, text: t(`Routine „${r.name}“: ${r.prompt}`, `Routine “${r.name}”: ${r.prompt}`), routineId: Number(r.id) });
      started++;
    }
  } finally { ticking = false; }
  return started;
}

// ── Start-Frage eines neuen Bots („Womit fangen wir an?“) ───────
const IDEAS = [
  [/post|mail|inbox|e-?mail/i, [['Posteingang sortieren', 'Wichtige Mails finden und den Rest ordnen.'], ['Antworten vorbereiten', 'Entwürfe für offene Mails schreiben.'], ['Nachfass-Liste', 'Zeigt, wo noch eine Antwort fehlt.']]],
  [/reise|trip|urlaub|travel|flug/i, [['Reise planen', 'Ziel, Zeitraum und Budget festlegen.'], ['Optionen vergleichen', 'Flüge, Züge und Unterkünfte nebeneinander.'], ['Packliste', 'Eine passende Liste für die nächste Reise.']]],
  [/einkauf|shop|preis|kauf/i, [['Produkt finden', 'Passende Angebote suchen und vergleichen.'], ['Preis prüfen', 'Ob sich Warten auf einen Rabatt lohnt.'], ['Einkaufsliste', 'Eine Liste für die Woche zusammenstellen.']]],
  [/lern|schule|uni|study|prüfung/i, [['Lernplan', 'Stoff bis zur Prüfung sinnvoll aufteilen.'], ['Erklären lassen', 'Ein Thema einfach erklärt bekommen.'], ['Abfragen', 'Kurze Fragen zum Üben.']]],
];
export function startOptions(name = '', prompt = '') {
  const text = `${name} ${prompt}`;
  const hit = IDEAS.find(([re]) => re.test(text));
  const base = hit ? hit[1] : [
    ['Erste Aufgabe', prompt ? `Direkt loslegen: ${clean(prompt, 60)}` : 'Sag mir, was als Erstes erledigt werden soll.'],
    ['Überblick verschaffen', 'Ich schaue mir an, was du schon hast, und schlage Schritte vor.'],
    ['Plan erstellen', 'Ein kurzer Plan mit den nächsten Schritten.'],
  ];
  const options = base.slice(0, 2).map(([title, desc], i) => ({ key: 'ABC'[i], title: t(title, title), desc: t(desc, desc) }));
  options.push({ key: 'C', title: t('Jeden Tag erinnern', 'Daily check-in'), desc: t('Eine Routine, die sich täglich meldet.', 'A routine that checks in every day.'), recurring: true });
  options.push({ key: 'D', title: t('Etwas anderes', 'Something else'), desc: t('Schreib selbst, womit wir anfangen.', 'Write what we should start with.'), free: true });
  const intro = t(`Hi, ich bin ${name || 'dein neuer Bot'}.${prompt ? ` Ich helfe dir bei: ${clean(prompt, 120)}.` : ''} Womit fangen wir an?`,
    `Hi, I'm ${name || 'your new bot'}.${prompt ? ` I help you with: ${clean(prompt, 120)}.` : ''} Where shall we start?`);
  return { intro, options };
}

export function registerDesktopPlus(desktop, h) {
  const { botAccess, botUser, limit, cleanName, sendToDevice, deviceOnline, publicDeviceRow } = h;

  async function newDevice(userId, name, kind = 'pc') {
    const user = await get('SELECT id, email, role, plan, plan_until, test_mode FROM users WHERE id = ?', userId);
    if (!user || !canUseApexBot(user)) throw new HttpError(403, t('Bitte melde dich bei ApeX an.', 'Please sign in to ApeX.'));
    const n = Number((await get('SELECT COUNT(*) n FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL', userId))?.n ?? 0);
    if (n >= MAX_DEVICES) throw new HttpError(400, t(`Höchstens ${MAX_DEVICES} Geräte. Trenne zuerst eins (Webseite → ApeX Bot → Geräte).`, `At most ${MAX_DEVICES} devices. Disconnect one first.`));
    const token = `apxd_${randomBytes(32).toString('base64url')}`;
    await run('INSERT INTO desktop_devices (user_id, name, token_hash, created_at, last_seen, revoked_at, preview_enabled, permission, kind) VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)',
      userId, cleanName(name), sha(token), Date.now(), Date.now(), 'ask', kind);
    const row = await get('SELECT id FROM desktop_devices WHERE token_hash = ?', sha(token));
    return { token, user: user.email, device: cleanName(name), deviceId: Number(row?.id) };
  }

  // Anmelden in der App: Gerät wird automatisch mit dem Konto verbunden (Code-Kopplung bleibt als Ersatz).
  desktop.post('/login', wrap(async (req, res) => {
    limit(`login:${req.ip}`, 20, 10 * 60 * 1000);
    const userId = await verifyLogin(req.body?.email, req.body?.password);
    res.json(await newDevice(userId, req.body?.name));
  }));
  desktop.post('/login/code/start', wrap(async (req, res) => {
    limit(`logincode:${req.ip}`, 6, 60 * 60 * 1000);
    res.json(await sendLoginCode(req.body?.email, req));
  }));
  desktop.post('/login/code', wrap(async (req, res) => {
    limit(`logincodeok:${req.ip}`, 20, 10 * 60 * 1000);
    const userId = await verifyLoginCode(req.body?.email, req.body?.code);
    res.json(await newDevice(userId, req.body?.name));
  }));

  // Modelle für die Bot-Auswahl: ApeX (Standard) und die eigenen Verbindungen (nur Bezeichnung, nie der Schlüssel)
  desktop.get('/models', botAccess, wrap(async (req, res) => {
    const rows = await all("SELECT id, provider, label, model_name, use_for, last4 FROM user_api_keys WHERE user_id = ? AND enabled = 1 AND admin_disabled = 0 AND provider != 'cursor' ORDER BY id", req.user.id);
    const own = rows.filter((r) => r.use_for !== 'chat').map((r) => ({ id: `own:${Number(r.id)}`, name: r.label || r.provider, provider: r.provider, model: r.model_name || null, last4: r.last4 }));
    res.json({ models: [{ id: 'apex', name: 'ApeX', default: true }, ...own] });
  }));

  // Eigene KI verbinden (aus der App): Schlüssel wird geprüft und nur verschlüsselt gespeichert, nie zurückgegeben.
  desktop.post('/keys', botAccess, wrap(async (req, res) => {
    limit(`keys:${req.user.id}`, 20, 60 * 60 * 1000);
    const { addOwnKey, keyLimitFor } = await import('./userKeys.js');
    const b = req.body ?? {};
    const out = await addOwnKey(req.user.id, { provider: String(b.provider ?? ''), label: b.label, key: b.key, baseUrl: b.baseUrl, model: b.model, useFor: b.useFor || 'all' }, { limit: keyLimitFor(req.user) });
    res.json({ ok: true, key: { id: Number(out.key?.id), provider: out.key?.provider, label: out.key?.label, last4: out.key?.last4 } });
  }));
  desktop.delete('/keys/:id', botAccess, wrap(async (req, res) => {
    const { removeOwnKey } = await import('./userKeys.js');
    await removeOwnKey(req.user.id, Number(req.params.id));
    await run("UPDATE apex_bots SET model = 'apex' WHERE user_id = ? AND model = ?", req.user.id, `own:${Number(req.params.id)}`);
    res.json({ ok: true });
  }));
  // Letzte Nachricht pro Bot (Liste: Zeit + Vorschau + ungelesen)
  desktop.get('/bots/last', botAccess, wrap(async (req, res) => {
    const devId = Number(req.query.deviceId || req.device?.id) || 0;
    const rows = await all(`SELECT m.bot_id, m.id, m.role, m.text, m.kind, m.created_at FROM desktop_messages m
      JOIN (SELECT bot_id, MAX(id) mid FROM desktop_messages WHERE user_id = ? AND device_id = ? AND kind IN ('text','question','routine','update') GROUP BY bot_id) x ON x.mid = m.id`, req.user.id, devId);
    res.json({ last: rows.map((r) => ({ botId: Number(r.bot_id) || 0, id: Number(r.id), role: r.role, text: String(r.text).slice(0, 140), kind: r.kind, created: Number(r.created_at) })) });
  }));

  // Nutzung (Funken-Zähler in der Icon-Leiste)
  desktop.get('/usage', botAccess, wrap(async (req, res) => {
    const { usageOf } = await import('./limits.js');
    const u = await usageOf(req.user).catch(() => null);
    const routines = Number((await get('SELECT COUNT(*) n FROM apex_routines WHERE user_id = ? AND enabled = 1', req.user.id))?.n ?? 0);
    res.json({ unlimited: !!u?.unlimited, used: u?.credits?.used ?? 0, limit: u?.credits?.limit ?? null, left: u?.credits?.left ?? null, percent: u?.percent ?? 0, resetsAt: u?.resetsAt ?? null, routines });
  }));

  // Routinen
  desktop.get('/routines', botAccess, wrap(async (req, res) => {
    const rows = await all('SELECT * FROM apex_routines WHERE user_id = ? ORDER BY id DESC', req.user.id);
    res.json({ routines: rows.map(publicRoutine) });
  }));
  desktop.post('/routines', botAccess, wrap(async (req, res) => {
    limit(`routines:${req.user.id}`, 40, 60 * 60 * 1000);
    const want = Number(req.body?.deviceId) || 0;
    const okDev = want ? await get('SELECT id FROM desktop_devices WHERE id = ? AND user_id = ? AND revoked_at IS NULL', want, req.user.id) : null;
    const r = await createRoutine(req.user.id, { ...req.body, deviceId: okDev ? want : req.device?.id });
    res.json({ routine: r });
  }));
  desktop.patch('/routines/:id', botAccess, wrap(async (req, res) => {
    const row = await get('SELECT * FROM apex_routines WHERE id = ? AND user_id = ?', Number(req.params.id), req.user.id);
    if (!row) throw new HttpError(404, t('Routine nicht gefunden.', 'Routine not found.'));
    const enabled = req.body?.enabled === undefined ? !!Number(row.enabled) : !!req.body.enabled;
    const next = enabled ? nextRun(row, Date.now(), await userTz(req.user.id)) : null;
    await run('UPDATE apex_routines SET enabled = ?, next_run = ? WHERE id = ?', enabled && next ? 1 : 0, next, row.id);
    res.json({ routine: publicRoutine(await get('SELECT * FROM apex_routines WHERE id = ?', row.id)) });
  }));
  desktop.delete('/routines/:id', botAccess, wrap(async (req, res) => {
    await run('DELETE FROM apex_routines WHERE id = ? AND user_id = ?', Number(req.params.id), req.user.id);
    res.json({ ok: true });
  }));

  // Server hinzufügen: einmaliger Befehl. Gespeichert wird nur der Hash; abholbar genau einmal, 15 Minuten gültig.
  desktop.post('/claim/new', botAccess, wrap(async (req, res) => {
    limit(`claimnew:${req.user.id}`, 20, 60 * 60 * 1000);
    await run('DELETE FROM desktop_claims WHERE expires_at < ? AND used_at IS NULL', Date.now() - CLAIM_TTL_MS);
    const id = randomBytes(9).toString('base64url');
    const code = `apxc_${randomBytes(18).toString('base64url')}`;
    const expiresAt = Date.now() + CLAIM_TTL_MS;
    await run('INSERT INTO desktop_claims (id, user_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', id, req.user.id, sha(code), expiresAt, Date.now());
    res.json({ id, code, expiresAt });
  }));
  desktop.get('/claim/:id', botAccess, wrap(async (req, res) => {
    const row = await get('SELECT * FROM desktop_claims WHERE id = ? AND user_id = ?', String(req.params.id), req.user.id);
    if (!row) throw new HttpError(404, t('Befehl nicht gefunden.', 'Command not found.'));
    const d = row.device_id ? await get('SELECT * FROM desktop_devices WHERE id = ?', row.device_id) : null;
    res.json({ connected: !!d, online: d ? deviceOnline(d.id) : false, device: d ? publicDeviceRow(d) : null, expiresAt: Number(row.expires_at), used: !!row.used_at });
  }));
  // Vom Server aufgerufen (install.sh --claim): kein Login, nur der einmalige Code.
  desktop.post('/claim', wrap(async (req, res) => {
    limit(`claim:${req.ip}`, 10, 10 * 60 * 1000);
    const code = String(req.body?.code ?? '').trim();
    if (!/^apxc_[\w-]{20,40}$/.test(code)) throw new HttpError(400, t('Ungültiger Befehl.', 'Invalid command.'));
    const row = await get('SELECT * FROM desktop_claims WHERE code_hash = ?', sha(code));
    if (!row || !sameHash(sha(code), row.code_hash)) throw new HttpError(404, t('Der Befehl ist ungültig. Hol in ApeX Bot einen neuen.', 'This command is invalid. Get a new one in ApeX Bot.'));
    if (row.used_at) throw new HttpError(410, t('Der Befehl wurde schon benutzt. Hol in ApeX Bot einen neuen.', 'This command was already used. Get a new one in ApeX Bot.'));
    if (Number(row.expires_at) < Date.now()) throw new HttpError(410, t('Der Befehl ist abgelaufen. Hol in ApeX Bot einen neuen.', 'This command has expired. Get a new one in ApeX Bot.'));
    const done = await run('UPDATE desktop_claims SET used_at = ? WHERE id = ? AND used_at IS NULL', Date.now(), row.id);
    if (done?.rowsAffected === 0) throw new HttpError(410, t('Der Befehl wurde schon benutzt.', 'This command was already used.'));
    const out = await newDevice(Number(row.user_id), req.body?.name || 'Server', 'server');
    await run('UPDATE desktop_claims SET device_id = ? WHERE id = ?', out.deviceId, row.id);
    res.json(out);
  }));

  // Fällige Routinen jede halbe Minute
  if (process.env.NODE_ENV !== 'test-no-timers') {
    setInterval(() => {
      import('./desktopBot.js').then((m) => tickRoutines(Date.now(), { deviceOnline, enqueue: m.enqueueBotMessage })).catch((e) => console.error('Routinen:', e.message));
    }, 30_000).unref();
  }
  void sendToDevice; void botUser;
}
