import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import os from 'node:os';
import { compareVersions, macUpdate, createUpdater } from '../app/updater.js';
import { appBundle, canReplace, parseChecksum, download, launchSwap } from '../app/mac-update.js';
import { parseNotes } from '../app/renderer/update-dialog.js';

test('versions compare with semver precedence', () => {
  assert.equal(compareVersions('0.6.0', '0.5.1'), 1);
  assert.equal(compareVersions('v0.6.0', '0.6.0'), 0);
  assert.equal(compareVersions('0.6.0', '0.6.0-beta.3'), 1);
  assert.equal(compareVersions('0.6.0-beta.10', '0.6.0-beta.2'), 1);
  assert.equal(compareVersions('0.6.0-beta', '0.6.0-beta.1'), -1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  assert.equal(compareVersions('nonsense', '0.6.0'), 0);
});

test('mac update needs a newer, published release with the DMG from this repository', () => {
  const asset = { name: 'cmdOmen-arm64.dmg', browser_download_url: 'https://github.com/akash-electron/cmdOmen-Terminal/releases/download/v0.6.1/cmdOmen-arm64.dmg' };
  const release = { tag_name: 'v0.6.1', draft: false, prerelease: false, assets: [asset] };
  assert.deepEqual(macUpdate(release, '0.6.0'), { version: '0.6.1', url: asset.browser_download_url, notes: '' });
  assert.equal(macUpdate(release, '0.6.1'), null);
  assert.equal(macUpdate({ ...release, prerelease: true }, '0.6.0'), null);
  assert.equal(macUpdate({ ...release, assets: [] }, '0.6.0'), null);
  assert.equal(macUpdate({ ...release, assets: [{ ...asset, browser_download_url: 'https://evil.example/cmdOmen-arm64.dmg' }] }, '0.6.0'), null);
  assert.equal(macUpdate({ ...release, tag_name: 'latest' }, '0.6.0'), null);
});

test('updates are not checked outside the installed app', async () => {
  const sent = [];
  const updater = createUpdater({ platform: 'darwin', version: '0.6.0', packaged: false, broadcast: (...value) => sent.push(value), openExternal: async () => {}, autoCheck: () => true });
  assert.equal((await updater.check()).state, 'unsupported');
  assert.equal(await updater.install(), false);
  assert.equal(sent.at(-1)[0], 'update:status');
});

test('mac update carries the checksum asset and release notes', () => {
  const base = 'https://github.com/akash-electron/cmdOmen-Terminal/releases/download/v0.7.1/';
  const release = { tag_name: 'v0.7.1', body: '## Features\r\n- In-app updates', assets: [
    { name: 'cmdOmen-arm64.dmg', browser_download_url: `${base}cmdOmen-arm64.dmg` },
    { name: 'cmdOmen-arm64.dmg.sha256', browser_download_url: `${base}cmdOmen-arm64.dmg.sha256` },
  ] };
  assert.deepEqual(macUpdate(release, '0.7.0'), { version: '0.7.1', url: `${base}cmdOmen-arm64.dmg`, checksumUrl: `${base}cmdOmen-arm64.dmg.sha256`, notes: '## Features\n- In-app updates' });
  const foreign = { ...release, assets: [release.assets[0], { ...release.assets[1], browser_download_url: 'https://evil.example/x.sha256' }] };
  assert.equal(macUpdate(foreign, '0.7.0').checksumUrl, undefined);
});

test('the app bundle is found from the executable and checked for writability', async () => {
  assert.equal(appBundle('/Applications/cmdOmen.app/Contents/MacOS/cmdOmen'), '/Applications/cmdOmen.app');
  assert.equal(appBundle('/usr/local/bin/node'), null);
  assert.equal(await canReplace('/Volumes/cmdOmen/cmdOmen.app'), false);
  assert.equal(await canReplace('/private/var/folders/x/AppTranslocation/y/d/cmdOmen.app'), false);
  assert.equal(await canReplace(null), false);
  const dir = await mkdtemp(join(os.tmpdir(), 'omen-bundle-'));
  await mkdir(join(dir, 'cmdOmen.app'));
  assert.equal(await canReplace(join(dir, 'cmdOmen.app')), true);
  await rm(dir, { recursive: true, force: true });
});

test('checksums parse from shasum output', () => {
  const hash = 'a'.repeat(64);
  assert.equal(parseChecksum(`${hash}  cmdOmen-arm64.dmg\n`), hash);
  assert.equal(parseChecksum(hash.toUpperCase()), hash);
  assert.equal(parseChecksum('nope'), null);
});

test('downloads are kept only when the checksum matches', async () => {
  const body = Buffer.alloc(200_000, 7);
  const good = createHash('sha256').update(body).digest('hex');
  let sum = `${good}  cmdOmen-arm64.dmg`;
  const server = http.createServer((req, res) => {
    if (req.url === '/sum') return res.end(sum);
    res.setHeader('content-length', body.length); res.end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const root = `http://127.0.0.1:${server.address().port}`;
  const dir = await mkdtemp(join(os.tmpdir(), 'omen-dl-'));
  try {
    const seen = [];
    const file = await download({ url: `${root}/dmg`, checksumUrl: `${root}/sum`, file: join(dir, 'u/a.dmg'), onProgress: (p) => seen.push(p) });
    assert.deepEqual(await readFile(file), body);
    assert.equal(seen.at(-1), 100);
    sum = 'b'.repeat(64);
    await assert.rejects(download({ url: `${root}/dmg`, checksumUrl: `${root}/sum`, file: join(dir, 'b.dmg') }), /checksum/);
    await assert.rejects(stat(join(dir, 'b.dmg')));
  } finally { server.close(); await rm(dir, { recursive: true, force: true }); }
});

test('the swap script replaces the bundle after the app exits and keeps it on failure', { skip: process.platform === 'win32' }, async () => {
  const dir = await mkdtemp(join(os.tmpdir(), 'omen-swap-'));
  try {
    const target = join(dir, 'Apps/cmdOmen.app'); const staged = join(dir, 'stage/cmdOmen.app');
    await mkdir(target, { recursive: true }); await writeFile(join(target, 'v'), 'old');
    await mkdir(staged, { recursive: true }); await writeFile(join(staged, 'v'), 'new');
    const sleeper = spawn('sleep', ['0.6']);
    // A fake "open" on PATH records the relaunch instead of opening anything.
    const bin = join(dir, 'bin'); await mkdir(bin);
    await writeFile(join(bin, 'open'), `#!/bin/sh\necho "$1" > "${dir}/opened"\n`, { mode: 0o755 });
    const PATH = process.env.PATH; process.env.PATH = `${bin}:${PATH}`;
    try { await launchSwap({ dir, pid: sleeper.pid, staged, target }); } finally { process.env.PATH = PATH; }
    assert.equal(await readFile(join(target, 'v'), 'utf8'), 'old', 'waits for the app to exit');
    for (let i = 0; i < 50; i++) { try { if (await readFile(join(dir, 'opened'), 'utf8')) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
    assert.equal(await readFile(join(target, 'v'), 'utf8'), 'new');
    assert.equal((await readFile(join(dir, 'opened'), 'utf8')).trim(), target);
    await assert.rejects(stat(`${target}.cmdomen-old`));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the mac updater stages in the background and swaps on install', async () => {
  const sent = []; const calls = [];
  const base = 'https://github.com/akash-electron/cmdOmen-Terminal/releases/download/v0.7.1/';
  const release = { tag_name: 'v0.7.1', body: '## Fixes\n- x', assets: ['cmdOmen-arm64.dmg', 'cmdOmen-arm64.dmg.sha256', 'cmdOmen-x64.dmg', 'cmdOmen-x64.dmg.sha256'].map((name) => ({ name, browser_download_url: base + name })) };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => release });
  let quit = false;
  const macInstaller = {
    appBundle: () => '/Applications/cmdOmen.app', canReplace: async () => true,
    download: async ({ onProgress, file }) => { onProgress(50); calls.push('download'); return file; },
    stage: async () => { calls.push('stage'); return '/tmp/staged/cmdOmen.app'; },
    launchSwap: async (value) => { calls.push(['swap', value.staged, value.target]); },
  };
  try {
    const updater = createUpdater({ platform: 'darwin', version: '0.7.0', packaged: true, dataDir: '/tmp/omen-test-data', broadcast: (...v) => sent.push(v[1]), openExternal: async () => { throw new Error('should not open'); }, autoCheck: () => true, quit: () => { quit = true; }, macInstaller });
    const status = await updater.check();
    assert.equal(status.state, 'ready');
    assert.equal(status.notes, '## Fixes\n- x');
    assert.ok(sent.some((s) => s.state === 'downloading' && s.percent === 50));
    assert.equal(await updater.install(), true);
    assert.deepEqual(calls.at(-1), ['swap', '/tmp/staged/cmdOmen.app', '/Applications/cmdOmen.app']);
    assert.ok(quit);
    // A failed stage falls back to the manual download.
    macInstaller.stage = async () => { throw new Error('bad'); };
    const fallback = createUpdater({ platform: 'darwin', version: '0.7.0', packaged: true, dataDir: '/tmp/omen-test-data', broadcast: () => {}, openExternal: async () => {}, autoCheck: () => true, macInstaller });
    const after = await fallback.check();
    assert.equal(after.state, 'available'); assert.equal(after.manual, true); assert.match(after.url, /cmdOmen-(arm64|x64)\.dmg$/);
  } finally { globalThis.fetch = realFetch; }
});

test('release notes parse into headings, lists and text', () => {
  const blocks = parseNotes('## Features\n- **Bold** `ls` cards\n- [Link](https://x) here\n\n## Fixes\n* one\nSome text\nmore\n\n**Full Changelog**: https://x');
  assert.deepEqual(blocks, [
    { type: 'heading', text: 'Features' },
    { type: 'list', items: ['Bold `ls` cards', 'Link here'] },
    { type: 'heading', text: 'Fixes' },
    { type: 'list', items: ['one'] },
    { type: 'text', text: 'Some text more' },
  ]);
  assert.deepEqual(parseNotes('<img src=x onerror=alert(1)>'), []);
});
