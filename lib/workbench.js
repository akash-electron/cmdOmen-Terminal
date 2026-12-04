import { terminalLine } from './display.js';
import { formatMetrics, formatStatus } from './metrics.js';
import { selectedColumns } from './selection.js';

export function layout(columns = 80, rows = 24) {
  const cols = Math.max(2, columns);
  const height = Math.max(1, rows);
  const framed = cols >= 42 && height >= 10;
  const rail = framed && cols >= 92 && height >= 19 ? Math.min(34, Math.max(26, Math.floor(cols / 4))) : 0;
  const header = height >= 4 ? 1 : 0;
  const footer = rail ? 1 : height >= 12 ? 3 : height >= 8 ? 2 : header;
  const terminalX = framed ? 3 : 0;
  const terminalY = header + (framed ? 2 : 0);
  const terminalCols = cols - terminalX * 2 - (rail ? rail + 2 : 0);
  const terminalRows = height - terminalY - footer - (framed ? 1 : 0);
  return { cols, height, framed, rail, header, footer, terminalX, terminalY, terminalCols, terminalRows };
}

const sources = new Map([
  ['folder', 'Folder'], ['project', 'Project history'], ['history', 'Command history'],
  ['git', 'Git'], ['github', 'GitHub'], ['unix', 'Unix'], ['linux', 'Linux'],
]);

export function readHint(data) {
  const match = /^hint=(folder|project|history|git|github|unix|linux)\|([1-9][0-9]?)\|([1-9][0-9]?)\|([a-zA-Z0-9 .,/+-]{0,64})$/.exec(data);
  if (!match || Number(match[2]) > Number(match[3])) return null;
  const [, type, index, total, detail] = match;
  return { source: sources.get(type), index: Number(index), total: Number(total), detail };
}

export function readDirectory(data) {
  if (!data.startsWith('cwd=') || data.length < 5 || data.length > 244) return null;
  // The fixed-column rail uses single-cell glyphs. The shell retains the actual path.
  return data.slice(4).replace(/[^\x20-\x7e]/gu, '?');
}

function fit(text, width) {
  if (text.length <= width) return text;
  return width < 4 ? text.slice(0, width) : `${text.slice(0, width - 1)}…`;
}

const ink = (style, text) => (style ?? '') + text;
const row = (text, width, style) => ink(style, fit(text, width).padEnd(width));

function masthead(cols, privateMode, profile, theme) {
  if (cols < 13) return row(' CmdOmen', cols, theme?.masthead);
  const emblem = ' ◈ ';
  const brand = ' CmdOmen ';
  const user = cols >= 18 ? ` @${fit(profile, Math.min(24, cols - 16))} ` : '';
  const gap = cols - emblem.length - brand.length - user.length;
  const mode = privateMode ? 'Private zsh' : 'Local zsh';
  const labels = gap >= 28 ? ` / Workbench    ${mode}` : gap >= mode.length + 2 ? ` ${mode}` : '';
  return ink(theme?.brand, emblem) + ink(theme?.masthead, brand) + row(labels, gap, theme?.chrome) + ink(theme?.profile, user);
}

function edge(width, label, border, title) {
  if (!label) return ink(border, `╰${'─'.repeat(width - 2)}╯`);
  const tag = ` ${fit(label, width - 5)} `;
  return ink(border, '╭─') + ink(title, tag) + ink(border, `${'─'.repeat(width - tag.length - 3)}╮`);
}

const inside = (text, border) => ink(border, '│ ') + text + ink(border, ' │');

function words(text, width) {
  const lines = [];
  for (const part of text.split(' ')) {
    const index = lines.length - 1;
    if (index >= 0 && lines[index].length + part.length + 1 <= width) lines[index] += ` ${part}`;
    else lines.push(fit(part, width));
  }
  return lines;
}

function meter(width, label, value, fraction, theme) {
  const text = `${label} ${value}`;
  const blocks = 6;
  if (!Number.isFinite(fraction) || text.length + blocks + 2 > width) return row(text, width, theme?.rail);
  const used = Math.round(Math.max(0, Math.min(1, fraction)) * blocks);
  return row(text, width - blocks, theme?.rail) + ink(theme?.shortcut, '─'.repeat(used)) +
    ink(theme?.railEdge, '┄'.repeat(blocks - used));
}

const hintTitle = (hint) => hint.source + (hint.total > 1 ? ` ${hint.index}/${hint.total}` : '');

