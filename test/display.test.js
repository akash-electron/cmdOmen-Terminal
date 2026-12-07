import assert from 'node:assert/strict';
import { test } from 'node:test';
import xterm from '@xterm/headless';
import { createTheme, enterScreen, leaveScreen, paint, terminalLine } from '../lib/display.js';
import { layout, readDirectory, readHint, readPaste, tabShelf, workspaceLines } from '../lib/workbench.js';

test('the workbench fits the host and preserves a real terminal at small sizes', () => {
  for (const [cols, rows] of [[2, 1], [6, 4], [31, 8], [32, 5], [32, 6], [42, 10], [76, 12], [99, 9], [100, 8], [100, 9], [180, 32]]) {
    const size = layout(cols, rows);
    assert.ok(size.terminalRows >= 1 && size.terminalCols >= 2);
    assert.equal(size.terminalX, size.rail ? size.rail + 1 : 0);
    assert.equal(size.terminalX + size.terminalCols + (size.details ? size.details + 1 : 0), cols);
    assert.equal(size.terminalY + size.terminalRows + size.footer, rows);
    const shell = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
    try {
      for (const menu of [undefined, { index: 0, confirm: true }]) {
        const lines = workspaceLines({ size, screen: shell, menu, atPrompt: true, profile: 'somebody' });
        assert.equal(lines.length, rows);
        assert.ok(lines.every((line) => line.length === cols),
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
  const size = layout(120, 20);
  const shell = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
  const host = new xterm.Terminal({ allowProposedApi: true, cols: size.cols, rows: size.height });
  try {
    await new Promise((done) => shell.write(`x\x1b[31m界\x1b[0m\x1b[${size.terminalRows};${size.terminalCols}HZ`, done));
    const theme = createTheme('rgb');
    const lines = workspaceLines({ size, screen: shell, profile: 'tester', theme });
    await new Promise((done) => host.write('\x1b[?7l' + paint([], lines, null, true), done));
    const buffer = host.buffer.active;
    const first = buffer.getLine(size.terminalY);
    const { terminalX: x } = size;
    const edge = x + size.terminalCols;
    assert.equal(first.getCell(x).getFgColor(), 0xe7f0ed);
    assert.equal(first.getCell(x + 1).getFgColor(), 1);
    assert.equal(first.getCell(x + 1).getBgColor(), 0x11171a);
    assert.equal(first.getCell(x + 3).getChars(), ' ');
    assert.equal(first.getCell(x).getChars(), 'x');
    assert.equal(first.getCell(x - 1).getChars(), '│');
    assert.equal(buffer.getLine(size.terminalY + 1).getCell(edge - 1).getBgColor(), 0x11171a);
    const last = buffer.getLine(size.terminalY + size.terminalRows - 1);
    assert.equal(last.getCell(edge - 1).getChars(), 'Z');
    assert.equal(last.getCell(x - 1).getChars(), '│');
    assert.equal(last.getCell(edge).getChars(), '│');
    assert.equal(last.getCell(size.cols - 1).getBgColor(), 0x1b272b);
    assert.match(buffer.getLine(0).translateToString(), /^ Tabs.*│.*CmdOmen.*@tester/);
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

test('Git and live stats use the right sidebar when it fits and the footer otherwise', () => {
  for (const [size, wide] of [[layout(120, 23), true], [layout(96, 23), false]]) {
    const screen = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
    try {
      const lines = workspaceLines({ size, screen, directory: '~/Developer/atlas', branch: 'main', atPrompt: true,
        showStats: true, stats: { cpuPercent: 50, memory: { usedBytesEstimate: 2 ** 30, totalBytes: 2 ** 32 }, disk: null },
        hint: readHint('hint=folder|2|3|Open directory') });
      const end = size.terminalX + size.terminalCols;
      const middle = lines.map((line) => line.slice(size.terminalX, end));
      assert.match(lines[0], /^ Tabs \(1\).*│.*CmdOmen/);
      assert.ok(lines.every((line) => line[size.terminalX - 1] === '│'));
      assert.match(middle.at(-3), /Ready for input.*~\/Developer\/atlas/);
      assert.match(middle.at(-2), /Folder 2\/3.*Open directory/);
      assert.match(middle.at(-1), /Right Insert.*Alt\+\/ Next/);
      if (wide) {
        assert.ok(lines.every((line) => line[end] === '│'));
        assert.doesNotMatch(middle.join('\n'), /Git main|CPU 50%/);
        const right = lines.map((line) => line.slice(end + 1).trim());
        assert.deepEqual(right.filter(Boolean), ['Git & Stats', 'Git main', 'CPU 50%', 'RAM 1/4 GiB', 'Disk --']);
      } else {
        assert.equal(end, size.cols);
        assert.match(middle.at(-3), /Git main/);
        assert.match(middle.at(-2), /CPU 50%.*RAM 1\/4 GiB.*Disk --/);
      }
    } finally {
      screen.dispose();
    }
  }
});

test('wide and narrow sidebars render each tab in two rows with bounded click targets', () => {
  const tabs = Array.from({ length: 8 }, (_, index) => ({
    directory: `/work/app-${index + 1}`, ready: true, atPrompt: index !== 6,
  }));
  const activeTab = tabs[7];
  for (const size of [layout(112, 23), layout(42, 10), layout(32, 6)]) {
    const screen = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
    try {
      const tabControls = tabShelf(size, tabs, activeTab);
      const lines = workspaceLines({ size, screen, tabControls, activeTab, tabCount: tabs.length, activeNumber: 8 });
      assert.ok(lines.every((line) => line.length === size.cols));
      assert.equal(tabControls.visible.at(-1).tab, activeTab);
      const { add } = tabControls;
      assert.equal(lines[add.y - 1].slice(add.x - 1, add.x - 1 + add.width).trim(), '[+ New tab]');
      for (const { tab, number, x, y, width, height, close } of tabControls.visible) {
        assert.equal(height, 2);
        assert.ok(x + width <= size.rail + 1);
        assert.ok(y > tabControls.add.y && y + height <= size.height);
        assert.equal(close.x + close.width, x + width);
        const label = lines[y - 1].slice(x - 1, close.x - 1).trim();
        const prefix = tab === activeTab ? width >= 17 ? '› ' : '›' : '';
        assert.equal(label, `${prefix}${number} app-${number}`);
        assert.equal(lines[close.y - 1].slice(close.x - 1, close.x - 1 + close.width), ' × ');
        assert.equal(lines[y].slice(x - 1, x - 1 + width).trim(), tab.atPrompt ? '○ Ready' : '● Running');
      }
      assert.match(lines.at(-1).slice(0, size.rail), /of 8/);
      assert.equal(tabShelf(size, tabs, activeTab, 0).visible[0].tab, tabs[0]);
    } finally {
      screen.dispose();
    }
  }
});

test('hint metadata accepts bounded plain text and rejects terminal controls', () => {
  assert.equal(readDirectory('cwd=/tmp/a\x1bb'), '/tmp/a?b');
  assert.deepEqual(readHint('hint=folder|1|3|Open directory'), {
    source: 'Folder', index: 1, total: 3, detail: 'Open directory',
  });
  assert.equal(readHint('hint=folder|4|3|Open directory'), null);
  assert.equal(readHint('hint=folder|1|3|\x1b[2J'), null);
  assert.equal(readHint('hint=folder|1|3|' + 'a'.repeat(65)), null);
});

test('paste metadata validates counts and the notice describes editable chips', () => {
  assert.deepEqual(readPaste('paste=on|60'), { pending: true, lines: 60 });
  assert.deepEqual(readPaste('paste=on|1'), { pending: true, lines: 1 });
  assert.deepEqual(readPaste('paste=on|1000000'), { pending: true, lines: 1000000 });
  assert.deepEqual(readPaste('paste=on'), { pending: true, lines: 0 });
  assert.deepEqual(readPaste('paste=off'), { pending: false, lines: 0 });
  for (const data of ['paste=on|0', 'paste=on|-1', 'paste=on|01', 'paste=on|1.5', 'paste=on|1000001',
    'paste=on|9999999999999', 'paste=on|60\x1b', 'paste=off|1', 'paste=on|1\n', 'other']) {
    assert.equal(readPaste(data), null, data);
  }
  const size = layout(180, 24);
  const screen = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows });
  try {
    const lines = workspaceLines({ size, screen, atPrompt: true, pastePending: true, pasteLines: 60 });
    assert.match(lines.at(-2), /60 lines pasted\. Enter to review; Backspace removes a chip/);
    assert.match(lines.at(-1), /Enter Review paste.*Backspace Remove chip.*Ctrl\+G Discard all/);
    assert.ok(lines.every((line) => line.length === size.cols));
  } finally {
    screen.dispose();
  }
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
    assert.match(workbench[0], /^ Tabs.*│.*CmdOmen/);
    assert.match(workbench.at(-1), /3 lines back/);
    assert.match(workbench[size.terminalY].slice(size.terminalX), /^command result 30/);
    assert.ok(workbench.every((line) => !line.includes('outer shell')));

    await write(host, leaveScreen);
    assert.equal(host.modes.mouseTrackingMode, 'none');
    assert.deepEqual(contents(host.buffer.active), outside);
  } finally {
    screen.dispose();
    host.dispose();
  }
});
