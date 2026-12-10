import { el, button, dialogForm, showError, keyLabel } from './dom.js';
import { paneLeaves, splitPane, removePane } from '../session-state.js';
import { createPane } from './panes.js';
import { reorderWithMotion, collapseRow } from './motion.js';

export function createWorkspace(app, root) {
  const tabs = []; const panes = new Map();
  const sidebar = el('aside', 'tab-sidebar'); sidebar.setAttribute('aria-label', 'Terminal tabs');
  const bar = el('div', 'sidebar-heading'); bar.append(el('span', '', 'Workspace'), el('kbd', '', `${keyLabel('new-tab')} new tab`));
  const list = el('div', 'tab-list'); list.setAttribute('role', 'tablist'); list.setAttribute('aria-orientation', 'vertical');
  const indicator = el('span', 'tab-indicator'); indicator.setAttribute('aria-hidden', 'true'); list.append(indicator);
  const tabRows = new Map();
  const bottom = el('div', 'sidebar-bottom'); bottom.append(button('Command palette', () => app.palette.open(), { glyph: 'search', title: `Command palette  ${keyLabel('palette')}` }), button('Settings', () => window.omen.app.openSettings(), { glyph: 'settings', title: `Settings  ${keyLabel('settings')}` }));
  sidebar.append(bar, list, bottom);
  const center = el('main', 'workspace'); center.id = 'workspace';
  const area = el('div', 'pane-area'); center.append(area);
  root.append(sidebar, center);
  let active = null; let activePaneId = null; let zoomed = null; let saveTimer;
  function activeTab() { return tabs.find((tab) => tab.id === active); }
  function activePane() { return panes.get(activePaneId); }
  function paneTab(id) { return tabs.find((tab) => paneLeaves(tab.layout).some((leaf) => leaf.id === id)); }
  function state() {
    function layout(node) { return node.type === 'pane' ? { type: 'pane', id: node.id, cwd: panes.get(node.id)?.cwd ?? node.cwd } : { ...node, first: layout(node.first), second: layout(node.second) }; }
    return { tabs: tabs.map((tab) => ({ id: tab.id, title: tab.title, layout: layout(tab.layout) })), active };
  }
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { window.omen.app.saveSession(state()).catch(showError); }, 300); }
  function renderTabs() {
    for (const [id, row] of tabRows) if (!tabs.some((tab) => tab.id === id)) { row.remove(); tabRows.delete(id); }
    reorderWithMotion(list, () => tabs.forEach((tab, index) => {
      if (tab.closing) return;
      const leaf = paneLeaves(tab.layout).map((value) => panes.get(value.id)).find(Boolean);
      const running = paneLeaves(tab.layout).some((node) => panes.get(node.id)?.running);
      const status = running ? 'Running' : tab.attention === 'error' || leaf?.exitCode ? 'Failed' : 'Ready';
      const title = tab.title || leaf?.cwd.split(/[\\/]/).filter(Boolean).at(-1) || 'Home';
      let row = tabRows.get(tab.id);
      if (!row) {
        row = el('div', 'tab-row'); row.draggable = true; row.dataset.tab = tab.id; tabRows.set(tab.id, row);
        const select = button(title, () => selectTab(tab.id), { className: 'tab-select' }); select.replaceChildren();
        const line = el('span', 'tab-line'); line.append(el('span', 'status-dot'), el('span', 'tab-name')); select.append(line, el('span', 'tab-meta'));
        select.addEventListener('dblclick', () => renameTab(tab));
        select.addEventListener('keydown', (event) => {
          if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); moveTab(tab.id, event.key === 'ArrowUp' ? -1 : 1); }
          else if (['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); cycle(event.key === 'ArrowUp' ? -1 : 1); list.querySelector('[aria-selected="true"]')?.focus(); }
          else if (event.key === 'F2') renameTab(tab);
        });
        row.append(select, button('Close tab', () => closeTab(tab), { glyph: 'close', className: 'icon-button tab-close', title: `Close tab  ${keyLabel('close')}` }));
        row.addEventListener('dragstart', (event) => { event.dataTransfer.setData('application/cmdomen-tab', tab.id); event.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); });
        row.addEventListener('dragend', () => row.classList.remove('dragging'));
        row.addEventListener('dragover', (event) => { if (event.dataTransfer.types.includes('application/cmdomen-tab')) event.preventDefault(); });
        row.addEventListener('drop', (event) => { event.preventDefault(); const from = tabs.findIndex((value) => value.id === event.dataTransfer.getData('application/cmdomen-tab')); const to = tabs.indexOf(tab); if (from >= 0) { const [value] = tabs.splice(from, 1); tabs.splice(to, 0, value); renderTabs(); save(); } });
      }
      row.classList.toggle('active', tab.id === active); row.classList.toggle('attention-error', tab.attention === 'error'); row.classList.toggle('attention-success', tab.attention === 'success');
      const select = row.querySelector('.tab-select'); select.setAttribute('aria-label', `${title}, ${status}`); select.title = `${leaf?.cwd || title} · Option+↑/↓ to reorder`;
      select.setAttribute('role', 'tab'); select.setAttribute('aria-selected', String(tab.id === active)); select.tabIndex = tab.id === active ? 0 : -1;
      const dot = row.querySelector('.status-dot'); dot.className = `status-dot ${running ? 'running' : status === 'Failed' ? 'error' : 'ready'}`; dot.setAttribute('aria-hidden', 'true');
      row.querySelector('.tab-name').textContent = title;
      row.querySelector('.tab-meta').textContent = `${leaf?.branch ? `⑂ ${leaf.branch}` : window.omen.platform === 'win32' ? 'PowerShell' : 'zsh'} · ${status}${index < 9 ? `    ${keyLabel(`tab-${index + 1}`)}` : ''}`;
      const current = list.querySelectorAll('.tab-row')[index]; if (current !== row) list.insertBefore(row, current || null);
    }), '.tab-row');
    const selected = tabRows.get(active); indicator.hidden = !selected?.isConnected;
    if (selected?.isConnected) indicator.style.translate = `0 ${selected.offsetTop}px`;
    app.titlebar?.refresh();
  }
  function moveTab(id, delta) { const index = tabs.findIndex((tab) => tab.id === id); const target = Math.max(0, Math.min(tabs.length - 1, index + delta)); const [tab] = tabs.splice(index, 1); tabs.splice(target, 0, tab); renderTabs(); save(); }
  async function renameTab(tab) { const title = await dialogForm('Rename tab', tab.title, { label: 'Tab name' }); if (title !== null) { tab.title = title.slice(0, 80); renderTabs(); save(); } }
  function renderLayout() {
    area.replaceChildren();
    const tab = activeTab(); if (!tab) return;
    center.classList.toggle('has-splits', !zoomed && paneLeaves(tab.layout).length > 1);
    function walk(node) {
      if (node.type === 'pane') {
        const container = el('div', 'pane-slot');
        const pane = panes.get(node.id); if (pane) pane.mount(container);
        return container;
      }
      const container = el('div', `split-layout ${node.direction}`);
      const first = walk(node.first), second = walk(node.second);
      first.style.flex = `0 0 calc(${node.ratio * 100}% - 3px)`; second.style.flex = '1 1 0';
      const divider = el('div', 'split-divider'); divider.tabIndex = 0; divider.setAttribute('role', 'separator'); divider.setAttribute('aria-label', 'Resize split'); divider.setAttribute('aria-orientation', node.direction === 'horizontal' ? 'vertical' : 'horizontal');
      function ratio(value) { node.ratio = Math.max(0.15, Math.min(0.85, value)); first.style.flexBasis = `calc(${node.ratio * 100}% - 3px)`; divider.setAttribute('aria-valuenow', String(Math.round(node.ratio * 100))); }
      divider.addEventListener('pointerdown', (event) => { event.preventDefault(); divider.setPointerCapture(event.pointerId); });
      divider.addEventListener('pointermove', (event) => { if (!divider.hasPointerCapture(event.pointerId)) return; const box = container.getBoundingClientRect(); ratio(node.direction === 'horizontal' ? (event.clientX - box.x) / box.width : (event.clientY - box.y) / box.height); });
      divider.addEventListener('pointerup', () => save());
      divider.addEventListener('dblclick', () => { ratio(0.5); save(); });
      divider.addEventListener('keydown', (event) => { if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) { event.preventDefault(); ratio(node.ratio + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -0.05 : 0.05)); save(); } });
      container.append(first, divider, second); return container;
    }
    if (zoomed) { const slot = el('div', 'pane-slot zoomed'); panes.get(zoomed)?.mount(slot); area.append(slot); }
    else area.append(walk(tab.layout));
    for (const pane of panes.values()) { const visible = paneLeaves(tab.layout).some((node) => node.id === pane.id) && (!zoomed || pane.id === zoomed); window.omen.pty.visible({ id: pane.id, visible }).catch(() => {}); }
    focusPane(activePaneId ?? paneLeaves(tab.layout)[0]?.id);
  }
  function focusPane(id) {
    const target = panes.get(id); if (!target) return;
    const tab = paneTab(id); if (tab && tab.id !== active) { selectTab(tab.id, id); return; }
    if (zoomed && zoomed !== id) { zoomed = id; activePaneId = id; renderLayout(); return; }
    activePaneId = id;
    for (const pane of panes.values()) pane.element.classList.toggle('focused', pane.id === id);
    target.term.focus(); app.contextChanged(target); renderTabs();
  }
  async function newTab(cwd = activePane()?.cwd ?? app.home) {
    const pane = await createPane(cwd, app); panes.set(pane.id, pane);
    const tab = { id: crypto.randomUUID(), title: '', layout: { type: 'pane', id: pane.id, cwd }, attention: null };
    tabs.push(tab); active = tab.id; activePaneId = pane.id; zoomed = null; renderTabs(); renderLayout(); save();
    return pane;
  }
  function selectTab(id, paneId) { const tab = tabs.find((value) => value.id === id); if (!tab) return; active = id; tab.attention = null; zoomed = null; activePaneId = paneId || paneLeaves(tab.layout)[0]?.id; renderTabs(); renderLayout(); save(); }
  function cycle(delta) { const index = tabs.findIndex((tab) => tab.id === active); if (tabs.length) selectTab(tabs[(index + delta + tabs.length) % tabs.length].id); }
  async function split(direction, cwd = activePane()?.cwd ?? app.home) {
    const tab = activeTab(); if (!tab) return newTab(cwd);
    const pane = await createPane(cwd, app); panes.set(pane.id, pane);
    tab.layout = splitPane(tab.layout, activePaneId, { type: 'pane', id: pane.id, cwd }, direction);
    zoomed = null; activePaneId = pane.id; renderLayout(); renderTabs(); save(); return pane;
  }
  async function confirmRunning(values) { return !values.some((value) => value?.running) || window.omen.app.confirm({ message: 'Close and stop the running command?', detail: values.filter((value) => value?.running).map((value) => value.command).join('\n').slice(0, 1200) }); }
  async function closeTab(tab = activeTab(), exited = false) {
    if (!tab || tab.closing) return;
    const values = paneLeaves(tab.layout).map((node) => panes.get(node.id));
    if (!exited && !await confirmRunning(values)) return;
    tab.closing = true; await collapseRow(tabRows.get(tab.id)); tabRows.delete(tab.id);
    for (const pane of values) { if (!pane) continue; await window.omen.pty.close({ id: pane.id }).catch(() => {}); pane.dispose(); panes.delete(pane.id); }
    const index = tabs.indexOf(tab); tabs.splice(index, 1);
    if (active === tab.id) { active = tabs[Math.max(0, index - 1)]?.id ?? null; activePaneId = activeTab() ? paneLeaves(activeTab().layout)[0]?.id : null; }
    zoomed = null;
    if (!tabs.length) await newTab(); else { renderTabs(); renderLayout(); save(); }
  }
  async function closePane(id = activePaneId, exited = false) {
    const tab = paneTab(id), target = panes.get(id); if (!tab || !target) return;
    if (paneLeaves(tab.layout).length === 1) return closeTab(tab, exited);
    if (!exited && !await confirmRunning([target])) return;
    await window.omen.pty.close({ id }).catch(() => {}); target.dispose(); panes.delete(id); tab.layout = removePane(tab.layout, id); zoomed = null;
    if (activePaneId === id) activePaneId = paneLeaves(tab.layout)[0].id;
    renderTabs(); renderLayout(); save();
  }
  async function restore(saved) {
    for (const tab of saved?.tabs || []) {
      async function walk(node) {
        if (node.type !== 'pane') return { ...node, first: await walk(node.first), second: await walk(node.second) };
        let pane;
        try { pane = await createPane(node.cwd, app); } catch { pane = await createPane(app.home, app); }
        panes.set(pane.id, pane); return { type: 'pane', id: pane.id, cwd: pane.cwd };
      }
      tabs.push({ ...tab, layout: await walk(tab.layout) });
    }
    if (!tabs.length) await newTab(); else { active = tabs.some((tab) => tab.id === saved.active) ? saved.active : tabs[0].id; activePaneId = paneLeaves(activeTab().layout)[0].id; renderTabs(); renderLayout(); save(); }
  }
  function focusDirection(direction) {
    const current = activePane(); if (!current) return;
    const box = current.element.getBoundingClientRect(); const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const candidates = paneLeaves(activeTab().layout).map((node) => panes.get(node.id)).filter((pane) => pane.id !== activePaneId).map((pane) => { const rect = pane.element.getBoundingClientRect(); return { pane, dx: rect.x + rect.width / 2 - x, dy: rect.y + rect.height / 2 - y }; }).filter(({ dx, dy }) => direction === 'left' ? dx < -10 : direction === 'right' ? dx > 10 : direction === 'up' ? dy < -10 : dy > 10).sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
    if (candidates[0]) focusPane(candidates[0].pane.id);
  }
  window.omen.pty.onData(({ id, data, sequence }) => { const pane = panes.get(id); if (!pane) { window.omen.pty.ack({ id, sequence }); return; } pane.term.write(data, () => window.omen.pty.ack({ id, sequence })); });
  window.omen.pty.onExit(({ id }) => { if (panes.has(id)) closePane(id, true).catch(showError); });
  return { tabs, panes, sidebar, center, newTab, split, restore, activePane, activeTab, focusPane, focusDirection, closePane, closeTab, selectTab, cycle, renderTabs, save, state, moveTab, renameTab, zoom() { zoomed = zoomed ? null : activePaneId; renderLayout(); }, finished(pane, event) { const tab = paneTab(pane.id); if (tab?.id !== active && tab) tab.attention = event.code ? 'error' : 'success'; renderTabs(); } };
}
