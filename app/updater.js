// Update checks against GitHub Releases.
// Windows: electron-updater downloads the new NSIS installer in the background
// and installs it on restart. macOS: installing in place needs an Apple
// Developer ID signature, so the Mac app only offers the new DMG to download.
import { createRequire } from 'node:module';

export const REPOSITORY = 'akash-electron/cmdOmen-Terminal';
const CHECK_DELAY = 15_000;
const CHECK_EVERY = 6 * 60 * 60 * 1000;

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

// The Mac download for a GitHub "latest release" API response, if it is newer.
export function macUpdate(release, current, arch = 'arm64') {
  if (!release || release.draft || release.prerelease) return null;
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  if (!parse(version) || compareVersions(version, current) <= 0) return null;
  const asset = (release.assets ?? []).find((item) => item?.name === `cmdOmen-${arch}.dmg`);
  const url = asset?.browser_download_url;
  if (typeof url !== 'string' || !url.startsWith(`https://github.com/${REPOSITORY}/releases/download/`)) return null;
  return { version, url };
}

export function createUpdater({ platform, version, packaged, broadcast, openExternal, autoCheck, log = () => {} }) {
  let status = { state: 'idle', current: version };
  let windowsUpdater;
  let timer;
  let checking;
  const supported = packaged && (platform === 'darwin' || platform === 'win32');

  function set(next) { status = { current: version, ...next }; broadcast('update:status', status); return status; }

  function windows() {
    if (windowsUpdater) return windowsUpdater;
    const { autoUpdater } = createRequire(import.meta.url)('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = null;
    autoUpdater.on('update-available', (info) => set({ state: 'downloading', version: info.version, percent: 0 }));
    autoUpdater.on('download-progress', (progress) => { if (status.state === 'downloading') set({ ...status, percent: Math.round(progress.percent) }); });
    autoUpdater.on('update-downloaded', (info) => set({ state: 'ready', version: info.version }));
    autoUpdater.on('update-not-available', () => set({ state: 'current' }));
    autoUpdater.on('error', (error) => { log(`update: ${error?.message}`); set({ state: 'error', message: 'Update check failed. Try again later.' }); });
    windowsUpdater = autoUpdater;
    return autoUpdater;
  }

  async function checkMac() {
    const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cmdOmen-updater' }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const update = macUpdate(await response.json(), version, process.arch === 'x64' ? 'x64' : 'arm64');
    return set(update ? { state: 'available', ...update } : { state: 'current' });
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
      clearTimeout(timer);
      const loop = () => { if (autoCheck()) check(); timer = setTimeout(loop, CHECK_EVERY); };
      timer = setTimeout(loop, CHECK_DELAY);
    },
    // Windows: restart into the downloaded installer. macOS: open the DMG download.
    async install() {
      if (status.state === 'ready' && platform === 'win32') { windows().quitAndInstall(false, true); return true; }
      if (status.state === 'available' && status.url) { await openExternal(status.url); return true; }
      return false;
    },
    stop() { clearTimeout(timer); },
  };
}
