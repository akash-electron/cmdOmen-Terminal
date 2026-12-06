import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInput } from '../lib/input.js';

function capture(t, options) {
  const events = [];
  const callbacks = Object.fromEntries(['text', 'toggleMenu', 'page', 'wheel', 'mouse'].map((name) =>
    [name, (...args) => events.push([name, ...args])]));
  const input = createInput({ ...callbacks, ...options });
  t.after(() => input.dispose());
  return { events, write: (value) => input.write(Buffer.from(value)) };
}

test('wheel and page reports survive split reads and are not sent to the shell', (t) => {
  const { events, write } = capture(t);
  for (const byte of Buffer.from('\x1b[<68;150;12M\x1b[5;2~')) write([byte]);
  write([27, 91, 77, 97, 162, 38]); // Legacy wheel down at column 130, row 6.
  write('\x1b[<64;10;6m\x1b[<66;10;6M'); // Release and horizontal scroll are ignored.
  assert.deepEqual(events, [
    ['wheel', -1, 150, 12], ['page', -1], ['wheel', 1, 130, 6],
  ]);
});

test('CRLF in a shell paste counts as one newline even across reads', (t) => {
  const { events, write } = capture(t, { normalizePaste: () => true });
  write('\x1b[200~first\r');
  write('\nsecond\r\nthird\rfourth\x1b[201~');
  assert.deepEqual(events, [
    ['text', '\x1b[200~', true], ['text', 'first\n', true],
    ['text', 'second\nthird\nfourth', true], ['text', '\x1b[201~', true],
  ]);
});

test('mouse selection distinguishes a left drag from clicks by other buttons', (t) => {
  const { events, write } = capture(t);
  write('\x1b[<0;6;5M\x1b[<32;12;5M\x1b[<2;5;5M\x1b[<0;12;5m');
  write([27, 91, 77, 35, 44, 37]);
  assert.deepEqual(events, [
    ['mouse', 'start', 6, 5], ['mouse', 'drag', 12, 5], ['mouse', 'end', 12, 5], ['mouse', 'end', 12, 5],
  ]);
});

test('bracketed paste keeps wheel, page and palette sequences literal', (t) => {
  const { events, write } = capture(t);
  const start = '\x1b[200~';
  const end = '\x1b[201~';
  const paste = '\x1b[<64;2;3M\x1b[6;2~\x1d';
  write(start.slice(0, 4));
  write(start.slice(4) + paste + end.slice(0, 5));
  write(end.slice(5) + '\x1d');
  assert.deepEqual(events, [
    ['text', start, true], ['text', paste, true], ['text', end, true], ['toggleMenu'],
  ]);
});

test('regular input retains UTF-8 and Alt-key sequences', (t) => {
  const { events, write } = capture(t);
  const text = Buffer.from('echo 界');
  write(text.subarray(0, text.length - 1));
  write(text.subarray(text.length - 1));
  write('\x1b');
  write('/');
  assert.deepEqual(events, [
    ['text', 'echo ', false], ['text', '界', false], ['text', '\x1b/', false],
  ]);
});

test('raw mouse callback receives all buttons, modifiers and releases without breaking selection callbacks', (t) => {
  const reports = [];
  const { events, write } = capture(t, { mouseEvent: (event) => { reports.push(event); return event.ctrl; } });
  write('\x1b[<22;6;5M\x1b[<0;6;5m\x1b[<65;6;5M');
  assert.deepEqual(reports[0], { button: 22, col: 6, row: 5, release: false, shift: true, alt: false, ctrl: true });
  assert.equal(reports[1].release, true);
  assert.deepEqual(events, [['mouse', 'end', 6, 5], ['wheel', 1, 6, 5]]);
});
