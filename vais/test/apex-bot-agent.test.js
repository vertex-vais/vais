// ApeX Bot (AI-Modus): Modellwahl ohne Demo, verständliche Fehler, Schlüssel-Bereich.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankModels } from '../src/models.js';
import { classifyBotError } from '../src/desktopBot.js';
import { keyFitsScope } from '../src/userKeys.js';

// Echte Modell-Form (ohne Demo-Modus): Fähigkeiten sind text/code/vision – nie „agent“.
const fake = [
  { id: 'groq:openai/gpt-oss-120b', provider: 'groq', upstream: 'openai/gpt-oss-120b', name: 'gpt-oss-120b', caps: ['text', 'code'] },
  { id: 'gemini:gemini-2.5-flash', provider: 'gemini', upstream: 'gemini-2.5-flash', name: 'gemini-2.5-flash', caps: ['text', 'vision'] },
];

test('AI-Modus findet ein Modell: Rangliste „agent“ mit Fähigkeit „text“ (vorher leer)', () => {
  assert.equal(rankModels('agent', fake, { cap: 'agent' }).length, 0, 'alter Fehler: cap „agent“ gibt es bei keinem Modell');
  const ranked = rankModels('agent', fake, { cap: 'text' });
  assert.ok(ranked.length >= 1);
  assert.equal(ranked[0].id, 'groq:openai/gpt-oss-120b', 'Werkzeug-fähiges Modell zuerst');
});

test('Desktop-Code fragt nicht mehr nach cap „agent“ und startet den Glow nicht beim Nachdenken', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/desktopBot.js', import.meta.url), 'utf8');
  assert.ok(!/cap:\s*'agent'/.test(src));
  assert.ok(!/control\.begin', task \}\);\n\s*(let ctx|const text = await runWithUserKeys)/.test(src));
  assert.ok(!/addLog\(device, t\(`Not-Aus/.test(src), 'Not-Aus nur einmal (die App loggt selbst)');
  assert.ok(src.includes("{ scope: 'bot' }"));
});

test('Fehler werden verständlich eingeordnet', () => {
  assert.equal(classifyBotError({ code: 'offline' }).cls, 'pc_offline');
  assert.equal(classifyBotError(new Error('Gerade ist kein passendes Modell frei.'), { keys: [], otherScope: 0 }).cls, 'no_model');
  assert.equal(classifyBotError(new Error('Gerade ist kein passendes Modell frei.'), { keys: [], otherScope: 1 }).cls, 'key_scope');
  assert.equal(classifyBotError(Object.assign(new Error('x'), { status: 401 }), { usedOwn: true }).cls, 'key_invalid');
  assert.equal(classifyBotError(Object.assign(new Error('x'), { status: 429 })).cls, 'limit');
  assert.equal(classifyBotError(new Error('gestoppt')).cls, 'stopped');
  const all = ['pc_offline', 'no_model', 'key_scope', 'key_invalid', 'limit', 'stopped'];
  for (const c of all) {
    const e = c === 'pc_offline' ? { code: 'offline' } : c === 'stopped' ? new Error('gestoppt') : c === 'limit' ? { status: 429 } : c === 'key_invalid' ? { status: 401 } : new Error('kein passendes Modell');
    const { text } = classifyBotError(e, { usedOwn: true, keys: [], otherScope: c === 'key_scope' ? 1 : 0 });
    assert.ok(!/gpt|gemini|groq|openrouter|llama/i.test(text), `keine Modellnamen: ${text}`);
  }
});

test('Schlüssel nur im freigegebenen Bereich', () => {
  assert.ok(keyFitsScope({ useFor: 'all' }, 'bot'));
  assert.ok(keyFitsScope({}, 'chat'));
  assert.ok(keyFitsScope({ useFor: 'bot' }, 'bot'));
  assert.ok(!keyFitsScope({ useFor: 'bot' }, 'chat'));
  assert.ok(!keyFitsScope({ useFor: 'chat' }, 'bot'));
});
