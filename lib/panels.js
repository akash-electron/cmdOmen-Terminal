import { stripVTControlCharacters } from 'node:util';

const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const clean = (text) => stripVTControlCharacters(String(text)).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').replace(/\t/g, '    ');
function cells(text) {
  if (/\p{Extended_Pictographic}/u.test(text)) return 2;
  const value = text.codePointAt(0);
  if (/^\p{Mark}/u.test(text)) return 0;
  return value >= 0x1100 && (value <= 0x115f || value >= 0x2e80 && value <= 0xa4cf ||
    value >= 0xac00 && value <= 0xd7a3 || value >= 0xf900 && value <= 0xfaff ||
    value >= 0xfe10 && value <= 0xfe6f || value >= 0xff01 && value <= 0xff60 || value >= 0x20000) ? 2 : 1;
}

export function wrapPanelText(text, width) {
  const rows = [];
  for (const line of clean(text).split(/\r?\n/)) {
    let row = '';
    let used = 0;
    for (const { segment } of segments.segment(line)) {
      const size = cells(segment);
      if (used + size > width) { rows.push(row); row = ''; used = 0; }
      row += size > width ? '?' : segment;
      used += Math.min(size, width);
    }
    rows.push(row);
  }
  return rows;
}

function fit(text, width) {
  const line = wrapPanelText(text, width)[0] ?? '';
  const length = [...segments.segment(line)].reduce((total, { segment }) => total + cells(segment), 0);
  return line + ' '.repeat(Math.max(0, width - length));
}

export function firstFix(answer) {
  const block = /```(?:sh|bash|zsh)\s*\n([^]*?)```/i.exec(answer);
  const command = block?.[1].trim();
  return command && command.length <= 8192 && !/[\x00-\x1f\x7f-\x9f]/.test(command) ? command : '';
}

export function renderPanel(size, menu, theme) {
  const { terminalCols: width, terminalRows: height } = size;
  const title = menu.kind === 'ai-input' ? 'Ask AI' : menu.kind === 'ai-answer' ? menu.title
    : menu.kind === 'tasks' ? 'Project tasks' : menu.kind === 'todo-input' ? 'New to-do' : 'Project to-dos';
  const editing = menu.kind === 'ai-input' || menu.kind === 'todo-input';
  const listing = menu.kind === 'tasks' || menu.kind === 'todos';
  const footer = menu.error || (editing ? 'Enter Submit · Esc Close' : menu.kind === 'ai-answer'
    ? `↑↓/Wheel Scroll · Esc Close${menu.fix ? ' · i Insert fix' : ''}`
    : menu.kind === 'todos' ? 'Space Toggle · n Add · x Delete · Esc Close' : 'Enter Insert · Esc Close');
  if (editing && width >= 22 && height >= 5) {
    const box = Math.min(width - 2, 64);
    const inner = box - 4;
    const inset = Math.floor((width - box) / 2);
    const input = wrapPanelText(`› ${menu.input || ''}▏`, inner).at(-1);
    const frame = [
      `╭${fit(` ${title} `, box - 2)}╮`,
      `│ ${(theme?.selected || '') + fit(input, inner) + (theme?.rail || '')} │`,
      `│ ${fit(footer, inner)} │`,
      `╰${'─'.repeat(box - 2)}╯`,
    ];
    const blank = (theme?.shell || '') + ' '.repeat(width);
    const lines = Array(height).fill(blank);
    const top = Math.floor((height - frame.length) / 2);
    frame.forEach((line, index) => { lines[top + index] = (theme?.shell || '') + ' '.repeat(inset) +
      (theme?.rail || '') + line + (theme?.shell || '') + ' '.repeat(width - inset - box); });
    return { menu, lines, targets: [] };
  }
  let body;
  let start = 0;
  const room = Math.max(1, height - (height >= 3 ? 2 : height >= 2 ? 1 : 0));
  if (editing) {
    body = wrapPanelText(`› ${menu.input || ''}▏`, width).slice(-room);
  } else if (listing) {
    start = Math.max(0, menu.index - room + 1);
    body = menu.items?.length ? menu.items.slice(start, start + room).map((item, offset) => {
      const label = menu.kind === 'todos' ? `[${item.done ? 'x' : ' '}] ${item.text}` : `${item.source}: ${item.name}  ${item.command}`;
      return `${start + offset === menu.index ? '›' : ' '} ${label}`;
    }) : [menu.loading ? 'Loading tasks…' : menu.error || (menu.kind === 'todos' ? 'No to-dos. Press n to add one.' : 'No project tasks found.')];
  } else {
    const rows = wrapPanelText(menu.answer || (menu.busy ? 'Asking AI…' : 'No answer returned.'), width);
    const max = Math.max(0, rows.length - room);
    start = Math.min(Math.max(0, menu.offset || 0), max);
    body = rows.slice(start, start + room);
  }
  const lines = [];
  if (height >= 3) lines.push((theme?.masthead || '') + fit(` ${title}${menu.busy ? ' …' : ''}`, width));
  for (let i = 0; i < room; i++) {
    const focused = editing || listing && start + i === menu.index && Boolean(menu.items?.length);
    lines.push((focused ? theme?.selected || '' : theme?.shell || '') + fit(body[i] || '', width));
  }
  if (height >= 2) lines.push((theme?.chrome || '') + fit(footer, width));
  return { menu, lines: lines.slice(0, height), targets: [] };
}
