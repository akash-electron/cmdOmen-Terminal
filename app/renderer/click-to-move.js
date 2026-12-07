export function cellAt({ x, y, left, top, cellWidth, cellHeight, cols, rows, viewportY }) {
  if (![x, y, left, top, cellWidth, cellHeight, cols, rows, viewportY].every(Number.isFinite) || cellWidth <= 0 || cellHeight <= 0 || cols < 1 || rows < 1 || viewportY < 0) return null;
  const col = Math.floor((x - left) / cellWidth), row = Math.floor((y - top) / cellHeight);
  if (col < 0 || col >= cols || row < 0 || row >= rows) return null;
  return { row: viewportY + row, col };
}

export function clickToMove({ start, end, cell, promptRow, lastInputRow, prompt, normal, selection }) {
  if (!start || !end || !cell || !prompt || !normal || selection) return null;
  if ([start, end].some((event) => event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey)) return null;
  if (![start.x, start.y, start.time, end.x, end.y, end.time, cell.row, cell.col, promptRow, lastInputRow].every(Number.isFinite)) return null;
  const elapsed = end.time - start.time;
  if (elapsed < 0 || elapsed > 300 || Math.hypot(end.x - start.x, end.y - start.y) > 4) return null;
  if (![cell.row, cell.col, promptRow, lastInputRow].every(Number.isInteger) || promptRow < 0 || cell.col < 0 || cell.col > 9999 || cell.row < promptRow || cell.row > lastInputRow || cell.row - promptRow > 9999) return null;
  return `\x1b[9999~R${cell.row - promptRow}C${cell.col}G`;
}
