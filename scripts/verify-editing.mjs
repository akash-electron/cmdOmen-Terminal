import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { shellQuote } from '../app/platform.js';

// Exercise the shipped renderer through Chromium input events and the public
// preload bridge. No smoke-only renderer handles or extra production IPC.
const directory = await mkdtemp('/private/var/folders/r6/59zpr27x6zl9v5g750hc314m0000gn/T/opencode/cmdomen-editing-');
const exec = promisify(execFile);
async function clipboardWrite(text) {
  const copyProcess = spawn('/usr/bin/pbcopy', [], { stdio: ['pipe', 'ignore', 'pipe'] });
  copyProcess.stdin.end(text);
  assert.equal(await new Promise((resolve) => copyProcess.once('exit', resolve)), 0, 'macOS clipboard write');
}
await mkdir(join(directory, 'config'), { recursive: true });
const portServer = createServer();
await new Promise((resolve) => portServer.listen(0, '127.0.0.1', resolve));
const port = portServer.address().port;
await new Promise((resolve) => portServer.close(resolve));
const binary = process.argv[2] ? resolve(process.argv[2]) : '';
const env = { ...process.env, CMDOMEN_SMOKE_DIR: directory, XDG_CONFIG_HOME: join(directory, 'config') };
delete env.ELECTRON_RUN_AS_NODE;
const flags = [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'];
const child = spawn(binary || 'npm', binary ? flags : ['run', 'app', '--', ...flags], { cwd: fileURLToPath(new URL('../', import.meta.url)), env, stdio: ['ignore', 'pipe', 'pipe'] });
let diagnostic = '';
child.stdout.on('data', (data) => { diagnostic = (diagnostic + data).slice(-12000); });
child.stderr.on('data', (data) => { diagnostic = (diagnostic + data).slice(-12000); });
const exited = new Promise((resolve) => child.once('exit', resolve));
let socket, pid, clipboardBefore;
const results = [];
async function until(check, label, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { try { const result = await check(); if (result) return result; } catch { /* Renderer/PTY startup can be incomplete. */ } await delay(40); }
  throw new Error(`Timed out: ${label}`);
}
function pass(message) { results.push(message); console.log(`PASS: ${message}`); }

try {
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((target) => target.type === 'page' && !target.url.includes('settings=')), 'app debugger');
  const ready = await until(() => readFile(join(directory, 'app-ready.log'), 'utf8'), 'real zsh prompt');
  pid = Number(/pid=(\d+)/.exec(ready)?.[1]);
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let serial = 0; const pending = new Map();
  socket.addEventListener('message', ({ data }) => { const result = JSON.parse(data); const promise = pending.get(result.id); if (!promise) return; pending.delete(result.id); if (result.error) promise.reject(new Error(result.error.message)); else promise.resolve(result.result); });
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const paneId = await until(() => evaluate('document.querySelector(".pane.focused")?.dataset.pane'), 'focused terminal');
  await evaluate(String.raw`window.__b2raw='';window.__b2snapshot=null;window.__b2off=window.omen.pty.onData(e=>{if(e.id!==${JSON.stringify(paneId)})return;window.__b2raw=(window.__b2raw+e.data).slice(-1048576);const m=[...window.__b2raw.matchAll(/\x1b\]6998;(\d+)\|(\d+)\|(\d+)\|([A-Za-z0-9+/=]*)\x07/g)].at(-1);if(m)window.__b2snapshot={cursor:Number(m[1]),cols:Number(m[2]),rows:Number(m[3]),encoded:m[4]};});true`);
  const write = (data, id = paneId) => evaluate(`window.omen.pty.write({id:${JSON.stringify(id)},data:${JSON.stringify(data)}})`);
  const raw = () => evaluate('window.__b2raw');
  async function run(command) {
    await evaluate('window.__b2raw=""');
    await write(`\x15\x1b[200~${command}; printf '\\033]6997;done\\007'\x1b[201~\r`);
    await until(async () => (await raw()).includes('\x1b]6997;done\x07'), 'shell setup command');
    await delay(60);
  }
  const keyCodes = { ArrowLeft: 37, ArrowRight: 39, Backspace: 8, Delete: 46, Enter: 13, Escape: 27, v: 86, c: 67 };
  async function key(key, modifiers = 0, commands) {
    const params = { key, code: key === 'v' ? 'KeyV' : key === 'c' ? 'KeyC' : key, windowsVirtualKeyCode: keyCodes[key] || 0, modifiers };
    await call('Input.dispatchKeyEvent', { ...params, type: 'keyDown', ...(commands ? { commands } : {}) });
    await call('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
    await delay(40);
  }
  async function reset(text = '') {
    await write('\x03'); await delay(80);
    await evaluate('document.querySelector(".pane.focused .xterm-helper-textarea").focus()');
    for (const char of text) {
      const params = { key: char, text: char, unmodifiedText: char, windowsVirtualKeyCode: char.toUpperCase().charCodeAt(0), modifiers: 0 };
      await call('Input.dispatchKeyEvent', { ...params, type: 'keyDown' });
      await call('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
    }
    await delay(40);
  }
  async function snapshot() {
    await evaluate('window.__b2raw="";window.__b2snapshot=null');
    await write('\x18\x02');
    const result = await until(() => evaluate('window.__b2snapshot'), 'BUFFER/CURSOR inspection');
    return { ...result, buffer: Buffer.from(result.encoded, 'base64').toString('utf8') };
  }
  await run(`function _cmdomen_b2_inspect { zle -I; print -r -- "$BUFFER"; local encoded=$(print -rn -- "$BUFFER" | /usr/bin/base64 | /usr/bin/tr -d '\\n'); printf '\\033]6998;%d|%d|%d|%s\\007' "$CURSOR" "$COLUMNS" "$LINES" "$encoded"; zle redisplay; }; zle -N _cmdomen_b2_inspect; bindkey '^X^B' _cmdomen_b2_inspect`);
  const line = 'alpha beta gamma';
  await reset(line); assert.equal((await snapshot()).buffer, line); await key('ArrowLeft', 4); assert.equal((await snapshot()).cursor, 0);
  await key('ArrowRight', 4); assert.equal((await snapshot()).cursor, line.length);
  await key('ArrowLeft', 1); assert.equal((await snapshot()).cursor, 11);
  await key('ArrowRight', 1); assert.equal((await snapshot()).cursor, line.length);
  await key('Backspace', 4); assert.equal((await snapshot()).buffer, '');
  await reset(line); await key('ArrowLeft', 4); await key('Delete', 4); assert.equal((await snapshot()).buffer, '');
  await reset(line); await key('Enter', 8); assert.equal((await snapshot()).buffer, line + '\n');
  pass('all seven editing keys reach zsh with the expected BUFFER and CURSOR');

  const screens = fileURLToPath(new URL('../build/screens/', import.meta.url));
  await mkdir(screens, { recursive: true });
  async function capture(name) {
    const image = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(screens, `${binary ? 'packaged-' : 'after-'}${name}.png`), Buffer.from(image.data, 'base64'));
  }
  clipboardBefore = (await exec('/usr/bin/pbpaste', [], { maxBuffer: 16 * 1024 * 1024 })).stdout;
  const pasted = Array.from({ length: 60 }, (_, i) => `# smoke line ${String(i + 1).padStart(2, '0')}`).join('\n');
  await clipboardWrite(pasted);
  async function paste() {
    // CDP bypasses macOS menu accelerators; its paste editing command invokes
    // the same native clipboard action alongside the ordinary Cmd+V event.
    await reset(); await key('v', 4, ['paste']);
    await until(() => evaluate('!document.querySelector(".pane.focused .paste-chip").hidden && document.querySelector(".paste-chip").textContent.includes("60 lines pasted")'), '60-line clipboard paste chip');
  }
  await paste(); await capture('paste-chip');
  await key('Backspace'); assert.equal((await snapshot()).buffer, '');
  await paste(); await write('\x07'); assert.equal((await snapshot()).buffer, '');
  await paste(); await key('Enter'); assert.equal((await snapshot()).buffer, pasted);
  await key('ArrowLeft', 4); assert.equal((await snapshot()).cursor, 0);
  await key('ArrowRight', 4); assert.equal((await snapshot()).cursor, pasted.length);
  await key('ArrowLeft', 1); assert.equal((await snapshot()).cursor, pasted.length - 2);
  await key('ArrowRight', 1); assert.equal((await snapshot()).cursor, pasted.length);
  await key('Backspace', 4); assert.equal((await snapshot()).buffer, '');
  await paste(); await key('Enter'); await key('ArrowLeft', 4); await key('Delete', 4); assert.equal((await snapshot()).buffer, '');
  await paste(); await key('Enter'); await key('Enter', 8); assert.equal((await snapshot()).buffer, pasted + '\n');
  pass('real 60-line clipboard paste: shell count, review, Backspace, Ctrl+G, and every editing key after expansion');

  // Printing BUFFER relocates the zle display without running precmd. Start a
  // fresh prompt after inspection so its OSC marker describes the clicked input.
  const cursor = await snapshot(); await reset('clicktarget');
  await until(() => evaluate('[...document.querySelectorAll(".pane.focused .xterm-accessibility-tree > div")].some(r=>r.textContent.includes("clicktarget"))'), 'accessible input row');
  const click = await evaluate(`(()=>{const screen=document.querySelector('.pane.focused .xterm-screen').getBoundingClientRect();const rows=[...document.querySelectorAll('.pane.focused .xterm-accessibility-tree > div')];const index=rows.findLastIndex(r=>r.textContent.includes('clicktarget'));if(index<0)throw Error('Input row missing from accessibility tree');const col=rows[index].textContent.lastIndexOf('clicktarget')+3;return {x:screen.left+(col+.5)*screen.width/${cursor.cols},y:screen.top+(index+.5)*screen.height/${cursor.rows}}})()`);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...click, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...click, button: 'left', clickCount: 1 });
  await delay(100); const clickedCursor = (await snapshot()).cursor;
  if (clickedCursor !== 3 && process.env.CMDOMEN_CONTINUE_AFTER_CLICK_FAILURE) { console.log(`PENDING: error-prompt click moved to ${clickedCursor}, expected 3`); process.exitCode = 1; }
  else { assert.equal(clickedCursor, 3); pass('native mouse input moves the cursor only within the current prompt'); }

  await reset();
  const python = `import os,sys,termios,tty\nold=termios.tcgetattr(0)\ntty.setraw(0)\nos.write(1,b'\\x1b[?1049h\\x1b]6996;ready\\x07')\ntry:\n while True:\n  data=os.read(0,1024)\n  if data==b'\\x1d': break\n  os.write(1,b'\\x1b]6996;'+data.hex().encode()+b'\\x07')\nfinally:\n termios.tcsetattr(0,termios.TCSADRAIN,old)\n os.write(1,b'\\x1b[?1049l')`;
  await write(`python3 -u -c ${shellQuote(python)}\r`);
  await until(async () => (await raw()).includes('\x1b]6996;ready\x07'), 'alternate-screen raw application');
  for (const [name, modifiers, expected] of [['ArrowLeft', 4, '\x01'], ['ArrowRight', 4, '\x05'], ['ArrowLeft', 1, '\x1bb'], ['ArrowRight', 1, '\x1bf'], ['Backspace', 4, '\x15'], ['Delete', 4, '\x0b'], ['Enter', 8, '\r']]) {
    await evaluate('window.__b2raw=""'); await key(name, modifiers);
    await until(async () => (await raw()).includes('\x1b]6996;'), `fallback ${name}`);
    const bytes = [...(await raw()).matchAll(/\x1b\]6996;([0-9a-f]+)\x07/g)].map((match) => match[1]).join('');
    assert.equal(bytes, Buffer.from(expected).toString('hex'), `${name} fallback must be sent once`);
  }
  await write('\x1d'); await delay(150);
  pass('all seven fallback sequences arrive exactly once in a real alternate-screen raw application');

  await reset();
  await run(`cd ${shellQuote(fileURLToPath(new URL('../', import.meta.url)))}; clear; printf 'cmdOmen editing checks passed\\n'; ls`);
  const bounds = await evaluate(`(()=>{const r=s=>{const b=document.querySelector(s).getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,height:b.height}};return {header:r('.unified-titlebar'),left:r('.tab-sidebar'),center:r('.workspace'),right:r('.context-sidebar'),brand:r('.titlebar-brand'),title:r('.titlebar-center'),segment:r('.titlebar-context'),paneHeader:getComputedStyle(document.querySelector('.pane-header')).display}})()`);
  assert.equal(bounds.header.height, 44); assert.equal(bounds.paneHeader, 'none');
  assert.equal(bounds.brand.right, bounds.left.right); assert.equal(bounds.title.left, bounds.center.left); assert.equal(bounds.segment.left, bounds.right.left);
  await evaluate('document.querySelector(".titlebar-actions [aria-label=\\"Toggle tabs\\"]").click()');
  await until(() => evaluate('document.querySelector(".workspace").getBoundingClientRect().left===0'), 'collapsed tab column');
  assert.equal(await evaluate('document.querySelector(".titlebar-center").getBoundingClientRect().left'), 0);
  await evaluate('document.querySelector(".titlebar-actions [aria-label=\\"Toggle tabs\\"]").click()');
  await delay(260);
  await evaluate('document.querySelector(".sidebar-resizer.left").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}))');
  await delay(260);
  assert.equal(await evaluate('document.querySelector(".titlebar-brand").getBoundingClientRect().right'), await evaluate('document.querySelector(".tab-sidebar").getBoundingClientRect().right'));
  await evaluate('document.querySelector(".sidebar-resizer.left").dispatchEvent(new KeyboardEvent("keydown",{key:"Home",bubbles:true}))');
  await delay(260);
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".terminal-app")).transitionDuration'), '0s');
  await call('Emulation.setEmulatedMedia', { features: [] });
  await evaluate('window.omen.settings.save({appearance:{theme:"paper"}})'); await delay(300); await capture('light-theme');
  await evaluate('window.omen.settings.save({appearance:{theme:"basalt"}})');
  pass('44px titlebar/content alignment through collapse and resize, hidden single-pane header, reduced motion, and light theme');

  await evaluate('window.omen.settings.save({terminal:{confirmMultilinePaste:false}})');
  const noReview = await evaluate(`window.omen.pty.create({cwd:${JSON.stringify(fileURLToPath(new URL('../', import.meta.url)))}})`);
  await evaluate(`window.__b2new='';window.__b2newOff=window.omen.pty.onData(e=>{if(e.id===${JSON.stringify(noReview.id)}){window.__b2new+=e.data;window.omen.pty.ack({id:e.id,sequence:e.sequence})}});window.omen.pty.start({id:${JSON.stringify(noReview.id)}})`);
  await until(() => evaluate('window.__b2new.includes("prompt=on")'), 'new shell with paste review disabled');
  await write(`printf '\\033]6995;%s\\007' "$CMDOMEN_PASTE_REVIEW"\r`, noReview.id);
  await until(() => evaluate('window.__b2new.includes("\x1b]6995;0\x07")'), 'new-shell review environment');
  await evaluate(`window.omen.pty.close({id:${JSON.stringify(noReview.id)}})`);
  await evaluate('window.__b2newOff();window.omen.settings.save({terminal:{confirmMultilinePaste:true}})');
  pass('disabling paste review reaches a newly spawned real zsh through CMDOMEN_PASTE_REVIEW=0');
  await writeFile(join(directory, 'report.json'), JSON.stringify({ packaged: !!binary, results }, null, 2));
  console.log(`Editing verification artifacts: ${directory}`);
  if (clipboardBefore !== undefined) { await clipboardWrite(clipboardBefore); clipboardBefore = undefined; }
  await evaluate('window.__b2off()');
} catch (error) {
  console.error(`FAIL: ${error.stack}`);
  console.error(diagnostic.replace(/DevTools listening on .*/g, 'DevTools listening on localhost'));
  process.exitCode = 1;
} finally {
  // Clipboard text is retained only in memory, never in the report or logs.
  if (clipboardBefore !== undefined) await clipboardWrite(clipboardBefore);
  socket?.close();
  if (pid) process.kill(pid, 'SIGTERM'); else child.kill('SIGTERM');
  const code = await Promise.race([exited, delay(5000).then(() => {
    // A failed raw-application check can leave a command running. Only the
    // isolated test PID may be forced closed if its normal quit is still open.
    if (pid) { try { process.kill(pid, 'SIGKILL'); } catch { /* Already exited. */ } }
    child.kill('SIGTERM'); return 1;
  })]);
  if (code && !process.exitCode) process.exitCode = 1;
}
