import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { loadConfig, saveConfig } from './config.js';
import { stream, suggestCommand, explainError, getApiKey, setApiKey, testConnection, AI_BACKENDS, CLI_BACKENDS, cliCommand, detectBackend } from './ai.js';
import { detectTasks, findProjectRoot, listTodos, addTodo, editTodo, toggleTodo, removeTodo } from './tasks.js';

export const terminalText = (text) => String(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
const usageError = (usage) => { const error = new Error(`Usage: cmdOmen ${usage}`); error.exitCode = 2; throw error; };

async function setup() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run cmdOmen ai setup in an interactive terminal');
  let hidden = false;
  const display = new Writable({ write(chunk, encoding, callback) {
    if (!hidden) process.stdout.write(chunk, encoding);
    callback();
  } });
  const reader = createInterface({ input: process.stdin, output: display, terminal: true });
  const ask = async (label, current) => (await reader.question(`${label}${current ? ` [${current}]` : ''}: `)).trim() || current;
  try {
    const { ai } = loadConfig();
    const backend = await ask(`Backend (${AI_BACKENDS.join(' | ')})`, ai.backend);
    if (!AI_BACKENDS.includes(backend)) throw new Error(`Choose one of: ${AI_BACKENDS.join(', ')}`);
    if (backend === 'auto') {
      saveConfig({ ai: { backend, cliCommand: '', cliModel: '' } });
    } else if (Object.hasOwn(CLI_BACKENDS, backend)) {
      const command = await ask('CLI command', cliCommand({ ...ai, backend }) || undefined);
      const cliModel = await ask(`Model (blank uses ${CLI_BACKENDS[backend].model || 'your CLI configuration'})`, backend === ai.backend ? ai.cliModel : '');
      saveConfig({ ai: { backend, cliCommand: command || '', cliModel: cliModel || '' } });
    } else {
      const baseURL = await ask('OpenAI-compatible base URL', ai.baseURL || 'https://api.openai.com/v1');
      const model = await ask('Model', ai.model);
      const api = await ask('API (chat | responses)', ai.api);
      if (!model || !['chat', 'responses'].includes(api)) throw new Error('Enter a model and choose chat or responses');
      const url = new URL(baseURL);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Enter an HTTP(S) base URL without credentials');
      if (process.platform === 'darwin') {
        process.stdout.write('API key (hidden; blank keeps existing key): ');
        hidden = true;
        let key;
        try { key = await reader.question(''); }
        finally { hidden = false; process.stdout.write('\n'); }
        if (key) await setApiKey(key);
      } else {
        console.log('Set CMDOMEN_AI_KEY in your environment before connecting.');
      }
      saveConfig({ ai: { backend, baseURL, model, api } });
    }
    const result = await testConnection();
    console.log(result.message);
    return result.ok ? 0 : 1;
  } finally { reader.close(); }
}

