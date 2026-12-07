// Admin-Bereich: Übersicht (Nutzer, Nutzung, beliebte Modelle, Fehler) und Rechte
// (Nutzer sperren, Bestenliste zurücksetzen). Nur für Konten aus ADMIN_EMAILS.
import { searchStatus } from './search.js';
import { Router } from 'express';
import { get, run, all, getSetting, setSetting, logEvent } from './db.js';
import { t } from './i18n.js';
import { currentUser, HttpError, wrap, errorHandler } from './auth.js';
import { isAdmin, isStaff, inTestMode, isUnlimited, ADMIN_EMAILS } from './config.js';
import { normalizePlan, planOf, grantedPlanOf, planUntilOf, planExpired, endOfDayBerlin } from './plans.js';
import { notifyUser } from './push.js';
import { describeModel, listModels, demoMode, keyRuntime, forgetModelCache, recentProviderErrors } from './models.js';
import { limitSettings, saveLimitSettings, LIMIT_FIELDS, costSettings, saveCostSettings, COST_FIELDS, usageMap, resetUsage, scaled } from './limits.js';
import { clearBoards } from './chat.js';
import { listAllSites, removeSite } from './sites.js';
import { safetyOn, setSafety } from './safety.js';
import { alarmsOn, setAlarms, alarm } from './alarm.js';
import { maintenance, forgetMaintenance } from './maintenance.js';
import { listReports, actOnReport, openReportCount } from './reports.js';
import { memory, healthList, runHealthCheck } from './stability.js';
import { faqList, faqSave, faqRemove, topQuestions } from './faq.js';
import { cacheStats, clearCache, removeEntry as removeCacheEntry, resetStats as resetCacheStats } from './answerCache.js';
import { knowledgeInfo } from './knowledge.js';
import { listAllUserKeys, revealUserKey, adminSetUserKeyDisabled } from './userKeys.js';
import { listUnifiedKeys, listCursorKeysPublic, addProviderKey, addCursorKey, setProviderKeyEnabled, removeProviderKey, testProviderKey, testPlainKey, setNvidiaFallback } from './providerKeys.js';

export const admin = Router();

admin.use(wrap(async (req, res, next) => {
  req.user = await currentUser(req);
  // Für alle anderen sieht es so aus, als gäbe es den Bereich nicht
  if (!isStaff(req.user)) throw new HttpError(404, t('Nicht gefunden.', 'Not found.'));
  req.isAdmin = isAdmin(req.user);
  next();
}));

// Testmodus (pro Konto): aus = ApeX wie ein normaler Nutzer (nur ApeX, normale Limits), an = Test-Module
// und – nur für Admins – keine Limits. Jeder Admin/Mod schaltet ihn nur für sich selbst.
admin.get('/test-mode', wrap(async (req, res) => {
  res.json({ on: inTestMode(req.user), unlimited: isUnlimited(req.user), role: req.isAdmin ? 'admin' : 'mod' });
}));
admin.post('/test-mode', wrap(async (req, res) => {
  const on = req.body?.on === true;
  await run('UPDATE users SET test_mode = ? WHERE id = ?', on ? 1 : null, req.user.id);
  req.user.test_mode = on ? 1 : null;
  await logEvent('admin', null, `Testmodus ${on ? 'an' : 'aus'}: ${req.user.email}`);
  res.json({ on: inTestMode(req.user), unlimited: isUnlimited(req.user), role: req.isAdmin ? 'admin' : 'mod' });
}));

// Nur für Admins (Moderatoren dürfen das nicht)
const adminOnly = (req, res, next) => (req.isAdmin ? next() : next(new HttpError(403, t('Das dürfen nur Admins.', 'Only admins can do that.'))));

const DAY = 24 * 3600 * 1000;
{ const { registerAdminCredits } = await import('./desktopMore.js'); registerAdminCredits(admin, { adminOnly }); }
const n = (row, key = 'n') => Number(row?.[key] ?? 0);

// Status mit Details (Anbieter, Modelle, Telegram) – nur für Admins/Mods; öffentlich gibt es nur „KI: ok/eingeschränkt“
admin.get('/status', wrap(async (req, res) => {
  const { snapshot } = await import('./status.js');
  res.set('Cache-Control', 'no-store').json(await snapshot());
}));

admin.get('/provider-errors', adminOnly, wrap(async (req, res) => {
  res.json({ errors: recentProviderErrors() });
}));