function sessionRail(width, height, { menu, directory, branch, offset, atPrompt, hint, stats, showStats, theme, alternate, pastePending }) {
  const state = menu ? 'Command palette' : offset ? 'Reading scrollback' : pastePending ? 'Paste staged' : atPrompt ? 'Ready for input'
    : alternate ? 'App running' : directory ? 'Running command' : 'Starting shell';
  const here = directory?.length > width ? `…${directory.slice(1 - width)}` : directory || 'Locating shell…';
  const rule = ink(theme?.railEdge, '─'.repeat(width));
  const label = (text) => row(text, width, theme?.railTitle);
  const quiet = (text) => row(text, width, theme?.quiet);
  const blank = quiet('');
  const readouts = stats ? formatMetrics(stats) : { cpu: '--', ram: '--', disk: '--' };
  const system = showStats ? [
    meter(width, 'CPU', readouts.cpu, stats?.cpuPercent == null ? NaN : stats.cpuPercent / 100, theme),
    meter(width, 'RAM', readouts.ram, stats?.memory.usedBytesEstimate / stats?.memory.totalBytes, theme),
    meter(width, 'Disk', readouts.disk, stats?.disk?.availableBytes / stats?.disk?.totalBytes, theme),
  ] : [quiet('Live stats hidden'), blank, blank];
  const next = atPrompt && !menu && !offset
    ? pastePending ? words('Review before running', width).map(quiet)
      : hint ? [row(hintTitle(hint), width, theme?.attention), ...words(hint.detail, width).map(quiet)]
        : words('Try cd, git, or gh', width).map(quiet)
    : [quiet('Available at the prompt')];
  return [
    row(`● ${state}`, width, atPrompt && !menu && !offset ? pastePending ? theme?.clipboard : theme?.ready : theme?.quiet),
    ...(height >= 20 ? [blank] : []),
    label('Directory'), row(here, width, theme?.rail), quiet(branch ? `Git ${branch}` : 'No Git branch'),
    rule, label('System'), ...system,
    rule, label(pastePending && !menu && !offset ? 'Clipboard paste' : 'Suggestion'), ...next,
  ];
}

export function paletteChoices(showStats, confirm) {
  return confirm ? [
    ['Keep working', 'Stay in this terminal workspace'],
    ['Exit CmdOmen', 'Close zsh and restore the original terminal'],
  ] : [
    ['Return to shell', 'Close this palette and keep your current input'],
    [showStats ? 'Hide live stats' : 'Show live stats', 'Toggle CPU, memory, and free disk readings'],
    ['Exit CmdOmen', 'End this workspace and return to your outer shell'],
  ];
}

function palette(width, height, menu, showStats, theme) {
  const choices = paletteChoices(showStats, menu.confirm);
  const title = menu.confirm ? 'Exit this workspace?' : 'Command palette';
  if (width < 22 || height < 7) {
    const lines = [row(title, width, theme?.masthead), row(`› ${choices[menu.index][0]}`, width, theme?.selected)];
    return height === 1 ? lines.slice(1) : lines;
  }
  const box = Math.min(width - 2, 54);
  const inset = Math.floor((width - box) / 2);
  const content = box - 4;
  const blank = row('', width, theme?.shell);
  const room = (line) => ink(theme?.shell, ' '.repeat(inset)) + line + ink(theme?.shell, ' '.repeat(width - box - inset));
  const list = choices.map(([name], i) => {
    const focused = menu.index === i;
    const style = focused ? menu.confirm && i === 1 ? theme?.danger : theme?.selected : theme?.rail;
    return inside(row(`${focused ? '›' : ' '}  ${name}`, content, style), theme?.railEdge);
  });
  const detail = words(choices[menu.index][1], content).map((line) => inside(row(line, content, theme?.quiet), theme?.railEdge));
  const body = [edge(box, title, theme?.railEdge, theme?.railTitle), ...list];
  if (body.length + detail.length + 2 <= height) {
    body.push(inside(row('', content, theme?.rail), theme?.railEdge), ...detail);
  }
  body.push(edge(box, '', theme?.railEdge));
  const top = Math.floor((height - body.length) / 2);
  return [...Array(top).fill(blank), ...body.map(room)];
}

