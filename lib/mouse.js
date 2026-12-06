// The host reports SGR coordinates; the child may still expect the original
// three-byte protocol. Never wrap coordinates beyond its 223-cell limit.
export function encodeMouse(event, { mode, encoding = 'legacy', col, row }) {
  const { button, release = false } = event;
  if (!Number.isInteger(button) || button < 0 || button > 255 ||
      !Number.isInteger(col) || !Number.isInteger(row) || col < 1 || row < 1 || mode === 'none') return '';
  const motion = Boolean(button & 32);
  const wheel = Boolean(button & 64);
  if (mode === 'x10' && (release || motion || wheel)) return '';
  if (mode === 'vt200' && motion) return '';
  if (mode === 'drag' && motion && (button & 3) === 3) return '';
  if (!['x10', 'vt200', 'drag', 'any'].includes(mode)) return '';
  if (encoding === 'sgr') return `\x1b[<${button};${col};${row}${release ? 'm' : 'M'}`;
  if (col > 223 || row > 223) return '';
  const code = release ? (button & 28) | 3 : button;
  return `\x1b[M${String.fromCharCode(code + 32, col + 32, row + 32)}`;
}

export function wheelKeys(direction, applicationCursor = false) {
  return `\x1b${applicationCursor ? 'O' : '['}${direction < 0 ? 'A' : 'B'}`.repeat(3);
}