async function answer(args) {
  if (args.length === 1 && args[0] === 'setup') return setup();
  if (args.length === 1 && args[0] === 'status') {
    const { ai } = loadConfig();
    const detected = ai.backend === 'auto' ? await detectBackend() : null;
    console.log(`Backend: ${terminalText(ai.backend)}${ai.backend === 'auto' ? ` (${detected ? `using ${detected}` : 'no AI CLI found'})` : ''}`);
    const active = detected || ai.backend;
    const cli = Object.hasOwn(CLI_BACKENDS, active);
    console.log(`Model: ${terminalText(cli ? ai.cliModel || CLI_BACKENDS[active].model || '(from CLI configuration)' : active === 'auto' ? '(none)' : ai.model || '(not set)')}`);
    console.log(`Key present: ${(await getApiKey()) ? 'yes' : 'no'}${cli ? ' (not required for CLI backend)' : ''}`);
    return 0;
  }
  let command = false;
  let explain = false;
  let literal = false;
  const words = [];
  for (const arg of args) {
    if (!literal && arg === '--') literal = true;
    else if (!literal && arg === '--command') command = true;
    else if (!literal && arg === '--explain') explain = true;
    else if (!literal && arg.startsWith('--')) usageError('ai [--command] [--] "question" | ai --explain');
    else words.push(arg);
  }
  if ((command && explain) || (explain && words.length) || (!explain && !words.join(' ').trim())) usageError('ai [--command] "question" | ai --explain');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  try {
    // The zsh helper must return control within one minute, even if the user's
    // normal backend timeout is longer.
    const signal = command ? AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]) : controller.signal;
    if (command) {
      const result = await suggestCommand({ request: words.join(' '), cwd: process.cwd(), shell: process.platform === 'win32' ? 'powershell' : 'zsh', os: process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux' }, signal);
      console.log(result.command);
      return 0;
    }
    let chunks;
    if (explain) {
      let input = '';
      for await (const chunk of process.stdin) {
        input += chunk;
        if (Buffer.byteLength(input) > 1024 * 1024) throw new Error('Error context must be at most 1 MiB');
      }
      let context;
      try { context = JSON.parse(input); } catch { throw new Error('Pass JSON {"command":"...","exitCode":1,"output":"..."} on stdin'); }
      if (!context || typeof context.command !== 'string' || !Number.isInteger(context.exitCode) || typeof context.output !== 'string') {
        throw new Error('Error context needs command, integer exitCode and output');
      }
      chunks = explainError({ ...context, cwd: context.cwd || process.cwd() }, signal);
    } else chunks = stream({ messages: [{ role: 'user', content: words.join(' ') }], signal });
    let last = '';
    for await (const chunk of chunks) { last = terminalText(chunk); process.stdout.write(last); }
    if (!last.endsWith('\n')) process.stdout.write('\n');
    return 0;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}

export async function runCommand(name, args) {
  if (name === 'ai') return answer(args);
  if (name === 'tasks') {
    if (args.length > 1 || (args.length && args[0] !== '--json')) usageError('tasks [--json]');
    const tasks = await detectTasks(process.cwd());
    if (args[0] === '--json') console.log(JSON.stringify(tasks, null, 2));
    else if (!tasks.length) console.log('No project tasks found.');
    else for (const task of tasks) console.log(`${terminalText(task.id)}  ${terminalText(task.command)}`);
    return 0;
  }
  if (name === 'run') {
    if (args.length !== 1) usageError('run <task-name>');
    const tasks = await detectTasks(process.cwd());
    const task = tasks.find((item) => item.id === args[0]) ?? tasks.find((item) => item.name === args[0]);
    if (!task) throw new Error(`Task ${JSON.stringify(terminalText(args[0]))} not found; run cmdOmen tasks`);
    return new Promise((resolve, reject) => {
      const command = process.platform === 'darwin' ? '/bin/zsh' : process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || '/bin/sh';
      const args = process.platform === 'win32' ? ['-NoProfile', '-Command', task.command] : ['-c', task.command];
      const child = spawn(command, args, { cwd: task.cwd, stdio: 'inherit', ...(process.platform === 'win32' ? { windowsHide: true } : {}) });
      child.once('error', () => reject(new Error('Could not start the task shell')));
      child.once('exit', (code, signal) => resolve(code ?? 128 + (constants.signals[signal] ?? 0)));
    });
  }
  if (name === 'todo') {
    const root = findProjectRoot(process.cwd());
    if (args[0] === 'add') {
      if (args.length < 2) usageError('todo add <text>');
      addTodo(root, args.slice(1).join(' '));
    } else if (args[0] === 'edit') {
      if (args.length < 3 || !/^[1-9]\d*$/.test(args[1])) usageError('todo edit <n> <text>');
      const todo = listTodos(root)[Number(args[1]) - 1];
      if (!todo) throw new Error('To-do number not found; run cmdOmen todo');
      editTodo(root, todo.id, args.slice(2).join(' '));
    } else if (['done', 'rm'].includes(args[0])) {
      if (args.length !== 2 || !/^[1-9]\d*$/.test(args[1])) usageError('todo done <n> | todo rm <n>');
      const todo = listTodos(root)[Number(args[1]) - 1];
      if (!todo) throw new Error('To-do number not found; run cmdOmen todo');
      (args[0] === 'done' ? toggleTodo : removeTodo)(root, todo.id);
    } else if (args.length) usageError('todo [add <text> | edit <n> <text> | done <n> | rm <n>]');
    const todos = listTodos(root);
    if (!todos.length) console.log('No to-dos yet. Use cmdOmen todo add "text".');
    else todos.forEach((todo, i) => console.log(`${i + 1}. [${todo.done ? 'x' : ' '}] ${terminalText(todo.text)}`));
    return 0;
  }
  throw new Error('Unknown subcommand');
}
