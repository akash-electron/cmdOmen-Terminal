import { statSync } from 'node:fs';
import { constants, userInfo } from 'node:os';
import { copyText } from './clipboard.js';
import { createSampler } from './metrics.js';
import { createTheme, enterScreen, leaveScreen, paint } from './display.js';
import { createInput, menuKey, pasteEnd, pasteStart } from './input.js';
import { paneCell, selectedText, selectionBetween } from './selection.js';
import { encodeMouse, wheelKeys } from './mouse.js';
import { stream, explainError } from './ai.js';
import { detectTasks, findProjectRoot, listTodos, addTodo, toggleTodo, removeTodo, shellQuote as quotePath } from './tasks.js';
import { firstFix, wrapPanelText } from './panels.js';
import { openTerminalTab } from './terminal-tab.js';
import { commandPalette, layout, paletteChoices, tabShelf, workspaceLines } from './workbench.js';

const { stdin: input, stdout: output } = process;
const menuKeys = /\x1b(?:\[[0-?]*[ -/]*[@-~]|O[@-~])?|[\s\S]/g;
const partialMenuKey = /\x1b(?:\[[0-?]*[ -/]*|O)?$/;
const menuShortcuts = { s: 'stats', q: 'confirm-exit', n: 'new-tab', c: 'send-control', a: 'ask-ai', e: 'explain-error',
  t: 'tasks', o: 'todos', '[': 'previous-tab', ']': 'next-tab', w: 'confirm-tab' };
const wheelLines = 3;

function localProfile() {
  try {
    return userInfo().username.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 24) || 'local';
  } catch {
    return 'local';
  }
}

export async function runTui(config, { privateMode, showStats }) {
  const { env, cwd } = config;
  let size = layout(output.columns, output.rows);
  // Apple Terminal can inherit COLORTERM from a parent that supports more colors.
  const trueColor = /-direct$/.test(env.TERM ?? '') ||
    (env.TERM_PROGRAM !== 'Apple_Terminal' && /^(truecolor|24bit)$/i.test(env.COLORTERM ?? ''));
  const theme = createTheme(Object.hasOwn(env, 'NO_COLOR') ? false : trueColor ? 'rgb' : '256');
  const profile = localProfile();
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const handlers = new Map();
  const wasRaw = input.isRaw;
  let opened = false;
  let closed = false;
  let finish;
  const result = new Promise((resolve) => { finish = resolve; });
  let frame;
  let resizeTimer;
  let previous = [];
  let modes = {};
  let needsClear = true;
  let menu;
  let menuTail = '';
  let menuTimer;
  let stats;
  let lastStatsLine;
  const tabs = [];
  const startupTimers = new Map();
  const statusTimers = new Map();
  let activeTab;
  let pasteTab;
  let firstTab;
  let renderedTabs;
  let renderedMenu;
  let pressedControl;
  let drag;
  let selection;
  let notice;
  let noticeTimer;
  let clipboard = Promise.resolve();
  let copyCount = 0;

  function schedule(urgent = false) {
    if (closed || output.writableNeedDrain || (frame && !urgent)) return;
    clearTimeout(frame);
    frame = setTimeout(draw, urgent ? 0 : 12);
  }

  function draw() {
    frame = undefined;
    if (closed || output.destroyed || output.writableNeedDrain) return;
    const { screen, branch, directory, atPrompt, hint, pastePending, pasteLines, hiddenCursor } = activeTab;
    const buffer = screen.buffer.active;
    const offset = buffer.baseY - buffer.viewportY;
    renderedTabs = tabShelf(size, tabs, activeTab, firstTab);
    const closeNumber = menu?.tab ? tabs.indexOf(menu.tab) + 1 : undefined;
    renderedMenu = commandPalette(size, menu, showStats, theme, tabs.length, closeNumber);
    const lines = workspaceLines({ size, screen, offset, menu, showStats, stats, branch, directory, privateMode,
      profile, theme, atPrompt, hint, pastePending, pasteLines, selection, notice, activeTab, tabControls: renderedTabs,
      tabCount: tabs.length, activeNumber: tabs.indexOf(activeTab) + 1, menuPanel: renderedMenu });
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
    if (showStats && size.footer >= 2) sampler.start();
    else sampler.stop();
  }

  function activateTab(tab) {
    if (tab !== activeTab) {
      clearSelection();
      pressedControl = undefined;
      clearTimeout(noticeTimer);
      notice = undefined;
      copyCount++;
      activeTab = tab;
      activeTab.resize(size);
    }
    const oldStart = renderedTabs?.start;
    const wasVisible = renderedTabs?.visible.some((item) => item.tab === tab);
    firstTab = wasVisible && tabs.indexOf(tab) >= oldStart ? oldStart : undefined;
    schedule(true);
  }

  function removeTab(tab, code) {
    const index = tabs.indexOf(tab);
    if (closed || index === -1) return;
    tabs.splice(index, 1);
    clearTimeout(startupTimers.get(tab));
    startupTimers.delete(tab);
    clearTimeout(statusTimers.get(tab));
    statusTimers.delete(tab);
    if (tab === pasteTab) pasteTab = undefined;
    tab.dispose();
    if (!tabs.length) { close(code); return; }
    if (tab === activeTab || menu?.tab === tab) {
      menu?.controller?.abort();
      menu = undefined;
      resetMenuInput();
    }
    if (tab === activeTab) {
      activateTab(tabs[Math.min(index, tabs.length - 1)]);
    } else {
      firstTab = undefined;
      if (menu && !menu.confirm && !menu.kind) {
        const action = paletteChoices(showStats, false, tabs.length + 1, menu.hasError)[menu.index][2];
        menu.index = Math.max(0, paletteChoices(showStats, false, tabs.length, menu.hasError).findIndex((choice) => choice[2] === action));
      }
      schedule();
    }
  }

  function addTab(directory) {
    const tab = openTerminalTab({ ...config, cwd: directory }, size, {
      onOutput(tab, event) {
        checkIntegration(tab);
        if (closed || tab !== activeTab) return;
        if (event === 'pending') { clearSelection(); return; }
        if (event === 'clear') needsClear = true;
        schedule();
      },
      onContext(tab) {
        // Background output stays in its own buffer; only visible tab state can change this frame.
        if (tab === activeTab || (size.rail && renderedTabs?.visible.some((item) => item.tab === tab))) schedule();
      },
      onExit: removeTab,
      onClipboard(tab, ok) {
        if (tab === activeTab) showNotice(ok ? { text: 'Copied to clipboard' } : { text: 'Clipboard unavailable', error: true });
      },
      onCommand(tab) {
        clearTimeout(statusTimers.get(tab));
        if (tab.commandStatus) statusTimers.set(tab, setTimeout(() => {
          tab.commandStatus = undefined;
          statusTimers.delete(tab);
          schedule();
        }, 5000));
        schedule();
      },
    });
    tabs.push(tab);
    startupTimers.set(tab, setTimeout(() => checkIntegration(tab), 4000));
    activateTab(tab);
  }

  function checkIntegration(tab) {
    if (closed || tab.promptSeen || tab.integrationWarned || !tab.hasOutput || Date.now() - tab.spawnedAt < 4000) return;
    tab.integrationWarned = true;
    tab.ready = true;
    showNotice({ text: 'zsh integration not loaded — your .zshrc may reset precmd_functions. Suggestions and tab status are off.', error: true }, 10000);
  }

  function newTab() {
    let directory = activeTab.cwd;
    // A folder may have been moved or removed while the current shell remained open.
    try {
      if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) directory = cwd;
    } catch { directory = cwd; }
    try { addTab(directory); }
    catch { showNotice({ text: 'Could not open tab', error: true }); }
  }

  function cycleTab(direction) {
    const index = tabs.indexOf(activeTab);
    activateTab(tabs[(index + direction + tabs.length) % tabs.length]);
  }

  function onResize() {
    if (closed) return;
    const next = layout(output.columns, output.rows);
    if (next.cols === size.cols && next.height === size.height) return;
    size = next;
    renderedTabs = undefined;
    renderedMenu = undefined;
    firstTab = undefined;
    pressedControl = undefined;
    clearSelection();
    if (!size.header) {
      menu?.controller?.abort();
      menu = undefined;
      resetMenuInput();
    }
    activeTab.resize(size);
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!closed) for (const tab of tabs) if (tab !== activeTab) tab.resize(size);
    }, 250);
    needsClear = true;
    syncStats();
    schedule();
  }

  function confirmTab(tab, action) {
    menu = { index: 0, confirm: 'tab', tab, action };
  }

  function choose(action) {
    const tab = menu?.tab;
    menu?.controller?.abort();
    menu = undefined;
    pressedControl = undefined;
    switch (action) {
      case 'exit': close(0); break;
      case 'close-tab': removeTab(tab, 0); break;
      case 'stats': showStats = !showStats; syncStats(); break;
      case 'send-control': activeTab.write(menuKey); break;
      case 'ask-ai': menu = { kind: 'ai-input', input: '', tab: activeTab }; break;
      case 'explain-error': openAiAnswer(); break;
      case 'tasks': openTasks(); break;
      case 'todos': openTodos(); break;
      case 'new-tab': newTab(); break;
      case 'previous-tab': cycleTab(-1); break;
      case 'next-tab': cycleTab(1); break;
      case 'confirm-exit': menu = { index: 0, confirm: 'workspace', action }; break;
      case 'confirm-tab': confirmTab(activeTab, action); break;
    }
    schedule();
  }

  function resetMenuInput() {
    clearTimeout(menuTimer);
    menuTail = '';
  }

  function back() {
    menu.controller?.abort();
    const hasError = Boolean(activeTab.lastBlock?.exitCode);
    const index = menu.confirm ? paletteChoices(showStats, false, tabs.length, hasError).findIndex((choice) => choice[2] === menu.action) : -1;
    menu = index >= 0 ? { index, hasError } : undefined;
    schedule();
  }

  function insertCommand(command, tab = activeTab) {
    if (tab !== activeTab || !tab.atPrompt || tab.pastePending) {
      if (menu) menu.error = 'Return to an idle prompt before inserting a command';
      else showNotice({ text: 'Return to an idle prompt before inserting a command', error: true });
      schedule();
      return;
    }
    if (!command || /[\x00-\x1f\x7f-\x9f]/.test(command)) return;
    menu?.controller?.abort();
    menu = undefined;
    clearSelection();
    tab.screen.scrollToBottom();
    tab.write(`\x15${pasteStart}${command}${pasteEnd}`);
    schedule();
  }

  function openAiAnswer(question) {
    const tab = activeTab;
    const block = tab.lastBlock;
    if (!question && !block?.exitCode) return;
    const panel = { kind: 'ai-answer', title: question ? 'Ask AI' : 'Explain last error', tab,
      answer: '', offset: 0, busy: true, controller: new AbortController() };
    menu = panel;
    const chunks = question ? stream({ messages: [{ role: 'user', content: question }], signal: panel.controller.signal })
      : explainError({ command: block.command, output: block.output, exitCode: block.exitCode, cwd: block.cwd }, panel.controller.signal);
    void (async () => {
      try {
        for await (const chunk of chunks) {
          if (closed || menu !== panel) break;
          panel.answer += chunk;
          if (panel.answer.length > 200000) {
            panel.answer = panel.answer.slice(0, 200000) + '\n[Answer truncated]';
            panel.controller.abort();
            break;
          }
          panel.fix = firstFix(panel.answer);
          schedule();
        }
      } catch (error) {
        if (menu === panel) panel.answer += `\n${error.message}`;
      } finally {
        panel.busy = false;
        if (menu === panel) schedule();
      }
    })();
  }

  function openTasks() {
    const panel = { kind: 'tasks', index: 0, tab: activeTab, loading: true, items: [] };
    menu = panel;
    void detectTasks(activeTab.cwd).then((items) => { panel.items = items; })
      .catch((error) => { panel.error = error.message; }).finally(() => {
        panel.loading = false;
        if (menu === panel) schedule();
      });
  }

  function openTodos() {
    try {
      const root = findProjectRoot(activeTab.cwd);
      menu = { kind: 'todos', index: 0, tab: activeTab, root, items: listTodos(root) };
    } catch (error) { showNotice({ text: error.message, error: true }); }
  }

  function panelKey(key) {
    if (key === '\x1b' || key === '\x03') { back(); return; }
    const panel = menu;
    const editing = panel.kind === 'ai-input' || panel.kind === 'todo-input';
    if (editing) {
      if (key === '\r' || key === '\n') {
        const value = panel.input.trim();
        if (!value) return;
        if (panel.kind === 'ai-input') openAiAnswer(value);
        else {
          try { addTodo(panel.root, value); openTodos(); }
          catch (error) { panel.error = error.message; }
        }
      } else if (key === '\x7f' || key === '\x08') panel.input = [...panel.input].slice(0, -1).join('');
      else if (key === '\x15') panel.input = '';
      else if (!/[\x00-\x1f\x7f-\x9f]/.test(key) && panel.input.length < 4096) panel.input += key;
      return;
    }
    const direction = ['\x1b[A', '\x1bOA', '\x1b[5~'].includes(key) ? -1 : ['\x1b[B', '\x1bOB', '\x1b[6~'].includes(key) ? 1 : 0;
    if (panel.kind === 'ai-answer') {
      if (key === 'i' && panel.fix) insertCommand(panel.fix, panel.tab);
      else if (direction) scrollPanel(direction * (key.endsWith('~') ? Math.max(1, size.terminalRows - 2) : 1));
    } else {
      if (direction && panel.items.length) panel.index = (panel.index + direction + panel.items.length) % panel.items.length;
      if (panel.kind === 'tasks' && (key === '\r' || key === '\n')) {
        const task = panel.items[panel.index];
        if (task) {
          // Detection may walk upward. Insert the task in its project directory.
          const command = task.cwd === panel.tab.cwd ? task.command : `cd ${quotePath(task.cwd)} && ${task.command}`;
          insertCommand(command, panel.tab);
        }
      } else if (panel.kind === 'todos') {
        try {
          if (key === 'n') menu = { kind: 'todo-input', input: '', tab: panel.tab, root: panel.root };
          else if (panel.items[panel.index] && (key === ' ' || key === 'x')) {
            (key === ' ' ? toggleTodo : removeTodo)(panel.root, panel.items[panel.index].id);
            panel.items = listTodos(panel.root);
            panel.index = Math.max(0, Math.min(panel.index, panel.items.length - 1));
          }
        } catch (error) { panel.error = error.message; }
      }
    }
  }

  function scrollPanel(lines) {
    if (menu?.kind !== 'ai-answer') return;
    const total = wrapPanelText(menu.answer, size.terminalCols).length;
    menu.offset = Math.max(0, Math.min((menu.offset || 0) + lines, Math.max(0, total - Math.max(1, size.terminalRows - 2))));
    schedule();
  }

  function sendMenu(keys) {
    const data = menuTail + keys;
    resetMenuInput();
    const tail = partialMenuKey.exec(data);
    const complete = tail ? data.slice(0, tail.index) : data;
    for (const match of complete.matchAll(menuKeys)) {
      const [key] = match;
      if (menu.kind) {
        panelKey(key);
        if (!menu) break;
        continue;
      }
      const before = activeTab;
      const confirming = menu.confirm;
      const choices = paletteChoices(showStats, menu.confirm, tabs.length, menu.hasError);
      if (key === '\x1b' || key === '\x03') back();
      else if (key === '\r' || key === '\n') choose(choices[menu.index][2]);
      else if (key === '\x1b[A' || key === '\x1bOA' || key === '\x1b[B' || key === '\x1bOB') {
        menu.index = (menu.index + choices.length + (key.endsWith('A') ? -1 : 1)) % choices.length;
      } else if (!menu.confirm) {
        const shortcut = menuShortcuts[key];
        if (choices.some((choice) => choice[2] === shortcut)) choose(shortcut);
        else if (/^[1-9]$/.test(key) && tabs[Number(key) - 1]) {
          menu = undefined;
          activateTab(tabs[Number(key) - 1]);
        }
      }
      if (!menu) {
        // Bytes arriving just after a tab shortcut belong to the newly active shell.
        if (!confirming && activeTab !== before) send(data.slice(match.index + key.length), false);
        break;
      }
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
    if (pasting && keys === pasteStart) pasteTab = menu ? undefined : activeTab;
    if (menu) {
      if (!pasting) sendMenu(keys);
      else if (keys === pasteStart) resetMenuInput();
      else if (keys !== pasteEnd && ['ai-input', 'todo-input'].includes(menu.kind)) {
        menu.input = (menu.input + keys.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')).slice(0, 4096);
        schedule();
      }
      return;
    }
    const tab = pasting ? pasteTab : activeTab;
    if (pasting && keys === pasteEnd) pasteTab = undefined;
    if (!tab) return;
    clearSelection();
    const { screen } = tab;
    const buffer = screen.buffer.active;
    if (buffer.viewportY !== buffer.baseY) {
      screen.scrollToBottom();
      schedule();
    }
    tab.write(keys);
  }

  function scroll(lines) {
    if (menu || closed) return;
    const { screen } = activeTab;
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

  function showNotice(next, duration = 2400) {
    notice = next;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice = undefined; schedule(); }, duration);
    schedule();
  }

  function copySelection(text) {
    if (!text) return;
    const attempt = ++copyCount;
    // Keep clipboard writes in selection order; no command runs in the embedded shell.
    clipboard = clipboard.then(() => copyText(text, env).catch(() => false)).then((ok) => {
      if (closed || attempt !== copyCount) return;
      showNotice(ok ? { text: 'Copied to clipboard' } : { text: 'Clipboard unavailable', error: true });
    });
  }

  function controlAt(col, row) {
    const contains = ({ x, y, width, height }) => row >= y && row < y + height && col >= x && col < x + width;
    if (menu) {
      if (renderedMenu?.menu !== menu) return undefined;
      const option = renderedMenu.targets.find(contains);
      return option && { action: option.action, menu };
    }
    if (!renderedTabs) return undefined;
    if (contains(renderedTabs.add)) return { action: 'new-tab' };
    const item = renderedTabs.visible.find(contains);
    return item && { action: contains(item.close) ? 'request-close' : 'switch-tab', tab: item.tab };
  }

  const keyboard = createInput({
    text: send,
    normalizePaste: () => activeTab.atPrompt && !menu && activeTab.screen.buffer.active.type === 'normal',
    toggleMenu() {
      if (closed) return;
      if (!size.header) { send(menuKey); return; }
      clearSelection();
      pressedControl = undefined;
      resetMenuInput();
      menu?.controller?.abort();
      menu = menu ? undefined : { index: 0, hasError: Boolean(activeTab.lastBlock?.exitCode) };
      schedule();
    },
    page(direction) {
      if (menu?.kind === 'ai-answer') scrollPanel(direction * Math.max(1, size.terminalRows - 2));
      else scroll(direction * Math.max(1, size.terminalRows - 1));
    },
    mouseEvent(event) {
      if (menu || closed || event.shift) return false;
      const { screen, mouseEncoding } = activeTab;
      const cell = paneCell(size, 0, event.col, event.row);
      if (!cell) return false;
      if (screen.modes.mouseTrackingMode !== 'none') {
        clearSelection();
        const report = encodeMouse(event, { mode: screen.modes.mouseTrackingMode, encoding: mouseEncoding,
          col: cell.col + 1, row: cell.row + 1 });
        if (report) activeTab.write(mouseEncoding === 'sgr' ? report : Buffer.from(report, 'latin1'));
        return true;
      }
      if (screen.buffer.active.type === 'alternate' && !event.release && (event.button & ~28) >= 64 && (event.button & ~28) <= 65) {
        activeTab.write(wheelKeys((event.button & 1) ? 1 : -1, screen.modes.applicationCursorKeysMode));
        return true;
      }
      return false;
    },
    wheel(direction, col, row) {
      if (menu?.kind === 'ai-answer' && paneCell(size, 0, col, row)) { scrollPanel(direction * wheelLines); return; }
      if (menu || closed) return;
      if (paneCell(size, activeTab.screen.buffer.active.viewportY, col, row)) scroll(direction * wheelLines);
      else if (renderedTabs?.maxStart && col >= 1 && col <= size.rail) {
        firstTab = Math.max(0, Math.min((firstTab ?? renderedTabs.start) + direction, renderedTabs.maxStart));
        schedule();
      }
    },
    mouse(action, col, row) {
      if (closed) return;
      const buffer = activeTab.screen.buffer.active;
      if (action === 'start') {
        clearSelection();
        pressedControl = controlAt(col, row);
        if (!pressedControl && !menu) drag = paneCell(size, buffer.viewportY, col, row);
      } else if (pressedControl) {
        const target = pressedControl;
        pressedControl = undefined;
        if (action !== 'end') return;
        const released = controlAt(col, row);
        if (released?.action !== target.action || released.tab !== target.tab || released.menu !== target.menu) return;
        if (target.menu) {
          resetMenuInput();
          choose(target.action);
        } else if (target.action === 'new-tab') newTab();
        else if (tabs.includes(target.tab)) {
          if (target.action === 'switch-tab') activateTab(target.tab);
          else {
            confirmTab(target.tab);
            schedule(true);
          }
        }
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

  const onHangup = () => {
    for (const tab of tabs) tab.dispose();
    // A disappeared terminal cannot acknowledge screen restoration or pending writes.
    process.exit(128 + constants.signals.SIGHUP);
  };
  const onError = () => close(1);
  try {
    try { addTab(cwd); }
    catch (error) { throw new Error(`could not start zsh in the workspace (${error.message}). Try cmdOmen --plain.`); }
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
    clearTimeout(resizeTimer);
    for (const timer of startupTimers.values()) clearTimeout(timer);
    for (const timer of statusTimers.values()) clearTimeout(timer);
    menu?.controller?.abort();
    clearTimeout(noticeTimer);
    resetMenuInput();
    keyboard.dispose();
    for (const tab of tabs) tab.dispose();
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