admin.get('/overview', wrap(async (req, res) => {
  const now = Date.now();
  const [users, verified, blocked, new7, active1, active7, chats, msgs24, votes, errors24, fallbacks24] = await Promise.all([
    get('SELECT COUNT(*) n FROM users'),
    get('SELECT COUNT(*) n FROM users WHERE verified = 1'),
    get('SELECT COUNT(*) n FROM users WHERE blocked = 1'),
    get('SELECT COUNT(*) n FROM users WHERE created_at > ?', now - 7 * DAY),
    get('SELECT COUNT(DISTINCT user_id) n FROM chats WHERE user_id > 0 AND COALESCE(updated_at, created_at) > ?', now - DAY),
    get('SELECT COUNT(DISTINCT user_id) n FROM chats WHERE user_id > 0 AND COALESCE(updated_at, created_at) > ?', now - 7 * DAY),
    get('SELECT COUNT(*) n FROM chats'),
    get('SELECT COUNT(*) n FROM messages WHERE side = -1 AND created_at > ?', now - DAY),
    get('SELECT COUNT(*) n FROM chats WHERE winner IS NOT NULL'),
    get("SELECT COUNT(*) n FROM events WHERE kind = 'error' AND created_at > ?", now - DAY),
    get("SELECT COUNT(*) n FROM events WHERE kind = 'fallback' AND created_at > ?", now - DAY),
  ]);
  const blocked24 = await get("SELECT COUNT(*) n FROM events WHERE kind = 'blocked' AND created_at > ?", now - DAY);

  // Fragen pro Tag (letzte 14 Tage)
  const since = new Date(now - 13 * DAY); since.setHours(0, 0, 0, 0);
  const perDayRows = await all('SELECT created_at FROM messages WHERE side = -1 AND created_at >= ?', since.getTime());
  const perDay = Array.from({ length: 14 }, (_, i) => ({ day: new Date(since.getTime() + i * DAY).toISOString().slice(0, 10), n: 0 }));
  for (const r of perDayRows) {
    const i = Math.floor((Number(r.created_at) - since.getTime()) / DAY);
    if (perDay[i]) perDay[i].n++;
  }

  // Beliebte Modelle: Antworten der letzten 30 Tage
  const used = await all(`SELECT CASE WHEN m.side = 1 THEN c.model_b ELSE c.model_a END AS model, COUNT(*) n
    FROM messages m JOIN chats c ON c.id = m.chat_id
    WHERE m.side >= 0 AND m.created_at > ? GROUP BY model ORDER BY n DESC LIMIT 12`, now - 30 * DAY);
  const models = await Promise.all(used.filter((r) => r.model).map(async (r) => ({ id: r.model, ...(await describeModel(r.model)), n: n(r) })));
  const modes = await all('SELECT mode, COUNT(*) n FROM chats WHERE created_at > ? GROUP BY mode ORDER BY n DESC', now - 30 * DAY);

  const events = await all("SELECT kind, model, detail, created_at FROM events WHERE kind IN ('error', 'fallback', 'admin', 'blocked', 'alarm', 'client', 'crash', 'health', 'memory') ORDER BY id DESC LIMIT 80");
  const busy = (await listModels()).filter((m) => m.busy).map((m) => m.name);
  const resetAt = Number(await getSetting('board_reset_at', 0)) || null;

  res.json({
    demo: demoMode,
    admins: ADMIN_EMAILS,
    counts: {
      users: n(users), verified: n(verified), blocked: n(blocked), new7: n(new7), active1: n(active1), active7: n(active7),
      chats: n(chats), questions24: n(msgs24), votes: n(votes), errors24: n(errors24), fallbacks24: n(fallbacks24), blocked24: n(blocked24),
    },
    perDay,
    models,
    modes: modes.map((m) => ({ mode: m.mode, n: n(m) })),
    events: events.map((e) => ({ kind: e.kind, model: e.model, detail: e.detail, at: Number(e.created_at) })),
    busy,
    boardResetAt: resetAt,
    role: req.isAdmin ? 'admin' : 'mod',
    testMode: inTestMode(req.user),
    safety: await safetyOn(),
    alarms: await alarmsOn(),
    reportsOpen: await openReportCount(),
    server: { ...memory(), search: searchStatus() },
    health: healthList(),
  });
}));

