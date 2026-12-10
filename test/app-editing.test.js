import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOsc, createOscScanner } from '../app/protocol.js';
import { shellEnvironment } from '../app/platform.js';
import { editingSequence, terminalKeyHandler, copySelection, windowsShortcut } from '../app/renderer/editing.js';
import { keyLabel } from '../app/renderer/dom.js';
import { shortcutTable } from '../app/menus.js';
import { cellAt, clickToMove } from '../app/renderer/click-to-move.js';

const keys = [
  [{ key: 'ArrowLeft', metaKey: true }, '\x1b[1;9D', '\x01'],
  [{ key: 'ArrowRight', metaKey: true }, '\x1b[1;9C', '\x05'],
  [{ key: 'ArrowLeft', altKey: true }, '\x1b[1;3D', '\x1bb'],
  [{ key: 'ArrowRight', altKey: true }, '\x1b[1;3C', '\x1bf'],
  [{ key: 'Backspace', metaKey: true }, '\x1b[127;9u', '\x15'],
  [{ key: 'Delete', metaKey: true }, '\x1b[3;9~', '\x0b'],
  [{ key: 'Enter', shiftKey: true }, '\x1b[13;2u', '\r'],
];

test('app editing table sends exactly once, with safe fallbacks outside the normal prompt', () => {
  for (const [key, promptSequence, fallback] of keys) {
    assert.equal(editingSequence({ ...key, type: 'keydown' }, true), promptSequence);
    for (const [prompt, type, expected] of [[true, 'normal', promptSequence], [false, 'normal', fallback], [true, 'alternate', fallback]]) {
      const written = [];
      const handler = terminalKeyHandler({ prompt, term: { buffer: { active: { type } }, hasSelection: () => false } }, { write: (data) => written.push(data), copy: () => assert.fail('unexpected copy') });
      assert.equal(handler({ ...key, type: 'keydown' }), false);
      assert.equal(handler({ ...key, type: 'keyup' }), true);
      assert.equal(handler({ ...key, type: 'keypress' }), true);
      assert.deepEqual(written, [expected]);
    }
  }
  for (const key of [{ key: 'Enter' }, { key: 'Enter', metaKey: true, shiftKey: true }, { key: 'ArrowLeft', altKey: true, ctrlKey: true }, { key: 'Backspace', metaKey: true, shiftKey: true }]) assert.equal(editingSequence({ ...key, type: 'keydown' }, true), null);
});

test('app copy, paste and native menu keys stay separate from shell editing', async () => {
  const copied = [], writes = [];
  const term = { buffer: { active: { type: 'normal' } }, hasSelection: () => true, getSelection: () => 'selected output' };
  const handler = terminalKeyHandler({ prompt: true, term }, { write: (data) => writes.push(data), copy: (data) => copied.push(data) });
  assert.equal(handler({ key: 'c', metaKey: true, type: 'keydown' }), false);
  assert.equal(handler({ key: 'v', metaKey: true, type: 'keydown' }), true);
  for (const key of ['k', 'p', 't', 'w', 'd', 'b', 'f', 'i', ',', 'ArrowUp', 'ArrowDown']) assert.equal(handler({ key, metaKey: true, type: 'keydown' }), false);
  assert.equal(handler({ key: 'Enter', metaKey: true, shiftKey: true, type: 'keydown' }), false);
  assert.equal(handler({ key: 'ArrowLeft', metaKey: true, altKey: true, type: 'keydown' }), false);
  await copySelection(term, true, (data) => { copied.push(data); return Promise.resolve(); });
  await copySelection(term, false, () => assert.fail('copy disabled'));
  await copySelection({ hasSelection: () => false }, true, () => assert.fail('empty selection'));
  assert.deepEqual(copied, ['selected output', 'selected output']);
  assert.deepEqual(writes, [], 'selecting or copying text never reads the clipboard or writes to the PTY');
});

test('Windows shortcut labels and terminal key decisions preserve shell Ctrl keys', () => {
  const previous = globalThis.window;
  globalThis.window = { omen: { platform: 'win32' } };
  try {
    assert.equal(keyLabel('new-tab'), 'Ctrl+Shift+T');
    assert.equal(keyLabel('toggle-context'), 'Ctrl+Alt+B');
    assert.ok(shortcutTable('win32').some(([label, shortcut]) => label === 'New tab' && shortcut === 'Ctrl+Shift+T'));
    assert.ok(shortcutTable('darwin').some(([label, shortcut]) => label === 'New tab' && shortcut === 'Cmd+T'));
    const writes = [], copied = [];
    const make = (selection) => terminalKeyHandler({ prompt: true, term: { buffer: { active: { type: 'normal' } }, hasSelection: () => selection, getSelection: () => 'selected', clearSelection: () => {} } }, { platform: 'win32', write: (value) => writes.push(value), copy: (value) => copied.push(value) });
    assert.equal(make(false)({ type: 'keydown', key: 't', ctrlKey: true, shiftKey: true }), false);
    assert.equal(make(false)({ type: 'keydown', key: 'c', ctrlKey: true }), true);
    assert.equal(make(true)({ type: 'keydown', key: 'c', ctrlKey: true }), false);
    assert.equal(make(false)({ type: 'keydown', key: 'v', ctrlKey: true }), false);
    assert.equal(editingSequence({ type: 'keydown', key: 'Backspace', ctrlKey: true }, true, 'win32'), '\x17');
    assert.deepEqual(writes, []); assert.deepEqual(copied, ['selected']);
  } finally { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; }
});

