import assert from 'node:assert/strict';
import { test } from 'node:test';
import xterm from '@xterm/headless';
import { firstFix, renderPanel, wrapPanelText } from '../lib/panels.js';
import { layout, paletteChoices } from '../lib/workbench.js';

test('panels wrap wide glyphs and combining marks while stripping terminal controls', () => {
  assert.deepEqual(wrapPanelText('界界e\u0301x', 4), ['界界', 'e\u0301x']);
  assert.deepEqual(wrapPanelText('a\x1b]52;c;data\x07b', 4), ['ab']);
  assert.equal(firstFix('Try:\n```sh\nls -lh\n```'), 'ls -lh');
  assert.equal(firstFix('```sh\nfirst\nsecond\n```'), '');
  assert.equal(firstFix('```sh\n\x1b[2J\n```'), '');
  assert.equal(paletteChoices(true, false, 1, true).filter((choice) => choice[2] === 'explain-error').length, 1);
  assert.equal(paletteChoices(true, false).some((choice) => choice[2] === 'explain-error'), false);
});

test('AI, task and to-do panels fit tiny and normal terminal panes with visible keyboard focus', async () => {
  for (const size of [layout(2, 1), layout(32, 6), layout(80, 20), layout(180, 32)]) {
    for (const menu of [
      { kind: 'ai-input', input: 'show big files' }, { kind: 'todo-input', input: 'review' },
      { kind: 'ai-answer', title: 'Ask AI', answer: '界界 hello\n'.repeat(50), offset: 4 },
      { kind: 'tasks', index: 0, items: [{ source: 'npm', name: 'dev', command: 'npm run dev' }] },
      { kind: 'todos', index: 0, items: [{ text: 'review', done: true }] },
    ]) {
      const panel = renderPanel(size, menu);
      assert.equal(panel.lines.length, size.terminalRows);
      assert.ok(panel.lines.every((line) => !line.includes('\x1b')));
      const terminal = new xterm.Terminal({ allowProposedApi: true, cols: size.terminalCols + 1, rows: panel.lines.length + 1 });
      try {
        await new Promise((resolve) => terminal.write(panel.lines.join('\r\n'), resolve));
        assert.equal(terminal.buffer.active.cursorY, panel.lines.length - 1);
        assert.equal(terminal.buffer.active.cursorX, size.terminalCols);
      } finally { terminal.dispose(); }
    }
  }
});
