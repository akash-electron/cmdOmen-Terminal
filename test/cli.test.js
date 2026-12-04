import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/cmdomen.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', timeout: 5000 });

test('help and version are available without a tty', () => {
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /CmdOmen/);
  assert.match(help.stdout, /--private/);
  const version = run('--version');
  assert.equal(version.status, 0);
  assert.match(version.stdout, /^\d+\.\d+\.\d+\s*$/);
});

test('stats emits script-readable JSON', () => {
  const output = run('stats', '--json');
  assert.equal(output.status, 0);
  assert.ok(JSON.parse(output.stdout).memory.totalBytes > 0);
  assert.equal(output.stderr, '');
});

test('bad invocations fail with actionable messages', () => {
  const missingTty = run();
  assert.equal(missingTty.status, 1);
  assert.match(missingTty.stderr, /interactive terminal/);
  const unknown = run('stats', '--bogus');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /--help/);
  const notDirectory = run(bin);
  assert.equal(notDirectory.status, 1);
  assert.match(notDirectory.stderr, /not an accessible directory/);
  assert.doesNotMatch(notDirectory.stderr, /\x1b/);
});
