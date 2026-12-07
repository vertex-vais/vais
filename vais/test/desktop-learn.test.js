// ApeX Bot 0.4.1: Zeitzone für Routinen, Kosten-Schätzung eigener Schlüssel, Lernen (Fähigkeiten, Seitennamen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'vais-learn-')), 'd.db')}`;

test('Routinen: nächster Lauf in der gewählten Zeitzone', async () => {
  const { nextRun } = await import('../src/desktopPlus.js');
  const now = Date.UTC(2026, 0, 10, 12, 0); // 10.01.2026 12:00 UTC
  const berlin = nextRun({ repeat: 'daily', time: '18:00' }, now, 'Europe/Berlin');
  const ny = nextRun({ repeat: 'daily', time: '18:00' }, now, 'America/New_York');
  assert.equal(new Date(berlin).toISOString(), '2026-01-10T17:00:00.000Z');
  assert.equal(new Date(ny).toISOString(), '2026-01-10T23:00:00.000Z');
  const once = nextRun({ repeat: 'once', time: '09:30', date: '2026-07-01' }, now, 'Asia/Tokyo');
  assert.equal(new Date(once).toISOString(), '2026-07-01T00:30:00.000Z');
});

test('Kosten-Schätzung: nur eigene Schlüssel, kostenlose Modelle 0', async () => {
  const { estimateCostMicro } = await import('../src/desktopServer.js');
  assert.equal(estimateCostMicro('openai', 'gpt-4o-mini', 1_000_000, 1_000_000), 750_000); // 0,15 + 0,60 USD
  assert.equal(estimateCostMicro('openrouter', 'meta-llama/llama-3.3-70b-instruct:free', 5000, 5000), 0);
  assert.equal(estimateCostMicro('unbekannt', 'x', 1000, 1000), 0);
  assert.ok(estimateCostMicro('groq', 'llama-3.1-8b-instant', 1_000_000, 0) > 0);
});

test('Lernen: Seitennamen ohne Inhalte, Fähigkeit nur bei echten Abläufen', async () => {
  const { siteName, traceOf, learnSkill, maybeSavePending, skillsPrompt } = await import('../src/desktopLearn.js');
  assert.equal(siteName('Posteingang (3) - max@example.com - Gmail - Google Chrome'), 'Gmail');
  assert.equal(siteName('Bericht.docx - Word'), 'Word');
  assert.equal(siteName('max@example.com'), '');
  assert.equal(traceOf('type_text', { text: 'geheim123' }), 'type_text');
  const fake = async () => ({ text: '{"title":"Rechnung ablegen","steps":"1. Mail öffnen 2. Anhang speichern 3. In Ordner verschieben"}' });
  const { get } = await import('../src/db.js');
  const job = { user_id: 7, bot_id: 0, text: 'Leg die Rechnung ab' };
  assert.equal(await learnSkill(job, { trace: ['screenshot', 'click'], complete: fake }), null); // zu kurz
  const r = await learnSkill(job, { trace: ['click', 'type_text', 'press_key Enter', 'click'], complete: fake });
  assert.equal(r.title, 'Rechnung ablegen');
  assert.equal(r.status, 'on'); // Standard „auto“
  assert.match(await skillsPrompt(7, 0), /Rechnung ablegen/);
  assert.equal(await learnSkill(job, { trace: ['click', 'click', 'click'], complete: fake }), null); // doppelt
  assert.match(await maybeSavePending(7, 0, 'Fähigkeit speichern'), /keine Fähigkeit/);
  assert.equal(await maybeSavePending(7, 0, 'Hallo'), null);
  assert.ok(await get('SELECT id FROM apex_bot_skills WHERE user_id = 7'));
});
