// ApeX Bot – Lernen: Fähigkeiten aus erledigten Aufgaben und (optional) welche Seiten/Apps beim Fernsteuern genutzt werden.
// Gespeichert werden nur Abläufe und Namen, nie getippter Text oder Bildschirminhalte.
import { all, get, run } from './db.js';
import { t } from './i18n.js';
import { HttpError, wrap } from './auth.js';

await run(`CREATE TABLE IF NOT EXISTS apex_bot_skills (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bot_id INTEGER NOT NULL,
  title TEXT NOT NULL, steps TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'on', uses INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
await run('CREATE INDEX IF NOT EXISTS apex_bot_skills_user ON apex_bot_skills (user_id, bot_id)');

const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const MAX_SKILLS = 40;
const SAVE_RE = /^\s*(fähigkeit speichern|faehigkeit speichern|save skill|guardar habilidad|enregistrer la compétence|salva abilità|beceriyi kaydet)\s*[.!]?\s*$/i;

// Für den Prompt: gelernte Fähigkeiten dieses Bots
export async function skillsPrompt(userId, botId) {
  const rows = await all("SELECT title, steps FROM apex_bot_skills WHERE user_id = ? AND bot_id = ? AND status = 'on' ORDER BY uses DESC, id DESC LIMIT 15", userId, Number(botId) || 0).catch(() => []);
  if (!rows.length) return '';
  return `\nGelernte Fähigkeiten (bewährte Abläufe, nutze sie, wenn sie passen):\n${rows.map((r) => `- ${r.title}: ${r.steps}`).join('\n')}`;
}

// Kurze Spur der Werkzeuge ohne Inhalte (kein getippter Text)
export function traceOf(name, args = {}) {
  if (name === 'type_text') return 'type_text';
  if (name === 'press_key') return `press_key ${clean(args.keys, 30)}`;
  if (name === 'use_app') return `use_app ${clean(args.app, 30)}.${clean(args.action, 30)}`;
  if (['click', 'double_click', 'move_mouse', 'scroll', 'screenshot'].includes(name)) return name;
  return clean(name, 40);
}

// „Fähigkeit speichern“ als Antwort auf eine Rückfrage
export async function maybeSavePending(userId, botId, text) {
  if (!SAVE_RE.test(String(text ?? ''))) return null;
  const p = await get("SELECT id, title FROM apex_bot_skills WHERE user_id = ? AND bot_id = ? AND status = 'pending' ORDER BY id DESC", userId, Number(botId) || 0);
  if (!p) return t('Gerade gibt es keine Fähigkeit zum Speichern.', 'There is no skill to save right now.');
  await run("UPDATE apex_bot_skills SET status = 'on' WHERE id = ?", p.id);
  await run("DELETE FROM apex_bot_skills WHERE user_id = ? AND bot_id = ? AND status = 'pending'", userId, Number(botId) || 0);
  return t(`Gespeichert: Fähigkeit „${p.title}“. Du findest sie in den Bot-Einstellungen unter „Fähigkeiten“.`, `Saved: skill “${p.title}”. You find it in the bot settings under “Skills”.`);
}

// Nach einer erledigten Aufgabe: wiederverwendbaren Ablauf erkennen und je nach Einstellung speichern oder nachfragen.
export async function learnSkill(job, { trace = [], addMessage, deviceId, complete } = {}) {
  const { serverPrefs } = await import('./desktopServer.js');
  const sp = await serverPrefs(job.user_id).catch(() => ({}));
  const mode = sp.learnSkills || 'auto';
  if (mode === 'off') return null;
  const work = trace.filter((s) => s !== 'screenshot');
  if (work.length < 3) return null;
  const botId = Number(job.bot_id) || 0;
  const n = Number((await get('SELECT COUNT(*) n FROM apex_bot_skills WHERE user_id = ? AND bot_id = ?', job.user_id, botId))?.n ?? 0);
  if (n >= MAX_SKILLS) return null;
  const run1 = complete || (await import('./models.js')).completeBest;
  const out = await run1('helper', { messages: [
    { role: 'system', content: 'You decide whether a finished computer task is a reusable workflow (something the person will likely ask again) and describe it. Answer ONLY JSON {"title":"…","steps":"…"} in the language of the task, title max 6 words, steps max 300 chars as short numbered actions, no personal data, no typed text, no passwords. If it is a one-off task, answer NONE.' },
    { role: 'user', content: `Task: ${clean(job.text, 600)}\nTools used: ${work.slice(0, 40).join(' → ')}` },
  ], maxTokens: 250 }, { cap: 'text', tries: 2 });
  const raw = String(out?.text ?? out?.content ?? '').trim();
  if (!raw || /^NONE/i.test(raw)) return null;
  let j; try { j = JSON.parse(raw.replace(/^```(json)?|```$/g, '').trim()); } catch { return null; }
  const title = clean(j.title, 60); const steps = clean(j.steps, 400);
  if (!title || !steps) return null;
  if (await get("SELECT id FROM apex_bot_skills WHERE user_id = ? AND bot_id = ? AND LOWER(title) = LOWER(?) AND status = 'on'", job.user_id, botId, title)) return null;
  const status = mode === 'ask' ? 'pending' : 'on';
  if (status === 'pending') await run("DELETE FROM apex_bot_skills WHERE user_id = ? AND bot_id = ? AND status = 'pending'", job.user_id, botId);
  await run('INSERT INTO apex_bot_skills (user_id, bot_id, title, steps, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', job.user_id, botId, title, steps, status, Date.now());
  if (addMessage && deviceId) {
    const text = status === 'on'
      ? t(`Neue Fähigkeit gelernt: „${title}“. Beim nächsten Mal geht es schneller.`, `New skill learned: “${title}”. It will be quicker next time.`)
      : t(`Soll ich mir das als Fähigkeit „${title}“ merken? Antworte mit „Fähigkeit speichern“.`, `Shall I remember this as the skill “${title}”? Reply “Save skill”.`);
    await addMessage({ deviceId, userId: job.user_id, role: 'assistant', text, kind: 'update', meta: { skill: title }, botId }).catch(() => {});
  }
  return { title, status };
}

// Aus dem Fernsteuern lernen: nur Namen von Seiten/Apps aus Fenstertiteln (nie Inhalte).
const BROWSERS = /^(google chrome|chrome|chromium|microsoft edge|edge|mozilla firefox|firefox|opera|brave|vivaldi|safari)$/i;
export function siteName(title) {
  const parts = String(title ?? '').split(/\s+[-–—|]\s+/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return '';
  let name = parts[parts.length - 1];
  if (BROWSERS.test(name) && parts.length > 1) name = parts[parts.length - 2];
  if (/@|\d{4,}/.test(name)) return '';
  return clean(name, 40);
}
export async function learnFromVisits(userId, titles = []) {
  const { serverPrefs } = await import('./desktopServer.js');
  const sp = await serverPrefs(userId).catch(() => ({}));
  if (!sp.learnBrowse) return null;
  const names = [...new Set(titles.map(siteName).filter((x) => x && !BROWSERS.test(x)))].slice(0, 12);
  if (!names.length) return null;
  const { addMemory } = await import('./desktopMore.js');
  const note = t(`Nutzt beim Fernsteuern oft: ${names.join(', ')}`, `Often uses while controlling remotely: ${names.join(', ')}`);
  await addMemory(userId, 0, note).catch(() => {});
  return names;
}

export function registerDesktopLearn(desktop, { botAccess }) {
  const u = (req) => req.user.id;
  desktop.get('/bots/:id/skills', botAccess, wrap(async (req, res) => {
    const rows = await all('SELECT id, title, steps, status, uses, created_at FROM apex_bot_skills WHERE user_id = ? AND bot_id = ? ORDER BY id DESC', u(req), Number(req.params.id) || 0);
    res.json({ skills: rows.map((r) => ({ id: Number(r.id), title: r.title, steps: r.steps, status: r.status, uses: Number(r.uses), created: Number(r.created_at) })) });
  }));
  desktop.patch('/bots/:id/skills/:sid', botAccess, wrap(async (req, res) => {
    const r = await get('SELECT id FROM apex_bot_skills WHERE id = ? AND user_id = ?', Number(req.params.sid), u(req));
    if (!r) throw new HttpError(404, t('Fähigkeit nicht gefunden.', 'Skill not found.'));
    const status = req.body?.status === 'off' ? 'off' : 'on';
    await run('UPDATE apex_bot_skills SET status = ? WHERE id = ?', status, r.id);
    res.json({ ok: true });
  }));
  desktop.delete('/bots/:id/skills/:sid', botAccess, wrap(async (req, res) => {
    await run('DELETE FROM apex_bot_skills WHERE id = ? AND user_id = ?', Number(req.params.sid), u(req));
    res.json({ ok: true });
  }));
}
