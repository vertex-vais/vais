// ApeX Bot – Tresor (Passwörter/Zugangsdaten für Bots) und Import aus anderen Werkzeugen.
// Tresor: Geheimnisse liegen nur verschlüsselt auf dem Server (AES-256-GCM). Keine Route gibt sie im Klartext zurück –
// Bots können einen Eintrag nur über das Werkzeug „use_secret“ am PC eintippen lassen (mit Rückfrage, protokolliert, maskiert).
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { HttpError, wrap } from './auth.js';
import { encryptSecret, decryptSecret, encryptionSource } from './providerKeys.js';
import { audit, addMemory } from './desktopMore.js';

const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const u = (req) => Number(req.user.id);
export const VAULT_LIMIT = 100;
const KINDS = ['login', 'password', 'key', 'note'];

await run(`CREATE TABLE IF NOT EXISTS apex_vault (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
  login TEXT, site TEXT, secret TEXT NOT NULL, hint TEXT, bots TEXT, ask INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, used_at INTEGER, uses INTEGER NOT NULL DEFAULT 0)`);
await run('CREATE INDEX IF NOT EXISTS apex_vault_user ON apex_vault (user_id)');

// Nur die letzten zwei Zeichen als Hinweis – nie mehr.
export const hintOf = (s) => { const v = String(s ?? ''); return v.length >= 8 ? `••••${v.slice(-2)}` : '••••'; };
const botsOf = (raw) => { try { const v = JSON.parse(raw || 'null'); return Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : null; } catch { return null; } };
const pub = (r) => ({ id: Number(r.id), name: r.name, kind: r.kind, login: r.login || '', site: r.site || '', hint: r.hint || '••••', bots: botsOf(r.bots), ask: !!Number(r.ask), created: Number(r.created_at), updated: Number(r.updated_at), usedAt: r.used_at ? Number(r.used_at) : null, uses: Number(r.uses) || 0 });
const mayUse = (r, botId) => { const b = botsOf(r.bots); return !b || b.includes(Number(botId) || 0); };

function checkStorage() {
  if (process.env.NODE_ENV === 'production' && encryptionSource() === 'fallback') throw new HttpError(503, t('Der Tresor ist auf diesem Server noch nicht eingerichtet.', 'The vault is not set up on this server yet.'));
}

// Für den Bot: nur Namen (nie Inhalte), die dieser Bot nutzen darf.
export async function vaultNames(userId, botId) {
  const rows = await all('SELECT name, kind, site, bots FROM apex_vault WHERE user_id = ? ORDER BY name', userId);
  return rows.filter((r) => mayUse(r, botId)).map((r) => ({ name: r.name, kind: r.kind, site: r.site || '' }));
}
// Für das Eintippen am PC: Klartext nur intern, nie in Antworten/Protokollen.
export async function vaultTake(userId, botId, name, field = 'secret') {
  const r = await get('SELECT * FROM apex_vault WHERE user_id = ? AND lower(name) = lower(?)', userId, clean(name, 80));
  if (!r) return { ok: false, error: t('Diesen Tresor-Eintrag gibt es nicht.', 'This vault entry does not exist.') };
  if (!mayUse(r, botId)) return { ok: false, error: t('Dieser Bot darf den Eintrag nicht nutzen.', 'This bot may not use this entry.') };
  const value = field === 'login' ? (r.login || '') : decryptSecret(r.secret);
  if (!value) return { ok: false, error: t('Der Eintrag konnte nicht gelesen werden.', 'The entry could not be read.') };
  return { ok: true, value, name: r.name, ask: !!Number(r.ask), id: Number(r.id), field };
}
export async function vaultUsed(userId, id, name, botName, allowed) {
  if (allowed) await run('UPDATE apex_vault SET used_at = ?, uses = uses + 1 WHERE id = ? AND user_id = ?', Date.now(), id, userId);
  await audit(userId, `vault:${allowed ? 'genutzt' : 'abgelehnt'}:${name} (${botName})`);
}

