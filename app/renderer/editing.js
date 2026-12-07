const escape = '\x1b';

export function editingSequence(event, atPrompt) {
  if (event.type !== 'keydown' || event.ctrlKey) return null;
  if (event.metaKey && !event.altKey && !event.shiftKey) {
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

export function terminalKeyHandler(pane, { write, copy }) {
  return (event) => {
    if (event.type !== 'keydown') return true;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.metaKey && key === 'c' && pane.term.hasSelection()) { copy(pane.term.getSelection()); return false; }
    // Native menu shortcuts must never leak their bytes into the shell.
    if (event.metaKey && (['t', 'n', 'w', 'd', 'b', 'f', 'k', 'p', 'i', 'l', ',', '=', '+', '-', '0', '[', ']', 'ArrowUp', 'ArrowDown'].includes(key) || /^[1-9]$/.test(key) || (event.altKey && ['ArrowLeft', 'ArrowRight'].includes(key)) || (event.shiftKey && ['Enter', 'a'].includes(key)))) return false;
    const sequence = editingSequence(event, pane.prompt && pane.term.buffer.active.type === 'normal');
    if (sequence !== null) { write(sequence); return false; }
    return true;
  };
}

export function copySelection(term, enabled, writeClipboard) {
  // Selection is an output-only action. Clipboard reads/paste belong to xterm.
  if (enabled && term.hasSelection()) return writeClipboard(term.getSelection());
  return Promise.resolve();
}
