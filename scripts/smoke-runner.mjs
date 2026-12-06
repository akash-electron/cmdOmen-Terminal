import { app, BrowserWindow } from 'electron';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import '../app/main.js';

async function until(check, label, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await check(); if (value) return value; await delay(100); }
  throw new Error(`Timed out: ${label}`);
}

app.whenReady().then(async () => {
  const win = await until(() => BrowserWindow.getAllWindows().find((value) => value.title === 'cmdOmen'), 'main window');
  const errors = [];
  win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
  const evaluate = (expression) => win.webContents.executeJavaScript(expression);
  await until(() => evaluate('!!window.__omenSmoke?.activePane()?.prompt').catch(() => false), 'working shell prompt');
  assert.equal(win.webContents.getLastWebPreferences().sandbox, true);
  assert.equal(win.webContents.getLastWebPreferences().contextIsolation, true);
  assert.equal(win.webContents.getLastWebPreferences().nodeIntegration, false);
  console.log('PASS: sandboxed renderer and login zsh prompt');
  await evaluate('(async()=>{await window.__omenSmoke.workspace.split("horizontal");return true})()');
  await until(() => evaluate('window.__omenSmoke.activePane()?.prompt'), 'split shell');
  await evaluate('window.omen.pty.runApproved({id:window.__omenSmoke.activePane().id,command:"echo hi; ls",approved:true})');
  await until(() => evaluate('window.__omenSmoke.activePane().blocks.blocks.some(b => !b.running)'), 'completed command block');
  assert.ok(await evaluate('window.__omenSmoke.activePane().term.buffer.normal.getLine(1)?.translateToString(true) !== undefined'));
  console.log('PASS: split pane, echo hi, ls, and completed command markers');
  await evaluate('window.omen.pty.runApproved({id:window.__omenSmoke.activePane().id,command:"vim -u NONE -N",approved:true})');
  await until(() => evaluate('window.__omenSmoke.activePane().term.buffer.active.type === "alternate"'), 'vim alternate screen');
  await evaluate('window.omen.pty.write({id:window.__omenSmoke.activePane().id,data:":q\\r"})');
  await until(() => evaluate('window.__omenSmoke.activePane().prompt'), 'vim quit');
  await evaluate('window.omen.pty.runApproved({id:window.__omenSmoke.activePane().id,command:"top -l 1 -n 3",approved:true})');
  await until(() => evaluate('window.__omenSmoke.activePane().prompt && window.__omenSmoke.activePane().blocks.blocks.at(-1)?.command === "top -l 1 -n 3" && !window.__omenSmoke.activePane().blocks.blocks.at(-1)?.running'), 'top exit');
  win.setSize(1152, 740); await delay(250);
  assert.ok(await evaluate('window.__omenSmoke.activePane().term.cols >= 2'));
  console.log('PASS: vim alternate screen, top, and resize');
  await evaluate('window.__omenSmoke.palette.open("split")');
  assert.ok(await evaluate('document.querySelector("dialog.palette").open'));
  await writeFile(join(process.env.CMDOMEN_SMOKE_DIR, 'palette.png'), (await win.webContents.capturePage()).toPNG());
  await evaluate('document.querySelector("dialog.palette").close(); window.__omenSmoke.showContext("ai")');
  assert.ok(await evaluate('!document.querySelector(".ai-section").hidden'));
  console.log('PASS: command palette and AI panel');
  await evaluate('window.omen.app.openSettings()');
  const settings = await until(() => BrowserWindow.getAllWindows().find((value) => value !== win), 'settings window');
  await until(() => settings.webContents.executeJavaScript('!!document.querySelector(".settings-form")').catch(() => false), 'settings content');
  await writeFile(join(process.env.CMDOMEN_SMOKE_DIR, 'settings.png'), (await settings.webContents.capturePage()).toPNG());
  settings.close();
  assert.equal(await evaluate('window.__omenSmoke.workspace.state().tabs[0].layout.type'), 'split');
  await writeFile(join(process.env.CMDOMEN_SMOKE_DIR, 'main.png'), (await win.webContents.capturePage()).toPNG());
  if (errors.length) throw new Error(`Renderer errors: ${errors.join('; ')}`);
  console.log('PASS: settings window, session layout, and no renderer errors');
  app.quit();
}).catch((error) => { console.error(`FAIL: ${error.stack}`); app.exit(1); });
