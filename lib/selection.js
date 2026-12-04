export function paneCell(size, viewportY, col, row, clamp = false) {
  const { terminalX, terminalY, terminalCols, terminalRows } = size;
  const x = col - terminalX - 1;
  const y = row - terminalY - 1;
  if (!clamp && (x < 0 || x >= terminalCols || y < 0 || y >= terminalRows)) return;
  return { col: Math.max(0, Math.min(terminalCols - 1, x)), row: viewportY + Math.max(0, Math.min(terminalRows - 1, y)) };
}

export function selectionBetween(anchor, focus) {
  const order = anchor.row - focus.row || anchor.col - focus.col;
  if (order) return order < 0 ? { from: anchor, to: focus } : { from: focus, to: anchor };
}

export function selectedColumns(selection, row, cols) {
  if (!selection || row < selection.from.row || row > selection.to.row) return;
  return [row === selection.from.row ? selection.from.col : 0, row === selection.to.row ? selection.to.col + 1 : cols];
}

export function selectedText(buffer, selection, cols) {
  const cell = buffer.getNullCell();
  let text = '';
  for (let row = selection.from.row; row <= selection.to.row; row++) {
    const line = buffer.getLine(row);
    if (!line) continue;
    let [start, end] = selectedColumns(selection, row, cols);
    if (start > 0 && line.getCell(start, cell)?.getWidth() === 0) start--;
    if (end < cols && line.getCell(end, cell)?.getWidth() === 0) end++;
    if (row > selection.from.row && !line.isWrapped) text += '\n';
    text += line.translateToString(true, start, end);
  }
  return text;
}
