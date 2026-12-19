// Rasterise an SVG to a transparent 1024×1024 PNG with Electron.
// Usage: electron scripts/icon-render.mjs <input.svg> <output.png>
import { app, BrowserWindow } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const [input, output] = process.argv.slice(-2);
app.whenReady().then(async () => {
  const svg = (await readFile(input)).toString('base64');
  // A real (GPU-composited) window: the software offscreen path draws large
  // gradients and blurs in visible tiles. It sits off screen while it renders.
  const win = new BrowserWindow({ x: -4000, y: -4000, width: 1024, height: 1024, show: false, frame: false, transparent: true, hasShadow: false, useContentSize: true, enableLargerThanScreen: true });
  win.showInactive();
  await win.loadURL(`data:text/html,${encodeURIComponent(`<html><body style="margin:0;background:transparent;overflow:hidden"><img src="data:image/svg+xml;base64,${svg}" width="1024" height="1024" style="display:block"></body></html>`)}`);
  await delay(400);
  const image = (await win.webContents.capturePage()).resize({ width: 1024, height: 1024, quality: 'best' });
  await writeFile(output, image.toPNG());
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
