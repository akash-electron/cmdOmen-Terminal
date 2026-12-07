import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const directory = await mkdtemp('/private/var/folders/r6/59zpr27x6zl9v5g750hc314m0000gn/T/opencode/cmdomen-launch-');
const cwd = fileURLToPath(new URL('../', import.meta.url));
await mkdir(join(directory, 'config'), { recursive: true });
await writeFile(join(directory, 'session.json'), JSON.stringify({ version: 1, active: 'restored-tab', tabs: [{ id: 'restored-tab', title: 'Restored workspace', layout: { type: 'split', direction: 'vertical', ratio: 0.4, first: { type: 'pane', id: 'old-first', cwd }, second: { type: 'pane', id: 'old-second', cwd } } }] }));
const env = { ...process.env, CMDOMEN_SMOKE_DIR: directory, XDG_CONFIG_HOME: join(directory, 'config') };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn('npm', ['run', 'app'], { cwd, env, stdio: 'inherit' });
const exit = new Promise((resolve) => child.once('exit', resolve));
let pid;
try {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try { const ready = await readFile(join(directory, 'app-ready.log'), 'utf8'); pid = Number(/pid=(\d+)/.exec(ready)?.[1]); if (pid) break; } catch { /* Wait for the prompt, not just a process. */ }
    await delay(100);
  }
  assert.ok(pid, 'npm run app produced a real zsh prompt');
  await delay(600);
  const saved = JSON.parse(await readFile(join(directory, 'session.json'), 'utf8'));
  assert.equal(saved.tabs[0].title, 'Restored workspace');
  assert.equal(saved.tabs[0].layout.direction, 'vertical');
  assert.equal(saved.tabs[0].layout.ratio, 0.4);
  assert.equal(saved.tabs[0].layout.first.cwd, cwd);
  assert.notEqual(saved.tabs[0].layout.first.id, 'old-first');
  console.log('PASS: npm run app starts and restores titles, cwd, split direction and ratio into fresh shells');
} finally {
  if (pid) process.kill(pid, 'SIGTERM'); else child.kill('SIGTERM');
}
assert.equal(await exit, 0);
console.log(`Launch verification artifacts: ${directory}`);
