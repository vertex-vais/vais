// ApeX Bot – Mitglieder: Einladungscode/-link, Rollen, Limit. Mitglieder bekommen nur, was ihre Rolle erlaubt.
import { randomBytes } from 'node:crypto';
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { HttpError, wrap } from './auth.js';
import { audit } from './desktopMore.js';

export const MEMBER_LIMIT = 3; // inkl. Besitzer: „1 von 3 Mitgliedern“
const DEFAULT_PERMS = ['chat'];
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => [...randomBytes(8)].map((b) => ALPHA[b % ALPHA.length]).join('');
const u = (req) => Number(req.user.id);
const mask = (email) => { const [a, d] = String(email || '').split('@'); return d ? `${a.slice(0, 2)}…@${d}` : '…'; };

await run(`CREATE TABLE IF NOT EXISTS apex_members (owner_id INTEGER NOT NULL, member_id INTEGER NOT NULL, role_id INTEGER, created_at INTEGER NOT NULL, PRIMARY KEY (owner_id, member_id))`);
await run(`CREATE TABLE IF NOT EXISTS apex_invites (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL, code TEXT NOT NULL UNIQUE, role_id INTEGER, uses INTEGER NOT NULL DEFAULT 0, max_uses INTEGER NOT NULL DEFAULT 1, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`);

async function roleOf(ownerId, roleId) {
  if (!roleId) return { id: null, name: 'Mitglied', perms: DEFAULT_PERMS };
  const r = await get('SELECT id, name, perms FROM apex_roles WHERE id = ? AND user_id = ?', roleId, ownerId);
  if (!r) return { id: null, name: 'Mitglied', perms: DEFAULT_PERMS };
  let perms = []; try { perms = JSON.parse(r.perms); } catch { /* leer */ }
  return { id: Number(r.id), name: r.name, perms: Array.isArray(perms) ? perms : [] };
}

// Rechte eines Nutzers auf dem Server (Konto) eines Besitzers. Besitzer: alles.
export async function permsOn(ownerId, userId) {
  if (Number(ownerId) === Number(userId)) return { owner: true, perms: ['chat', 'bots', 'routines', 'pc', 'settings', 'members', 'credits'] };
  const m = await get('SELECT role_id FROM apex_members WHERE owner_id = ? AND member_id = ?', ownerId, userId);
  if (!m) return null;
  const role = await roleOf(ownerId, m.role_id);
  return { owner: false, perms: role.perms, role };
}

export async function memberCount(ownerId) {
  return 1 + Number((await get('SELECT COUNT(*) n FROM apex_members WHERE owner_id = ?', ownerId))?.n ?? 0);
}

