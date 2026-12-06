import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../build/', import.meta.url));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs><linearGradient id="bg" x2="0.8" y2="1"><stop stop-color="#303b46"/><stop offset="1" stop-color="#10161d"/></linearGradient><linearGradient id="fg" x2="0.5" y2="1"><stop stop-color="#b5f5dd"/><stop offset="1" stop-color="#53b9b6"/></linearGradient></defs><rect x="48" y="48" width="928" height="928" rx="216" fill="url(#bg)"/><rect x="49" y="49" width="926" height="926" rx="215" fill="none" stroke="#7b99a2" stroke-opacity=".3" stroke-width="2"/><path d="M512 234 790 512 512 790 234 512Z" fill="none" stroke="url(#fg)" stroke-width="60" stroke-linejoin="round"/><path d="m512 407 105 105-105 105-105-105Z" fill="url(#fg)"/></svg>`;

if (process.versions.electron) {
  const { app, BrowserWindow } = await import('electron');
  await app.whenReady();
  const win = new BrowserWindow({ show: false, width: 1024, height: 1024, transparent: true, webPreferences: { offscreen: true, sandbox: true } });
  await win.loadURL(`data:text/html,${encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`)}`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await writeFile(`${root}/icon.png`, (await win.webContents.capturePage()).toPNG());
  app.quit();
} else {
  await mkdir(root, { recursive: true });
  await writeFile(`${root}/icon.svg`, svg);
  const { default: electron } = await import('electron');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const render = spawnSync(electron, [fileURLToPath(import.meta.url)], { env, stdio: 'inherit' });
  if (render.status !== 0) throw new Error('Icon rendering failed');
  await mkdir(`${root}/icon.iconset`, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const target = `${root}/icon.iconset/icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
      const result = spawnSync('sips', ['-z', String(size * scale), String(size * scale), `${root}/icon.png`, '--out', target], { stdio: 'ignore' });
      if (result.status !== 0) throw new Error('sips failed');
    }
  }
  const result = spawnSync('iconutil', ['-c', 'icns', `${root}/icon.iconset`, '-o', `${root}/icon.icns`], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('iconutil failed');
  console.log(`Created ${root}/icon.icns`);
}