// ── Dashboard: Verlauf (pro Tag), Tageszeit, Modi ─────────────────────
const BERLIN_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
const BERLIN_HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' });
admin.get('/stats', wrap(async (req, res) => {
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const now = Date.now();
  const since = now - (days + 1) * DAY;
  const keys = Array.from({ length: days }, (_, i) => BERLIN_DAY.format(new Date(now - (days - 1 - i) * DAY)));
  const rows = Object.fromEntries(keys.map((k) => [k, { day: k, questions: 0, active: new Set(), newUsers: 0, errors: 0, fallbacks: 0, blocked: 0 }]));
  const [msgs, users, events] = await Promise.all([
    all('SELECT m.created_at, c.user_id FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.side = -1 AND m.created_at >= ?', since),
    all('SELECT created_at FROM users WHERE created_at >= ?', since),
    all("SELECT kind, created_at FROM events WHERE kind IN ('error', 'fallback', 'blocked') AND created_at >= ?", since),
  ]);
  const hours = Array(24).fill(0);
  const activeAll = new Set();
  for (const m of msgs) {
    const at = new Date(Number(m.created_at));
    const r = rows[BERLIN_DAY.format(at)];
    if (!r) continue;
    r.questions++;
    r.active.add(Number(m.user_id));
    activeAll.add(Number(m.user_id));
    hours[Number(BERLIN_HOUR.format(at)) % 24]++;
  }
  for (const u of users) { const r = rows[BERLIN_DAY.format(new Date(Number(u.created_at)))]; if (r) r.newUsers++; }
  for (const e of events) {
    const r = rows[BERLIN_DAY.format(new Date(Number(e.created_at)))];
    if (r) r[e.kind === 'error' ? 'errors' : e.kind === 'fallback' ? 'fallbacks' : 'blocked']++;
  }
  const modes = await all('SELECT mode, COUNT(*) n FROM chats WHERE created_at >= ? GROUP BY mode ORDER BY n DESC', now - days * DAY);
  const perDay = keys.map((k) => ({ ...rows[k], active: rows[k].active.size }));
  res.json({
    days,
    perDay,
    hours,
    modes: modes.map((m) => ({ mode: m.mode, n: n(m) })),
    totals: {
      questions: perDay.reduce((a, r) => a + r.questions, 0),
      active: activeAll.size,
      newUsers: perDay.reduce((a, r) => a + r.newUsers, 0),
      errors: perDay.reduce((a, r) => a + r.errors, 0),
    },
  });
}));

// ── Wartungsmodus: nur Admins und Mods können dann chatten ─────────────
admin.get('/maintenance', wrap(async (req, res) => res.json(await maintenance())));
admin.post('/maintenance', adminOnly, wrap(async (req, res) => {
  const on = !!req.body?.on;
  const message = String(req.body?.message ?? '').trim().slice(0, 200);
  await setSetting('maintenance', JSON.stringify({ on, message, since: on ? Date.now() : null }));
  forgetMaintenance();
  await logEvent('admin', null, on ? `Wartungsmodus an${message ? `: ${message}` : ''}` : 'Wartungsmodus aus');
  res.json(await maintenance());
}));

admin.post('/health-check', adminOnly, wrap(async (req, res) => {
  await runHealthCheck();
  res.json({ health: healthList() });
}));

// ── Eigene Antworten (FAQ) und häufigste Fragen ─────────────────────
admin.get('/faq', wrap(async (req, res) => res.json({ faq: await faqList() })));
admin.post('/faq', adminOnly, wrap(async (req, res) => {
  try { await faqSave(req.body ?? {}); } catch (err) { throw new HttpError(err.status ?? 400, err.message); }
  await logEvent('admin', null, `Eigene Antwort gespeichert: „${String(req.body?.question ?? '').slice(0, 80)}“`);
  res.json({ faq: await faqList() });
}));
admin.post('/faq/remove', adminOnly, wrap(async (req, res) => {
  await faqRemove(req.body?.id);
  res.json({ faq: await faqList() });
}));
admin.get('/top-questions', wrap(async (req, res) => {
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  res.json(await topQuestions(days));
}));

// ── Antwort-Speicher und Grundwissen (spart KI-Anfragen) ─────────────
const cachePayload = async () => ({ cache: await cacheStats(), knowledge: knowledgeInfo() });
admin.get('/answer-cache', adminOnly, wrap(async (req, res) => res.json(await cachePayload())));
admin.post('/answer-cache/clear', adminOnly, wrap(async (req, res) => {
  await clearCache();
  if (req.body?.stats) await resetCacheStats();
  await logEvent('admin', null, 'Antwort-Speicher geleert');
  res.json(await cachePayload());
}));
admin.post('/answer-cache/remove', adminOnly, wrap(async (req, res) => {
  await removeCacheEntry(req.body?.id);
  res.json(await cachePayload());
}));