test('Windows shortcuts map Ctrl+Shift keys and leave AltGr characters and plain Ctrl keys to the shell', () => {
  const key = (value, mods = {}) => windowsShortcut({ type: 'keydown', key: value, ...mods });
  assert.equal(key('T', { ctrlKey: true, shiftKey: true }), 'new-tab');
  assert.equal(key('Tab', { ctrlKey: true, shiftKey: true }), 'previous-tab');
  assert.equal(key('Tab', { ctrlKey: true }), 'next-tab');
  assert.equal(key('3', { ctrlKey: true, altKey: true }), 'tab-3');
  assert.equal(key('ArrowLeft', { altKey: true }), 'focus-left');
  assert.equal(key('{', { ctrlKey: true, altKey: true }), null, 'AltGr+7 on a German keyboard types {');
  assert.equal(key('@', { ctrlKey: true, altKey: true }), null);
  for (const letter of ['c', 'd', 'l', 'r', 'w']) assert.equal(key(letter, { ctrlKey: true }), null);
});

test('app click cell math uses viewport scroll, fractional cell size and zero-based columns', () => {
  const layout = { left: 28, top: 16, cellWidth: 7.5, cellHeight: 15.6, cols: 80, rows: 24, viewportY: 100 };
  assert.deepEqual(cellAt({ ...layout, x: 44, y: 48 }), { row: 102, col: 2 });
  assert.deepEqual(cellAt({ ...layout, x: 28, y: 16 }), { row: 100, col: 0 });
  for (const point of [{ x: 27, y: 16 }, { x: 628, y: 16 }, { x: 28, y: 15 }, { x: 28, y: 391 }, { x: NaN, y: 16 }]) assert.equal(cellAt({ ...layout, ...point }), null);
  assert.equal(cellAt({ ...layout, x: 28, y: 16, cellHeight: 0 }), null);
});

test('app click-to-move rejects output, drags, long presses, selection and alternate screens', () => {
  const start = { x: 100, y: 100, time: 10, button: 0 };
  const input = { start, end: { ...start, x: 104, time: 310 }, cell: { row: 102, col: 8 }, promptRow: 100, lastInputRow: 103, prompt: true, normal: true, selection: false };
  assert.equal(clickToMove(input), '\x1b[9999~R2C8G');
  for (const patch of [{ start: null }, { end: { ...input.end, time: 311 } }, { end: { ...input.end, y: 101 } }, { end: { ...input.end, button: 2 } }, { start: { ...start, altKey: true } }, { end: { ...input.end, metaKey: true } }, { selection: true }, { prompt: false }, { normal: false }, { cell: { row: 99, col: 8 } }, { cell: { row: 104, col: 8 } }, { cell: null }, { promptRow: -1 }]) assert.equal(clickToMove({ ...input, ...patch }), null, JSON.stringify(patch));
});

test('app paste OSC carries the shell line count and rejects malformed counts', () => {
  assert.deepEqual(parseOsc('paste=on|60'), { type: 'paste', value: true, lines: 60 });
  assert.deepEqual(parseOsc('paste=on'), { type: 'paste', value: true });
  assert.deepEqual(parseOsc('paste=off'), { type: 'paste', value: false });
  for (const value of ['paste=off|60', 'paste=on|0', 'paste=on|-1', 'paste=on|1.5', 'paste=on|999999999', 'paste=on|60|x']) assert.equal(parseOsc(value), null, value);
  const events = []; const scan = createOscScanner((event) => events.push(event));
  scan('\x1b]6977;paste=on|'); scan('60\x1b\\');
  assert.deepEqual(events, [{ type: 'paste', value: true, lines: 60 }]);
});

test('app paste review preference reaches only newly spawned shells', () => {
  const options = { shellDir: '/shell', cli: '/cli', wrapper: '/node', version: '1' };
  assert.equal(shellEnvironment({}, { ...options, pasteReview: false }).CMDOMEN_PASTE_REVIEW, '0');
  assert.equal(shellEnvironment({ CMDOMEN_PASTE_REVIEW: '0' }, { ...options, pasteReview: true }).CMDOMEN_PASTE_REVIEW, '1');
});
