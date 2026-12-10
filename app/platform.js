function joinPath(directory, name) {
  const value = String(directory);
  const separator = value.includes('\\') ? '\\' : '/';
  return `${value.replace(/[\\/]+$/, '')}${separator}${name}`;
}

export function shellCommand({ platform = process.platform, shellDir, pwsh = false }) {
  if (platform === 'win32') {
    const integration = joinPath(shellDir, 'integration.ps1').replaceAll("'", "''");
    return [pwsh ? 'pwsh.exe' : 'powershell.exe', ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', `. '${integration}'`]];
  }
  return ['/bin/zsh', ['-l', '-i']];
}

export function shellQuote(value, platform = typeof process === 'object' ? process.platform : 'darwin') {
  return platform === 'win32' ? `'${String(value).replaceAll("'", "''")}'` : `'${String(value).replaceAll("'", "'\\''")}'`;
}

export function nodeWrapper(execPath, platform = typeof process === 'object' ? process.platform : 'darwin') {
  if (platform === 'win32') return `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${String(execPath).replaceAll('"', '""')}" %*\r\n`;
  return `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shellQuote(execPath, platform)} "$@"\n`;
}

export function shellEnvironment(env, { shellDir, cli, wrapper, version, pasteReview = true, platform = process.platform }) {
  const result = {
    ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'cmdOmen', TERM_PROGRAM_VERSION: version,
    LANG: env.LANG || 'en_US.UTF-8', CMDOMEN_SESSION: '1', CMDOMEN_CLI: cli, CMDOMEN_NODE: wrapper, CMDOMEN_PASTE_REVIEW: pasteReview ? '1' : '0',
  };
  if (platform !== 'win32') Object.assign(result, {
    CMDOMEN_BOOT_TUI: '1', CMDOMEN_BOOT_PRIVATE: '0', CMDOMEN_BOOT_STATS: '0',
    CMDOMEN_BOOT_ZDOTDIR: env.ZDOTDIR ?? '', CMDOMEN_BOOT_HAS_ZDOTDIR: Object.hasOwn(env, 'ZDOTDIR') ? '1' : '0', ZDOTDIR: shellDir,
  });
  else {
    delete result.ZDOTDIR;
    for (const key of Object.keys(result)) if (key.startsWith('CMDOMEN_BOOT_')) delete result[key];
  }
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
