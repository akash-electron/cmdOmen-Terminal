import { el, button, icon, showError, keyLabel, toast } from './dom.js';
import { reducedMotion } from './motion.js';
import { showUpdateDialog } from './update-dialog.js';

export function columnWidths({ width = 1380, tabsHidden = false, contextHidden = false, left, right } = {}) {
  const bounded = (value, fallback, min, max) => Math.round(Math.max(min, Math.min(max, Number.isFinite(value) ? value : fallback)));
  const available = Math.max(760, Number.isFinite(width) ? width : 1380);
  const tabs = tabsHidden ? 0 : bounded(left, available < 1100 ? 232 : 248, 232, Math.min(360, available - 248 - (contextHidden ? 0 : 272)));
  const context = contextHidden ? 0 : bounded(right, available < 1100 ? 280 : 312, 272, 440);
  // Preserve at least 248px for the terminal at the minimum supported width.
  return { left: tabs, right: Math.min(context, available - tabs - 248) };
}

export function titlebarColumns(state) {
  const { left, right } = columnWidths(state);
  return `${left}px minmax(0, 1fr) ${right}px`;
}

export function titlebarAction(preference) {
  if (String(preference).toLowerCase() === 'minimize') return 'minimize';
  if (String(preference).toLowerCase() === 'none') return 'none';
  return 'zoom';
}

