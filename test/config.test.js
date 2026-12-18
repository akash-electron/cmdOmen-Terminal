import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'cmdomen-config-'));
process.env.XDG_CONFIG_HOME = root;
const { configDir, loadConfig, mergeConfig, saveConfig } = await import('../lib/config.js');
after(() => rmSync(root, { recursive: true, force: true }));

test('config respects XDG, merges nested defaults, and writes atomically with private permissions', () => {
  assert.equal(configDir, join(root, 'cmdomen'));
  assert.equal(loadConfig().ai.backend, 'auto');
  saveConfig({ ai: { model: 'example', headers: { 'X-Project': 'test' } }, appearance: { fontSize: 15 } });
  saveConfig({ ai: { api: 'responses' } });
  const config = loadConfig();
  assert.equal(config.ai.model, 'example');
  assert.equal(config.ai.api, 'responses');
  assert.deepEqual(config.ai.headers, { 'X-Project': 'test' });
  assert.equal(config.appearance.theme, 'basalt');
  assert.equal(config.appearance.fontSize, 15);
  assert.equal(statSync(join(configDir, 'config.json')).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(join(configDir, 'config.json'))).terminal.scrollback, 10000);
});

test('bad config returns fresh defaults and logs only once without exposing its contents', () => {
  writeFileSync(join(configDir, 'config.json'), 'invalid-private-content');
  const messages = [];
  const original = console.error;
  console.error = (message) => messages.push(message);
  try {
    const one = loadConfig();
    one.ai.backend = 'changed';
    assert.equal(loadConfig().ai.backend, 'auto');
    assert.equal(messages.length, 1);
    assert.doesNotMatch(messages[0], /private-content/);
  } finally { console.error = original; }
});

test('merge ignores prototype keys and wrong types, and settings refuse credentials', () => {
  const base = { ai: { cliArgs: [], timeoutMs: 20, headers: {} } };
  const merged = mergeConfig(base, JSON.parse('{"__proto__":{"polluted":true},"ai":{"timeoutMs":"bad","cliArgs":["--x"],"headers":{"ok":"yes"}}}'));
  assert.equal({}.polluted, undefined);
  assert.equal(merged.ai.timeoutMs, 20);
  assert.deepEqual(merged.ai.cliArgs, ['--x']);
  assert.deepEqual(base.ai.headers, {});
  assert.deepEqual(mergeConfig(base, { ai: [] }), base);
  assert.throws(() => saveConfig({ ai: { apiKey: 'secret' } }), /credentials/);
  assert.throws(() => saveConfig({ ai: { headers: { Authorization: 'secret' } } }), /credentials/);
});

test('a saved AgentRouter / XingchiAPI backend falls back to Auto after its removal', () => {
  saveConfig({ ai: { backend: 'opencode-agentrouter', cliCommand: 'opencode-agentrouter', cliModel: 'xingchiapi/gpt-6.1-sol' } });
  const { ai } = loadConfig();
  assert.equal(ai.backend, 'auto');
  assert.equal(ai.cliCommand, '');
  assert.equal(ai.cliModel, '');
  saveConfig({ ai: { backend: 'auto' } });
});
