import { terminalLine } from './display.js';
import { formatMetrics } from './metrics.js';
import { selectedColumns } from './selection.js';
import { renderPanel } from './panels.js';

export function layout(columns = 80, rows = 24) {
  const cols = Math.max(2, columns);
  const height = Math.max(1, rows);
  const rail = cols >= 32 && height >= 6 ? Math.min(26, Math.max(14, Math.floor(cols / 4))) : 0;
  const details = cols >= 100 && height >= 9 ? Math.min(30, Math.floor(cols / 4)) : 0;
  const header = height >= 4 ? 1 : 0;
  const footer = height >= 12 ? 3 : height >= 9 ? 2 : header;
  const terminalX = rail ? rail + 1 : 0;
  const terminalY = header;
  const terminalCols = cols - terminalX - (details ? details + 1 : 0);
  const terminalRows = height - terminalY - footer;
  return { cols, height, rail, details, header, footer, terminalX, terminalY, terminalCols, terminalRows };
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

export function readPaste(data) {
  if (data === 'paste=off') return { pending: false, lines: 0 };
  if (data === 'paste=on') return { pending: true, lines: 0 };
  const match = /^paste=on\|([1-9][0-9]{0,6})$/.exec(data);
  const lines = match?.[0] === data ? Number(match[1]) : 0;
  return lines > 0 && lines <= 1000000 ? { pending: true, lines } : null;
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

const hintTitle = (hint) => hint.source + (hint.total > 1 ? ` ${hint.index}/${hint.total}` : '');

export function tabShelf(size, tabs, activeTab, firstTab) {
  if (!size.rail || !tabs.length) return undefined;
  const { height, rail } = size;
  const tabHeight = 2;
  const gap = height >= 10 ? 1 : 0;
  const capacity = Math.floor((height - 3 + gap) / (tabHeight + gap));
  const maxStart = Math.max(0, tabs.length - capacity);
  const active = tabs.indexOf(activeTab);
  const start = Math.max(0, Math.min(firstTab ?? active - capacity + 1, maxStart));
  const add = { x: 2, y: 2, width: rail - 2, height: 1 };
  const visible = tabs.slice(start, start + capacity).map((tab, i) => {
    const y = add.y + add.height + i * (tabHeight + gap);
    return {
      tab, number: start + i + 1, x: add.x, y, width: add.width, height: tabHeight,
      close: { x: add.x + add.width - 3, y, width: 3, height: 1 },
    };
  });
  return { add, visible, start, maxStart, count: tabs.length };
}

function tabName(tab) {
  const { directory } = tab;
  return directory ? directory.slice(directory.lastIndexOf('/') + 1) || '/' : 'zsh';
}

function tabRows(size, { add, visible, start, maxStart, count }, activeTab, closingTab, theme) {
  const rows = [];
  const label = '[+ New tab]';
  rows[add.y - 1] = row(label.padStart(Math.floor((add.width + label.length) / 2)), add.width, theme?.tabAdd);
  for (const { tab, number, x, y, width, close } of visible) {
    const selected = tab === activeTab;
    const marker = selected ? '›' : ' ';
    const prefix = width >= 17 ? `${marker} ${number} ` : `${marker}${number} `;
    const state = !tab.ready ? '… Starting' : tab.atPrompt ? '○ Ready' : '● Running';
    const detailStyle = selected ? theme?.tabAccent : theme?.tabMuted;
    const closeStyle = closingTab === tab ? theme?.danger : detailStyle;
    rows[y - 1] = row(`${prefix}${tabName(tab)}`, close.x - x, selected ? theme?.tabCurrent : theme?.tab) +
      row(' × ', close.width, closeStyle);
    rows[y] = row(`   ${state}`, width, detailStyle);
  }
  rows[size.height - 1] = row(maxStart ? `${start + 1}–${start + visible.length} of ${count}` : 'Ctrl+] n', add.width, theme?.quiet);
  return rows;
}

function sessionContext(width, { menu, directory, branch, offset, atPrompt, theme, alternate, pastePending, ready }) {
  const state = menu ? 'Command palette' : offset ? 'Reading scrollback' : pastePending ? 'Paste staged' : atPrompt ? 'Ready for input'
    : alternate ? 'App running' : ready ? 'Running command' : 'Starting shell';
  const label = `  ● ${state}`;
  const git = branch ? `  |  Git ${branch}` : '';
  const space = width - label.length - 5;
  if (!directory || space < 5) return row(`${label}${git}`, width, theme?.chrome);
  const showGit = git.length <= space - Math.min(directory.length, 12);
  const pathWidth = space - (showGit ? git.length : 0);
  const path = directory.length > pathWidth ? `…${directory.slice(1 - pathWidth)}` : directory;
  return row(`${label}  |  ${path}${showGit ? git : ''}`, width, theme?.chrome);
}

function statsLabels(showStats, stats) {
  if (!showStats) return ['Live stats hidden'];
  if (!stats) return ['Sampling system stats…'];
  const { cpu, ram, disk } = formatMetrics(stats);
  return [`CPU ${cpu}`, `RAM ${ram}`, `Disk ${disk}`];
}

function detailsRows(width, branch, metrics, theme) {
  const labels = ['Git & Stats', '', branch ? `Git ${branch}` : 'No Git repository', '', ...metrics];
  return labels.map((label, index) =>
    row(`  ${label}`, width, index === 0 ? theme?.railTitle : theme?.rail));
}

function statusLine(width, { metrics, menu, offset, atPrompt, pastePending, pasteLines, hint, theme, commandStatus }) {
  if (!menu && commandStatus?.expiresAt > Date.now()) return row(`  ${commandStatus.text}`, width,
    commandStatus.error ? theme?.errorChrome : theme?.attention);
  const status = metrics.join('  ');
  const active = atPrompt && !menu && !offset;
  const suggestion = active && pastePending ? `${pasteLines ? `${pasteLines} ${pasteLines === 1 ? 'line' : 'lines'} pasted` : 'Paste staged'}. Enter to review; Backspace removes a chip.`
    : active && hint ? `${hintTitle(hint)}  /  ${hint.detail}` : active ? 'Try cd, git, or gh' : '';
  const combined = status && suggestion ? `${status}  |  ${suggestion}` : status || suggestion;
  const fits = combined.length <= width - 2;
  if (active && (pastePending || hint) && (!status || !fits)) {
    return row(`  ${suggestion}`, width, pastePending ? theme?.clipboard : theme?.attention);
  }
  return row(`  ${fits ? combined : status || suggestion}`, width, theme?.chrome);
}

export function paletteChoices(showStats, confirm, tabCount = 1, hasError = false) {
  return confirm ? [
    ['Keep working', 'Stay in this terminal workspace', 'back'],
    confirm === 'tab' ? ['Close tab', tabCount === 1 ? 'Close the last shell and return to your outer shell'
      : 'End this shell and its running command', 'close-tab']
      : ['Exit CmdOmen', 'Close all tabs and restore the original terminal', 'exit'],
  ] : [
    ['Return to shell', 'Close this palette and keep your current input', 'back'],
    [showStats ? 'Hide live stats' : 'Show live stats', 'Toggle CPU, memory, and free disk readings', 'stats'],
    ['New tab', 'Open zsh in the current folder (n)', 'new-tab'],
    ['Send Ctrl+] to the program', 'Forward the escape key to telnet or a console (c)', 'send-control'],
    ['Ask AI…', 'Ask a question without leaving the workspace (a)', 'ask-ai'],
    ...(hasError ? [['Explain last error', 'Explain the failed command and offer a fix (e)', 'explain-error']] : []),
    ['Tasks…', 'Insert a project task at the prompt for review (t)', 'tasks'],
    ['To-dos…', 'Track work for this project (o)', 'todos'],
    ...(tabCount > 1 ? [
      ['Previous tab', 'Switch tabs with [ and ]. Jump with 1–9.', 'previous-tab'],
      ['Next tab', 'Switch tabs with [ and ]. Jump with 1–9.', 'next-tab'],
      ['Close tab', 'Close the current tab (w)', 'confirm-tab'],
    ] : []),
    ['Exit CmdOmen', 'End this workspace and return to your outer shell (q)', 'confirm-exit'],
  ];
}

export function commandPalette(size, menu, showStats, theme, tabCount, closeNumber) {
  if (!menu) return undefined;
  if (menu.kind) return renderPanel(size, menu, theme);
  const { terminalCols: width, terminalRows: height } = size;
  const choices = paletteChoices(showStats, menu.confirm, tabCount, menu.hasError);
  const closeTitle = closeNumber ? `Close tab #${closeNumber}? ${tabName(menu.tab)}` : 'Close this tab?';
  const title = menu.confirm === 'tab' ? closeTitle : menu.confirm ? 'Exit this workspace?' : 'Command palette';
  const option = (index, cols) => {
    const focused = menu.index === index;
    const style = focused ? menu.confirm && index === 1 ? theme?.danger : theme?.selected : theme?.rail;
    return row(`${focused ? '›' : ' '}  ${choices[index][0]}`, cols, style);
  };
  const target = (index, x, y, cols) => ({
    action: choices[index][2], x: size.terminalX + x + 1, y: size.terminalY + y + 1, width: cols, height: 1,
  });
  if (width < 22 || height < 7) {
    const lines = height > 1 ? [row(title, width, theme?.masthead)] : [];
    const items = menu.confirm && height >= 3 ? [0, 1] : [menu.index];
    const targets = items.map((index) => {
      const hit = target(index, 0, lines.length, width);
      lines.push(option(index, width));
      return hit;
    });
    return { menu, lines, targets };
  }
  const box = Math.min(width - 2, 54);
  const inset = Math.floor((width - box) / 2);
  const content = box - 4;
  const blank = row('', width, theme?.shell);
  const room = (line) => ink(theme?.shell, ' '.repeat(inset)) + line + ink(theme?.shell, ' '.repeat(width - box - inset));
  const start = Math.max(0, menu.index - height + 3);
  const list = choices.slice(start, start + height - 2).map((_, index) =>
    inside(option(start + index, content), theme?.railEdge));
  const detail = words(choices[menu.index][1], content).map((line) => inside(row(line, content, theme?.quiet), theme?.railEdge));
  const body = [edge(box, title, theme?.railEdge, theme?.railTitle), ...list];
  if (body.length + detail.length + 2 <= height) {
    body.push(inside(row('', content, theme?.rail), theme?.railEdge), ...detail);
  }
  body.push(edge(box, '', theme?.railEdge));
  const top = Math.floor((height - body.length) / 2);
  const targets = list.map((_, index) => target(start + index, inset + 2, top + 1 + index, content));
  return { menu, lines: [...Array(top).fill(blank), ...body.map(room)], targets };
}

function toolbar(width, { offset, menu, atPrompt, hint, theme, rail, pastePending, notice, tabCount, activeNumber }) {
  const keys = menu ? [['↑↓', 'Select'], ['Enter', 'Choose'], ['Esc', 'Back'], ...(!menu.confirm ? [['n', 'New tab']] : [])] : offset
    ? [['Wheel', 'Scroll'], ['Shift+PgDn', 'Forward'], ['Type', 'Return to live']]
    : pastePending ? [['Enter', 'Review paste'], ['Backspace', 'Remove chip'], ['Ctrl+G', 'Discard all']]
      : [['Ctrl+]', 'Commands'], ...(atPrompt && hint ? [['Right', 'Insert'], ...(hint.total > 1 ? [['Alt+/', 'Next']] : [])] : []),
        ['Ctrl+R', 'History'], ['Ctrl+L', 'Clear'], ['Wheel', 'Scroll output']];
  const noticeStyle = notice?.error ? theme?.errorChrome : theme?.clipboard;
  const end = menu ? '' : notice ? `  ${notice.text}  ` : offset ? `  ${offset} lines back  `
    : tabCount > 1 ? `  Tab ${activeNumber}/${tabCount}  ` : '  exit  Leave  ';
  if (!menu && notice && !pastePending && width < end.length + 24) return row(`  ${notice.text}`, width, noticeStyle);
  if (!menu && offset && width < end.length + 24) return row(`${offset} lines back`, width, theme?.chrome);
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
  profile = 'local', theme, atPrompt, hint, pastePending, pasteLines = 0, selection, notice, activeTab, tabControls, tabCount = 1, activeNumber = 1,
  menuPanel = commandPalette(size, menu, showStats, theme, tabCount) }) {
  const { rail, details, header, footer, terminalCols, terminalRows } = size;
  const buffer = screen.buffer.active;
  const view = Math.max(0, buffer.baseY - offset);
  const lines = [];
  const cell = buffer.getNullCell();
  const tabLines = tabControls ? tabRows(size, tabControls, activeTab, menu?.tab, theme) : [];
  const divider = ink(theme?.railEdge, '│');
  const inset = ink(theme?.rail, ' ');
  const blankTab = rail ? row('', rail - 2, theme?.rail) : '';
  const metrics = footer >= 2 ? statsLabels(showStats, stats) : [];
  const right = details ? detailsRows(details, branch, metrics, theme) : [];
  const blankRight = details ? row('', details, theme?.rail) : '';
  const push = (main) => {
    const index = lines.length;
    const left = rail ? inset + (tabLines[index] ?? blankTab) + inset + divider : '';
    const sidebar = details ? divider + (right[index] ?? blankRight) : '';
    lines.push(left + main + sidebar);
  };

  if (header) {
    if (rail) tabLines[0] = row(`Tabs (${tabCount})`, rail - 2, theme?.railTitle);
    push(masthead(terminalCols, privateMode, profile, theme));
  }
  for (let i = 0; i < terminalRows; i++) {
    const main = menuPanel ? menuPanel.lines[i] ?? row('', terminalCols, theme?.shell)
      : terminalLine(buffer.getLine(view + i), terminalCols, cell, theme, true,
        selectedColumns(selection, view + i, terminalCols), buffer.type === 'normal');
    push(main);
  }

  if (footer >= 3) push(sessionContext(terminalCols, { menu, directory, branch: details ? undefined : branch, offset, atPrompt, theme,
    pastePending, ready: activeTab?.ready ?? !!directory, alternate: buffer.type === 'alternate' }));
  if (footer >= 2) {
    push(statusLine(terminalCols, { metrics: details ? [] : metrics, menu, offset, atPrompt, pastePending, pasteLines, hint, theme,
      commandStatus: activeTab?.commandStatus }));
  }
  if (footer) push(toolbar(terminalCols, { offset, menu, atPrompt, hint, theme, rail, pastePending, notice,
    tabCount, activeNumber }));
  return lines;
}