export function registerDesktopVault(desktop, { botAccess, limit }) {
  const ownerOnly = (req) => { if (req.asMember) throw new HttpError(403, t('Den Tresor sieht nur der Besitzer.', 'Only the owner can see the vault.')); };
  desktop.get('/vault', botAccess, wrap(async (req, res) => {
    ownerOnly(req);
    const rows = await all('SELECT * FROM apex_vault WHERE user_id = ? ORDER BY name', u(req));
    res.json({ entries: rows.map(pub), limit: VAULT_LIMIT, kinds: KINDS, secure: encryptionSource() !== 'fallback' });
  }));
  const body = (b) => ({
    name: clean(b?.name, 80), kind: KINDS.includes(b?.kind) ? b.kind : 'login', login: clean(b?.login, 200), site: clean(b?.site, 200),
    bots: Array.isArray(b?.bots) ? [...new Set(b.bots.map(Number).filter((n) => Number.isInteger(n) && n >= 0))].slice(0, 50) : null,
    ask: b?.ask === undefined ? true : !!b.ask,
  });
  desktop.post('/vault', botAccess, wrap(async (req, res) => {
    ownerOnly(req); checkStorage();
    limit(`vault:${u(req)}`, 60, 3600_000);
    const x = body(req.body); const secret = String(req.body?.secret ?? '');
    if (!x.name) throw new HttpError(400, t('Bitte gib dem Eintrag einen Namen.', 'Please name the entry.'));
    if (!secret || secret.length > 4000) throw new HttpError(400, t('Bitte gib das Geheimnis ein (höchstens 4000 Zeichen).', 'Please enter the secret (at most 4000 characters).'));
    if (Number((await get('SELECT COUNT(*) n FROM apex_vault WHERE user_id = ?', u(req)))?.n ?? 0) >= VAULT_LIMIT) throw new HttpError(400, t(`Höchstens ${VAULT_LIMIT} Einträge.`, `At most ${VAULT_LIMIT} entries.`));
    if (await get('SELECT id FROM apex_vault WHERE user_id = ? AND lower(name) = lower(?)', u(req), x.name)) throw new HttpError(400, t('Es gibt schon einen Eintrag mit diesem Namen.', 'An entry with this name already exists.'));
    const now = Date.now();
    await run('INSERT INTO apex_vault (user_id, name, kind, login, site, secret, hint, bots, ask, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      u(req), x.name, x.kind, x.login, x.site, encryptSecret(secret), hintOf(secret), x.bots ? JSON.stringify(x.bots) : null, x.ask ? 1 : 0, now, now);
    await audit(u(req), `vault:angelegt:${x.name}`);
    res.json({ ok: true });
  }));
  desktop.patch('/vault/:id', botAccess, wrap(async (req, res) => {
    ownerOnly(req);
    const r = await get('SELECT * FROM apex_vault WHERE id = ? AND user_id = ?', Number(req.params.id), u(req));
    if (!r) throw new HttpError(404, t('Eintrag nicht gefunden.', 'Entry not found.'));
    const b = req.body ?? {}; const x = body({ ...pub(r), ...b });
    if (!x.name) throw new HttpError(400, t('Bitte gib dem Eintrag einen Namen.', 'Please name the entry.'));
    if (x.name.toLowerCase() !== String(r.name).toLowerCase() && await get('SELECT id FROM apex_vault WHERE user_id = ? AND lower(name) = lower(?)', u(req), x.name)) throw new HttpError(400, t('Es gibt schon einen Eintrag mit diesem Namen.', 'An entry with this name already exists.'));
    let secret = r.secret; let hint = r.hint;
    if (b.secret !== undefined && String(b.secret)) {
      checkStorage();
      if (String(b.secret).length > 4000) throw new HttpError(400, t('Höchstens 4000 Zeichen.', 'At most 4000 characters.'));
      secret = encryptSecret(String(b.secret)); hint = hintOf(b.secret);
    }
    await run('UPDATE apex_vault SET name = ?, kind = ?, login = ?, site = ?, secret = ?, hint = ?, bots = ?, ask = ?, updated_at = ? WHERE id = ?',
      x.name, x.kind, x.login, x.site, secret, hint, x.bots ? JSON.stringify(x.bots) : null, x.ask ? 1 : 0, Date.now(), r.id);
    await audit(u(req), `vault:geändert:${x.name}${b.secret ? ' (neues Geheimnis)' : ''}`);
    res.json({ ok: true });
  }));
  desktop.delete('/vault/:id', botAccess, wrap(async (req, res) => {
    ownerOnly(req);
    const r = await get('SELECT name FROM apex_vault WHERE id = ? AND user_id = ?', Number(req.params.id), u(req));
    if (r) { await run('DELETE FROM apex_vault WHERE id = ? AND user_id = ?', Number(req.params.id), u(req)); await audit(u(req), `vault:gelöscht:${r.name}`); }
    res.json({ ok: true });
  }));

  // Import aus anderen Werkzeugen (die App liest die Dateien lokal und schickt nur Name/Anweisungen/Erinnerungen/Fähigkeiten).
  desktop.post('/import/simple', botAccess, wrap(async (req, res) => {
    if (req.asMember) throw new HttpError(403, t('Nur der Besitzer kann importieren.', 'Only the owner can import.'));
    limit(`import:${u(req)}`, 20, 3600_000);
    const src = clean(req.body?.source, 40) || 'Import';
    const bots = (Array.isArray(req.body?.bots) ? req.body.bots : []).slice(0, 10).map((b) => ({
      name: clean(b?.name, 60), description: clean(b?.description, 400), instructions: String(b?.instructions ?? '').replace(/\u0000/g, '').slice(0, 8000),
      memories: (Array.isArray(b?.memories) ? b.memories : []).map((m) => clean(m, 300)).filter((m) => m.length > 2).slice(0, 100),
      skills: (Array.isArray(b?.skills) ? b.skills : []).map((s) => ({ title: clean(s?.title, 80), steps: String(s?.steps ?? '').slice(0, 4000) })).filter((s) => s.title).slice(0, 50),
    })).filter((b) => b.name);
    if (!bots.length) throw new HttpError(400, t('In der Auswahl wurde nichts zum Importieren gefunden.', 'Nothing to import was found in the selection.'));
    const preview = { source: src, bots: bots.map((b) => b.name), memories: bots.reduce((n, b) => n + b.memories.length, 0), skills: bots.reduce((n, b) => n + b.skills.length, 0) };
    if (!req.body?.apply) return res.json({ preview });
    const have = Number((await get('SELECT COUNT(*) n FROM apex_bots WHERE user_id = ? AND deleted_at IS NULL', u(req)))?.n ?? 0);
    if (have + bots.length > 30) throw new HttpError(400, t('Zu viele Bots (höchstens 30).', 'Too many bots (at most 30).'));
    const created = [];
    for (const b of bots) {
      const now = Date.now();
      const ins = await run('INSERT INTO apex_bots (user_id, name, title, description, instructions, color, face, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        u(req), b.name, '', b.description, b.instructions, '#8b5cf6', 2, now, now);
      const id = Number(ins.lastInsertRowid);
      for (const m of b.memories) await addMemory(u(req), id, m).catch(() => {});
      for (const s of b.skills) await run("INSERT INTO apex_bot_skills (user_id, bot_id, title, steps, status, uses, created_at) VALUES (?, ?, ?, ?, 'on', 0, ?)", u(req), id, s.title, s.steps, now).catch(() => {});
      created.push({ id, name: b.name });
    }
    await audit(u(req), `import:${src}: ${created.length} Bots`);
    res.json({ ok: true, preview, created });
  }));
}