export function registerDesktopMembers(desktop, { botAccess, limit }) {
  const webOnly = (req) => { if (req.device) throw new HttpError(403, t('Nur im Browser oder in der App möglich.', 'Only possible in the browser or app.')); };

  desktop.get('/members', botAccess, wrap(async (req, res) => {
    const rows = await all('SELECT m.member_id, m.role_id, m.created_at, us.email FROM apex_members m JOIN users us ON us.id = m.member_id WHERE m.owner_id = ? ORDER BY m.created_at', u(req));
    const members = [];
    for (const r of rows) {
      const role = await roleOf(u(req), r.role_id);
      members.push({ id: Number(r.member_id), email: r.email, roleId: role.id, roleName: role.name, since: Number(r.created_at) });
    }
    const invites = (await all('SELECT id, code, role_id, uses, max_uses, expires_at FROM apex_invites WHERE owner_id = ? AND expires_at > ? AND uses < max_uses ORDER BY id DESC', u(req), Date.now()))
      .map((i) => ({ id: Number(i.id), code: i.code, roleId: i.role_id == null ? null : Number(i.role_id), expires: Number(i.expires_at) }));
    res.json({ owner: { email: req.user.email }, members, invites, used: 1 + members.length, limit: MEMBER_LIMIT });
  }));

  desktop.post('/members/invite', botAccess, wrap(async (req, res) => {
    limit(`invite:${u(req)}`, 20, 3600_000);
    if (await memberCount(u(req)) >= MEMBER_LIMIT) throw new HttpError(400, t(`Höchstens ${MEMBER_LIMIT} Mitglieder (mit dir).`, `At most ${MEMBER_LIMIT} members (including you).`));
    const open = Number((await get('SELECT COUNT(*) n FROM apex_invites WHERE owner_id = ? AND expires_at > ? AND uses < max_uses', u(req), Date.now()))?.n ?? 0);
    if (open >= 5) throw new HttpError(400, t('Höchstens 5 offene Einladungen.', 'At most 5 open invites.'));
    const roleId = req.body?.roleId ? Number(req.body.roleId) : null;
    if (roleId && !(await get('SELECT id FROM apex_roles WHERE id = ? AND user_id = ?', roleId, u(req)))) throw new HttpError(400, t('Rolle nicht gefunden.', 'Role not found.'));
    const days = [1, 7].includes(Number(req.body?.days)) ? Number(req.body.days) : 7;
    const code = newCode();
    const expires = Date.now() + days * 86400_000;
    await run('INSERT INTO apex_invites (owner_id, code, role_id, uses, max_uses, expires_at, created_at) VALUES (?, ?, ?, 0, 1, ?, ?)', u(req), code, roleId, expires, Date.now());
    await audit(u(req), `member:Einladung erstellt (${days} Tage)`);
    res.json({ code, expires, path: `/#join=${code}` });
  }));

  desktop.delete('/members/invites/:id', botAccess, wrap(async (req, res) => {
    await run('DELETE FROM apex_invites WHERE id = ? AND owner_id = ?', Number(req.params.id), u(req));
    await audit(u(req), 'member:Einladung zurückgezogen');
    res.json({ ok: true });
  }));

  desktop.post('/members/join', botAccess, wrap(async (req, res) => {
    webOnly(req);
    limit(`join:${u(req)}`, 10, 3600_000);
    const code = String(req.body?.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    const inv = code ? await get('SELECT * FROM apex_invites WHERE code = ?', code) : null;
    if (!inv || Number(inv.expires_at) < Date.now() || Number(inv.uses) >= Number(inv.max_uses)) throw new HttpError(404, t('Einladung ungültig oder abgelaufen.', 'Invite invalid or expired.'));
    const owner = Number(inv.owner_id);
    if (owner === u(req)) throw new HttpError(400, t('Das ist deine eigene Einladung.', 'This is your own invite.'));
    if (await get('SELECT 1 x FROM apex_members WHERE owner_id = ? AND member_id = ?', owner, u(req))) throw new HttpError(400, t('Du bist schon Mitglied.', 'You are already a member.'));
    if (await memberCount(owner) >= MEMBER_LIMIT) throw new HttpError(400, t('Dieser Server ist voll.', 'This server is full.'));
    await run('UPDATE apex_invites SET uses = uses + 1 WHERE id = ?', inv.id);
    await run('INSERT INTO apex_members (owner_id, member_id, role_id, created_at) VALUES (?, ?, ?, ?)', owner, u(req), inv.role_id, Date.now());
    await audit(owner, `member:${mask(req.user.email)} ist beigetreten`);
    const o = await get('SELECT email FROM users WHERE id = ?', owner);
    res.json({ ok: true, owner: { id: owner, name: mask(o?.email) } });
  }));

  desktop.patch('/members/:id', botAccess, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const roleId = req.body?.roleId ? Number(req.body.roleId) : null;
    if (roleId && !(await get('SELECT id FROM apex_roles WHERE id = ? AND user_id = ?', roleId, u(req)))) throw new HttpError(400, t('Rolle nicht gefunden.', 'Role not found.'));
    const r = await run('UPDATE apex_members SET role_id = ? WHERE owner_id = ? AND member_id = ?', roleId, u(req), id);
    if (!Number(r?.rowsAffected ?? r?.changes ?? 1)) throw new HttpError(404, t('Mitglied nicht gefunden.', 'Member not found.'));
    await audit(u(req), 'member:Rolle geändert');
    res.json({ ok: true });
  }));

  desktop.delete('/members/:id', botAccess, wrap(async (req, res) => {
    await run('DELETE FROM apex_members WHERE owner_id = ? AND member_id = ?', u(req), Number(req.params.id));
    await audit(u(req), 'member:Mitglied entfernt');
    res.json({ ok: true });
  }));

  // Server, in denen ich Mitglied bin (+ PCs, wenn die Rolle „pc“ erlaubt)
  desktop.get('/memberships', botAccess, wrap(async (req, res) => {
    const rows = await all('SELECT m.owner_id, m.role_id, us.email FROM apex_members m JOIN users us ON us.id = m.owner_id WHERE m.member_id = ?', u(req));
    const out = [];
    for (const r of rows) {
      const role = await roleOf(Number(r.owner_id), r.role_id);
      const list = await all('SELECT id, name FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY id', r.owner_id);
      const devices = role.perms.includes('pc') ? list.map((d) => ({ id: Number(d.id), name: d.name })) : [];
      out.push({ ownerId: Number(r.owner_id), name: mask(r.email), role: role.name, perms: role.perms, devices, pcs: list.length, canChat: role.perms.includes('chat') && list.length > 0 });
    }
    res.json({ servers: out });
  }));

  desktop.post('/members/leave', botAccess, wrap(async (req, res) => {
    const owner = Number(req.body?.ownerId);
    await run('DELETE FROM apex_members WHERE owner_id = ? AND member_id = ?', owner, u(req));
    await audit(owner, `member:${mask(req.user.email)} hat den Server verlassen`);
    res.json({ ok: true });
  }));
}