// ── Meldungen (Admins und Mods) ──────────────────────────────────────
admin.get('/reports', wrap(async (req, res) => {
  res.json({ reports: await listReports(req.query.status === 'closed' ? 'closed' : 'open'), open: await openReportCount() });
}));
admin.post('/reports/act', wrap(async (req, res) => {
  const id = Number(req.body?.id);
  if (!Number.isInteger(id)) throw new HttpError(400, t('Ungültige Meldung.', 'Invalid report.'));
  res.json(await actOnReport(id, String(req.body?.action ?? ''), req.user));
}));

admin.get('/users', wrap(async (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase().slice(0, 100);
  const [L, used] = await Promise.all([limitSettings(), usageMap()]);
  const rows = await all(`SELECT u.id, u.email, u.verified, u.blocked, u.created_at, u.daily_limit, u.role, u.test_mode, u.plan, u.plan_until,
      (SELECT COUNT(*) FROM chats c WHERE c.user_id = u.id) AS chats,
      (SELECT MAX(COALESCE(c.updated_at, c.created_at)) FROM chats c WHERE c.user_id = u.id) AS last_active
    FROM users u ${q ? 'WHERE u.email LIKE ?' : ''} ORDER BY u.created_at DESC LIMIT 100`, ...(q ? [`%${q.replace(/[%_]/g, '')}%`] : []));
  res.json({
    users: rows.map((u) => ({
      id: Number(u.id), email: u.email, verified: !!u.verified, blocked: !!u.blocked, admin: ADMIN_EMAILS.includes(u.email), mod: u.role === 'mod' && !ADMIN_EMAILS.includes(u.email),
      plan: planOf(u), grantedPlan: grantedPlanOf(u), planUntil: planUntilOf(u), planExpired: planExpired(u),
      created: Number(u.created_at), chats: Number(u.chats), lastActive: u.last_active ? Number(u.last_active) : null,
      ...(() => {
        const own = u.daily_limit === null || u.daily_limit === undefined ? null : Number(u.daily_limit);
        const unlimited = (ADMIN_EMAILS.includes(u.email) && Number(u.test_mode) === 1) || own === -1; // Admins nur im Testmodus
        const factor = unlimited ? null : own === null ? 1 : own / 100;
        const counts = used.get(Number(u.id)) ?? { credits: 0, image: 0 };
        const limit = scaled(L.budget, factor);
        const percent = limit === null ? 0 : limit === 0 ? 100 : Math.min(100, Math.round((counts.credits / limit) * 100));
        return { custom: own, unlimited, credits: { used: counts.credits, limit }, images: counts.image, percent, used: counts.credits + counts.image };
      })(),
    })),
  });
}));

admin.post('/block', wrap(async (req, res) => {
  const id = Number(req.body?.userId);
  const blocked = !!req.body?.blocked;
  const user = Number.isInteger(id) ? await get('SELECT id, email, role FROM users WHERE id = ?', id) : null;
  if (!user) throw new HttpError(404, t('Nutzer nicht gefunden.', 'User not found.'));
  if (ADMIN_EMAILS.includes(user.email)) throw new HttpError(400, t('Admin-Konten können nicht gesperrt werden.', 'Admin accounts cannot be blocked.'));
  if (user.role === 'mod' && !req.isAdmin) throw new HttpError(403, t('Moderatoren können keine anderen Moderatoren sperren.', 'Moderators cannot block other moderators.'));
  await run('UPDATE users SET blocked = ? WHERE id = ?', blocked ? 1 : null, user.id);
  if (blocked) await run('DELETE FROM sessions WHERE user_id = ?', user.id); // sofort abmelden
  await logEvent('admin', null, `${blocked ? 'Gesperrt' : 'Entsperrt'}: ${user.email}${req.isAdmin ? '' : ` (von Mod ${req.user.email})`}`);
  res.json({ ok: true, blocked });
}));

