import pty from '@lydell/node-pty';
import { randomUUID } from 'node:crypto';
import { createFlowControl } from './flow.js';
import { createOscScanner } from './protocol.js';
import { shellCommand, shellEnvironment } from './platform.js';

export function createPtyManager(options) {
  const panes = new Map();
  return {
    panes,
    create({ owner, cwd, cols = 100, rows = 30, send, pasteReview = true }) {
      if ([...panes.values()].filter((pane) => pane.owner === owner).length >= 48) throw new Error('Maximum of 48 panes per window');
      const id = randomUUID();
      const pane = { id, owner, cwd, prompt: false, running: false, command: '', output: '', branch: '', visible: true, ready: false, gitAt: -Infinity, gitPending: false };
      panes.set(id, pane);
      // Subscribe/start is separate so the renderer can mount xterm before any data.
      // The renderer passes its fitted size so zsh never draws its first prompt
      // (and its PROMPT_SP '%' marker) at a stale width.
      pane.start = (size = {}) => {
        if (pane.child) return;
        if (size.cols) cols = size.cols;
        if (size.rows) rows = size.rows;
        const [command, args] = shellCommand({ platform: options.platform, shellDir: options.shellDir, pwsh: options.pwsh });
        const child = pty.spawn(command, args, {
          name: 'xterm-256color', cols, rows, cwd,
          env: shellEnvironment(process.env, { ...options, pasteReview }), encoding: 'utf8',
          // The bundled OpenConsole passes cmdOmen's OSC 6977 events through unchanged.
          ...(options.platform === 'win32' ? { useConpty: true, useConptyDll: true } : {}),
        });
        pane.child = child;
        pane.flow = createFlowControl(() => child.pause(), () => child.resume());
        const scan = createOscScanner((event) => {
          if (event.type === 'cmd') { pane.command = event.value; pane.output = ''; pane.running = true; pane.prompt = false; }
          if (event.type === 'path') { pane.cwd = event.value; options.context?.(pane); }
          if (event.type === 'branch') pane.branch = event.value;
          if (event.type === 'paste') pane.pasteStaged = event.value;
          if (event.type === 'exit') { pane.running = false; options.finished?.(pane, event); }
          if (event.type === 'prompt') {
            pane.prompt = event.value;
            if (event.value) {
              pane.running = false;
              options.context?.(pane);
              if (!pane.ready) { pane.ready = true; options.ready?.(pane); }
            }
          }
        });
        child.onData((data) => {
          if (pane.closed) return;
          scan(data);
          if (pane.running) pane.output = (pane.output + data).slice(-8000);
          const sequence = pane.flow.issue(Buffer.byteLength(data));
          send('pty:data', { id, data, sequence });
        });
        child.onExit(({ exitCode, signal }) => {
          if (!pane.closed) send('pty:exit', { id, exitCode, signal });
          panes.delete(id);
        });
      };
      return { id, cwd };
    },
    close(id) {
      const pane = panes.get(id);
      if (!pane) return;
      pane.closed = true;
      panes.delete(id);
      try { pane.child?.kill(); } catch { /* The shell may already have exited. */ }
    },
    closeOwner(owner) { for (const pane of panes.values()) if (pane.owner === owner) this.close(pane.id); },
  };
}
