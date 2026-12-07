import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitReaction, consumeReactStream, partialReactTail, fallbackReactText, hasReactToken, allowedReaction,
} from '../src/reactions.js';

test('Reaktions-Markierung am Anfang und mit Text', () => {
  assert.deepEqual(splitReaction('[[react:🎉]] Super!'), { reaction: '🎉', text: 'Super!' });
  assert.deepEqual(splitReaction('[[react:❤️]]'), { reaction: '❤️', text: '' });
  assert.equal(splitReaction('[[react:🐍]] x').reaction, null);
  assert.equal(splitReaction('[[react:🐍]] x').text, 'x');
  assert.equal(splitReaction('Kein Tag').text, 'Kein Tag');
  assert.equal(splitReaction('Kein Tag').reaction, null);
});

test('Markierung in der Mitte, mehrere Zeichen, Varianten-Selektor', () => {
  assert.deepEqual(splitReaction('Toll [[react:❤️]] weiter'), { reaction: '❤️', text: 'Toll  weiter' });
  const many = splitReaction('[[react:❤️]] [[react:👍]] Cool');
  assert.equal(many.reaction, '❤️');
  assert.equal(many.text, 'Cool');
  assert.equal(splitReaction('[[react:❤]] Hi').reaction, '❤️'); // ohne VS16
  assert.equal(hasReactToken('[[react:❤️]]'), true);
  assert.equal(hasReactToken('plain'), false);
  assert.equal(allowedReaction('👍'), '👍');
  assert.equal(allowedReaction('🦄'), null);
});

test('Unvollständige Markierung wird beim Streamen zurückgehalten', () => {
  assert.equal(partialReactTail('Hallo ['), '[');
  assert.equal(partialReactTail('Hallo [['), '[[');
  assert.equal(partialReactTail('Hallo [[react:'), '[[react:');
  assert.equal(partialReactTail('Hallo [[react:❤️'), '[[react:❤️');
  assert.equal(partialReactTail('Hallo'), '');
  assert.equal(partialReactTail('[[react:❤️]]'), '');

  let state = consumeReactStream('Hey [[re');
  assert.equal(state.flush, 'Hey ');
  assert.equal(state.hold, '[[re');
  assert.equal(state.reaction, null);

  state = consumeReactStream(state.hold + 'act:❤️]] Freut mich!');
  assert.equal(state.reaction, '❤️');
  assert.equal(state.hold, '');
  assert.equal(state.flush, ' Freut mich!');

  state = consumeReactStream('[[react:❤️]]');
  assert.equal(state.reaction, '❤️');
  assert.equal(state.flush, '');
  assert.equal(state.hold, '');
});

test('Ersatztext, wenn nach dem Entfernen nichts übrig bleibt', () => {
  assert.equal(fallbackReactText('❤️', true), 'Freut mich!');
  assert.equal(fallbackReactText('❤️', false), 'Glad to hear that!');
  assert.equal(fallbackReactText('👋', true), 'Bis dann!');
  assert.ok(fallbackReactText('🦄', true));
});
