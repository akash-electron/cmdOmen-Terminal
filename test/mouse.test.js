import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeMouse, wheelKeys } from '../lib/mouse.js';

test('mouse encoder preserves buttons and modifiers with pane-relative SGR coordinates', () => {
  const options = { mode: 'any', encoding: 'sgr', col: 12, row: 3 };
  assert.equal(encodeMouse({ button: 18 }, options), '\x1b[<18;12;3M');
  assert.equal(encodeMouse({ button: 18, release: true }, options), '\x1b[<18;12;3m');
  assert.equal(encodeMouse({ button: 65 }, options), '\x1b[<65;12;3M');
  assert.equal(encodeMouse({ button: 0 }, { ...options, col: 0 }), '');
});

test('mouse encoder respects tracking mode and legacy byte bounds', () => {
  const encode = (mode, button, release = false, col = 10) => encodeMouse({ button, release }, { mode, col, row: 2 });
  assert.equal(encode('none', 0), '');
  assert.equal(encode('x10', 0), '\x1b[M *"');
  for (const [button, release] of [[0, true], [32, false], [64, false]]) assert.equal(encode('x10', button, release), '');
  assert.equal(encode('vt200', 32), '');
  assert.equal(encode('vt200', 2, true), '\x1b[M#*"');
  assert.ok(encode('drag', 32));
  assert.equal(encode('drag', 35), '');
  assert.ok(encode('any', 35));
  assert.ok(encode('any', 0, false, 223));
  assert.equal(encode('any', 0, false, 224), '');
  assert.equal(wheelKeys(-1), '\x1b[A'.repeat(3));
  assert.equal(wheelKeys(1, true), '\x1bOB'.repeat(3));
});