// ── Mitglied arbeitet im Server eines Besitzers (Kopfzeile „X-Apex-Server: <ownerId>“) ──
// Welche Berechtigung braucht eine Anfrage? null = nur der Besitzer selbst.
const RULES = [
  [/^\/(vault|keys|export|import|pair|claim|phones|login|devices\/revoke|remote)(\/|$)/, () => null],
  [/^\/(server-settings|server-prefs|roles|audit|storage|sites|models|market\/apps)(\/|$)/, (m) => (m === 'GET' ? 'chat' : 'settings')],
  [/^\/members(\/|$)/, () => 'members'],
  [/^\/credits(\/|$)/, (m) => (m === 'GET' ? 'chat' : 'credits')],
  [/^\/routines(\/|$)/, () => 'routines'],
  [/^\/(approvals|preview|queue)(\/|$)/, () => 'pc'],
  [/^\/channels\/\d+\/messages$/, () => 'chat'],
  [/^\/(folders|channels)(\/|$)/, (m) => (m === 'GET' ? 'chat' : 'bots')],
  [/^\/bots\/\d+\/threads$/, () => 'chat'],
  [/^\/threads\/\d+$/, () => 'chat'],
  [/^\/bots(\/|$)/, (m) => (m === 'GET' ? 'chat' : 'bots')],
  [/^\/(messages|state|bot-overview|devices|tasks|usage|market\/templates|news|media)(\/|$)/, () => 'chat'],
];
export function permFor(method, path) {
  const p = String(path || '').replace(/\/+$/, '') || '/';
  for (const [re, f] of RULES) if (re.test(p)) return f(String(method).toUpperCase());
  return null;
}
// Liefert den Besitzer (als req.user) und die Rechte des Mitglieds – oder wirft 403.
export async function actAsMember(req, ownerIdRaw) {
  const ownerId = Number(ownerIdRaw);
  if (!Number.isInteger(ownerId) || ownerId <= 0 || ownerId === Number(req.user.id)) return false;
  if (/^\/(memberships|members\/(join|leave))$/.test(req.path)) return false; // eigene Mitgliedschaften
  const on = await permsOn(ownerId, req.user.id);
  if (!on) throw new HttpError(403, t('Du bist kein Mitglied dieses Servers.', 'You are not a member of this server.'));
  const need = permFor(req.method, req.path);
  if (!need || !on.perms.includes(need)) throw new HttpError(403, t('Dafür hat deine Rolle keine Berechtigung.', 'Your role does not allow this.'));
  const owner = await get('SELECT id, email, created_at, role, test_mode, plan, plan_until, train_off FROM users WHERE id = ? AND (blocked IS NULL OR blocked = 0)', ownerId);
  if (!owner) throw new HttpError(404, t('Server nicht gefunden.', 'Server not found.'));
  req.actor = req.user; req.user = owner; req.asMember = true; req.memberPerms = on.perms; req.memberRole = on.role?.name || 'Mitglied';
  return true;
}
