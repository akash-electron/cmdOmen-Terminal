import assert from 'node:assert/strict';
import { test } from 'node:test';
import xterm from '@xterm/headless';
import { createTheme, enterScreen, leaveScreen, paint, terminalLine } from '../lib/display.js';
import { layout, readDirectory, readHint, workspaceLines } from '../lib/workbench.js';

test('the workbench fits the host and preserves a real terminal at small sizes', () => {
  for (const [cols, rows] of [[2, 1], [6, 4], [18, 8], [41, 10], [42, 10], [42, 12], [91, 19], [92, 19], [180, 32]]) {
    const size = layout(cols, rows);
    assert.ok(size.terminalRows >= 1 && size.terminalCols >= 2);
    const shell = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
    try {
      for (const menu of [undefined, { index: 0, confirm: true }]) {
        const lines = workspaceLines({ size, screen: shell, menu, atPrompt: true, profile: 'somebody' });
        assert.equal(lines.length, rows);
        assert.ok(lines.every((line) => size.framed ? line.length === cols : line.length <= cols),
          `misaligned row at ${cols}×${rows}`);
      }
    } finally {
      shell.dispose();
    }
  }
});

test('rendering preserves cell widths and color without forwarding control sequences', async () => {
  const term = new xterm.Terminal({ allowProposedApi: true, cols: 20, rows: 5 });
  try {
    await new Promise((done) => term.write('\x1b]52;c;SGVsbG8=\x07\x1b[38;2;12;44;91m界\x1b[0m!', done));
    const buffer = term.buffer.active;
    const rendered = terminalLine(buffer.getLine(0), 20, buffer.getNullCell());
    assert.equal(rendered, '\x1b[0;38;2;12;44;91m界\x1b[0m!');
  } finally {
    term.dispose();
  }
});

