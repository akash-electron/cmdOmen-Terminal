const escape = '\x1b';

export function editingSequence(event, atPrompt, platform = typeof window === 'object' ? window.omen?.platform : 'darwin') {
  if (event.type !== 'keydown') return null;
  if (platform === 'win32' && event.ctrlKey) return event.key === 'Backspace' && !event.shiftKey && !event.altKey ? '\x17' : null;
  if (platform === 'win32') return null;
  if (event.ctrlKey) return null;
  if (platform === 'darwin' && event.metaKey && !event.altKey && !event.shiftKey) {
    const sequences = {
      ArrowLeft: [escape + '[1;9D', '\x01'], ArrowRight: [escape + '[1;9C', '\x05'],
      Backspace: [escape + '[127;9u', '\x15'], Delete: [escape + '[3;9~', '\x0b'],
    };
    if (sequences[event.key]) return sequences[event.key][atPrompt ? 0 : 1];
  }
  if (event.altKey && !event.metaKey && !event.shiftKey) {
    if (event.key === 'ArrowLeft') return escape + (atPrompt ? '[1;3D' : 'b');
    if (event.key === 'ArrowRight') return escape + (atPrompt ? '[1;3C' : 'f');
  }
  if (event.key === 'Enter' && event.shiftKey && !event.metaKey && !event.altKey) return atPrompt ? escape + '[13;2u' : '\r';
  return null;
}

// Windows Terminal style shortcuts. Plain Ctrl+letter stays with the shell, and
// Ctrl+Alt only matches digits and B so AltGr characters ({, @, \) still type.
const windowsShift = { t: 'new-tab', n: 'new-window', w: 'close', d: 'split-right', e: 'split-down', enter: 'zoom-pane', arrowup: 'previous-block', arrowdown: 'next-block', a: 'select-block', l: 'clear-output', f: 'find', p: 'palette', k: 'palette', i: 'ai', b: 'toggle-tabs', c: 'copy', v: 'paste', tab: 'previous-tab' };
const windowsCtrl = { '=': 'font-up', '+': 'font-up', '-': 'font-down', 0: 'font-reset', ',': 'settings', tab: 'next-tab' };

export function windowsShortcut(event) {
  if (event.type !== 'keydown' || event.metaKey) return null;
  const key = event.key.toLowerCase();
  if (event.ctrlKey && event.altKey && !event.shiftKey) return /^[1-9]$/.test(key) ? `tab-${key}` : key === 'b' ? 'toggle-context' : null;
  if (event.ctrlKey && event.shiftKey && !event.altKey) return windowsShift[key] ?? null;
  if (event.ctrlKey && !event.shiftKey && !event.altKey) return windowsCtrl[key] ?? null;
  if (event.altKey && !event.ctrlKey && !event.shiftKey && /^arrow(left|right|up|down)$/.test(key)) return `focus-${key.slice(5)}`;
  return null;
}

export function terminalKeyHandler(pane, { write, copy, platform = typeof window === 'object' ? window.omen?.platform : 'darwin' }) {
  return (event) => {
    if (event.type !== 'keydown') return true;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (platform === 'win32') {
      if (event.ctrlKey && !event.shiftKey && !event.altKey && key === 'c' && pane.term.hasSelection()) { copy(pane.term.getSelection()); pane.term.clearSelection?.(); return false; }
      // Let the browser's paste event reach xterm instead of sending ^V.
      if (event.ctrlKey && !event.altKey && key === 'v') return false;
      if (windowsShortcut(event)) return false;
    }
    if (event.metaKey && key === 'c' && pane.term.hasSelection()) { copy(pane.term.getSelection()); return false; }
    // Native menu shortcuts must never leak their bytes into the shell.
    if (event.metaKey && (['t', 'n', 'w', 'd', 'b', 'f', 'k', 'p', 'i', 'l', ',', '=', '+', '-', '0', '[', ']', 'ArrowUp', 'ArrowDown'].includes(key) || /^[1-9]$/.test(key) || (event.altKey && ['ArrowLeft', 'ArrowRight'].includes(key)) || (event.shiftKey && ['Enter', 'a'].includes(key)))) return false;
    const sequence = editingSequence(event, pane.prompt && pane.term.buffer.active.type === 'normal', platform);
    if (sequence !== null) { write(sequence); return false; }
    return true;
  };
}

export function copySelection(term, enabled, writeClipboard) {
  // Selection is an output-only action. Clipboard reads/paste belong to xterm.
  if (enabled && term.hasSelection()) return writeClipboard(term.getSelection());
  return Promise.resolve();
}
