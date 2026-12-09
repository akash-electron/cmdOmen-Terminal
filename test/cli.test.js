import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { terminalText } from '../lib/commands.js';

const bin = fileURLToPath(new URL('../bin/cmdomen.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', timeout: 5000 });

test('help and version are available without a tty', () => {
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /CmdOmen/);
  assert.match(help.stdout, /--private/);
  for (const command of ['ai', 'tasks', 'todo', 'run', 'then c']) assert.ok(help.stdout.includes(command));
  const version = run('--version');
  assert.equal(version.status, 0);
  assert.match(version.stdout, /^\d+\.\d+\.\d+\s*$/);
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cmdomen-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, XDG_CONFIG_HOME: join(root, 'config'), CMDOMEN_AI_KEY: 'fixture-only' };
  mkdirSync(join(root, 'config', 'cmdomen'), { recursive: true });
  const command = (...args) => spawnSync(process.execPath, [bin, ...args], { cwd: root, env, encoding: 'utf8', timeout: 5000 });
  return { root, env, command };
}

test('tasks and project to-do CLI work without a tty, validate usage, and preserve child exit codes', (t) => {
  const { root, command } = fixture(t);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { check: `${JSON.stringify(process.execPath)} -e "process.exit(7)"` } }));
  const tasks = command('tasks', '--json');
  assert.equal(tasks.status, 0, tasks.stderr);
  assert.equal(JSON.parse(tasks.stdout)[0].name, 'check');
  assert.match(command('tasks').stdout, /npm:check/);
  assert.equal(command('run', 'check').status, 7);
  assert.equal(command('run', 'missing').status, 1);
  assert.equal(command('tasks', '--bad').status, 2);
  assert.match(command('todo', 'add', 'review tests').stdout, /1\. \[ \] review tests/);
  assert.match(command('todo', 'edit', '1', 'review all tests').stdout, /1\. \[ \] review all tests/);
  assert.match(command('todo', 'done', '1').stdout, /\[x\]/);
  assert.match(command('todo', 'rm', '1').stdout, /No to-dos/);
  assert.equal(command('todo', 'done', '0').status, 2);
  assert.equal(command('todo', 'done', '1').status, 1);
  assert.equal(terminalText('\x1b]52;c;data\x07\rhello\n'), ']52;c;datahello\n');
});

test('AI CLI emits command-only stdout, streams explanations from stdin, and never displays a key', async (t) => {
  const { root, env, command } = fixture(t);
  const fake = join(root, 'fake-ai');
  writeFileSync(fake, `#!${process.execPath}\nconsole.log(JSON.stringify({type:'text',part:{text:'{"command":"ls -lh","explanation":"files"}'}}));\n`);
  chmodSync(fake, 0o700);
  writeFileSync(join(root, 'config', 'cmdomen', 'config.json'), JSON.stringify({ ai: { backend: 'opencode-agentrouter', cliCommand: fake } }));
  const result = command('ai', '--command', '--', 'list files');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'ls -lh\n');
  const status = command('ai', 'status');
  assert.match(status.stdout, /Backend: opencode-agentrouter/);
  assert.match(status.stdout, /Key present: yes/);
  assert.doesNotMatch(status.stdout + status.stderr, /fixture-only/);
  assert.equal(command('ai', 'setup').status, 1);
  assert.equal(command('ai', '--command').status, 2);
  const child = spawn(process.execPath, [bin, 'ai', '--explain'], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  child.stdout.on('data', (data) => { stdout += data; });
  child.stdin.end(JSON.stringify({ command: 'false', exitCode: 1, output: 'failure' }));
  const code = await new Promise((resolve) => child.once('exit', resolve));
  assert.equal(code, 0);
  assert.match(stdout, /ls -lh/);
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
