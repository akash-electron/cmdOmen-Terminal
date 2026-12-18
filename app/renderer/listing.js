import { el, icon, showError } from './dom.js';

const codeExtensions = new Set('js mjs cjs ts tsx jsx py rb go rs java c cc cpp h hpp cs swift kt php sh zsh bash ps1 lua sql html css scss vue svelte'.split(' '));
const configExtensions = new Set('json yml yaml toml ini env lock xml plist conf cfg'.split(' '));
const docExtensions = new Set('md txt pdf doc docx rtf csv log'.split(' '));
const imageExtensions = new Set('png jpg jpeg gif svg webp ico icns bmp'.split(' '));
const archiveExtensions = new Set('zip tar gz tgz bz2 xz 7z rar dmg pkg'.split(' '));
const glyphs = { folder: '▸', code: '◇', config: '◆', doc: '▤', image: '▧', archive: '▣', exec: '▹', link: '↗', file: '·' };
const limit = 200;

export function kindOf(item) {
  const type = item?.t;
  if (type === 'd') return 'folder';
  if (type === 'x') return 'exec';
  if (type === 'l') return 'link';
  const name = String(item?.n ?? '').toLowerCase();
  if (name.startsWith('.')) return 'config';
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1) : '';
  if (codeExtensions.has(extension)) return 'code';
  if (configExtensions.has(extension)) return 'config';
  if (docExtensions.has(extension)) return 'doc';
  if (imageExtensions.has(extension)) return 'image';
  if (archiveExtensions.has(extension)) return 'archive';
  return 'file';
}

export function humanSize(bytes) {
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024, index = 0;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index++; }
  return `${size.toFixed(1)} ${units[index]}`;
}

export function joinPath(dir, name) {
  const base = String(dir);
  const separator = base.includes('\\') ? '\\' : '/';
  return `${base.replace(/[\\/]+$/, '')}${separator}${String(name).replace(/^[\\/]+/, '')}`;
}

function folderName(dir) {
  const trimmed = String(dir).replace(/[\\/]+$/, '');
  return trimmed.split(/[\\/]/).pop() || String(dir);
}

function countPart(glyph, label) {
  const part = el('span', 'listing-count');
  part.append(icon(glyph), el('span', '', label));
  return part;
}

function buildCard(listing, { openFolder, openFile }) {
  const card = el('div', 'listing-card');
  const header = el('div', 'listing-header');
  const items = listing.items;
  const folders = items.filter((item) => item.t === 'd').length;
  const files = items.length - folders;
  if (!items.length) header.append(el('span', 'listing-summary', 'Empty folder'));
  else {
    if (folders) header.append(countPart('folder', `${folders} ${folders === 1 ? 'folder' : 'folders'}`));
    if (files) header.append(countPart('file', `${files} ${files === 1 ? 'file' : 'files'}`));
  }
  const dir = el('span', 'listing-dir', folderName(listing.dir));
  dir.title = listing.dir;
  header.append(dir);
  const grid = el('div', 'listing-grid');
  // Wide pane: the shell's column count. Narrow pane (split, resize): fewer columns
  // so names stay readable, and the grid scrolls inside the card's reserved rows.
  const longest = Math.max(4, ...items.map((item) => item.n.length + (item.t === 'd' ? 1 : 0)));
  grid.style.gridTemplateColumns = `repeat(auto-fill, minmax(max(calc((100% - ${(listing.cols - 1) * 18}px) / ${listing.cols}), min(100%, ${Math.min(longest, 40) + 5}ch)), 1fr))`;
  for (const item of items) {
    const kind = kindOf(item);
    const folder = item.t === 'd';
    const node = el('button', `listing-item kind-${kind}`);
    node.type = 'button';
    node.title = !folder && typeof item.s === 'number' ? `${item.n} (${humanSize(item.s)})` : item.n;
    node.setAttribute('aria-label', node.title);
    const glyph = el('span', 'listing-glyph', glyphs[kind] || glyphs.file);
    glyph.setAttribute('aria-hidden', 'true');
    node.append(glyph, el('span', 'listing-name', folder ? `${item.n}/` : item.n));
    node.addEventListener('click', () => {
      const target = joinPath(listing.dir, item.n);
      Promise.resolve(folder ? openFolder(target) : openFile(target)).catch(showError);
    });
    grid.append(node);
  }
  card.append(header, grid);
  return card;
}

function rowHeight(node, rows, term) {
  let height = parseFloat(node.style?.height);
  if (!Number.isFinite(height) || height <= 0) height = node.getBoundingClientRect?.().height || 0;
  if (!(height > 0)) {
    const cell = term._core?._renderService?.dimensions?.css?.cell?.height || 0;
    const total = term.element?.clientHeight || 0;
    height = cell * rows || (term.rows ? total / term.rows * rows : 0);
  }
  return height > 0 ? height / rows : 0;
}

export function attachListings(pane, term, { openFolder, openFile }) {
  const entries = [];
  function release(entry) {
    if (!entry) return;
    if (!entry.decoration?.isDisposed) entry.decoration?.dispose?.();
    if (!entry.marker?.isDisposed) entry.marker?.dispose?.();
  }
  function show(listing) {
    if (!listing || !Array.isArray(listing.items) || !listing.cols || !listing.rows || term.buffer.active.type !== 'normal') return;
    const marker = term.registerMarker(0);
    const decoration = term.registerDecoration({ marker, x: 0, width: term.cols, height: listing.rows, layer: 'top' });
    if (!marker || !decoration) { marker?.dispose?.(); decoration?.dispose?.(); return; }
    const entry = { marker, decoration, card: null };
    entries.push(entry);
    while (entries.length > limit) release(entries.shift());
    function updateHeight(node) {
      const height = rowHeight(node, listing.rows, term);
      if (height > 0) entry.card.style.setProperty('--listing-row', `${height}px`);
    }
    decoration.onRender((node) => {
      if (!entry.card) entry.card = buildCard(listing, { openFolder, openFile });
      if (node.firstChild !== entry.card) node.replaceChildren(entry.card);
      updateHeight(node);
    });
  }
  function clear() { while (entries.length) release(entries.shift()); }
  function dispose() { clear(); }
  return { show, clear, dispose };
}