admin.post('/reset-board', adminOnly, wrap(async (req, res) => {
  const undo = !!req.body?.undo;
  // Nichts wird gelöscht: Die Bestenliste zählt einfach nur Stimmen ab jetzt (rückgängig machbar)
  await setSetting('board_reset_at', undo ? 0 : Date.now());
  clearBoards();
  await logEvent('admin', null, undo ? 'Bestenliste wiederhergestellt' : 'Bestenliste zurückgesetzt');
  res.json({ ok: true, boardResetAt: undo ? null : Date.now() });
}));

// ── Limits & Kosten ──────────────────────────────────────────────
admin.get('/limits', wrap(async (req, res) => {
  res.json({ limits: await limitSettings(), fields: LIMIT_FIELDS, costs: await costSettings(), costFields: COST_FIELDS });
}));
admin.post('/limits', adminOnly, wrap(async (req, res) => {
  const limits = await saveLimitSettings(req.body?.limits ?? {});
  const costs = req.body?.costs ? await saveCostSettings(req.body.costs) : await costSettings();
  await logEvent('admin', null, 'Tagesbudget/Kosten geändert');
  res.json({ ok: true, limits, costs });
}));

// Eigenes Limit für einen Nutzer: Zahl = Prozent vom Standard, -1 = unbegrenzt, null = Standard
admin.post('/user-limit', adminOnly, wrap(async (req, res) => {
  const id = Number(req.body?.userId);
  const raw = req.body?.limit;
  const user = Number.isInteger(id) ? await get('SELECT id, email FROM users WHERE id = ?', id) : null;
  if (!user) throw new HttpError(404, t('Nutzer nicht gefunden.', 'User not found.'));
  let value = null;
  if (raw !== null && raw !== undefined && raw !== '') {
    value = Math.round(Number(raw));
    if (!Number.isFinite(value) || value < -1 || value > 10000) throw new HttpError(400, t('Bitte Prozent von 0 bis 10000 eingeben (oder -1 für unbegrenzt).', 'Enter a percentage from 0 to 10000 (or -1 for unlimited).'));
  }
  await run('UPDATE users SET daily_limit = ? WHERE id = ?', value, user.id);
  await logEvent('admin', null, `Limit für ${user.email}: ${value === null ? 'Standard' : value === -1 ? 'unbegrenzt' : `${value} %`}`);
  res.json({ ok: true });
}));
admin.post('/reset-usage', wrap(async (req, res) => {
  const id = Number(req.body?.userId);
  const user = Number.isInteger(id) ? await get('SELECT id, email FROM users WHERE id = ?', id) : null;
  if (!user) throw new HttpError(404, t('Nutzer nicht gefunden.', 'User not found.'));
  await resetUsage(user.id);
  await logEvent('admin', null, `Verbrauch zurückgesetzt: ${user.email}`);
  res.json({ ok: true });
}));

