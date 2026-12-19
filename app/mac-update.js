// In-place updates for the unsigned Mac app, without Squirrel (which needs an
// Apple Developer ID). The new DMG is downloaded and checked against the
// SHA-256 published with the release, its cmdOmen.app is copied out and
// checked (bundle id, version, code signature), and on restart a small shell
// script waits for the app to exit, swaps the bundles and opens the new one.
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, rm, writeFile, constants } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join } from 'node:path';
import os from 'node:os';

const exec = promisify(execFile);
export const BUNDLE_ID = 'dev.akash.cmdomen';
const MAX_DMG = 800 * 1024 * 1024;

// The .app bundle that holds the running executable, or null.
export function appBundle(exePath) {
  const match = /^(.+?\.app)\/Contents\/MacOS\/[^/]+$/.exec(String(exePath ?? ''));
  return match ? match[1] : null;
}

// The app can replace itself only from a real, writable install: not from the
// mounted DMG and not from a Gatekeeper-translocated copy.
export async function canReplace(bundle) {
  if (!bundle || bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return false;
  try { await access(dirname(bundle), constants.W_OK); await access(bundle, constants.W_OK); return true; } catch { return false; }
}

export function parseChecksum(text) {
  const match = /^\s*([0-9a-f]{64})\b/i.exec(String(text ?? ''));
  return match ? match[1].toLowerCase() : null;
}

export async function download({ url, checksumUrl, file, onProgress = () => {}, fetchImpl = fetch }) {
  const sums = await fetchImpl(checksumUrl, { signal: AbortSignal.timeout(30_000) });
  if (!sums.ok) throw new Error(`Checksum download failed (${sums.status})`);
  const expected = parseChecksum(await sums.text());
  if (!expected) throw new Error('The release checksum is malformed');
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(30 * 60_000) });
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status})`);
  const total = Number(response.headers.get('content-length')) || 0;
  if (total > MAX_DMG) throw new Error('The update is unexpectedly large');
  await mkdir(dirname(file), { recursive: true });
  const hash = createHash('sha256');
  let received = 0; let last = -1;
  const meter = new Transform({
    transform(chunk, _encoding, done) {
      received += chunk.length;
      if (received > MAX_DMG) return done(new Error('The update is unexpectedly large'));
      hash.update(chunk);
      const percent = total ? Math.floor((received / total) * 100) : 0;
      if (percent !== last) { last = percent; onProgress(percent); }
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(file, { mode: 0o600 }));
  if (hash.digest('hex') !== expected) { await rm(file, { force: true }); throw new Error('The update failed its checksum'); }
  return file;
}

async function plist(app, key) {
  const { stdout } = await exec('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(app, 'Contents/Info.plist')]);
  return stdout.trim();
}

// Copy cmdOmen.app out of the DMG into stageDir and check it is the expected build.
export async function stage({ dmg, stageDir, version }) {
  await rm(stageDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });
  const mount = await mkdtemp(join(os.tmpdir(), 'cmdomen-update-'));
  const staged = join(stageDir, 'cmdOmen.app');
  try {
    await exec('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-noverify', '-mountpoint', mount], { timeout: 120_000 });
    try { await exec('/usr/bin/ditto', [join(mount, 'cmdOmen.app'), staged], { timeout: 300_000 }); }
    finally { await exec('/usr/bin/hdiutil', ['detach', mount, '-force'], { timeout: 60_000 }).catch(() => {}); }
  } finally { await rm(mount, { recursive: true, force: true }).catch(() => {}); }
  if (await plist(staged, 'CFBundleIdentifier') !== BUNDLE_ID) throw new Error('The update is not cmdOmen');
  if (await plist(staged, 'CFBundleShortVersionString') !== version) throw new Error('The update has the wrong version');
  await exec('/usr/bin/codesign', ['--verify', '--deep', staged], { timeout: 120_000 });
  return staged;
}

export const SWAP_SCRIPT = `#!/bin/sh
# cmdOmen update: wait for the app to quit, swap in the new bundle, reopen it.
pid="$1"; staged="$2"; target="$3"; backup="$target.cmdomen-old"
i=0
while kill -0 "$pid" 2>/dev/null; do
  sleep 0.2; i=$((i + 1))
  [ "$i" -gt 300 ] && exit 1
done
rm -rf "$backup"
if mv "$target" "$backup"; then
  if mv "$staged" "$target"; then rm -rf "$backup"; else mv "$backup" "$target"; fi
fi
open "$target"
`;

export async function launchSwap({ dir, pid, staged, target }) {
  const script = join(dir, 'swap.sh');
  await writeFile(script, SWAP_SCRIPT, { mode: 0o700 });
  const child = spawn('/bin/sh', [script, String(pid), staged, target], { detached: true, stdio: 'ignore' });
  child.unref();
}
