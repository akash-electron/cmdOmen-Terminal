import { el, icon } from './dom.js';
import { themes } from './themes.js';
import { closeDialog } from './motion.js';

export function fuzzyScore(query, text) {
  const needle = query.toLocaleLowerCase().trim(), haystack = text.toLocaleLowerCase();
  if (!needle) return 0;
  let position = -1, score = 0, previous = -2;
  for (const char of needle) {
    const found = haystack.indexOf(char, position + 1); if (found < 0) return -Infinity;
    score += 10 + (found === previous + 1 ? 12 : 0) + (found === 0 || /[\s/_.-]/.test(haystack[found - 1]) ? 8 : 0) - (found - position - 1);
    previous = found; position = found;
  }
  return score - haystack.length * 0.02;
}

export function filterEntries(query, entries) {
  const prefix = /^[>#!@]/.test(query) ? query[0] : '';
  const text = prefix ? query.slice(1).trim() : query.trim();
  const type = { '>': 'action', '!': 'task', '@': 'tab' }[prefix];
  return entries.filter((entry) => !type || entry.type === type).map((entry) => ({ ...entry, score: fuzzyScore(text, `${entry.label} ${entry.detail || ''}`) })).filter((entry) => Number.isFinite(entry.score)).sort((a, b) => b.score - a.score).slice(0, 60);
}

export function createPalette(app) {
  const dialog = el('dialog', 'palette'); dialog.setAttribute('aria-label', 'Command palette');
  const header = el('div', 'palette-input'); header.append(icon('search'));
  const input = el('input'); input.placeholder = 'Search commands, tabs, tasks…'; input.setAttribute('aria-label', 'Search actions, tabs and tasks'); input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-controls', 'palette-results');
  header.append(input, el('kbd', '', 'esc'));
  const list = el('div', 'palette-results'); list.id = 'palette-results'; list.setAttribute('role', 'listbox');
  const help = el('footer', 'palette-help', '> Actions    # Ask AI    ! Tasks    @ Tabs'); dialog.append(header, list, help); document.body.append(dialog);
  let entries = [], selected = 0, previous;
  function available() {
    return [
      ...app.shortcuts.filter(([, , action]) => !['quake', 'focus-pane', 'switch-tab'].includes(action)).map(([label, shortcut, action]) => ({ type: 'action', label, detail: shortcut, run: () => app.action(action) })),
      { type: 'action', label: 'Rename tab', detail: 'Double-click tab', run: () => app.workspace.renameTab(app.workspace.activeTab()) },
      { type: 'action', label: 'Move tab up', detail: 'Option+Up in sidebar', run: () => app.workspace.moveTab(app.workspace.activeTab().id, -1) },
      { type: 'action', label: 'Move tab down', detail: 'Option+Down in sidebar', run: () => app.workspace.moveTab(app.workspace.activeTab().id, 1) },
      { type: 'action', label: 'Current block actions', detail: 'Copy, re-run, explain, share PNG', run: () => app.activePane()?.blocks.show() },
      ...app.workspace.tabs.map((tab) => ({ type: 'tab', label: tab.title || app.workspace.panes.get(tab.layout.id)?.cwd.split(/[\\/]/).at(-1) || 'Terminal tab', detail: 'Switch tab', run: () => app.workspace.selectTab(tab.id) })),
      ...app.tasks.items.map((task) => ({ type: 'task', label: task.name, detail: task.command, run: () => app.runTask(task) })),
      ...app.recentForProject().map((command) => ({ type: 'recent', label: command, detail: 'Insert recent command', run: () => app.insert(command) })),
      ...Object.entries(themes).map(([id, theme]) => ({ type: 'theme', label: `Theme: ${theme.name}`, run: () => window.omen.settings.save({ appearance: { theme: id } }) })),
      { type: 'theme', label: 'Theme: System', run: () => window.omen.settings.save({ appearance: { theme: 'system' } }) },
      ...['General', 'Appearance', 'Terminal', 'AI', 'Shortcuts', 'Privacy'].map((label) => ({ type: 'settings', label: `${label} settings`, run: () => window.omen.app.openSettings({ section: label }) })),
    ];
  }
  function render() {
    entries = input.value.startsWith('#') ? [{ type: 'ai', label: input.value.slice(1).trim() || 'Ask about this terminal', detail: 'Ask AI', run: () => app.ai.ask(input.value.slice(1).trim()) }] : filterEntries(input.value, available());
    selected = Math.max(0, Math.min(selected, entries.length - 1)); list.replaceChildren();
    if (!entries.length) list.append(el('p', 'empty', 'No matches. Try a command, task, or tab name.'));
    entries.forEach((entry, index) => {
      const row = el('div', `palette-row${index === selected ? ' selected' : ''}`); row.setAttribute('role', 'option'); row.id = `palette-option-${index}`; row.setAttribute('aria-selected', String(index === selected));
      row.append(icon(entry.type === 'task' ? 'play' : entry.type === 'tab' ? 'terminal' : entry.type === 'ai' ? 'spark' : 'arrow'), el('span', 'palette-label', entry.label), el('span', 'palette-detail', entry.detail || entry.type));
      row.addEventListener('pointermove', () => { if (selected !== index) { selected = index; render(); } });
      row.addEventListener('click', () => run()); list.append(row);
    });
    input.setAttribute('aria-activedescendant', `palette-option-${selected}`); list.children[selected]?.scrollIntoView({ block: 'nearest' });
  }
  async function close() { await closeDialog(dialog); previous?.focus(); }
  async function run() { const entry = entries[selected]; if (entry) { await close(); try { await entry.run(); } catch (error) { app.error(error); } } }
  input.addEventListener('input', () => { selected = 0; render(); });
  input.addEventListener('keydown', (event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % Math.max(1, entries.length); render(); } else if (event.key === 'Enter') { event.preventDefault(); run(); } });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  return { open(prefix = '') { previous = document.activeElement; input.value = prefix; selected = 0; if (!dialog.open) dialog.showModal(); render(); input.focus(); } };
}
