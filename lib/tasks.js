import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { configDir } from './config.js';
import { atomicJson } from './storage.js';

const exec = promisify(execFile);
const markers = ['.git', 'package.json', 'Makefile', 'justfile', 'Cargo.toml', 'pyproject.toml', 'go.mod',
  'docker-compose.yaml', 'docker-compose.yml', 'compose.yaml', 'compose.yml'];
export const shellQuote = (value) => /^[A-Za-z0-9_./-]+$/.test(value) && !value.startsWith('-')
  ? value : process.platform === 'win32' ? `'${value.replaceAll("'", "''")}'` : `'${value.replace(/'/g, "'\\''")}'`;

export function findProjectRoot(cwd) {
  const start = resolve(cwd);
  for (let directory = start; ; directory = dirname(directory)) {
    if (markers.some((name) => existsSync(join(directory, name)))) return directory;
    if (directory === dirname(directory)) return start;
  }
}

function read(root, name) {
  try { return readFileSync(join(root, name), 'utf8'); }
  catch { return ''; }
}

export function parseMakeTargets(text) {
  return [...new Set([...text.matchAll(/^([A-Za-z0-9][\w.-]*):(?!=)/gm)].map((match) => match[1]))];
}

export function parseJustRecipes(text) {
  return [...new Set([...text.matchAll(/^([A-Za-z_][\w-]*)(?:[ \t]+[^\n:]*)?[ \t]*:(?!=)/gm)]
    .map((match) => match[1]).filter((name) => !name.startsWith('_')))];
}

export async function detectTasks(cwd) {
  const root = findProjectRoot(cwd);
  const tasks = [];
  const add = (source, name, command, description = '') => {
    if (tasks.length < 200) tasks.push({ id: `${source}:${name}`, source, name, command, cwd: root, description });
  };
  let scripts = {};
  try { scripts = JSON.parse(read(root, 'package.json')).scripts ?? {}; } catch { /* Not an npm project. */ }
  const runner = existsSync(join(root, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(root, 'yarn.lock')) ? 'yarn'
    : ['bun.lockb', 'bun.lock'].some((name) => existsSync(join(root, name))) ? 'bun' : 'npm';
  for (const [name, command] of Object.entries(scripts)) {
    if (typeof command === 'string' && !/[\x00-\x1f\x7f-\x9f]/.test(name)) add('npm', name, `${runner} run ${shellQuote(name)}`, command);
  }
  for (const name of parseMakeTargets(read(root, 'Makefile'))) add('make', name, `make ${shellQuote(name)}`);
  if (existsSync(join(root, 'justfile'))) {
    let names;
    try {
      // --summary lists recipes, never runs one. On failure use static parsing.
      const { stdout } = await exec('just', ['--summary', '--justfile', join(root, 'justfile')], { cwd: root, timeout: 1500, maxBuffer: 65536 });
      names = stdout.trim().split(/\s+/).filter((name) => /^[A-Za-z_][\w-]*$/.test(name));
    } catch { names = parseJustRecipes(read(root, 'justfile')); }
    for (const name of names) add('just', name, `just ${shellQuote(name)}`);
  }
  if (existsSync(join(root, 'Cargo.toml'))) for (const name of ['build', 'run', 'test']) add('cargo', name, `cargo ${name}`);
  if (existsSync(join(root, 'go.mod'))) for (const name of ['build', 'test']) add('go', name, `go ${name} ./...`);
  if (existsSync(join(root, 'pyproject.toml'))) {
    add('python', 'test', 'python3 -m pytest', 'Run Python tests');
    add('python', 'build', 'python3 -m build', 'Build the Python package');
  }
  if (['docker-compose.yaml', 'docker-compose.yml', 'compose.yaml', 'compose.yml'].some((name) => existsSync(join(root, name)))) {
    for (const [name, args] of [['up', 'up -d'], ['down', 'down'], ['logs', 'logs -f']]) add('compose', name, `docker compose ${args}`);
  }
  return tasks;
}

const todoFile = join(configDir, 'todos.json');
function todoStore() {
  try {
    const value = JSON.parse(readFileSync(todoFile, 'utf8'));
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('invalid format');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('Could not read todos.json; repair the file before changing to-dos');
  }
}

export function listTodos(root) {
  const todos = todoStore()[resolve(root)] ?? [];
  if (!Array.isArray(todos)) throw new Error('Invalid project to-do list');
  return todos;
}

function updateTodos(root, change) {
  const store = todoStore();
  const key = resolve(root);
  const todos = store[key] ?? [];
  if (!Array.isArray(todos)) throw new Error('Invalid project to-do list');
  const result = change(todos);
  store[key] = todos;
  atomicJson(todoFile, store);
  return result;
}

export function addTodo(root, text) {
  const value = todoText(text);
  return updateTodos(root, (todos) => {
    const todo = { id: randomUUID(), text: value, done: false, createdAt: new Date().toISOString() };
    todos.push(todo);
    return todo;
  });
}

function todoText(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 4096 || /[\x00-\x1f\x7f-\x9f]/.test(text)) throw new Error('Enter a to-do on one line (up to 4096 characters)');
  return text.trim();
}

export function editTodo(root, id, text) {
  const value = todoText(text);
  return updateTodos(root, (todos) => {
    const todo = todos.find((item) => item.id === id);
    if (!todo) throw new Error('To-do not found');
    todo.text = value;
    return todo;
  });
}

export function toggleTodo(root, id) {
  return updateTodos(root, (todos) => {
    const todo = todos.find((item) => item.id === id);
    if (!todo) throw new Error('To-do not found');
    todo.done = !todo.done;
    return todo;
  });
}

export function removeTodo(root, id) {
  return updateTodos(root, (todos) => {
    const index = todos.findIndex((item) => item.id === id);
    if (index < 0) throw new Error('To-do not found');
    return todos.splice(index, 1)[0];
  });
}

export function reorderTodos(root, ids) {
  return updateTodos(root, (todos) => {
    if (!Array.isArray(ids) || ids.length !== todos.length || new Set(ids).size !== ids.length ||
        ids.some((id) => !todos.some((todo) => todo.id === id))) throw new Error('To-do order must be an exact permutation of existing IDs');
    const ordered = ids.map((id) => todos.find((todo) => todo.id === id));
    todos.splice(0, todos.length, ...ordered);
    return todos;
  });
}
