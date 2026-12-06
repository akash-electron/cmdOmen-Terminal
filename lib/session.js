import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createSampler } from './metrics.js';

export async function runSession({ cwd = process.cwd(), privateMode, showStats, plain }) {
  if (process.env.CMDOMEN_SESSION === '1') {
    throw new Error('already in a CmdOmen session. Use exit to return to your shell.');
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.TERM === 'dumb') {
    throw new Error('open CmdOmen in an interactive terminal, or run cmdOmen stats.');
  }
  if (!['darwin', 'linux'].includes(process.platform)) {
    throw new Error('interactive sessions need zsh on macOS or Linux.');
  }

  const config = {
    file: process.platform === 'darwin' ? '/bin/zsh' : 'zsh',
    args: privateMode ? ['-d', '-i'] : ['-i'],
    cwd,
    env: {
      ...process.env,
      // Do not reuse the host Apple Terminal window's per-window session files.
      ...(process.env.TERM_PROGRAM === 'Apple_Terminal' && { SHELL_SESSIONS_DISABLE: '1' }),
      CMDOMEN_SESSION: '1',
      CMDOMEN_NODE: process.execPath,
      CMDOMEN_CLI: fileURLToPath(new URL('../bin/cmdomen.js', import.meta.url)),
      CMDOMEN_BOOT_PRIVATE: privateMode ? '1' : '0',
      CMDOMEN_BOOT_STATS: plain && showStats ? '1' : '0',
      CMDOMEN_BOOT_TUI: plain ? '0' : '1',
      CMDOMEN_BOOT_ZDOTDIR: process.env.ZDOTDIR ?? '',
      CMDOMEN_BOOT_HAS_ZDOTDIR: Object.hasOwn(process.env, 'ZDOTDIR') ? '1' : '0',
      ZDOTDIR: fileURLToPath(new URL('../shell/', import.meta.url)),
    },
  };
  if (!plain) {
    const { runTui } = await import('./tui.js');
    return runTui(config, { privateMode, showStats });
  }
  return runPlainSession(config);
}

async function runPlainSession({ file, args, cwd, env }) {
  const child = spawn(file, args, {
    cwd, env,
    stdio: ['inherit', 'inherit', 'inherit', 'pipe', 'pipe'],
  });

  const [, , , output, control] = child.stdio;
  let lastSent;
  const sampler = createSampler((line) => {
    if (line === lastSent || output.destroyed || output.writableNeedDrain) return;
    lastSent = line;
    output.write(`${line}\n`);
  });
  const reader = createInterface({ input: control, terminal: false });
  reader.on('line', (line) => {
    if (line === 'on') sampler.start();
    if (line === 'off') sampler.stop();
  });
  reader.on('error', () => sampler.stop());
  output.on('error', () => sampler.stop());

  // zsh owns the terminal and its foreground jobs. Do not consume their Ctrl+C.
  const onInterrupt = () => {};
  const onTerminate = () => child.kill('SIGTERM');
  const onHangup = () => {
    child.kill('SIGHUP');
    // The terminal is gone. Do not wait for more input or writes to its handles.
    process.exit(128 + constants.signals.SIGHUP);
  };
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  process.on('SIGHUP', onHangup);

  try {
    return await new Promise((resolve, reject) => {
      child.once('error', (error) => reject(new Error(
        error.code === 'ENOENT' ? 'zsh was not found. Install zsh 5.9 or later.' : error.message,
      )));
      child.once('exit', (code, signal) => resolve(code ?? (128 + (constants.signals[signal] ?? 0))));
    });
  } finally {
    sampler.stop();
    reader.close();
    control.destroy();
    output.destroy();
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
    process.off('SIGHUP', onHangup);
  }
}
