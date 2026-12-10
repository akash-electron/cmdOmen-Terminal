import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, macUpdate, createUpdater } from '../app/updater.js';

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
  assert.deepEqual(macUpdate(release, '0.6.0'), { version: '0.6.1', url: asset.browser_download_url });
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
