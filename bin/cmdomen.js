#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runSession } from '../lib/session.js';
import { formatBytes, formatStatus, snapshot } from '../lib/metrics.js';

const help = `CmdOmen — command suggestions and live stats in a zsh workspace.

Usage:
  cmdOmen [directory] [--private] [--no-stats] [--plain]
  cmdOmen stats [--json]
  cmdOmen ai [--command] "question"
  cmdOmen ai --explain              # JSON error context from stdin
  cmdOmen ai setup | status
  cmdOmen tasks [--json]
  cmdOmen run <task-name>
  cmdOmen todo [add <text> | done <n> | rm <n>]
  cmdOmen --help | --version

In the workspace:
  Mouse drag      Select text and copy it on release
  Ctrl+]          Open or close the command palette
  Ctrl+] then n   Open a tab in the current directory
  Ctrl+] then 1–9 Jump to a tab; [ and ] switch to the previous or next tab
  Ctrl+] then w   Confirm closing the current tab when multiple tabs are open
  Ctrl+] then c   Send Ctrl+] to the program (telnet, serial consoles)
  Ctrl+] then a   Ask AI; Esc closes the answer
  Ctrl+] then e   Explain the last failed command; i inserts a suggested fix
  Ctrl+] then t/o Project tasks / to-dos
  # request       Ask AI for a command; review it before pressing Enter again
  Wheel/trackpad  Scroll output inside the terminal pane
  Shift+PgUp/Dn   Scroll back or forward through terminal output
  Right arrow     Accept a suggestion without running it
  Alt+/           Cycle through matching suggestions
  Ctrl+G          Dismiss a suggestion or discard a staged paste
  Ctrl+R          Search zsh history
  Ctrl+W          Delete the previous word (Alt+Backspace if forwarded)
  Ctrl+U          Delete to the start of the line (Cmd+Backspace if forwarded)
  Ctrl+L          Clear the pane and scrollback (Cmd+K if forwarded by the terminal)
  Enter           Review a staged multiline paste; Enter again runs it
  exit            Close the current tab; leaving the last tab restores your shell

Run cmdOmen . in any folder, or pass a path to open that folder.
Try typing cd followed by a space, git, gh, or ls.
Set NO_COLOR=1 to use your terminal's default colors instead of the workspace theme.
--plain runs the enhanced zsh prompt without the full-screen workspace.
--private skips your zsh startup files and keeps this session's history in memory.
`;

async function main(args) {
  if (args.length === 1 && ['--help', '-h', 'help'].includes(args[0])) {
    process.stdout.write(help);
    return;
  }
  if (args.length === 1 && ['--version', '-v'].includes(args[0])) {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(version);
    return;
  }
  const isStats = args[0] === 'stats';
  if (['ai', 'tasks', 'run', 'todo'].includes(args[0])) {
    const { runCommand } = await import('../lib/commands.js');
    process.exitCode = await runCommand(args[0], args.slice(1));
    return;
  }
  if (isStats && (args.length === 1 || (args.length === 2 && args[1] === '--json'))) {
    const stats = await snapshot();
    if (args[1] === '--json') {
      console.log(JSON.stringify(stats, null, 2));
    } else {
      console.log(formatStatus(stats));
      console.log(`Disk /: ${stats.disk ? `${formatBytes(stats.disk.totalBytes)} total` : 'unavailable'}`);
      console.log(`Uptime: ${Math.floor(stats.uptimeSeconds / 3600)}h ${Math.floor(stats.uptimeSeconds / 60) % 60}m`);
    }
    return;
  }
  const flags = new Set();
  let literal = false;
  let directory;
  for (const arg of args) {
    if (!literal && arg === '--') literal = true;
    else if (!literal && ['--private', '--no-stats', '--plain'].includes(arg)) flags.add(arg);
    else if (directory === undefined && (literal || !arg.startsWith('-'))) directory = arg;
    else { invalidArguments(); return; }
  }
  if (isStats) { invalidArguments(); return; }
  const cwd = resolve(directory ?? '.');
  if (directory !== undefined && !(await stat(cwd).catch(() => null))?.isDirectory()) {
    throw new Error(`cannot open ${JSON.stringify(directory)}: not an accessible directory.`);
  }
  process.exitCode = await runSession({
    cwd,
    privateMode: flags.has('--private'),
    showStats: !flags.has('--no-stats'),
    plain: flags.has('--plain'),
  });
}

function reportError(message, code) {
  const color = process.stderr.isTTY && !Object.hasOwn(process.env, 'NO_COLOR');
  console.error(color ? `\x1b[31mCmdOmen: ${message}\x1b[0m` : `CmdOmen: ${message}`);
  process.exitCode = code;
}

function invalidArguments() {
  reportError('unknown arguments. Run cmdOmen --help for usage.', 2);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  reportError(error.message.replace(/[\x00-\x1f\x7f-\x9f]/g, ' '), error.exitCode ?? 1);
}
