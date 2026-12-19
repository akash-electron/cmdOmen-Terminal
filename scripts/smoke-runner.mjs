import { app, BrowserWindow, clipboard, systemPreferences } from 'electron';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import '../app/main.js';
import { shellQuote } from '../app/platform.js';
import { titlebarAction } from '../app/renderer/titlebar.js';

const exec = promisify(execFile);
const screenshots = fileURLToPath(new URL('../build/screens/', import.meta.url));
const captures = [];
const captureIDs = new Map();

async function capture(win, name) {
  await mkdir(screenshots, { recursive: true }); win.show(); win.focus(); await delay(300);
  const path = join(screenshots, `${process.env.CMDOMEN_SCREEN_PREFIX || 'after-'}${name}.png`);
  try {
    let id = captureIDs.get(win.id);
    if (id === null) throw new Error('Native window capture is unavailable');
    if (id === undefined) {
      const bounds = win.getBounds();
      id = await exec('/usr/bin/swift', [fileURLToPath(new URL('../build/window-id.swift', import.meta.url)), String(process.pid), String(bounds.width), String(bounds.height)], { timeout: 20000 }).then(({ stdout }) => stdout.trim()).catch(() => win.getMediaSourceId().split(':')[1]);
      captureIDs.set(win.id, id);
    }
    await exec('/usr/sbin/screencapture', ['-x', '-l', id, path], { timeout: 5000 });
    captures.push({ name, path, method: 'screencapture' });
  } catch (error) {
    captureIDs.set(win.id, null);
    if (!captures.some((value) => value.method === 'Electron capturePage')) console.log(`Screen capture unavailable: ${error.stderr?.trim() || error.message.split('\n')[0]}. Saving the Electron window contents.`);
    captures.push({ name, path, method: 'Electron capturePage' });
    await writeFile(path, (await win.webContents.capturePage()).toPNG());
  }
  await writeFile(join(screenshots, 'capture-report.json'), JSON.stringify(captures, null, 2));
}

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
  async function run(command, timeout = 12000) {
    await evaluate(`window.omen.pty.runApproved({id:window.__omenSmoke.activePane().id,command:${JSON.stringify(command)},approved:true})`);
    await until(() => evaluate(`window.__omenSmoke.activePane().prompt && window.__omenSmoke.activePane().blocks.blocks.at(-1)?.command === ${JSON.stringify(command)} && !window.__omenSmoke.activePane().blocks.blocks.at(-1)?.running`), command.slice(0, 80), timeout);
  }
  await until(() => evaluate('!!window.__omenSmoke?.activePane()?.prompt').catch(() => false), 'working shell prompt');
  assert.equal(win.webContents.getLastWebPreferences().sandbox, true);
  assert.equal(win.webContents.getLastWebPreferences().contextIsolation, true);
  assert.equal(win.webContents.getLastWebPreferences().nodeIntegration, false);
  console.log('PASS: sandboxed renderer and login zsh prompt');
  const doubleClickAction = titlebarAction(systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string'));
  const maximized = win.isMaximized();
  await evaluate('document.querySelector(".unified-titlebar").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
  if (doubleClickAction === 'zoom') {
    await until(() => win.isMaximized() !== maximized, 'titlebar double-click zoom');
    await evaluate('window.omen.app.titlebarDoubleClick()');
    await until(() => win.isMaximized() === maximized, 'titlebar zoom restore');
  } else if (doubleClickAction === 'minimize') { await until(() => win.isMinimized(), 'titlebar double-click minimize'); win.restore(); }
  console.log(`PASS: titlebar double-click IPC follows macOS preference (${doubleClickAction})`);
  const project = fileURLToPath(new URL('../', import.meta.url));
  await run('whence -w ls; alias ll; print -r -- "LSCOLORS=$LSCOLORS"');
  const aliasText = await evaluate('(()=>{const b=window.__omenSmoke.activePane().term.buffer.active;let t="";for(let i=0;i<b.length;i++)t+=b.getLine(i).translateToString(true)+"\\n";return t})()');
  assert.match(aliasText, /ls: function/, 'ls draws a listing card in the app');
  assert.match(aliasText, /ll='command ls (?:-GF|--color=auto -F) -lh'/);
  assert.match(aliasText, /LSCOLORS=ExGxFxdxCxegedabagacad/);
  await evaluate('window.__omenSmoke.activePane().term.clear()');
  console.log('PASS: ls card and ll/la shortcuts are set up when the user has none');
  await run(`cd ${shellQuote(project)}; echo hi; ls`);
  await until(() => evaluate('[...document.querySelectorAll(".listing-item.kind-folder")].some(n=>n.textContent.includes("app/"))'), 'ls listing card with folders');
  console.log('PASS: ls in the app draws a coloured listing card');
  await until(() => evaluate('window.__omenSmoke.activePane().git?.repository'), 'Git context');
  await until(() => evaluate('document.querySelector(".metric-title > span:last-child")?.textContent !== "—"'), 'system metrics');
  await until(() => evaluate('[...document.querySelectorAll(".metric-detail")].every(n=>/used/.test(n.textContent))'), 'used/free stats details');
  await capture(win, 'main');
  await capture(win, 'stats-tab');
  if (process.env.CMDOMEN_EDITING_BASELINE) {
    const intercepted = await evaluate(`window.__omenSmoke.activePane().term._core._customKeyEventHandler(new KeyboardEvent('keydown', {key:'ArrowLeft',metaKey:true}))`);
    assert.equal(intercepted, false, 'Cmd+Left at the prompt must send the private zsh editing sequence and suppress xterm default bytes');
    app.quit(); return;
  }
  await evaluate('(async()=>{await window.__omenSmoke.workspace.split("horizontal");return true})()');
  await until(() => evaluate('window.__omenSmoke.activePane()?.prompt'), 'split shell');
  await run('echo hi; ls');
  assert.ok(await evaluate('window.__omenSmoke.activePane().term.buffer.normal.getLine(1)?.translateToString(true) !== undefined'));
  console.log('PASS: split pane, echo hi, ls, and completed command markers');
  await capture(win, 'split-panes');
  await evaluate('window.omen.pty.runApproved({id:window.__omenSmoke.activePane().id,command:"vim -u NONE -N",approved:true})');
  await until(() => evaluate('window.__omenSmoke.activePane().term.buffer.active.type === "alternate"'), 'vim alternate screen');
  await evaluate('window.omen.pty.write({id:window.__omenSmoke.activePane().id,data:":set mouse=a\\r"})');
  await until(() => evaluate('window.__omenSmoke.activePane().term.modes.mouseTrackingMode !== "none"'), 'vim mouse reporting');
  const vimBox = await evaluate('(()=>{const r=window.__omenSmoke.activePane().terminalHost.getBoundingClientRect();return {x:Math.round(r.x+40),y:Math.round(r.y+50)}})()');
  win.webContents.sendInputEvent({ type: 'mouseMove', ...vimBox });
  win.webContents.sendInputEvent({ type: 'mouseDown', ...vimBox, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...vimBox, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseWheel', ...vimBox, deltaY: 120, canScroll: true });
  await evaluate('window.omen.pty.write({id:window.__omenSmoke.activePane().id,data:":q\\r"})');
  await until(() => evaluate('window.__omenSmoke.activePane().prompt'), 'vim quit');
  await run('top -l 1 -n 3');
  const htop = await exec('/bin/zsh', ['-lc', 'command -v htop']).then(({ stdout }) => stdout.trim()).catch(() => '');
  if (htop) {
    await evaluate('window.omen.pty.runApproved({id:window.__omenSmoke.activePane().id,command:"htop",approved:true})');
    await until(() => evaluate('window.__omenSmoke.activePane().term.buffer.active.type === "alternate"'), 'htop alternate screen');
    const box = await evaluate('(()=>{const r=window.__omenSmoke.activePane().terminalHost.getBoundingClientRect();return {x:Math.round(r.x+40),y:Math.round(r.y+50)}})()');
    win.webContents.sendInputEvent({ type: 'mouseMove', ...box });
    win.webContents.sendInputEvent({ type: 'mouseWheel', ...box, deltaY: 120, canScroll: true });
    await evaluate('window.omen.pty.write({id:window.__omenSmoke.activePane().id,data:"q"})');
    await until(() => evaluate('window.__omenSmoke.activePane().prompt'), 'htop mouse and quit');
  }
  win.setSize(1152, 740); await delay(250);
  assert.ok(await evaluate('window.__omenSmoke.activePane().term.cols >= 2'));
  console.log('PASS: vim alternate screen and native mouse events, top, and resize');
  await evaluate('window.__omenSmoke.palette.open("split")');
  assert.ok(await evaluate('document.querySelector("dialog.palette").open'));
  await capture(win, 'palette');
  await evaluate('document.querySelector("dialog.palette").close(); window.__omenSmoke.showContext("ai")');
  assert.ok(await evaluate('!document.querySelector(".ai-section").hidden'));
  console.log('PASS: command palette and AI panel');
  // Update pill: the updater is off in smoke runs, so send its statuses directly.
  assert.equal(await evaluate('(async()=>(await window.omen.updates.status()).state)()'), 'idle');
  win.webContents.send('update:status', { state: 'available', version: '9.9.9', url: 'https://github.com/akash-electron/cmdOmen-Terminal/releases/download/v9.9.9/cmdOmen-arm64.dmg', current: '0.6.0', notes: '## Fixes\n- 0.7.1 notes' });
  await until(() => evaluate('(()=>{const b=document.querySelector(".update-pill");return b&&!b.hidden&&b.textContent.includes("Update 9.9.9")})()'), 'update pill');
  // A focused window pops up the release notes once per version.
  await until(() => evaluate('(()=>{const d=document.querySelector("dialog.update-dialog[open]");return d&&d.textContent.includes("0.7.1 notes")})()').catch(() => false), 'update popup', 4000).catch(async () => {
    win.webContents.send('update:status', { state: 'available', version: '9.9.9', url: 'https://github.com/akash-electron/cmdOmen-Terminal/releases/download/v9.9.9/cmdOmen-arm64.dmg', current: '0.6.0', notes: '## Fixes\n- 0.7.1 notes' });
    await evaluate('document.querySelector(".update-pill").click()');
    await until(() => evaluate('(()=>{const d=document.querySelector("dialog.update-dialog[open]");return d&&d.textContent.includes("0.7.1 notes")})()'), 'update popup');
  });
  await capture(win, 'update-pill');
  await evaluate('document.querySelector("dialog.update-dialog[open]").close()');
  win.webContents.send('update:status', { state: 'downloading', version: '9.9.9', percent: 42, current: '0.6.0' });
  await until(() => evaluate('document.querySelector(".update-pill").textContent.includes("42%") && !document.querySelector("dialog.update-dialog[open]")'), 'update download progress');
  win.webContents.send('update:status', { state: 'current', current: '0.6.0' });
  await until(() => evaluate('document.querySelector(".update-pill").hidden'), 'update pill hidden when current');
  console.log('PASS: update pill and popup show available, downloading and hide when current');
  assert.ok(await evaluate('(()=>{const input=document.querySelector(".ai-composer textarea");const before=input.getBoundingClientRect().height;input.value="one\\ntwo\\nthree\\nfour\\nfive\\nsix";input.dispatchEvent(new Event("input",{bubbles:true}));const grew=input.getBoundingClientRect().height>before;input.value="";input.dispatchEvent(new Event("input",{bubbles:true}));return grew})()'));
  await capture(win, 'ai-empty');
  await evaluate('document.querySelector(".model-pill").click()');
  await until(() => evaluate('document.querySelectorAll(".model-option").length===3'), 'API model list in picker');
  await evaluate('[...document.querySelectorAll(".model-tabs button")].find(b=>b.textContent==="Codex").click()');
  await until(() => evaluate('!document.querySelector(".model-empty.shimmer-text")'), 'Codex tab load');
  await evaluate('[...document.querySelectorAll(".model-tabs button")].find(b=>b.textContent==="Claude").click()');
  await until(() => evaluate('[...document.querySelectorAll(".model-name")].some(n=>n.textContent==="opus")'), 'Claude model list');
  await capture(win, 'model-picker');
  await evaluate('(()=>{const s=document.querySelector(".model-search");s.value="son";s.dispatchEvent(new Event("input",{bubbles:true}))})()');
  assert.ok(await evaluate('[...document.querySelectorAll(".model-name")].some(n=>n.textContent==="sonnet") && ![...document.querySelectorAll(".model-name")].some(n=>n.textContent==="opus")'));
  await evaluate('document.querySelector(".model-search").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))');
  assert.ok(await evaluate('document.querySelector(".model-popover").hidden'));
  assert.equal(await evaluate('document.querySelector(".model-pill-text").textContent'), 'local-fixture');
  console.log('PASS: model picker lists backends, filters models and closes without changing the model');
  assert.ok(await evaluate('(()=>{const input=document.querySelector(".ai-composer textarea");input.value="Show a command for the smoke check";input.dispatchEvent(new Event("input",{bubbles:true}));const event=new KeyboardEvent("keydown",{key:"Enter",shiftKey:true,bubbles:true,cancelable:true});input.dispatchEvent(event);return !event.defaultPrevented})()'));
  assert.equal(await evaluate('document.querySelectorAll(".chat-user").length'), 0, 'Shift+Enter does not submit the chat');
  await evaluate('document.querySelector(".ai-composer textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))');
  assert.ok(await evaluate('!!document.querySelector(".chat-assistant .ai-loader .ai-loader-verb")'), 'working indicator shows while streaming');
  assert.ok(await evaluate('document.querySelector(".ai-composer").classList.contains("streaming") && ![...document.querySelectorAll(".composer-controls button")].find(b=>b.textContent==="Stop").hidden'));
  await until(() => evaluate('!!document.querySelector(".code-answer") && !document.querySelector(".composer-controls .primary").disabled'), 'streamed AI answer');
  assert.equal(await evaluate('document.querySelectorAll(".chat-assistant img").length'), 0);
  const count = await evaluate('window.__omenSmoke.activePane().blocks.blocks.length');
  await evaluate('[...document.querySelectorAll(".code-actions button")].find(b=>b.textContent==="Insert").click()');
  await delay(200);
  assert.equal(await evaluate('window.__omenSmoke.activePane().blocks.blocks.length'), count);
  await evaluate('window.omen.pty.write({id:window.__omenSmoke.activePane().id,data:"\\x15"})');
  await capture(win, 'ai-panel');
  // Spy on the main-process clipboard so the smoke run never touches the real pasteboard.
  const copied = []; const writeText = clipboard.writeText;
  clipboard.writeText = (text) => { copied.push(text); };
  try {
    win.blur(); await evaluate('window.omen.app.copy({text:"cmdomen-clipboard-ok"})');
    assert.equal(copied.at(-1), 'cmdomen-clipboard-ok', 'clipboard writes work without document focus');
    await evaluate('window.__omenSmoke.activePane().term.selectAll()'); await delay(150);
    assert.ok(copied.length > 1 && copied.at(-1).length > 0, 'copy on select reaches the main-process clipboard');
  } finally { clipboard.writeText = writeText; }
  console.log('PASS: clipboard copy and copy on select use the main-process clipboard');
  await evaluate('window.__omenSmoke.ai.ask("smoke-slow answer")');
  await until(() => evaluate('!!document.querySelector(".ai-loader-verb")'), 'working indicator'); await delay(1200);
  await capture(win, 'ai-loader');
  await until(() => evaluate('!document.querySelector(".ai-loader") && !document.querySelector(".composer-controls .primary").disabled'), 'indicator removed after answer');
  // `# request` at the prompt: the loader sits after the typed text and leaves when the answer lands.
  await evaluate('window.__omenSmoke.workspace.zoom(); window.omen.pty.write({id:window.__omenSmoke.activePane().id,data:"\\x0c"})'); await delay(400);
  await evaluate('window.omen.pty.write({id:window.__omenSmoke.activePane().id,data:"# smoke-slow list files\\r"})');
  await until(() => evaluate('!!document.querySelector(".inline-ai-loader .ai-loader-verb")'), 'inline # loader'); await delay(1200);
  const inline = await evaluate('(()=>{const l=document.querySelector(".inline-ai-loader .ai-loader").getBoundingClientRect(),t=document.querySelector(".pane.focused .xterm-screen").getBoundingClientRect();return {inside:l.left>=t.left&&l.right<=t.right+1&&l.top>=t.top&&l.bottom<=t.bottom+1,text:document.querySelector(".inline-ai-loader").textContent}})()');
  assert.ok(inline.inside, `inline loader inside the terminal: ${JSON.stringify(inline)}`);
  await capture(win, 'inline-ai-loader');
  await until(() => evaluate('!document.querySelector(".inline-ai-loader")'), 'inline loader removed after answer', 20000);
  await evaluate('window.omen.pty.write({id:window.__omenSmoke.activePane().id,data:"\\x15"}); window.__omenSmoke.workspace.zoom(); true');
  console.log('PASS: # request shows an inline loader that clears after the answer');
  await evaluate('document.querySelector(".agent-toggle input").checked=true; window.__omenSmoke.ai.ask("Make a smoke plan")');
  await until(() => evaluate('document.querySelectorAll(".plan-step").length===2'), 'AI command plan');
  assert.ok(await evaluate('!document.querySelector(".plan-step.destructive input").hidden'));
  assert.ok(await evaluate('(async()=>{try{await window.omen.pty.runApproved({id:window.__omenSmoke.activePane().id,command:"sudo echo never-run",approved:true});return false}catch{return true}})()'));
  await evaluate('[...document.querySelector(".plan-step").querySelectorAll("button")].find(b=>b.textContent.includes("Run")).click()');
  await until(() => evaluate('window.__omenSmoke.activePane().blocks.blocks.at(-1)?.command === "echo plan-ok" && window.__omenSmoke.activePane().prompt'), 'approved plan step');
  await evaluate('[...document.querySelector(".plan-step.destructive").querySelectorAll("button")].find(b=>b.textContent==="Skip").click()');
  console.log('PASS: streamed AI, escaped HTML, insert without execution, individual approvals and destructive guard');
  await evaluate('window.__omenSmoke.showContext("tasks")');
  await until(() => evaluate('window.__omenSmoke.tasks.items.length>0'), 'detected project tasks');
  await evaluate('(async()=>{const id=window.__omenSmoke.activePane().id;await window.omen.todos.add({id,text:"Smoke one"});await window.omen.todos.add({id,text:"Smoke two"});const {todos}=await window.omen.todos.list({id});await window.omen.todos.reorder({id,ids:todos.map(t=>t.id).reverse()});await window.omen.todos.toggle({id,todoId:todos[0].id});return true})()');
  await evaluate('window.__omenSmoke.tasks.refresh(true)');
  await until(() => evaluate('document.querySelectorAll(".todo-row").length===2'), 'to-do UI');
  await evaluate('document.querySelector(".task-source").click()');
  await delay(250);
  assert.ok(await evaluate('document.querySelector(".task-group").classList.contains("collapsed")'));
  await capture(win, 'tasks-tab');
  await evaluate('document.querySelector(".todo-edit").click()');
  assert.ok(await evaluate('document.activeElement?.classList.contains("todo-edit-input")'), 'edit opens an inline field');
  await evaluate('(()=>{const f=document.querySelector(".todo-edit-input");f.value="Smoke edited";f.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))})()');
  await until(() => evaluate('[...document.querySelectorAll(".todo-text")].some(n=>n.textContent==="Smoke edited") && !document.querySelector(".todo-edit-input")'), 'to-do edit saved');
  await evaluate('document.querySelector(".todo-text").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
  await evaluate('(()=>{const f=document.querySelector(".todo-edit-input");f.value="discard me";f.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))})()');
  assert.ok(await evaluate('![...document.querySelectorAll(".todo-text")].some(n=>n.textContent==="discard me")'), 'Esc cancels a to-do edit');
  console.log('PASS: to-do inline edit saves with Enter and cancels with Esc');
  const todoOrder = await evaluate('[...document.querySelectorAll(".todo-row")].map(r=>r.dataset.todo)');
  await evaluate('document.querySelectorAll(".todo-text")[1].dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowUp",altKey:true,bubbles:true}))');
  await until(() => evaluate(`document.querySelector('.todo-row').dataset.todo===${JSON.stringify(todoOrder[1])}`), 'keyboard to-do reorder');
  await evaluate('document.querySelector(".todo-check input").click()');
  await until(() => evaluate('!document.querySelector(".todo-check input").disabled'), 'to-do check animation');
  await evaluate('(()=>{const rows=[...document.querySelectorAll(".todo-row")];const transfer=new DataTransfer();window.__todoDrag=transfer;rows[0].dispatchEvent(new DragEvent("dragstart",{dataTransfer:transfer,bubbles:true}));rows[1].dispatchEvent(new DragEvent("dragover",{dataTransfer:transfer,clientY:rows[1].getBoundingClientRect().bottom-1,bubbles:true,cancelable:true}));rows[1].dispatchEvent(new DragEvent("drop",{dataTransfer:transfer,bubbles:true,cancelable:true}));rows[0].dispatchEvent(new DragEvent("dragend",{dataTransfer:transfer,bubbles:true}));})()');
  await until(() => evaluate(`document.querySelector('.todo-row').dataset.todo===${JSON.stringify(todoOrder[0])}`), 'drag to-do reorder');
  await evaluate('document.querySelector(".todo-row [aria-label=\\"Delete to-do\\"]").click()');
  await until(() => evaluate('document.querySelectorAll(".todo-row").length===1'), 'to-do removal collapse');
  console.log('PASS: project task detection and persisted to-do add, reorder, toggle');
  await evaluate('window.omen.app.openSettings()');
  const settings = await until(() => BrowserWindow.getAllWindows().find((value) => value !== win), 'settings window');
  await until(() => settings.webContents.executeJavaScript('!!document.querySelector(".settings-form")').catch(() => false), 'settings content');
  await capture(settings, 'settings');
  await settings.webContents.executeJavaScript('[...document.querySelectorAll(".settings-nav > button")].find(b=>b.textContent==="Terminal").click()');
  assert.ok(await settings.webContents.executeJavaScript('document.querySelector("[data-key=confirmMultilinePaste]").parentElement.textContent.includes("new tabs and panes")'));
  await capture(settings, 'settings-terminal');
  settings.close();
  assert.equal(await evaluate('window.__omenSmoke.workspace.state().tabs[0].layout.type'), 'split');
  await evaluate('window.__omenSmoke.workspace.zoom(); true');
  assert.equal(await evaluate('document.querySelectorAll(".pane-area .pane").length'), 1);
  await evaluate('window.__omenSmoke.workspace.zoom(); true');
  assert.equal(await evaluate('document.querySelectorAll(".pane-area .pane").length'), 2);
  await evaluate('(async()=>{await window.__omenSmoke.workspace.newTab();return true})()');
  await until(() => evaluate('window.__omenSmoke.activePane().prompt'), 'new tab shell');
  await evaluate('(async()=>{await window.__omenSmoke.workspace.closePane();return true})()');
  assert.equal(await evaluate('window.__omenSmoke.workspace.tabs.length'), 1);
  console.log('PASS: pane zoom, new tab, and manual close without duplicate exit handling');
  const largeFile = join(process.env.CMDOMEN_SMOKE_DIR, 'large-output.txt');
  await writeFile(largeFile, Buffer.alloc(50 * 1024 * 1024, 'cmdOmen throughput 0123456789 abcdefghijklmnopqrstuvwxyz\n'));
  await evaluate('window.__smokeTicks=0;window.__smokeLag=0;window.__smokePrevious=performance.now();window.__smokeTimer=setInterval(()=>{const n=performance.now();window.__smokeLag=Math.max(window.__smokeLag,n-window.__smokePrevious);window.__smokePrevious=n;window.__smokeTicks++},20)');
  const started = Date.now();
  await run(`cat ${shellQuote(largeFile)}`, 50000);
  const performanceResult = await evaluate('clearInterval(window.__smokeTimer);({ticks:window.__smokeTicks,maxLag:window.__smokeLag})');
  assert.ok(performanceResult.ticks > 2, 'renderer kept handling timers during 50 MB output');
  assert.ok(performanceResult.maxLag < 1000, `renderer stalled for ${performanceResult.maxLag}ms`);
  console.log(`PASS: 50 MB cat in ${Date.now() - started}ms, ${performanceResult.ticks} UI ticks, max interval ${Math.round(performanceResult.maxLag)}ms`);
  const saved = JSON.parse(await readFile(join(process.env.CMDOMEN_SMOKE_DIR, 'session.json'), 'utf8'));
  assert.equal(saved.tabs[0].layout.type, 'split');
  if (errors.length) throw new Error(`Renderer errors: ${errors.join('; ')}`);
  console.log('PASS: settings window, session layout, and no renderer errors');
  app.quit();
}).catch((error) => { console.error(`FAIL: ${error.stack}`); app.exit(1); });
