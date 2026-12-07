import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { createWorkspace } from './tabs.js';
import { createPalette } from './palette.js';
import { createAIPanel } from './ai-panel.js';
import { createTasksPanel } from './tasks-panel.js';
import { createStatsPanel } from './stats-panel.js';
import { createSettings } from './settings.js';
import { getTheme, applyTheme } from './themes.js';
import { el, showError, dialogForm } from './dom.js';
import { destructiveCommand } from './safety.js';
import { shellQuote } from '../platform.js';

async function boot() {
  const initial = await window.omen.app.boot();
  if (new URLSearchParams(location.search).has('settings')) { createSettings(initial); return; }
  const root = document.querySelector('#app'); root.className = 'terminal-app';
  const app = {
    home: initial.home, settings: initial.settings, shortcuts: initial.shortcuts, dark: initial.dark, projectRoot: '', error: showError,
    get theme() { return getTheme(this.settings.appearance.theme, this.dark); },
    activePane: () => app.workspace?.activePane(),
    focusPane: (id) => app.workspace.focusPane(id),
    split: (direction) => app.workspace.split(direction),
    renderTabs: () => app.workspace?.renderTabs(),
    contextChanged(pane) {
      app.workspace?.save();
      if (pane.id !== app.activePane()?.id) return;
      app.tasks?.refresh().catch(showError); app.stats?.refresh();
    },
    finished(pane, event) { app.workspace.finished(pane, event); },
    remember(pane, command) {
      if (command.startsWith(' ') || /(?:key|token|secret|password)\s*[=:]/i.test(command)) return;
      const key = pane.cwd; const values = recent.get(key) || []; recent.set(key, [command, ...values.filter((value) => value !== command)].slice(0, 80));
    },
    recentForProject() { const cwd = app.activePane()?.cwd; const root = app.projectRoot || cwd; return [...new Set([...recent].filter(([key]) => key === root || key.startsWith(`${root}/`) || key === cwd).flatMap(([, values]) => values))].slice(0, 80); },
    async insert(command) {
      const pane = app.activePane(); if (!pane) return;
      pane.pasteLines = command.split('\n').length;
      await window.omen.pty.insert({ id: pane.id, command }); pane.term.focus();
    },
    async runTask(task) {
      const warning = destructiveCommand(task.command);
      const confirmation = warning ? await dialogForm('Review this task', '', { label: 'Type run to continue', confirm: 'Run', detail: `${warning}. ${task.command}` }) : '';
      if (warning && confirmation !== 'run') return;
      const pane = await app.workspace.split('horizontal', task.cwd);
      let attempts = 0;
      const timer = setInterval(() => {
        if (!app.workspace.panes.has(pane.id) || ++attempts > 100) { clearInterval(timer); return; }
        if (!pane.prompt) return;
        clearInterval(timer);
        window.omen.pty.runApproved({ id: pane.id, command: task.command, approved: true, confirmation }).catch(showError);
      }, 100);
    },
    explain(pane, block) { app.showContext('ai'); app.ai.explain(pane, block).catch(showError); },
    showContext(section) {
      context.hidden = false; root.classList.remove('context-hidden');
      for (const [key, node] of Object.entries(sections)) { node.hidden = key !== section; sectionButtons[key].setAttribute('aria-selected', String(key === section)); }
      if (section === 'ai') app.ai?.focus(); else if (section === 'tasks') app.tasks?.refresh(true).catch(showError);
      for (const pane of app.workspace.panes.values()) pane.scheduleFit();
    },
    async action(value) {
      const action = typeof value === 'string' ? value : value.type;
      const pane = app.activePane();
      if (action === 'focus-pane') return app.workspace.focusPane(value.id);
      if (action === 'error') return showError(value.message);
      if (action === 'editor') { const target = await app.workspace.split('horizontal'); const command = value.command.map(shellQuote).join(' '); const timer = setInterval(() => { if (target.prompt) { clearInterval(timer); window.omen.pty.runApproved({ id: target.id, command, approved: true }).catch(showError); } }, 100); return; }
      if (action === 'new-tab') return app.workspace.newTab();
      if (action === 'close') return app.workspace.closePane();
      if (action === 'split-right' || action === 'split-down') return app.workspace.split(action === 'split-right' ? 'horizontal' : 'vertical');
      if (action.startsWith('focus-')) return app.workspace.focusDirection(action.slice(6));
      if (action === 'zoom-pane') return app.workspace.zoom();
      if (action === 'previous-tab' || action === 'next-tab') return app.workspace.cycle(action === 'previous-tab' ? -1 : 1);
      if (/^tab-\d$/.test(action)) return app.workspace.selectTab(app.workspace.tabs[Number(action.slice(4)) - 1]?.id);
      if (action === 'toggle-tabs') { root.classList.toggle('tabs-hidden'); for (const pane of app.workspace.panes.values()) pane.scheduleFit(); return; }
      if (action === 'toggle-context') { context.hidden = !context.hidden; root.classList.toggle('context-hidden', context.hidden); for (const pane of app.workspace.panes.values()) pane.scheduleFit(); return; }
      if (action === 'find') return pane?.find.open();
      if (action === 'palette') return app.palette.open();
      if (action === 'ai' || action === 'tasks') return app.showContext(action);
      if (action === 'previous-block' || action === 'next-block') return pane?.blocks.jump(action === 'previous-block' ? -1 : 1);
      if (action === 'select-block') return pane?.blocks.select();
      if (action === 'clear-output') return window.omen.pty.write({ id: pane.id, data: '\x0c' });
      if (action === 'settings' || action === 'shortcuts') return window.omen.app.openSettings({ section: action === 'shortcuts' ? 'Shortcuts' : 'General' });
      if (action.startsWith('font-')) { const fontSize = action === 'font-reset' ? 13 : Math.max(9, Math.min(32, app.settings.appearance.fontSize + (action === 'font-up' ? 1 : -1))); return window.omen.settings.save({ appearance: { fontSize } }); }
    },
  };
  const recent = new Map();
  applyTheme(app.theme, app.settings.appearance.opacity);
  app.workspace = createWorkspace(app, root);
  const context = el('aside', 'context-sidebar'); context.setAttribute('aria-label', 'Project context');
  const selector = el('div', 'context-selector'); selector.setAttribute('role', 'tablist');
  const sections = {}, sectionButtons = {};
  for (const [id, name] of [['stats', 'Git & Stats'], ['tasks', 'Tasks'], ['ai', 'AI']]) {
    const button = el('button', '', name); button.setAttribute('role', 'tab'); button.setAttribute('aria-selected', String(id === 'stats')); button.id = `section-${id}`; button.setAttribute('aria-controls', `panel-${id}`); button.addEventListener('click', () => app.showContext(id)); selector.append(button); sectionButtons[id] = button;
    const panel = el('section', `context-section ${id}-section`); panel.id = `panel-${id}`; panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', button.id); panel.hidden = id !== 'stats'; sections[id] = panel;
  }
  context.append(selector, ...Object.values(sections)); root.append(context);
  app.tasks = createTasksPanel(app, sections.tasks); app.stats = createStatsPanel(app, sections.stats); app.ai = createAIPanel(app, sections.ai); app.palette = createPalette(app);
  window.omen.app.onAction((action) => app.action(action).catch(showError));
  window.omen.settings.onChange((settings) => { app.settings = settings; applyTheme(app.theme, settings.appearance.opacity); for (const pane of app.workspace.panes.values()) pane.applySettings(); });
  window.omen.app.onTheme((dark) => { app.dark = dark; applyTheme(app.theme, app.settings.appearance.opacity); for (const pane of app.workspace.panes.values()) pane.applySettings(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) app.activePane()?.term.focus();
    // Native menu accelerators handle the main shortcuts. These supplementary
    // keys reach xterm only when the menu has no matching accelerator.
    if (event.metaKey && event.key === '+') { event.preventDefault(); app.action('font-up').catch(showError); }
  });
  window.addEventListener('error', (event) => showError(event.message));
  window.addEventListener('unhandledrejection', (event) => { event.preventDefault(); showError(event.reason); });
  await app.workspace.restore(initial.session);
  app.stats.refresh();
  // A development-only handle gives the smoke runner real UI actions without
  // adding another privileged IPC channel or shipping a remote debug port.
  if (initial.smoke) window.__omenSmoke = app;
}

boot().catch((error) => { document.querySelector('#app').append(el('div', 'startup-error', `cmdOmen could not start: ${error.message}`)); showError(error); });
