import ptyEngine from '@lydell/node-pty';
import xterm from '@xterm/headless';
import { readDirectory, readHint, readPaste } from './workbench.js';
import { copyText, parseOsc52 } from './clipboard.js';
import { readCommandEvent, commandOutput, commandStatus } from './blocks.js';

const { Terminal } = xterm;

export function openTerminalTab({ file, args, cwd, env }, size, { onOutput, onContext, onExit, onClipboard = () => {}, onCommand = () => {} }) {
  const cols = size.terminalCols;
  const rows = size.terminalRows;
  const screen = new Terminal({ allowProposedApi: true, cols, rows, scrollback: 3000 });
  let pty;
  try {
    pty = ptyEngine.spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env });
  } catch (error) {
    screen.dispose();
    throw error;
  }

  let disposed = false;
  let ended = false;
  let queued = 0;
  let paused = false;
  let clipboard = Promise.resolve();
  const tab = {
    screen, cwd, directory: readDirectory(`cwd=${cwd.slice(-120)}`),
    branch: '', atPrompt: false, ready: false, hint: undefined, pastePending: false, pasteLines: 0, hiddenCursor: false,
    mouseEncoding: 'legacy',
    spawnedAt: Date.now(), hasOutput: false, promptSeen: false,
    blocks: [], currentBlock: undefined, lastBlock: undefined,
    write(keys) { if (!ended && !disposed) pty.write(keys); },
    resize({ terminalCols, terminalRows }) {
      if (screen.cols === terminalCols && screen.rows === terminalRows) return;
      screen.resize(terminalCols, terminalRows);
      if (!ended) {
        try { pty.resize(terminalCols, terminalRows); } catch { /* Shell closed during resize. */ }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (!ended) {
        try { pty.kill('SIGHUP'); } catch { /* Shell already stopped. */ }
      }
      for (const subscription of subscriptions) subscription.dispose();
      for (const block of tab.blocks) block.marker?.dispose();
      tab.currentBlock?.marker?.dispose();
      screen.dispose();
    },
  };

  const subscriptions = [
    screen.parser.registerOscHandler(52, (data) => {
      const text = parseOsc52(data);
      if (text !== null) {
        clipboard = clipboard.then(() => copyText(text, env)).catch(() => false).then((ok) => {
          if (!disposed) onClipboard(tab, ok);
        });
      }
      // Clipboard queries are consumed too: never expose host clipboard contents.
      return true;
    }),
    screen.parser.registerOscHandler(6977, (data) => {
      const event = data === 'ai=done' ? { type: 'ai-done' } : readCommandEvent(data);
      const paste = readPaste(data);
      if (event?.type === 'cmd') {
        tab.currentBlock?.marker?.dispose();
        tab.currentBlock = { command: event.text, cwd: tab.cwd, marker: screen.registerMarker(0) };
        tab.aiPending = false;
      } else if (event?.type === 'exit' && tab.currentBlock) {
        const block = tab.currentBlock;
        const buffer = screen.buffer.normal;
        block.output = commandOutput(buffer, block.marker?.isDisposed ? undefined : block.marker?.line, buffer.baseY + buffer.cursorY);
        Object.assign(block, { exitCode: event.exitCode, durationMs: event.durationMs });
        tab.currentBlock = undefined;
        tab.lastBlock = block;
        tab.blocks.push(block);
        if (tab.blocks.length > 100) tab.blocks.shift().marker?.dispose();
        tab.commandStatus = event.durationMs >= 2000 ? { text: commandStatus(event.exitCode, event.durationMs),
          error: event.exitCode !== 0, expiresAt: Date.now() + 5000 } : undefined;
        onCommand(tab, block);
      } else if (event?.type === 'ai') {
        tab.aiPending = true;
      } else if (event?.type === 'ai-done') {
        tab.aiPending = false;
      } else if (/^branch=[a-zA-Z0-9._/-]{0,24}$/.test(data)) {
        tab.branch = data.slice(7);
      } else if (data === 'prompt=on' || data === 'prompt=off') {
        const atPrompt = data === 'prompt=on';
        if (atPrompt) tab.promptSeen = true;
        const changed = !tab.ready || tab.atPrompt !== atPrompt;
        tab.ready = true;
        tab.atPrompt = atPrompt;
        if (!atPrompt) { tab.hint = undefined; tab.pastePending = false; tab.pasteLines = 0; }
        if (changed) onContext(tab);
      } else if (paste) {
        tab.pastePending = paste.pending && tab.atPrompt;
        tab.pasteLines = tab.pastePending ? paste.lines : 0;
      } else if (data === 'clear=output') {
        onOutput(tab, 'clear');
      } else if (data.startsWith('hint=')) {
        tab.hint = readHint(data);
      } else if (data.startsWith('cwd=')) {
        tab.directory = readDirectory(data);
        onContext(tab);
      } else if (data.startsWith('path=')) {
        const path = data.slice(5);
        tab.cwd = /^\/[^\x00-\x1f\x7f-\x9f]*$/u.test(path) && path.length <= 4096 ? path : cwd;
      }
      return true;
    }),
    ...['h', 'l'].map((final) => screen.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
      if (params.includes(25)) tab.hiddenCursor = final === 'l';
      if (params.includes(1006)) tab.mouseEncoding = final === 'h' ? 'sgr' : 'legacy';
      return false;
    })),
    screen.onData((response) => tab.write(response)),
    pty.onData((data) => {
      tab.hasOutput = true;
      onOutput(tab, 'pending');
      queued += data.length;
      if (!paused && queued > 256_000) { paused = true; pty.pause(); }
      screen.write(data, () => {
        queued -= data.length;
        if (disposed) return;
        if (paused && queued < 64_000 && !ended) { paused = false; pty.resume(); }
        onOutput(tab, 'parsed');
      });
    }),
    pty.onExit(({ exitCode, signal }) => {
      ended = true;
      onExit(tab, signal ? 128 + signal : exitCode);
    }),
  ];
  return tab;
}