test('the workbench colors unstyled diagnostics without replacing program colors', async () => {
  const term = new xterm.Terminal({ allowProposedApi: true, cols: 60, rows: 5 });
  try {
    await new Promise((done) => term.write('fatal: \x1b[32mstyled\x1b[0m\r\nls: missing: No such file or directory', done));
    const buffer = term.buffer.active;
    const cell = buffer.getNullCell();
    const theme = createTheme('256');
    assert.match(terminalLine(buffer.getLine(0), 60, cell, theme, true, undefined, true),
      /38;5;210;48;5;234mfatal: \x1b\[0;32;48;5;234mstyled/);
    assert.match(terminalLine(buffer.getLine(1), 60, cell, theme, true, undefined, true), /38;5;210;48;5;234mls:/);
    assert.match(terminalLine(buffer.getLine(0), 60, cell, undefined, true, [0, 5], true), /\x1b\[0;7mfatal/);
  } finally {
    term.dispose();
  }
});

test('the theme paints text, explicit child colors, and the entire blank terminal surface', async () => {
  const size = layout(70, 12);
  const shell = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
  const host = new xterm.Terminal({ allowProposedApi: true, cols: size.cols, rows: size.height });
  try {
    await new Promise((done) => shell.write('x\x1b[31m界', done));
    const theme = createTheme('rgb');
    const lines = workspaceLines({ size, screen: shell, profile: 'tester', theme });
    await new Promise((done) => host.write('\x1b[?7l' + paint([], lines, null, true), done));
    const buffer = host.buffer.active;
    const first = buffer.getLine(size.terminalY);
    const { terminalX: x } = size;
    assert.equal(first.getCell(x).getFgColor(), 0xe7f0ed);
    assert.equal(first.getCell(x + 1).getFgColor(), 1);
    assert.equal(first.getCell(x + 1).getBgColor(), 0x11171a);
    assert.equal(first.getCell(x + 3).getChars(), ' ');
    assert.equal(first.getCell(1).getChars(), '│');
    assert.equal(first.getCell(size.cols - 2).getChars(), '│');
    assert.equal(buffer.getLine(size.terminalY + 1).getCell(size.cols - 3).getBgColor(), 0x11171a);
    assert.match(buffer.getLine(0).translateToString(), /CmdOmen.*@tester/);
  } finally {
    shell.dispose();
    host.dispose();
  }
});

test('the command menu indicates focus even without colors', () => {
  const size = layout(80, 18);
  const term = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
  try {
    const lines = workspaceLines({ size, screen: term, menu: { index: 1 }, showStats: true });
    assert.equal(lines.length, 18);
    assert.ok(lines.some((line) => line.includes('›  Hide live stats')));
    assert.ok(lines.at(-1).includes('↑↓ Select'));
    assert.ok(lines.every((line) => !line.includes('\x1b')));
  } finally {
    term.dispose();
  }
});

test('the desktop rail groups shell context, telemetry and the active suggestion', () => {
  const size = layout(112, 23);
  const screen = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
  try {
    const lines = workspaceLines({ size, screen, directory: '~/Developer/atlas', branch: 'main', atPrompt: true,
      showStats: true, stats: { cpuPercent: 50, memory: { usedBytesEstimate: 2 ** 30, totalBytes: 2 ** 32 }, disk: null },
      hint: readHint('hint=folder|2|3|Open directory') });
    const text = lines.join('\n');
    assert.ok(size.rail > 0);
    assert.match(text, /Terminal.*Session/);
    assert.match(text, /~\/Developer\/atlas/);
    assert.match(text, /Git main/);
    assert.match(text, /CPU 50%\s+───┄┄┄/);
    assert.match(text, /Folder 2\/3/);
    assert.match(text, /Right Insert.*Alt\+\/ Next/);
    assert.equal(readDirectory('cwd=/tmp/a\x1bb'), '/tmp/a?b');
  } finally {
    screen.dispose();
  }
});

test('hint metadata accepts bounded plain text and rejects terminal controls', () => {
  assert.deepEqual(readHint('hint=folder|1|3|Open directory'), {
    source: 'Folder', index: 1, total: 3, detail: 'Open directory',
  });
  assert.equal(readHint('hint=folder|4|3|Open directory'), null);
  assert.equal(readHint('hint=folder|1|3|\x1b[2J'), null);
  assert.equal(readHint('hint=folder|1|3|' + 'a'.repeat(65)), null);
});

test('frames only paint rows that changed', () => {
  const frame = paint(['header', 'old', 'footer'], ['header', 'new', 'footer'], { row: 2, col: 3 });
  assert.ok(frame.includes('new'));
  assert.ok(frame.endsWith('\x1b[2;3H\x1b[?25h'));
  assert.ok(!frame.includes('header'));
  assert.ok(!frame.includes('footer'));
});

test('scrolling inside the workbench leaves the host screen and its history intact', async () => {
  const size = layout(100, 22);
  const screen = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
  const host = new xterm.Terminal({ allowProposedApi: true, cols: size.cols, rows: size.height });
  const write = (term, value) => new Promise((done) => term.write(value, done));
  const contents = (buffer) => Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true));
  const output = (label) => Array.from({ length: 50 }, (_, i) => `${label} ${i}\r\n`).join('');
  try {
    await write(host, output('outer shell'));
    const outside = contents(host.buffer.active);
    await write(screen, output('command result'));

    const live = workspaceLines({ size, screen });
    await write(host, enterScreen + paint([], live, null, true));
    assert.equal(host.buffer.active.type, 'alternate');
    assert.equal(host.modes.mouseTrackingMode, 'drag');
    screen.scrollLines(-3);
    const older = workspaceLines({ size, screen, offset: 3 });
    await write(host, paint(live, older, null));

    const workbench = contents(host.buffer.active);
    assert.equal(host.buffer.active.baseY, 0);
    assert.equal(workbench.length, size.height);
    assert.match(workbench[0], /CmdOmen/);
    assert.match(workbench[2], /Terminal \/ 3 lines back.*Session/);
    assert.match(workbench[size.terminalY], /command result 31/);
    assert.ok(workbench.every((line) => !line.includes('outer shell')));

    await write(host, leaveScreen);
    assert.equal(host.modes.mouseTrackingMode, 'none');
    assert.deepEqual(contents(host.buffer.active), outside);
  } finally {
    screen.dispose();
    host.dispose();
  }
});
