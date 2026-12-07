export function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

export function nodeWrapper(execPath) {
  return `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shellQuote(execPath)} "$@"\n`;
}

export function shellEnvironment(env, { shellDir, cli, wrapper, version, pasteReview = true }) {
  const result = {
    ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'cmdOmen', TERM_PROGRAM_VERSION: version,
    LANG: env.LANG || 'en_US.UTF-8', CMDOMEN_SESSION: '1', CMDOMEN_BOOT_TUI: '1', CMDOMEN_BOOT_PRIVATE: '0', CMDOMEN_BOOT_STATS: '0',
    CMDOMEN_BOOT_ZDOTDIR: env.ZDOTDIR ?? '', CMDOMEN_BOOT_HAS_ZDOTDIR: Object.hasOwn(env, 'ZDOTDIR') ? '1' : '0',
    ZDOTDIR: shellDir, CMDOMEN_CLI: cli, CMDOMEN_NODE: wrapper, CMDOMEN_PASTE_REVIEW: pasteReview ? '1' : '0',
  };
  delete result.ELECTRON_RUN_AS_NODE;
  if (env.TERM_PROGRAM === 'Apple_Terminal') result.SHELL_SESSIONS_DISABLE = '1';
  return result;
}

export function parseFileReference(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) return null;
  const match = /^(.*?)(?::(\d{1,7}))?(?::(\d{1,5}))?$/.exec(value);
  if (!match || !match[1] || match[1].startsWith('-') || /^[a-z]+:\/\//i.test(match[1])) return null;
  return { path: match[1], line: Number(match[2] || 1), column: Number(match[3] || 1) };
}

export function splitEditor(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null;
  const parts = [];
  const pattern = /"([^"]*)"|'([^']*)'|([^\s"']+)/g;
  let match;
  while ((match = pattern.exec(value))) parts.push(match[1] ?? match[2] ?? match[3]);
  return parts.length && parts.length < 20 ? parts : null;
}
