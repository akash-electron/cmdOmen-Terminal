import assert from 'node:assert/strict';
import { test } from 'node:test';
import xterm from '@xterm/headless';
import { selectedText, selectionBetween } from '../lib/selection.js';

test('reverse selections keep wide cells whole and join soft-wrapped lines', async () => {
  const screen = new xterm.Terminal({ allowProposedApi: true, cols: 4, rows: 5 });
  try {
    await new Promise((done) => screen.write('ab界cd\r\nxyz', done));
    const selection = selectionBetween({ row: 2, col: 1 }, { row: 0, col: 3 });
    assert.equal(selectedText(screen.buffer.active, selection, 4), '界cd\nxy');
    assert.equal(selectionBetween({ row: 0, col: 1 }, { row: 0, col: 1 }), undefined);
  } finally {
    screen.dispose();
  }
});
