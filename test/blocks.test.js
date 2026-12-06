import assert from 'node:assert/strict';
import { test } from 'node:test';
import xterm from '@xterm/headless';
import { readCommandEvent, commandOutput, commandStatus } from '../lib/blocks.js';

test('command protocol validates base64, UTF-8, lengths, exit codes and durations', () => {
  for (const type of ['cmd', 'ai']) assert.deepEqual(readCommandEvent(`${type}=${Buffer.from('echo 世界').toString('base64')}`), { type, text: 'echo 世界' });
  assert.deepEqual(readCommandEvent('exit=1|3400'), { type: 'exit', exitCode: 1, durationMs: 3400 });
  for (const data of ['cmd=bad!', 'cmd=/w==', 'cmd=AA==', 'cmd=', 'exit=256|2', 'exit=1|-1', 'exit=0|999999999999', 'hint=x']) assert.equal(readCommandEvent(data), null, data);
  assert.equal(commandStatus(0, 3400), '✓ 3.4s');
  assert.equal(commandStatus(1, 3400), '✗ exit 1 · 3.4s');
});

test('marker output captures the command region and keeps only the last 200 lines', async () => {
  const terminal = new xterm.Terminal({ allowProposedApi: true, cols: 40, rows: 5, scrollback: 1000 });
  try {
    await new Promise((resolve) => terminal.write('old output\r\n', resolve));
    const marker = terminal.registerMarker(0);
    await new Promise((resolve) => terminal.write(Array.from({ length: 250 }, (_, i) => `line ${i}\r\n`).join(''), resolve));
    const buffer = terminal.buffer.normal;
    const output = commandOutput(buffer, marker.line, buffer.baseY + buffer.cursorY);
    assert.doesNotMatch(output, /old output|line 0\n/);
    assert.match(output, /line 249$/);
    assert.ok(output.split('\n').length <= 200);
  } finally { terminal.dispose(); }
});