function toolbar(width, { offset, menu, atPrompt, hint, theme, rail, pastePending, notice }) {
  const keys = menu ? [['↑↓', 'Select'], ['Enter', 'Choose'], ['Esc', 'Back']] : offset
    ? [['Wheel', 'Scroll'], ['Shift+PgDn', 'Forward'], ['Type', 'Return to live']]
    : pastePending ? [['Enter', 'Review paste'], ['Ctrl+G', 'Discard']]
      : [['Ctrl+]', 'Commands'], ...(atPrompt && hint ? [['Right', 'Insert'], ...(hint.total > 1 ? [['Alt+/', 'Next']] : [])] : []),
        ['Ctrl+R', 'History'], ['Ctrl+L', 'Clear'], ['Wheel', 'Scroll output']];
  const noticeStyle = notice?.error ? theme?.errorChrome : theme?.clipboard;
  const end = menu ? '' : notice ? `  ${notice.text}  ` : offset ? `  ${offset} lines back  ` : '  exit  Leave  ';
  if (!menu && notice && !pastePending && width < end.length + 24) return row(`  ${notice.text}`, width, noticeStyle);
  const badge = end.length && width >= end.length + 24 ? end : '';
  const limit = width - badge.length;
  let left = '';
  let used = 0;
  for (const [key, label] of keys) {
    if (used + key.length + label.length + 3 > limit) break;
    left += ink(theme?.chrome, '  ') + ink(theme?.shortcut, key) + ink(theme?.chrome, ` ${label}`);
    used += key.length + label.length + 3;
  }
  if (!used && width >= 8 && !menu) {
    const short = fit(' Ctrl+] ', limit);
    left = ink(theme?.shortcut, short);
    used = short.length;
  }
  return left + ink(theme?.chrome, ' '.repeat(limit - used)) + ink(notice ? noticeStyle : rail ? theme?.masthead : theme?.chrome, badge);
}

export function workspaceLines({ size, screen, offset = 0, menu, showStats, stats, branch, directory, privateMode,
  profile = 'local', theme, atPrompt, hint, pastePending, selection, notice }) {
  const { cols, framed, rail, header, footer, terminalCols, terminalRows } = size;
  const buffer = screen.buffer.active;
  const view = Math.max(0, buffer.baseY - offset);
  const lines = [];
  const cell = buffer.getNullCell();
  const shelf = rail ? sessionRail(rail - 4, terminalRows, { menu, directory, branch, offset, hint, atPrompt, stats,
    showStats, theme, pastePending, alternate: buffer.type === 'alternate' }) : [];
  const modal = menu ? palette(terminalCols, terminalRows, menu, showStats, theme) : undefined;
  const margin = ink(theme?.shell, ' ');
  const frame = (main, side) => margin + main + (rail ? ink(theme?.shell, '  ') + side : '') + margin;
  const mainWidth = terminalCols + 4;

  if (header) lines.push(masthead(cols, privateMode, profile, theme));
  if (framed) {
    lines.push(row('', cols, theme?.shell));
    const title = offset ? `Terminal / ${offset} lines back` : buffer.type === 'alternate' ? 'Terminal app' : 'Terminal';
    lines.push(frame(edge(mainWidth, title, theme?.shellEdge, theme?.frameTitle),
      rail ? edge(rail, 'Session', theme?.railEdge, theme?.railTitle) : ''));
  }
  for (let i = 0; i < terminalRows; i++) {
    const main = modal ? modal[i] ?? row('', terminalCols, theme?.shell)
      : terminalLine(buffer.getLine(view + i), terminalCols, cell, theme, framed,
        selectedColumns(selection, view + i, terminalCols), buffer.type === 'normal');
    lines.push(framed ? frame(inside(main, theme?.shellEdge), rail ? inside(shelf[i] ?? row('', rail - 4, theme?.rail), theme?.railEdge) : '') : main);
  }
  if (framed) lines.push(frame(edge(mainWidth, '', theme?.shellEdge), rail ? edge(rail, '', theme?.railEdge) : ''));

  if (footer >= 2) {
    const status = showStats ? stats ? formatStatus(stats) : 'Sampling system stats…' : 'Live stats hidden';
    const git = branch && status.length + branch.length + 12 <= cols ? `  |  git ${branch}` : '';
    lines.push(row(`  ${status}${git}`, cols, theme?.chrome));
  }
  if (footer >= 3) {
    const active = atPrompt && !menu && !offset;
    const text = active && pastePending ? 'Paste staged. Review before running.'
      : active && hint ? `${hintTitle(hint)}  /  ${hint.detail}` : active ? 'Try cd, git, or gh' : '';
    lines.push(row(`  ${text}`, cols, active && pastePending ? theme?.clipboard : active && hint ? theme?.attention : theme?.quiet));
  }
  if (footer) lines.push(toolbar(cols, { offset, menu, atPrompt, hint, theme, rail, pastePending, notice }));
  return lines;
}
