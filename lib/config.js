import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { atomicJson } from './storage.js';

export const configDir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'cmdomen');
const file = join(configDir, 'config.json');
const defaults = {
  ai: { backend: 'auto', cliCommand: '', cliArgs: [], cliModel: '',
    baseURL: '', model: '', api: 'chat', headers: {}, timeoutMs: 120000 },
  appearance: { theme: 'basalt', fontFamily: '', fontSize: 13, lineHeight: 1.2, cursorStyle: 'bar', opacity: 1 },
  terminal: { scrollback: 10000, copyOnSelect: true, confirmMultilinePaste: true, notifyAfterSeconds: 10 },
  session: { restoreTabs: true },
};
let warned = false;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function mergeConfig(base, partial) {
  const result = structuredClone(base);
  if (!record(partial)) return result;
  for (const [key, value] of Object.entries(partial)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) continue;
    if (Object.hasOwn(result, key) && (typeof result[key] !== typeof value || Array.isArray(result[key]) !== Array.isArray(value))) continue;
    if (record(result[key]) && !record(value)) continue;
    if (record(value)) result[key] = mergeConfig(record(result[key]) ? result[key] : {}, value);
    else if (value !== null && (result[key] === undefined || typeof result[key] === typeof value) &&
      (!Array.isArray(result[key]) || Array.isArray(value))) result[key] = structuredClone(value);
  }
  return result;
}

// The AgentRouter / XingchiAPI preset was removed. Old configs fall back to Auto.
const removedBackends = ['opencode-agentrouter'];
function withoutRemovedBackends(config) {
  if (removedBackends.includes(config.ai.backend)) Object.assign(config.ai, { backend: 'auto', cliCommand: '', cliModel: '' });
  if (removedBackends.includes(config.ai.cliCommand)) config.ai.cliCommand = '';
  return config;
}

export function loadConfig() {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (!record(value)) throw new Error('invalid config');
    return withoutRemovedBackends(mergeConfig(defaults, value));
  } catch (error) {
    if (error.code !== 'ENOENT' && !warned) {
      warned = true;
      console.error('CmdOmen: could not read config.json; using defaults.');
    }
    return structuredClone(defaults);
  }
}

export function saveConfig(partial) {
  if (!record(partial)) throw new Error('Settings must be an object');
  // The API key belongs in Keychain (or the environment), never on disk.
  const rejectSecrets = (value) => {
    for (const [key, item] of Object.entries(value)) {
      if (/^(?:api[-_]?key|password|token|authorization|proxy-authorization|x-api-key)$/i.test(key)) {
        throw new Error('Save credentials with cmdOmen ai setup, not in config.json');
      }
      if (record(item)) rejectSecrets(item);
    }
  };
  rejectSecrets(partial);
  const next = mergeConfig(loadConfig(), partial);
  atomicJson(file, next);
  return next;
}
