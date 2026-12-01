const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBounds } = require('../src/windowBounds.js');

test('Fenster-Maße: x y Breite Höhe', () => {
  assert.deepEqual(parseBounds('100 80 800 600'), { x: 100, y: 80, width: 800, height: 600 });
  assert.deepEqual(parseBounds('10, 20, 110, 220'), { x: 10, y: 20, width: 110, height: 220 });
  assert.equal(parseBounds('0 0 10 10'), null);
  assert.equal(parseBounds(''), null);
});