// ── API-Keys: ein Bereich für alle Anbieter ─────────────────────
// Gespeichert wird verschlüsselt (src/providerKeys.js), zurück gehen nur die letzten 4 Zeichen.
// /keys ist der frühere Pfad des alten Bereichs „API-Schlüssel“ und zeigt jetzt auf dasselbe.
// /cursor-keys bleibt als Alias (nur Cursor) für ältere Aufrufe.
const providerList = (cursorOnly) => cursorOnly ? listCursorKeysPublic() : listUnifiedKeys(keyRuntime);
const isCursorPath = (req) => /\/cursor-keys(\/|$)/.test(req.path);
admin.get(['/provider-keys', '/keys', '/cursor-keys'], adminOnly, wrap(async (req, res) => {
  res.json(await providerList(isCursorPath(req)));
}));
// NVIDIA bleibt adminOnly für normale Wege. Dieser Schalter (Standard an) erlaubt nur den ApeX-Ersatz.
admin.post('/nvidia-fallback', adminOnly, wrap(async (req, res) => {
  await setNvidiaFallback(!!req.body?.on);
  forgetModelCache('nvidia');
  await logEvent('admin', null, `NVIDIA-Ersatz ${req.body?.on ? 'an' : 'aus'}`);
  res.json(await listUnifiedKeys(keyRuntime));
}));
admin.post(['/provider-keys', '/keys', '/cursor-keys'], adminOnly, wrap(async (req, res) => {
  const cursorOnly = isCursorPath(req);
  const provider = cursorOnly ? 'cursor' : String(req.body?.provider ?? '');
  let warning = null;
  // Vor dem Speichern testen: abgelehnte Schlüssel (401/403/404) werden nicht gespeichert.
  // Ist der Anbieter gerade nicht erreichbar oder voll (429), wird trotzdem gespeichert, mit Hinweis.
  if (!cursorOnly && req.body?.verify !== false) {
    const key = String(req.body?.key ?? '').trim();
    if (!/^[\x21-\x7e]{16,400}$/.test(key)) throw new HttpError(400, t('Das sieht nicht wie ein Schlüssel aus.', 'That does not look like a key.'));
    let result;
    try { result = await testPlainKey({ provider, key, baseUrl: req.body?.baseUrl, model: req.body?.model }); } catch (err) { throw new HttpError(err.status ?? 400, err.message); }
    if (!result.ok && [400, 401, 403, 404].includes(result.status)) {
      throw new HttpError(400, t(`Der Schlüssel funktioniert nicht (Fehler ${result.status}) – bitte prüfen.`, `The key does not work (error ${result.status}) – please check it.`));
    }
    if (!result.ok) warning = result.status === 429
      ? t('Gespeichert. Der Schlüssel ist gültig, aber gerade voll (429).', 'Saved. The key is valid but currently full (429).')
      : t(`Gespeichert, aber der Test war nicht eindeutig (${result.status || 'keine Verbindung'}). Später mit „Testen“ prüfen.`, `Saved, but the test was inconclusive (${result.status || 'no connection'}). Check later with “Test”.`);
  }
  let row;
  try {
    row = cursorOnly
      ? await addCursorKey(req.body?.label, req.body?.key)
      : await addProviderKey({ provider, label: req.body?.label, key: req.body?.key, baseUrl: req.body?.baseUrl, model: req.body?.model, useFor: req.body?.useFor });
  } catch (err) { throw new HttpError(err.status ?? 400, err.message); }
  forgetModelCache(row.provider ?? provider);
  await logEvent('admin', null, `API-Key hinzugefügt: ${row.provider ?? 'cursor'} ${row.label} ${row.masked}`);
  res.json({ ok: true, warning, added: { id: row.id, provider: row.provider ?? provider, masked: row.masked }, ...(await providerList(cursorOnly)) });
}));
admin.post(['/provider-keys/toggle', '/keys/toggle', '/cursor-keys/toggle'], adminOnly, wrap(async (req, res) => {
  try { await setProviderKeyEnabled(req.body?.id, req.body?.enabled); }
  catch (err) { throw new HttpError(err.status ?? 400, err.message); }
  forgetModelCache();
  res.json({ ok: true, ...(await providerList(isCursorPath(req))) });
}));
admin.post(['/provider-keys/remove', '/keys/remove', '/cursor-keys/remove'], adminOnly, wrap(async (req, res) => {
  let row;
  try { row = await removeProviderKey(req.body?.id); }
  catch (err) { throw new HttpError(err.status ?? 400, err.message); }
  forgetModelCache(row.provider);
  await logEvent('admin', null, `API-Key entfernt: ${row.provider} ${row.label} ${row.masked}`);
  res.json({ ok: true, ...(await providerList(isCursorPath(req))) });
}));
admin.post(['/provider-keys/test', '/keys/test', '/cursor-keys/test'], adminOnly, wrap(async (req, res) => {
  try {
    const result = await testProviderKey(req.body?.id);
    res.json({ ...result, ...(await providerList(isCursorPath(req))) });
  } catch (err) {
    throw new HttpError(err.status ?? 400, err.message);
  }
}));

admin.get('/sites', wrap(async (req, res) => {
  res.json({ sites: (await listAllSites()).map((s) => ({ id: s.id, title: s.title, views: Number(s.views), created: Number(s.created_at), email: s.email })) });
}));
admin.post('/sites/remove', wrap(async (req, res) => {
  const id = String(req.body?.id ?? '');
  await removeSite(id);
  await logEvent('admin', null, `Webseite entfernt: /w/${id}`);
  res.json({ ok: true });
}));

admin.post('/alarms', adminOnly, wrap(async (req, res) => {
  await setAlarms(!!req.body?.on);
  res.json({ ok: true, on: !!req.body?.on });
}));
admin.post('/alarms/test', adminOnly, wrap(async (req, res) => {
  await alarm(`test-${Date.now()}`, 'Test-Alarm', 'So sieht eine Warnung aus, wenn bei ApeX etwas schiefläuft.');
  res.json({ ok: true });
}));

