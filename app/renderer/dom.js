import { closeDialog } from './motion.js';

const labels = {
  'new-tab': ['⌘T', 'Ctrl+Shift+T'], 'new-window': ['⌘N', 'Ctrl+Shift+N'], close: ['⌘W', 'Ctrl+Shift+W'], 'split-right': ['⌘D', 'Ctrl+Shift+D'], 'split-down': ['⌘⇧D', 'Ctrl+Shift+E'],
  'focus-pane': ['⌘⌥Arrow', 'Alt+Arrow'], 'zoom-pane': ['⌘⇧Enter', 'Ctrl+Shift+Enter'], find: ['⌘F', 'Ctrl+Shift+F'], ai: ['⌘I', 'Ctrl+Shift+I'],
  'toggle-tabs': ['⌘B', 'Ctrl+Shift+B'], 'toggle-context': ['⌘⇧B', 'Ctrl+Alt+B'], palette: ['⌘K / ⌘P', 'Ctrl+Shift+P / Ctrl+Shift+K'], 'previous-block': ['⌘↑', 'Ctrl+Shift+↑'],
  'next-block': ['⌘↓', 'Ctrl+Shift+↓'], 'select-block': ['⌘⇧A', 'Ctrl+Shift+A'], 'clear-output': ['⌘L', 'Ctrl+Shift+L'], 'font-up': ['⌘=', 'Ctrl+='], 'font-down': ['⌘-', 'Ctrl+-'],
  'font-reset': ['⌘0', 'Ctrl+0'], settings: ['⌘,', 'Ctrl+,'], copy: ['⌘C', 'Ctrl+Shift+C'], paste: ['⌘V', 'Ctrl+Shift+V'], 'previous-tab': ['⌘⇧[', 'Ctrl+Shift+Tab'], 'next-tab': ['⌘⇧]', 'Ctrl+Tab'],
};

export function keyLabel(action) {
  const value = labels[action] || (typeof action === 'string' && /^tab-[1-9]$/.test(action) ? [`⌘${action.slice(4)}`, `Ctrl+Alt+${action.slice(4)}`] : [action, action]);
  return value[(typeof window === 'object' && window.omen?.platform === 'win32') ? 1 : 0];
}

const paths = {
  plus: 'M12 5v14M5 12h14', close: 'm6 6 12 12M18 6 6 18', terminal: 'm5 6 5 6-5 6M13 18h6',
  branch: 'M6 4v12a3 3 0 0 0 6 0v-3a5 5 0 0 1 5-5M4 4h4M15 6l2 2-2 2',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  spark: 'm12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3Z',
  tasks: 'm3 6 2 2 3-4M11 6h10M3 13l2 2 3-4M11 13h10M11 20h10',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1Z',
  search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 6 6',
  sidebar: 'M3 4h18v16H3ZM9 4v16', sidebarRight: 'M3 4h18v16H3ZM15 4v16', split: 'M3 4h18v16H3ZM12 4v16', down: 'm7 10 5 5 5-5',
  play: 'm8 5 11 7-11 7Z', copy: 'M8 8h13v13H8ZM16 8V3H3v13h5', arrow: 'M5 12h14m-6-6 6 6-6 6',
  check: 'm5 12 4 4L19 6', pencil: 'M4 20h4L19 9l-4-4L4 16ZM13 7l4 4', stop: 'M6 6h12v12H6Z', image: 'M3 3h18v18H3ZM3 17l6-6 5 5 3-3 4 4M16 7h1',
  link: 'm10 14 4-4M8 16l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0',
  folder: 'M3 7a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z',
  file: 'M6 3h8l4 4v14H6ZM14 3v4h4',
  // Brand marks below: Lucide (ISC licence).
  instagram: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4ZM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M17.5 6.5h.01',
  linkedin: 'M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6ZM2 9h4v12H2ZM4 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  github: 'M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 3.5c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4M9 18c-4.51 2-5-2-7-2',
};

// The cmdOmen mark on a 64×64 grid: a rounded diamond around ">" and "_"
// (same shapes as scripts/make-icon.mjs).
const MARK = [
  ['rect', { x: 11, y: 11, width: 42, height: 42, rx: 8.5, transform: 'rotate(45 32 32)', fill: 'none', stroke: 'currentColor', 'stroke-width': 3.8 }],
  ['path', { d: 'M24.5 18 39.5 26 24.5 34V29.2L31.4 26 24.5 22.8Z', fill: 'currentColor' }],
  ['rect', { x: 24.5, y: 38.5, width: 15, height: 3.8, rx: 1.9, fill: 'currentColor' }],
];

function markIcon() {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 64 64'); node.setAttribute('aria-hidden', 'true'); node.classList.add('omen-mark');
  for (const [tag, attributes] of MARK) {
    const shape = document.createElementNS(node.namespaceURI, tag);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, String(value));
    node.append(shape);
  }
  return node;
}

export function icon(name) {
  if (name === 'omen') return markIcon();
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 24 24'); node.setAttribute('fill', 'none'); node.setAttribute('stroke', 'currentColor'); node.setAttribute('stroke-width', '1.5'); node.setAttribute('stroke-linecap', 'round'); node.setAttribute('stroke-linejoin', 'round'); node.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(node.namespaceURI, 'path'); path.setAttribute('d', paths[name] || paths.terminal); node.append(path);
  return node;
}

export function el(tag, className = '', content) {
  const node = document.createElement(tag); if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

export function button(label, action, { glyph, className = '', title = label } = {}) {
  const node = el('button', className); node.type = 'button'; node.title = title; node.setAttribute('aria-label', label);
  if (glyph) node.append(icon(glyph));
  if (!className.includes('icon-button')) node.append(document.createTextNode(label));
  node.addEventListener('click', (event) => { Promise.resolve(action(event)).catch(showError); });
  return node;
}

export function showError(error) { toast(error?.message || String(error), true); }
export function toast(message, error = false) {
  const container = document.querySelector('#toasts') || document.body.appendChild(Object.assign(el('div', 'toasts'), { id: 'toasts' }));
  container.setAttribute('role', 'status');
  const node = el('div', `toast${error ? ' error' : ''}`, message); container.append(node);
  setTimeout(() => node.remove(), error ? 8000 : 3500);
}

export function writeClipboard(value) { return window.omen.app.copy({ text: String(value) }); }
export function copy(value) { return writeClipboard(value).then(() => toast('Copied')); }

export function dialogForm(title, initial = '', { label = 'Name', confirm = 'Save', type = 'text', detail = '' } = {}) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const dialog = el('dialog', 'input-dialog');
    const form = el('form'); form.method = 'dialog';
    const heading = el('h2', '', title); const field = el('label', 'field', label); const input = el('input'); input.type = type; input.value = initial; field.append(input);
    const actions = el('div', 'dialog-actions');
    const cancel = button('Cancel', () => closeDialog(dialog, 'cancel'));
    const submit = el('button', 'primary', confirm); submit.type = 'submit'; actions.append(cancel, submit);
    form.append(heading); if (detail) form.append(el('p', 'muted', detail)); form.append(field, actions); dialog.append(form); document.body.append(dialog);
    form.addEventListener('submit', (event) => { event.preventDefault(); closeDialog(dialog, 'save'); });
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); closeDialog(dialog, 'cancel'); });
    dialog.addEventListener('close', () => { resolve(dialog.returnValue === 'save' ? input.value : null); dialog.remove(); previous?.focus(); }, { once: true });
    dialog.showModal(); input.focus(); input.select();
  });
}
