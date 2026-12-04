import { constants, userInfo } from 'node:os';
import ptyEngine from '@lydell/node-pty';
import xterm from '@xterm/headless';
import { copyText } from './clipboard.js';
import { createSampler } from './metrics.js';
import { createTheme, enterScreen, leaveScreen, paint } from './display.js';
import { createInput, menuKey, pasteStart } from './input.js';
import { paneCell, selectedText, selectionBetween } from './selection.js';
import { layout, paletteChoices, readDirectory, readHint, workspaceLines } from './workbench.js';

const { Terminal } = xterm;
const { stdin: input, stdout: output } = process;
const menuKeys = /\x1b(?:\[[0-?]*[ -/]*[@-~]|O[@-~])?|[\s\S]/g;
const partialMenuKey = /\x1b(?:\[[0-?]*[ -/]*|O)?$/;
const wheelLines = 3;

function localProfile() {
  try {
    return userInfo().username.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 24) || 'local';
  } catch {
    return 'local';
  }
}

export async function runTui({ file, args, cwd, env }, { privateMode, showStats }) {
  let size = layout(output.columns, output.rows);
  const screen = new Terminal({ allowProposedApi: true, cols: size.terminalCols, rows: size.terminalRows, scrollback: 3000 });
  let pty;
  try {
    pty = ptyEngine.spawn(file, args, {
      name: 'xterm-256color', cols: size.terminalCols, rows: size.terminalRows,
      cwd, env,
    });
  } catch (error) {
    screen.dispose();
    throw new Error(`could not start zsh in the workspace (${error.message}). Try cmdOmen --plain.`);
  }

  // Apple Terminal can inherit COLORTERM from a parent that supports more colors.
  const trueColor = /-direct$/.test(env.TERM ?? '') ||
    (env.TERM_PROGRAM !== 'Apple_Terminal' && /^(truecolor|24bit)$/i.test(env.COLORTERM ?? ''));
  const theme = createTheme(Object.hasOwn(env, 'NO_COLOR') ? false : trueColor ? 'rgb' : '256');
  const profile = localProfile();
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const handlers = new Map();
  const wasRaw = input.isRaw;
  let opened = false;
  let ended = false;
  let closed = false;
  let finish;
  const result = new Promise((resolve) => { finish = resolve; });
  let frame;
  let previous = [];
  let modes = {};
  let needsClear = true;
  let menu;
  let menuTail = '';
  let menuTimer;
  let stats;
  let lastStatsLine;
  let branch = '';
  let directory;
  let atPrompt = false;
  let hint;
  let pastePending = false;
  let drag;
  let selection;
  let notice;
  let noticeTimer;
  let clipboard = Promise.resolve();
  let copyCount = 0;
  let hiddenCursor = false;
  let queued = 0;
  let paused = false;

  function schedule() {
    if (!closed && !frame && !output.writableNeedDrain) frame = setTimeout(draw, 12);
  }

  function draw() {
    frame = undefined;
    if (closed || output.destroyed || output.writableNeedDrain) return;
    const buffer = screen.buffer.active;
    const offset = buffer.baseY - buffer.viewportY;
    const lines = workspaceLines({ size, screen, offset, menu, showStats, stats, branch, directory, privateMode,
      profile, theme, atPrompt, hint, pastePending, selection, notice });
    const nextModes = {
      paste: screen.modes.bracketedPasteMode || Boolean(menu),
      cursor: screen.modes.applicationCursorKeysMode,
      keypad: screen.modes.applicationKeypadMode,
    };
    let changes = '';
    if (nextModes.paste !== modes.paste) changes += `\x1b[?2004${nextModes.paste ? 'h' : 'l'}`;
    if (nextModes.cursor !== modes.cursor) changes += `\x1b[?1${nextModes.cursor ? 'h' : 'l'}`;
    if (nextModes.keypad !== modes.keypad) changes += nextModes.keypad ? '\x1b=' : '\x1b>';
    modes = nextModes;
    const cursor = !menu && !offset && !hiddenCursor && !selection && {
      row: size.terminalY + Math.min(buffer.cursorY, size.terminalRows - 1) + 1,
      col: size.terminalX + Math.min(buffer.cursorX + 1, size.terminalCols),
    };
    output.write(changes + paint(previous, lines, cursor, needsClear));
    previous = lines;
    needsClear = false;
  }

  const sampler = createSampler((line, snapshot) => {
    stats = snapshot;
    if (line !== lastStatsLine) schedule();
    lastStatsLine = line;
  });
  function syncStats() {
    if (showStats && (size.rail || size.footer >= 2)) sampler.start();
    else sampler.stop();
  }

  function onResize() {
    const next = layout(output.columns, output.rows);
    if (next.cols === size.cols && next.height === size.height) return;
    size = next;
    clearSelection();
    if (!size.header) {
      menu = undefined;
      resetMenuInput();
    }
    screen.resize(size.terminalCols, size.terminalRows);
    if (!ended) {
      try { pty.resize(size.terminalCols, size.terminalRows); } catch { /* Shell closed during resize. */ }
    }
    needsClear = true;
    syncStats();
    schedule();
  }

  function choose(index) {
    const confirm = menu.confirm;
    menu = undefined;
    if (confirm) {
      if (index === 1) close(0);
    } else if (index === 1) {
      showStats = !showStats;
      syncStats();
    } else if (index === 2) {
      // Never leave the workbench on the first keypress from the palette.
      menu = { index: 0, confirm: true };
    }
    schedule();
  }

  function resetMenuInput() {
    clearTimeout(menuTimer);
    menuTail = '';
  }

  function back() {
    menu = menu.confirm ? { index: 2 } : undefined;
    schedule();
  }

  function sendMenu(keys) {
    const data = menuTail + keys;
    resetMenuInput();
    const tail = partialMenuKey.exec(data);
    const complete = tail ? data.slice(0, tail.index) : data;
    for (const key of complete.match(menuKeys) ?? []) {
      if (key === '\x1b' || key === '\x03') back();
      else if (!menu.confirm && key === 's') choose(1);
      else if (!menu.confirm && key === 'q') choose(2);
      else if (key === '\r' || key === '\n') choose(menu.index);
      else if (key === '\x1b[A' || key === '\x1bOA' || key === '\x1b[B' || key === '\x1bOB') {
        const count = paletteChoices(showStats, menu.confirm).length;
        menu.index = (menu.index + count + (key.endsWith('A') ? -1 : 1)) % count;
      }
      if (!menu) break;
    }
    if (menu && tail) {
      // An isolated Esc is a shortcut; an Esc at the start of a split arrow is not.
      menuTail = tail[0].slice(0, 32);
      menuTimer = setTimeout(() => {
        if (menu && menuTail === '\x1b') back();
        menuTail = '';
      }, 45);
    }
    schedule();
  }

  function send(keys, pasting) {
    if (!keys || closed) return;
    if (menu) {
      if (!pasting) sendMenu(keys);
      else if (keys === pasteStart) resetMenuInput();
      return;
    }
    clearSelection();
    const buffer = screen.buffer.active;
    if (buffer.viewportY !== buffer.baseY) {
      screen.scrollToBottom();
      schedule();
    }
    if (!ended) pty.write(keys);
  }

  function scroll(lines) {
    if (menu || closed) return;
    const before = screen.buffer.active.viewportY;
    screen.scrollLines(lines);
    if (screen.buffer.active.viewportY !== before) {
      clearSelection();
      schedule();
    }
  }

  function clearSelection() {
    drag = undefined;
    if (!selection) return;
    selection = undefined;
    schedule();
  }

  function copySelection(text) {
    if (!text) return;
    const attempt = ++copyCount;
    // Keep clipboard writes in selection order; no command runs in the embedded shell.
    clipboard = clipboard.then(() => copyText(text, env).catch(() => false)).then((ok) => {
      if (closed || attempt !== copyCount) return;
      notice = ok ? { text: 'Copied to clipboard' } : { text: 'Clipboard unavailable', error: true };
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => { notice = undefined; schedule(); }, 2400);
      schedule();
    });
  }

  const keyboard = createInput({
    text: send,
    normalizePaste: () => atPrompt && !menu && screen.buffer.active.type === 'normal',
    toggleMenu() {
      if (closed) return;
      if (!size.header) { send(menuKey); return; }
      clearSelection();
      resetMenuInput();
      menu = menu ? undefined : { index: 0 };
      schedule();
    },
    page(direction) { scroll(direction * Math.max(1, size.terminalRows - 1)); },
    wheel(direction, col, row) {
      if (paneCell(size, screen.buffer.active.viewportY, col, row)) scroll(direction * wheelLines);
    },
    mouse(action, col, row) {
      if (closed || menu) return;
      const buffer = screen.buffer.active;
      if (action === 'start') {
        clearSelection();
        drag = paneCell(size, buffer.viewportY, col, row);
      } else if (drag) {
        selection = selectionBetween(drag, paneCell(size, buffer.viewportY, col, row, true));
        if (action === 'end') {
          drag = undefined;
          if (selection) copySelection(selectedText(buffer, selection, size.terminalCols));
        }
        schedule();
      }
    },
  });
  const onInput = (bytes) => keyboard.write(bytes);

  function close(code) {
    if (closed) return;
    closed = true;
    finish(code);
  }

  const subscriptions = [
    screen.parser.registerOscHandler(6977, (data) => {
      if (/^branch=[a-zA-Z0-9._/-]{0,24}$/.test(data)) {
        branch = data.slice(7);
        schedule();
      } else if (data === 'prompt=on' || data === 'prompt=off') {
        atPrompt = data === 'prompt=on';
        if (!atPrompt) { hint = undefined; pastePending = false; }
        schedule();
      } else if (data === 'paste=on' || data === 'paste=off') {
        pastePending = data === 'paste=on' && atPrompt;
        schedule();
      } else if (data === 'clear=output') {
        needsClear = true;
        schedule();
      } else if (data.startsWith('hint=')) {
        hint = readHint(data);
        schedule();
      } else if (data.startsWith('cwd=')) {
        directory = readDirectory(data);
        schedule();
      }
      return true;
    }),
    ...['h', 'l'].map((final) => screen.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
      if (params.includes(25)) hiddenCursor = final === 'l';
      return false;
    })),
    screen.onData((response) => { if (!ended && !closed) pty.write(response); }),
    pty.onData((data) => {
      // Do not copy against cell positions invalidated by a child redraw.
      clearSelection();
      queued += data.length;
      if (!paused && queued > 256_000) { paused = true; pty.pause(); }
      screen.write(data, () => {
        queued -= data.length;
        if (paused && queued < 64_000 && !ended && !closed) { paused = false; pty.resume(); }
        schedule();
      });
    }),
    pty.onExit(({ exitCode, signal }) => {
      ended = true;
      close(signal ? 128 + signal : exitCode);
    }),
  ];

  const onHangup = () => {
    try { pty.kill('SIGHUP'); } catch { /* Shell already stopped. */ }
    // A disappeared terminal cannot acknowledge screen restoration or pending writes.
    process.exit(128 + constants.signals.SIGHUP);
  };
  const onError = () => close(1);
  try {
    input.setRawMode(true);
    output.write(enterScreen);
    opened = true;
    input.on('data', onInput);
    input.on('end', onHangup);
    input.on('error', onError);
    output.on('error', onError);
    output.on('resize', onResize);
    output.on('drain', schedule);
    for (const signal of signals) {
      const handler = signal === 'SIGHUP' ? onHangup : () => close(128 + constants.signals[signal]);
      handlers.set(signal, handler);
      process.on(signal, handler);
    }
    input.resume();
    syncStats();
    schedule();
    return await result;
  } finally {
    closed = true;
    sampler.stop();
    clearTimeout(frame);
    clearTimeout(noticeTimer);
    resetMenuInput();
    keyboard.dispose();
    if (!ended) { try { pty.kill('SIGHUP'); } catch { /* Shell already stopped. */ } }
    for (const subscription of subscriptions) subscription.dispose();
    screen.dispose();
    input.off('data', onInput);
    input.off('end', onHangup);
    input.pause();
    if (opened && !output.destroyed) output.write(leaveScreen);
    try { input.setRawMode(wasRaw); } catch { /* Terminal was disconnected. */ }
    input.off('error', onError);
    output.off('error', onError);
    output.off('resize', onResize);
    output.off('drain', schedule);
    for (const [signal, handler] of handlers) process.off(signal, handler);
  }
}
