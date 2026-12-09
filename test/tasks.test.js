import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'cmdomen-tasks-'));
process.env.XDG_CONFIG_HOME = join(root, 'settings');
const { findProjectRoot, detectTasks, parseMakeTargets, parseJustRecipes, shellQuote,
  listTodos, addTodo, editTodo, toggleTodo, removeTodo, reorderTodos } = await import('../lib/tasks.js');
after(() => rmSync(root, { recursive: true, force: true }));
function project(name, files = {}) {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(directory, file), text);
  return directory;
}

test('project detection walks upward to the nearest marker and falls back to cwd', () => {
  const directory = project('nested', { 'Cargo.toml': '' });
  const child = join(directory, 'src', 'deep');
  mkdirSync(child, { recursive: true });
  assert.equal(findProjectRoot(child), directory);
  writeFileSync(join(directory, 'src', 'package.json'), '{}');
  assert.equal(findProjectRoot(child), join(directory, 'src'));
  const empty = project('empty');
  assert.equal(findProjectRoot(empty), empty);
});

test('task parsers exclude assignments, patterns, private recipes and recipe bodies', () => {
  assert.deepEqual(parseMakeTargets('all:\n.PHONY: all\n%.o: %.c\nVAR:=bad\n\tbad:\nfoo-bar: dep\nall:\n'), ['all', 'foo-bar']);
  assert.deepEqual(parseJustRecipes('build:\n  echo ok\ntest arg="x":\n_private:\nset shell := ["sh"]\n'), ['build', 'test']);
  assert.equal(shellQuote('simple'), 'simple');
  assert.equal(shellQuote("it'; touch bad"), "'it'\\''; touch bad'");
});

test('detects runners and language tasks without running project scripts; caps results at 200', async () => {
  for (const [lock, runner] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['', 'npm']]) {
    const directory = project(`runner-${runner}-${lock}`, { 'package.json': JSON.stringify({ scripts: { dev: 'touch SHOULD_NOT_RUN' } }), ...(lock ? { [lock]: '' } : {}) });
    const tasks = await detectTasks(directory);
    assert.equal(tasks[0].command, `${runner} run dev`);
    assert.equal(tasks[0].cwd, directory);
    assert.equal(existsSync(join(directory, 'SHOULD_NOT_RUN')), false);
  }
  const directory = project('languages', { Makefile: 'check:\n\ttouch SHOULD_NOT_RUN\n', justfile: 'hello:\n  echo hi\n',
    'Cargo.toml': '', 'go.mod': '', 'pyproject.toml': '', 'docker-compose.yml': '' });
  const tasks = await detectTasks(directory);
  for (const source of ['make', 'just', 'cargo', 'go', 'python', 'compose']) assert.ok(tasks.some((task) => task.source === source), source);
  assert.ok(tasks.some((task) => task.command === 'docker compose up -d'));
  assert.equal(existsSync(join(directory, 'SHOULD_NOT_RUN')), false);
  const huge = project('huge', { 'package.json': JSON.stringify({ scripts: Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`task${i}`, 'true'])) }) });
  assert.equal((await detectTasks(huge)).length, 200);
});

test('project to-dos persist independently with private permissions and exact reorder validation', () => {
  const one = project('todo-one');
  const two = project('todo-two');
  assert.deepEqual(listTodos(one), []);
  const a = addTodo(one, '  first  ');
  const b = addTodo(one, 'second');
  assert.equal(a.text, 'first');
  assert.equal(a.done, false);
  assert.ok(Date.parse(a.createdAt));
  assert.equal(editTodo(one, a.id, '  first, edited ').text, 'first, edited');
  assert.equal(listTodos(one)[0].text, 'first, edited');
  assert.throws(() => editTodo(one, a.id, 'bad\nline'), /one line/);
  assert.throws(() => editTodo(one, 'unknown', 'x'), /not found/);
  assert.equal(toggleTodo(one, a.id).done, true);
  assert.deepEqual(listTodos(two), []);
  assert.equal(statSync(join(process.env.XDG_CONFIG_HOME, 'cmdomen', 'todos.json')).mode & 0o777, 0o600);
  assert.deepEqual(reorderTodos(one, [b.id, a.id]).map((todo) => todo.id), [b.id, a.id]);
  assert.equal(listTodos(one)[1].done, true);
  for (const ids of [[a.id], [a.id, a.id], [a.id, 'unknown']]) assert.throws(() => reorderTodos(one, ids), /exact permutation/);
  assert.equal(removeTodo(one, b.id).id, b.id);
  assert.throws(() => toggleTodo(one, b.id), /not found/);
  assert.throws(() => addTodo(one, 'bad\nline'), /one line/);
  assert.throws(() => addTodo(one, ' '), /one line/);
});