admin.post('/safety', adminOnly, wrap(async (req, res) => {
  await setSafety(!!req.body?.on);
  await logEvent('admin', null, `Jugendschutz ${req.body?.on ? 'an' : 'aus'}`);
  res.json({ ok: true, on: !!req.body?.on });
}));

// Bewertungen pro Modell (letzte 30 Tage): 👍, 👎 und die Gründe
admin.get('/feedback', wrap(async (req, res) => {
  const rows = await all(`SELECT CASE WHEN m.side = 1 THEN c.model_b ELSE c.model_a END AS model, m.feedback, m.feedback_reason
    FROM messages m JOIN chats c ON c.id = m.chat_id
    WHERE m.side >= 0 AND m.feedback IS NOT NULL AND m.created_at > ?`, Date.now() - 30 * DAY);
  const per = new Map();
  for (const r of rows) {
    if (!r.model) continue;
    const e = per.get(r.model) ?? { model: r.model, up: 0, down: 0, reasons: {} };
    if (Number(r.feedback) === 1) e.up++;
    else if (Number(r.feedback) === -1) {
      e.down++;
      for (const reason of String(r.feedback_reason ?? '').split(',').filter(Boolean)) e.reasons[reason] = (e.reasons[reason] ?? 0) + 1;
    }
    per.set(r.model, e);
  }
  const list = await Promise.all([...per.values()].sort((a, b) => (b.up + b.down) - (a.up + a.down)).slice(0, 30)
    .map(async (e) => ({ ...e, ...(await describeModel(e.model)) })));
  // Die letzten 👎-Nachrichten (ohne Nutzer-Bezug)
  const notes = (await all(`SELECT m.feedback_text AS text, COALESCE(m.feedback_at, m.created_at) AS at FROM messages m
    WHERE m.feedback = -1 AND m.feedback_text IS NOT NULL AND m.created_at > ? ORDER BY at DESC LIMIT 50`, Date.now() - 30 * DAY))
    .map((r) => ({ text: String(r.text).slice(0, 250), at: Number(r.at) }));
  res.json({ models: list, notes });
}));

// ── Rollen: Admins machen Nutzer zu Moderatoren (und wieder zurück) ──

admin.post('/plan', adminOnly, wrap(async (req, res) => {
  const id = Number(req.body?.userId);
  const plan = normalizePlan(req.body?.plan);
  const user = Number.isInteger(id) ? await get('SELECT id, email, plan, plan_until FROM users WHERE id = ?', id) : null;
  if (!user) throw new HttpError(404, t('Nutzer nicht gefunden.', 'User not found.'));
  let until = null;
  if (plan !== 'free') {
    const raw = req.body?.until ?? req.body?.planUntil ?? null;
    if (raw !== null && raw !== undefined && raw !== '') {
      if (typeof raw === 'number' || (/^\d+$/.test(String(raw)) && Number(raw) > 1e11)) {
        until = Number(raw);
        if (!Number.isFinite(until) || until <= 0) until = null;
      } else {
        until = endOfDayBerlin(raw);
        if (until == null) throw new HttpError(400, t('Bitte ein gültiges Enddatum angeben (JJJJ-MM-TT).', 'Please enter a valid end date (YYYY-MM-DD).'));
      }
    }
  }
  const fromGranted = grantedPlanOf(user);
  const fromUntil = planUntilOf(user);
  await run('UPDATE users SET plan = ?, plan_until = ? WHERE id = ?', plan, until, user.id);
  const untilTxt = until ? ` bis ${new Date(until).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })}` : (plan === 'free' ? '' : ' ohne Enddatum');
  const fromTxt = fromUntil ? ` (bis Datum)` : '';
  const action = plan === 'free' ? 'entzogen' : 'gegeben';
  await logEvent('admin', null, `Abo ${action}: ${user.email} ${fromGranted}${fromTxt} → ${plan}${untilTxt}`);
  res.json({ ok: true, plan, grantedPlan: plan, planUntil: until, expired: false });
}));