export function createTitlebar(app, root, selector) {
  const header = el('header', 'unified-titlebar');
  const brand = el('div', 'titlebar-brand');
  const name = el('div', 'brand'); name.append(icon('omen'), el('span', '', 'cmdOmen'));
  brand.append(name, button('New tab', () => app.workspace.newTab(), { glyph: 'plus', className: 'icon-button', title: `New tab  ${keyLabel('new-tab')}` }));
  const center = el('div', 'titlebar-center');
  const location = el('span', 'workspace-location', 'Terminal');
  const branch = el('span', 'titlebar-branch');
  const actions = el('div', 'titlebar-actions');
  // Update pill: opens the update popup (release notes + restart / download).
  let latest = null;
  const update = button('Update', () => showUpdateDialog(latest), { glyph: 'arrow', className: 'update-pill' });
  update.hidden = true;
  let announced = '';
  function showUpdate(status) {
    const state = status?.state;
    update.hidden = !['available', 'downloading', 'ready'].includes(state);
    if (update.hidden) return;
    latest = status;
    const label = state === 'ready' ? 'Restart to update' : state === 'downloading' ? `Downloading ${status.version}${status.percent ? ` · ${status.percent}%` : ''}` : `Update ${status.version}`;
    update.lastChild.textContent = label;
    update.title = state === 'ready' ? `cmdOmen ${status.version} is downloaded. Restart to install it.` : state === 'downloading' ? 'Downloading the update in the background' : `cmdOmen ${status.version} is out.`;
    update.setAttribute('aria-label', label);
    // Pop up once per version when it is ready to install (or must be downloaded by hand).
    const key = `${state}:${status.version}`;
    if ((state === 'ready' || state === 'available') && announced !== key) {
      announced = key;
      if (document.hasFocus()) showUpdateDialog(status);
      else toast(`cmdOmen ${status.version} is available. Click “${label}” in the title bar.`);
    }
  }
  window.omen.updates.status().then(showUpdate).catch(() => {});
  window.omen.updates.onStatus(showUpdate);
  actions.append(update);
  actions.append(
    button('Find', () => app.action('find'), { glyph: 'search', className: 'icon-button', title: `Find in terminal  ${keyLabel('find')}` }),
    button('Ask AI', () => app.action('ai'), { glyph: 'spark', className: 'icon-button', title: `Ask AI  ${keyLabel('ai')}` }),
    button('Toggle tabs', () => app.action('toggle-tabs'), { glyph: 'sidebar', className: 'icon-button', title: `Toggle tabs  ${keyLabel('toggle-tabs')}` }),
    button('Toggle context', () => app.action('toggle-context'), { glyph: 'sidebarRight', className: 'icon-button', title: `Toggle context  ${keyLabel('toggle-context')}` }),
  );
  center.append(location, branch, actions);
  const right = el('div', 'titlebar-context'); right.append(selector);
  header.append(brand, center, right); root.prepend(header);
  header.addEventListener('dblclick', (event) => {
    if (!event.target.closest('button,input,textarea,select,[role=separator]')) window.omen.app.titlebarDoubleClick().catch(showError);
  });
  const layout = { width: window.innerWidth, tabsHidden: false, contextHidden: false };
  let fitTimer;
  function finish() {
    clearTimeout(fitTimer); root.classList.remove('sidebar-resizing'); app.layoutChanging = false;
    for (const pane of app.workspace.panes.values()) pane.scheduleFit();
  }
  function apply() {
    app.layoutChanging = true; clearTimeout(fitTimer);
    root.style.setProperty('--workspace-columns', titlebarColumns(layout));
    root.classList.toggle('tabs-hidden', layout.tabsHidden); root.classList.toggle('context-hidden', layout.contextHidden);
    app.workspace.sidebar.inert = layout.tabsHidden;
    const context = root.querySelector('.context-sidebar');
    if (layout.contextHidden && context.contains(document.activeElement)) app.activePane()?.term.focus();
    context.inert = layout.contextHidden; right.inert = layout.contextHidden;
    actions.children[2].setAttribute('aria-pressed', String(!layout.tabsHidden));
    actions.children[3].setAttribute('aria-pressed', String(!layout.contextHidden));
    fitTimer = setTimeout(finish, reducedMotion() ? 0 : 240);
  }
  root.addEventListener('transitionend', (event) => { if (event.target === root && event.propertyName === 'grid-template-columns' && !root.classList.contains('sidebar-resizing')) finish(); });
  for (const [side, node, direction] of [['left', app.workspace.sidebar, 1], ['right', root.querySelector('.context-sidebar'), -1]]) {
    const divider = el('div', `sidebar-resizer ${side}`); divider.tabIndex = 0; divider.setAttribute('role', 'separator'); divider.setAttribute('aria-orientation', 'vertical'); divider.setAttribute('aria-label', `Resize ${side === 'left' ? 'tabs' : 'context'} sidebar`);
    let drag;
    divider.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault(); divider.setPointerCapture(event.pointerId);
      drag = { x: event.clientX, width: columnWidths(layout)[side] }; app.layoutChanging = true; root.classList.add('sidebar-resizing');
    });
    divider.addEventListener('pointermove', (event) => {
      if (!drag) return;
      layout[side] = drag.width + (event.clientX - drag.x) * direction;
      root.style.setProperty('--workspace-columns', titlebarColumns(layout));
    });
    const end = () => { if (drag) { drag = null; finish(); } };
    divider.addEventListener('pointerup', end); divider.addEventListener('lostpointercapture', end);
    divider.addEventListener('dblclick', () => { delete layout[side]; apply(); });
    divider.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Home') delete layout[side]; else layout[side] = columnWidths(layout)[side] + (event.key === 'ArrowRight' ? 16 : -16) * direction;
      apply();
    });
    node.append(divider);
  }
  window.addEventListener('resize', () => { layout.width = window.innerWidth; apply(); });
  apply();
  return {
    refresh() {
      const pane = app.activePane(); location.textContent = pane?.cwd.replace(app.home, '~') || 'Terminal'; location.title = pane?.cwd || '';
      branch.replaceChildren(); branch.hidden = !pane?.branch;
      if (pane?.branch) branch.append(icon('branch'), document.createTextNode(pane.branch));
    },
    toggle(side) { layout[`${side}Hidden`] = !layout[`${side}Hidden`]; apply(); },
    showContext() { if (layout.contextHidden) { layout.contextHidden = false; apply(); } },
  };
}
