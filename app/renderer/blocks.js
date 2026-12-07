import { el, button, copy, showError } from './dom.js';

export function beginBlock(blocks, command, marker, outputMarker) {
  const block = { id: blocks.length ? blocks.at(-1).id + 1 : 1, command, marker, outputMarker, endMarker: null, exitCode: null, duration: null, running: true };
  blocks.push(block);
  return block;
}

export function finishBlock(blocks, code, duration, marker, endColumn = 0) {
  const block = blocks.findLast((value) => value.running);
  if (!block) return null;
  Object.assign(block, { exitCode: code, duration, endMarker: marker, endColumn, running: false });
  return block;
}

export function blockRange(block, length) {
  const start = block.outputMarker?.line ?? block.marker?.line;
  if (start === undefined || start < 0 || block.marker?.isDisposed) return null;
  const end = block.endMarker ? block.endMarker.line + (block.endColumn > 0 ? 1 : 0) : length;
  return { start, end: Math.max(start, Math.min(length, end)) };
}

export function blockAt(blocks, line) { return blocks.findLast((block) => !block.marker?.isDisposed && block.marker?.line <= line) ?? blocks.find((block) => !block.marker?.isDisposed); }

export function durationLabel(ms) { return ms < 1000 ? `${Math.round(ms)}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}m ${Math.round(ms % 60000 / 1000)}s`; }

export function readBlockOutput(term, block) {
  const buffer = term.buffer.normal;
  const range = blockRange(block, buffer.length);
  if (!range) return '';
  let output = '';
  for (let i = range.start; i < range.end; i++) {
    const line = buffer.getLine(i);
    const next = buffer.getLine(i + 1);
    const end = block.endMarker && i === block.endMarker.line && block.endColumn > 0 ? block.endColumn : undefined;
    output += (line?.translateToString(true, 0, end) ?? '') + (next?.isWrapped ? '' : '\n');
  }
  return output.trimEnd();
}

export function attachBlocks(pane, callbacks) {
  const { term, host } = pane;
  const blocks = [];
  const toolbar = el('div', 'block-toolbar'); toolbar.hidden = true; toolbar.setAttribute('role', 'toolbar'); toolbar.setAttribute('aria-label', 'Command block actions'); host.append(toolbar);
  let current;
  let timer;
  function show(block) {
    if (!block || block.marker?.isDisposed) return;
    clearTimeout(timer); current = block; toolbar.replaceChildren(); toolbar.hidden = false;
    const range = blockRange(block, term.buffer.normal.length);
    toolbar.style.top = `${Math.max(8, Math.min(host.clientHeight - 48, (block.marker.line - term.buffer.active.viewportY) * (term.element.clientHeight / term.rows) + 6))}px`;
    toolbar.append(
      button('Copy command', () => copy(block.command), { glyph: 'copy' }),
      button('Copy output', () => copy(readBlockOutput(term, block))),
      button('Copy both', () => copy(`$ ${block.command}\n${readBlockOutput(term, block)}`)),
      button('Re-run', () => callbacks.rerun(block.command), { glyph: 'play' }),
    );
    if (block.exitCode) toolbar.append(button('Explain', () => callbacks.explain(block), { glyph: 'spark' }));
    toolbar.append(button('Share PNG', () => share(block), { glyph: 'image' }), button('Close', () => { toolbar.hidden = true; term.focus(); }, { glyph: 'close', className: 'icon-button' }));
    if (!range) toolbar.hidden = true;
  }
  function decorate(block) {
    const decoration = term.registerDecoration({ marker: block.marker, x: 0, width: 1, layer: 'top' });
    if (!decoration) return;
    block.decoration = decoration;
    decoration.onRender((node) => {
      node.className = `xterm-decoration block-decoration ${block.running ? 'running' : block.exitCode ? 'failed' : 'success'}`;
      node.replaceChildren();
      const mark = button(block.running ? 'Running command' : `Command finished, exit ${block.exitCode}`, () => show(block), { className: 'block-mark' });
      mark.textContent = block.running ? '◌' : block.exitCode ? '✗' : '✓';
      mark.addEventListener('mouseenter', () => show(block));
      const meta = el('span', 'block-meta', block.running ? 'Running' : `${durationLabel(block.duration)}${block.exitCode ? ` · exit ${block.exitCode}` : ''}`);
      node.append(mark, meta);
    });
  }
  async function share(block) {
    const text = `$ ${block.command}\n${readBlockOutput(term, block)}`;
    const lines = text.split('\n').flatMap((line) => line.match(/.{1,110}/gu) || ['']).slice(0, 180);
    if (text.split('\n').length > 180) lines.push('… Output cropped for this image');
    const canvas = document.createElement('canvas'); canvas.width = 1500; canvas.height = 96 + lines.length * 26;
    const ctx = canvas.getContext('2d');
    const style = getComputedStyle(document.documentElement);
    ctx.fillStyle = style.getPropertyValue('--bg'); ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = '20px Menlo, monospace'; ctx.fillStyle = style.getPropertyValue('--text');
    lines.forEach((line, index) => ctx.fillText(line, 36, 52 + index * 26, 1428));
    await window.omen.app.saveImage({ data: canvas.toDataURL('image/png') });
  }
  toolbar.addEventListener('mouseenter', () => clearTimeout(timer));
  toolbar.addEventListener('mouseleave', () => { timer = setTimeout(() => { toolbar.hidden = true; }, 700); });
  return {
    blocks,
    start(command) {
      if (term.buffer.active !== term.buffer.normal) return;
      const block = beginBlock(blocks, command, pane.promptMarker ?? term.registerMarker(-1) ?? term.registerMarker(0), term.registerMarker(0));
      pane.promptMarker = null;
      if (block.marker) decorate(block);
      while (blocks.length > 300) { const old = blocks.shift(); old.decoration?.dispose(); old.marker?.dispose(); old.outputMarker?.dispose(); old.endMarker?.dispose(); }
    },
    finish(code, duration) {
      const block = finishBlock(blocks, code, duration, term.registerMarker(0), term.buffer.active.cursorX);
      if (block) { block.decoration?.dispose(); if (!block.marker?.isDisposed) decorate(block); }
      return block;
    },
    current() { return current && !current.marker?.isDisposed ? current : blockAt(blocks, term.buffer.active.baseY + term.buffer.active.cursorY); },
    jump(direction) {
      const line = term.buffer.active.viewportY;
      const valid = blocks.filter((block) => !block.marker?.isDisposed);
      const block = direction < 0 ? valid.findLast((value) => value.marker.line < line) ?? valid[0] : valid.find((value) => value.marker.line > line) ?? valid.at(-1);
      if (block) { current = block; term.scrollToLine(block.marker.line); }
    },
    select() { const block = this.current(); const range = block && blockRange(block, term.buffer.normal.length); if (range && range.end > range.start) { term.selectLines(range.start, range.end - 1); term.focus(); } },
    show() { show(this.current()); },
    clear() { for (const block of blocks) { block.decoration?.dispose(); block.marker?.dispose(); block.outputMarker?.dispose(); block.endMarker?.dispose(); } blocks.length = 0; toolbar.hidden = true; },
    dispose() { clearTimeout(timer); this.clear(); toolbar.remove(); },
  };
}