admin.post('/role', adminOnly, wrap(async (req, res) => {
  const id = Number(req.body?.userId);
  const role = req.body?.role === 'mod' ? 'mod' : null;
  const user = Number.isInteger(id) ? await get('SELECT id, email FROM users WHERE id = ?', id) : null;
  if (!user) throw new HttpError(404, t('Nutzer nicht gefunden.', 'User not found.'));
  if (ADMIN_EMAILS.includes(user.email)) throw new HttpError(400, t('Admins haben schon alle Rechte.', 'Admins already have all rights.'));
  await run('UPDATE users SET role = ? WHERE id = ?', role, user.id);
  await logEvent('admin', null, `${role ? 'Zum Mod gemacht' : 'Mod entzogen'}: ${user.email}`);
  if (role) notifyUser(user.id, { title: '🛡️ Du bist jetzt Moderator', body: 'Du findest den Moderations-Bereich im Menü unter deinem Avatar.', tag: 'role', url: '/admin' }).catch(() => {});
  res.json({ ok: true, role });
}));

// ── Mitteilungen an alle oder bestimmte Nutzer (Benachrichtigung + Hinweis in der App) ──
admin.post('/announce', adminOnly, wrap(async (req, res) => {
  const title = String(req.body?.title ?? '').trim().slice(0, 80);
  const body = String(req.body?.body ?? '').trim().slice(0, 1000);
  const toAll = req.body?.target !== 'users';
  const ids = toAll ? [] : [...new Set((Array.isArray(req.body?.userIds) ? req.body.userIds : []).map(Number).filter(Number.isInteger))].slice(0, 500);
  if (!title || !body) throw new HttpError(400, t('Bitte Titel und Text ausfüllen.', 'Please fill in title and text.'));
  if (!toAll && !ids.length) throw new HttpError(400, t('Bitte wähle mindestens eine Person aus.', 'Please choose at least one person.'));
  await run('INSERT INTO announcements (title, body, target, created_at) VALUES (?, ?, ?, ?)', title, body, toAll ? 'all' : JSON.stringify(ids), Date.now());
  const recipients = toAll
    ? (await all('SELECT DISTINCT user_id FROM push_subs')).map((r) => Number(r.user_id))
    : ids;
  let pushed = 0;
  for (const uid of recipients) pushed += await notifyUser(uid, { title: `📢 ${title}`, body, tag: `ann-${Date.now()}`, url: '/' }).catch(() => 0);
  const reach = toAll ? Number((await get('SELECT COUNT(*) n FROM users WHERE blocked IS NULL OR blocked = 0'))?.n ?? 0) : ids.length;
  await logEvent('admin', null, `Mitteilung „${title}“ an ${toAll ? 'alle' : `${ids.length} Personen`} (${pushed} Benachrichtigungen)`);
  res.json({ ok: true, reach, pushed });
}));
admin.get('/announcements', wrap(async (req, res) => {
  const rows = await all(`SELECT a.id, a.title, a.body, a.target, a.created_at, (SELECT COUNT(*) FROM announcement_reads r WHERE r.ann_id = a.id) AS reads
    FROM announcements a ORDER BY a.id DESC LIMIT 10`);
  res.json({ announcements: rows.map((a) => ({ id: Number(a.id), title: a.title, body: a.body, all: a.target === 'all', count: a.target === 'all' ? null : JSON.parse(a.target).length, created: Number(a.created_at), reads: Number(a.reads) })) });
}));

// ── User APIs: eigene Schlüssel der Nutzer ───────────────────────
// Liste nur maskiert. Den ganzen Schlüssel gibt es nur per POST /user-keys/reveal (nur Admins, nie gecacht);
// jeder Blick wird protokolliert (Admin, Zeit, Schlüssel) und ist in der Liste sichtbar.
admin.get('/user-keys', adminOnly, wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await listAllUserKeys());
}));
admin.post('/user-keys/reveal', adminOnly, wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  let out;
  try { out = await revealUserKey(req.body?.id, req.user); } catch (err) { throw new HttpError(err.status ?? 400, err.message); }
  await logEvent('admin', null, `Nutzer-API-Key angesehen: #${out.id} von ${req.user.email}`);
  res.json({ ok: true, id: out.id, key: out.key });
}));
admin.post('/user-keys/disable', adminOnly, wrap(async (req, res) => {
  const disabled = req.body?.disabled !== false;
  let row;
  try { row = await adminSetUserKeyDisabled(req.body?.id, disabled); } catch (err) { throw new HttpError(err.status ?? 400, err.message); }
  await logEvent('admin', null, `Nutzer-API-Key ${disabled ? 'deaktiviert' : 'wieder erlaubt'}: #${row.id} ${row.provider} ${row.masked}`);
  res.json({ ok: true, ...(await listAllUserKeys()) });
}));

admin.use(errorHandler);
