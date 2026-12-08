import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const exec = promisify(execFile);
const metadata = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const image = resolve(process.argv[2] || `release/cmdOmen-${metadata.version}-arm64.dmg`);
const directory = await mkdtemp('/private/var/folders/r6/59zpr27x6zl9v5g750hc314m0000gn/T/opencode/cmdomen-dmg-');
const mount = join(directory, 'mount');
const userData = join(directory, 'user-data');
await mkdir(mount); await mkdir(userData); await mkdir(join(directory, 'config'));
let mounted = false, pid;
try {
  await exec('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, image]); mounted = true;
  const copied = join(directory, 'cmdOmen.app');
  await exec('/usr/bin/ditto', [join(mount, 'cmdOmen.app'), copied]);
  const binary = join(copied, 'Contents/MacOS/cmdOmen');
  const unpacked = join(copied, 'Contents/Resources/app.asar.unpacked');
  const { stdout } = await exec(binary, [join(unpacked, 'bin/cmdomen.js'), '--version'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 10000 });
  assert.ok(stdout.includes(metadata.version), 'unpacked CLI and shared imports work under Electron as Node');
  const editing = await exec(process.execPath, [fileURLToPath(new URL('./verify-editing.mjs', import.meta.url)), binary], { timeout: 90000, maxBuffer: 1024 * 1024 });
  process.stdout.write(editing.stdout);
  await exec('/usr/bin/open', ['-n', '-a', copied, '--env', `CMDOMEN_SMOKE_DIR=${userData}`, '--env', `XDG_CONFIG_HOME=${join(directory, 'config')}`]);
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try { const ready = await readFile(join(userData, 'app-ready.log'), 'utf8'); pid = Number(/pid=(\d+)/.exec(ready)?.[1]); if (pid) break; } catch { /* Finder-style launch must reach a shell prompt. */ }
    await delay(100);
  }
  assert.ok(pid, 'copied app reached its first zsh prompt after open');
  console.log(`PASS: mounted ${image}, copied app, packaged editing/clipboard/mouse checks, unpacked CLI ${metadata.version}, and Finder-style launch reached a zsh prompt`);
} finally {
  if (pid) {
    process.kill(pid, 'SIGTERM');
    for (let attempt = 0; attempt < 50; attempt++) {
      try { process.kill(pid, 0); } catch { break; }
      await delay(100);
    }
  }
  if (mounted) await exec('/usr/bin/hdiutil', ['detach', mount]);
}
console.log(`DMG verification artifacts: ${directory}`);
