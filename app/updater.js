// Update checks against GitHub Releases.
// Windows: electron-updater downloads the new NSIS installer in the background
// and installs it on restart. macOS: mac-update.js downloads and checks the new
// DMG in the background and swaps the app on restart. A Mac install it cannot
// replace (run from the DMG, or a folder it cannot write) is offered the DMG.
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import * as mac from './mac-update.js';

export const REPOSITORY = 'akash-electron/cmdOmen-Terminal';
const CHECK_DELAY = 15_000;
const CHECK_EVERY = 6 * 60 * 60 * 1000;
const MAX_NOTES = 12_000;
const API = `https://api.github.com/repos/${REPOSITORY}/releases`;
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download/`;

function parse(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  return { core: match.slice(1, 4).map(Number), pre: match[4] ? match[4].split('.') : [] };
}

// Semver precedence: 1.2.0-beta.2 < 1.2.0-beta.10 < 1.2.0.
export function compareVersions(a, b) {
  const left = parse(a); const right = parse(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 3; i++) if (left.core[i] !== right.core[i]) return left.core[i] > right.core[i] ? 1 : -1;
  if (!left.pre.length || !right.pre.length) return left.pre.length === right.pre.length ? 0 : left.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i]; const y = right.pre[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x); const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) > Number(y) ? 1 : -1;
    if (nx !== ny) return nx ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

export function releaseNotes(release) {
  const body = typeof release?.body === 'string' ? release.body.replace(/\r\n/g, '\n').trim() : '';
  return body.slice(0, MAX_NOTES);
}

// The Mac download for a GitHub "latest release" API response, if it is newer.
// checksumUrl is set when the release publishes the DMG's SHA-256 (0.7.1 on).
export function macUpdate(release, current, arch = 'arm64') {
  if (!release || release.draft || release.prerelease) return null;
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  if (!parse(version) || compareVersions(version, current) <= 0) return null;
  const assetUrl = (name) => {
    const url = (release.assets ?? []).find((item) => item?.name === name)?.browser_download_url;
    return typeof url === 'string' && url.startsWith(DOWNLOADS) ? url : null;
  };
  const url = assetUrl(`cmdOmen-${arch}.dmg`);
  if (!url) return null;
  const checksumUrl = assetUrl(`cmdOmen-${arch}.dmg.sha256`);
  return { version, url, notes: releaseNotes(release), ...(checksumUrl ? { checksumUrl } : {}) };
}

export function createUpdater({ platform, version, packaged, broadcast, openExternal, autoCheck, log = () => {}, exePath = process.execPath, dataDir, quit = () => {}, macInstaller = mac }) {
  let status = { state: 'idle', current: version };
  let windowsUpdater;
  let timer;
  let checking;
  let staged;
  const supported = packaged && (platform === 'darwin' || platform === 'win32');
  const updateDir = dataDir ? join(dataDir, 'updates') : null;

  function set(next) { status = { current: version, ...next }; broadcast('update:status', status); return status; }

  async function notesFor(next) {
    try {
      const response = await fetch(`${API}/tags/v${encodeURIComponent(next)}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cmdOmen-updater' }, signal: AbortSignal.timeout(15000) });
      return response.ok ? releaseNotes(await response.json()) : '';
    } catch { return ''; }
  }

  function windows() {
    if (windowsUpdater) return windowsUpdater;
    const { autoUpdater } = createRequire(import.meta.url)('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = null;
    let notes = '';
    autoUpdater.on('update-available', (info) => {
      set({ state: 'downloading', version: info.version, percent: 0 });
      void notesFor(info.version).then((text) => { notes = text; if (status.version === info.version) set({ ...status, notes }); });
    });
    autoUpdater.on('download-progress', (progress) => { if (status.state === 'downloading') set({ ...status, percent: Math.round(progress.percent) }); });
    autoUpdater.on('update-downloaded', (info) => set({ state: 'ready', version: info.version, notes }));
    autoUpdater.on('update-not-available', () => set({ state: 'current' }));
    autoUpdater.on('error', (error) => { log(`update: ${error?.message}`); set({ state: 'error', message: 'Update check failed. Try again later.' }); });
    windowsUpdater = autoUpdater;
    return autoUpdater;
  }

  // Download, verify and stage in the background; the title bar shows progress.
  async function prepareMac(update) {
    const { version: next, notes } = update;
    set({ state: 'downloading', version: next, notes, percent: 0 });
    try {
      const dmg = await macInstaller.download({
        url: update.url, checksumUrl: update.checksumUrl, file: join(updateDir, `cmdOmen-${next}.dmg`),
        onProgress: (percent) => { if (status.state === 'downloading') set({ ...status, percent }); },
      });
      staged = await macInstaller.stage({ dmg, stageDir: join(updateDir, 'staged'), version: next });
      await rm(dmg, { force: true }).catch(() => {});
      return set({ state: 'ready', version: next, notes });
    } catch (error) {
      log(`update: ${error?.message}`);
      staged = null;
      // Still let the user get the new version by hand.
      return set({ state: 'available', version: next, url: update.url, notes, manual: true });
    }
  }

  async function checkMac() {
    const response = await fetch(`${API}/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cmdOmen-updater' }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const update = macUpdate(await response.json(), version, process.arch === 'x64' ? 'x64' : 'arm64');
    if (!update) return set({ state: 'current' });
    const inPlace = update.checksumUrl && updateDir && await macInstaller.canReplace(macInstaller.appBundle(exePath));
    if (!inPlace) return set({ state: 'available', version: update.version, url: update.url, notes: update.notes, manual: true });
    return prepareMac(update);
  }

  async function check() {
    if (!supported) return set({ state: 'unsupported', message: packaged ? 'Updates are not available on this system.' : 'Updates are checked only in the installed app.' });
    if (['downloading', 'ready'].includes(status.state)) return status;
    if (checking) return checking;
    set({ state: 'checking' });
    checking = (async () => {
      try {
        if (platform === 'win32') { await windows().checkForUpdates(); return status.state === 'checking' ? set({ state: 'current' }) : status; }
        return await checkMac();
      } catch (error) {
        log(`update: ${error?.message}`);
        return set({ state: 'error', message: 'Update check failed. Check your connection and try again.' });
      } finally { checking = null; }
    })();
    return checking;
  }

  return {
    status: () => status,
    check,
    start() {
      if (!supported) return;
      // Leftovers from an earlier update (the swapped-in app is already in place).
      if (platform === 'darwin' && updateDir) void rm(updateDir, { recursive: true, force: true }).catch(() => {});
      clearTimeout(timer);
      const loop = () => { if (autoCheck()) check(); timer = setTimeout(loop, CHECK_EVERY); };
      timer = setTimeout(loop, CHECK_DELAY);
    },
    // Restart into the downloaded update, or open the DMG download.
    async install() {
      if (status.state === 'ready' && platform === 'win32') { windows().quitAndInstall(false, true); return true; }
      if (status.state === 'ready' && platform === 'darwin' && staged) {
        await macInstaller.launchSwap({ dir: updateDir, pid: process.pid, staged, target: macInstaller.appBundle(exePath) });
        quit();
        return true;
      }
      if (status.state === 'available' && status.url) { await openExternal(status.url); return true; }
      return false;
    },
    stop() { clearTimeout(timer); },
  };
}
