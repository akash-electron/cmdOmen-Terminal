export function text(value, name, max = 4096, { empty = false, multiline = false } = {}) {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim()) ||
      (multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(value)) {
    throw new Error(`Invalid ${name}`);
  }
  return value;
}

export function integer(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

export function paneId(value, panes, owner) {
  text(value, 'pane id', 80);
  const pane = panes.get(value);
  if (!pane || pane.owner !== owner) throw new Error('Unknown pane');
  return pane;
}

export function webURL(value) {
  text(value, 'URL', 8192);
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only HTTP and HTTPS links are allowed');
  return url.href;
}

const schema = {
  appearance: {
    theme: ['system', 'basalt', 'midnight', 'solarized-dark', 'orchid', 'paper', 'high-contrast'],
    fontFamily: 'string', fontSize: [9, 32], lineHeight: [1, 2], cursorStyle: ['bar', 'block', 'underline'],
    opacity: [0.5, 1], cursorBlink: 'boolean', ligatures: 'boolean', vibrancy: 'boolean',
  },
  terminal: { scrollback: [1000, 100000], copyOnSelect: 'boolean', confirmMultilinePaste: 'boolean', notifyAfterSeconds: [0, 3600] },
  session: { restoreTabs: 'boolean' },
  general: { quake: 'boolean', quakeShortcut: 'string', autoUpdate: 'boolean' },
  ai: {
    backend: ['auto', 'opencode-agentrouter', 'opencode', 'claude-code', 'codex', 'gemini', 'custom', 'openai'], cliCommand: 'string', cliModel: 'string', baseURL: 'string', model: 'string',
    api: ['chat', 'responses'], timeoutMs: [1000, 300000],
  },
};

export function settingsPatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid settings');
  const result = {};
  for (const [group, values] of Object.entries(input)) {
    if (!Object.hasOwn(schema, group) || !values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Unknown settings section');
    result[group] = {};
    for (const [key, value] of Object.entries(values)) {
      if (!Object.hasOwn(schema[group], key)) throw new Error('Unknown setting');
      const rule = schema[group][key];
      if (rule === 'string') text(value, key, key === 'fontFamily' ? 256 : 2048, { empty: true });
      else if (rule === 'boolean') { if (typeof value !== 'boolean') throw new Error(`Invalid ${key}`); }
      else if (typeof rule[0] === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < rule[0] || value > rule[1]) throw new Error(`Invalid ${key}`);
        if (['scrollback', 'timeoutMs', 'notifyAfterSeconds', 'fontSize'].includes(key) && !Number.isInteger(value)) throw new Error(`Invalid ${key}`);
      } else if (!rule.includes(value)) throw new Error(`Invalid ${key}`);
      if (key === 'baseURL' && value) webURL(value);
      result[group][key] = value;
    }
  }
  return result;
}

export function chatMessages(value) {
  if (!Array.isArray(value) || !value.length || value.length > 40) throw new Error('Invalid chat history');
  let total = 0;
  return value.map((item) => {
    if (!item || !['user', 'assistant'].includes(item.role)) throw new Error('Invalid chat role');
    const content = text(item.content, 'chat message', 24000, { multiline: true });
    total += content.length;
    if (total > 100000) throw new Error('Chat history is too long');
    return { role: item.role, content };
  });
}
