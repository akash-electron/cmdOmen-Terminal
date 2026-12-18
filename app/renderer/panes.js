import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { LigaturesAddon } from '@xterm/addon-ligatures';
import { parseOsc } from '../protocol.js';
import { terminalTheme, defaultTerminalFont } from './themes.js';
import { attachBlocks } from './blocks.js';
import { attachListings } from './listing.js';
import { createFind } from './find.js';
import { shellQuote } from '../platform.js';
import { createLoader } from './loader.js';
import { el, button, icon, showError, copy, dialogForm, writeClipboard, keyLabel } from './dom.js';
import { destructiveCommand } from './safety.js';
import { terminalKeyHandler, copySelection } from './editing.js';
import { cellAt, clickToMove } from './click-to-move.js';
import { setVisible } from './motion.js';

export async function createPane(cwd, app) {
  const result = await window.omen.pty.create({ cwd });
  const pane = { ...result, prompt: false, running: false, branch: '', command: '', disposables: [], git: null };
  pane.element = el('section', 'pane'); pane.element.dataset.pane = pane.id; pane.element.setAttribute('aria-label', `Terminal in ${cwd}`);
  const header = el('header', 'pane-header');
  pane.title = el('span', 'pane-path', cwd.replace(app.home, '~'));
  pane.stateLabel = el('span', 'pane-state', window.omen.platform === 'win32' ? 'Starting PowerShell' : 'Starting zsh');
  header.append(icon('terminal'), pane.title, pane.stateLabel, button('Block actions', () => pane.blocks.show(), { glyph: 'copy', className: 'icon-button' }), button('Split right', () => app.split('horizontal'), { glyph: 'split', className: 'icon-button', title: `Split right  ${keyLabel('split-right')}` }), button('Close pane', () => app.workspace.closePane(pane.id), { glyph: 'close', className: 'icon-button', title: `Close pane  ${keyLabel('close')}` }));
  pane.host = el('div', 'terminal-host');
  pane.terminalHost = el('div', 'terminal'); pane.host.append(pane.terminalHost);
  const footer = el('footer', 'pane-footer'); pane.hint = el('span', 'hint-pill'); pane.hint.hidden = true;
  pane.branchLabel = el('span', 'muted'); footer.append(pane.hint, pane.branchLabel);
  pane.paste = el('div', 'paste-chip'); pane.paste.hidden = true; pane.paste.setAttribute('role', 'status');
  pane.element.append(header, pane.host, pane.paste, footer);
  const appearance = app.settings.appearance;
  const term = new Terminal({ allowProposedApi: true, fontFamily: appearance.fontFamily || defaultTerminalFont, fontSize: appearance.fontSize, lineHeight: appearance.lineHeight, fontWeight: 400, fontWeightBold: 700, letterSpacing: 0, cursorStyle: appearance.cursorStyle, cursorBlink: appearance.cursorBlink ?? true, scrollback: app.settings.terminal.scrollback, theme: terminalTheme(app.theme), allowTransparency: true, screenReaderMode: !!app.accessibility, smoothScrollDuration: 90, cursorInactiveStyle: 'outline', macOptionIsMeta: window.omen.platform === 'darwin', minimumContrastRatio: 4.5, overviewRulerWidth: 8 });
  pane.term = term;
  term.options.theme = terminalTheme(app.theme, appearance.opacity);
  pane.fitAddon = new FitAddon(); pane.search = new SearchAddon();
  term.loadAddon(pane.fitAddon); term.loadAddon(pane.search); term.loadAddon(new Unicode11Addon()); term.unicode.activeVersion = '11';
  const hover = el('div', 'link-hover'); hover.hidden = true; pane.host.append(hover);
  let hoverTimer;
  function linkHover(_event, uri) {
    clearTimeout(hoverTimer); hover.hidden = false; hover.replaceChildren(button('Open link', () => window.omen.app.openLink({ url: uri }), { glyph: 'link' }), el('span', '', uri.slice(0, 100)));
  }
  term.loadAddon(new WebLinksAddon((event, uri) => { if (window.omen.platform === 'win32' ? event.ctrlKey : event.metaKey) window.omen.app.openLink({ url: uri }).catch(showError); }, { hover: linkHover, leave: () => { hoverTimer = setTimeout(() => { hover.hidden = true; }, 300); } }));
  hover.addEventListener('mouseenter', () => clearTimeout(hoverTimer)); hover.addEventListener('mouseleave', () => { hover.hidden = true; });
  term.registerLinkProvider({ provideLinks(lineNumber, callback) {
    const line = term.buffer.active.getLine(lineNumber - 1)?.translateToString(true) ?? '';
    const links = [];
    const pattern = /(?:~[\\/]|[A-Za-z]:[\\/]|\\\\[^\\/\s]+[\\/]|\/|\.{1,2}[\\/])?(?:[\w.@-]+[\\/])*[\w.@-]+\.[a-zA-Z\d]{1,12}(?::\d{1,7})?(?::\d{1,5})?/g;
    let match;
    while ((match = pattern.exec(line))) {
      if (line.slice(Math.max(0, match.index - 8), match.index).includes('://')) continue;
      const reference = match[0];
      links.push({ range: { start: { x: match.index + 1, y: lineNumber }, end: { x: match.index + reference.length, y: lineNumber } }, text: reference, activate: (event) => { if (window.omen.platform === 'win32' ? event.ctrlKey : event.metaKey) window.omen.app.openPath({ id: pane.id, reference }).catch(showError); } });
    }
    callback(links);
  } });
  pane.blocks = attachBlocks(pane, { rerun: async (command) => {
    const warning = destructiveCommand(command);
    const confirmation = warning ? await dialogForm('Review this command', '', { label: 'Type run to continue', confirm: 'Run', detail: `${warning}. ${command}` }) : '';
    if (warning && confirmation !== 'run') return;
    await window.omen.pty.runApproved({ id: pane.id, command, approved: true, confirmation }); term.focus();
  }, explain: (block) => app.explain(pane, block) });
  function openFolder(path) {
    if (!pane.prompt || pane.running) { showError(new Error('Wait for the prompt')); return; }
    const command = window.omen.platform === 'win32' ? `Set-Location -LiteralPath ${shellQuote(path, 'win32')}; ls` : `cd -- ${shellQuote(path, 'darwin')} && ls`;
    return window.omen.pty.runApproved({ id: pane.id, command, approved: true }).then(() => term.focus()).catch(showError);
  }
  function openFile(path) {
    return window.omen.app.openPath({ id: pane.id, reference: path }).catch(showError);
  }
  pane.find = createFind(pane);
  pane.listings = attachListings(pane, term, { openFolder, openFile });
  // `# request` loader: drawn right after the typed request on the prompt line,
  // not in a bar below the terminal. The shell sends ai=done when the answer lands.
  function stopAiLoader() {
    const current = pane.aiLoader; pane.aiLoader = null;
    if (!current) return;
    current.loader.stop(); current.decoration?.dispose(); current.marker?.dispose();
  }
  function startAiLoader() {
    stopAiLoader();
    const buffer = term.buffer.active;
    if (buffer.type !== 'normal') return;
    const marker = term.registerMarker(0); if (!marker) return;
    const x = Math.min(buffer.cursorX + 1, Math.max(0, term.cols - 2));
    const decoration = term.registerDecoration({ marker, x, width: Math.max(1, term.cols - x), layer: 'top' });
    const roomy = term.cols - x >= 40; // narrow panes drop the stop hint instead of clipping the verb
    const loader = createLoader('command', window.omen.platform === 'win32' || !roomy ? '' : 'Ctrl+C to stop');
    if (!decoration) { loader.stop(); marker.dispose(); return; }
    decoration.onRender((node) => {
      node.classList.add('inline-ai-loader');
      if (loader.root.parentNode !== node) node.replaceChildren(loader.root);
    });
    pane.aiLoader = { marker, decoration, loader };
  }
  term.parser.registerOscHandler(6977, (payload) => {
    const event = parseOsc(payload); if (!event) return true;
    if (event.type === 'path') { pane.cwd = event.value; pane.title.textContent = event.value.replace(app.home, '~'); app.contextChanged(pane); }
    if (event.type === 'branch') { pane.branch = event.value; pane.branchLabel.textContent = event.value ? `⑂ ${event.value}` : ''; }
    if (event.type === 'prompt') { pane.prompt = event.value; if (event.value) { pane.promptMarker?.dispose(); pane.promptMarker = term.registerMarker(0); pane.running = false; stopAiLoader(); pane.stateLabel.textContent = pane.exitCode ? 'Failed' : 'Ready'; app.contextChanged(pane); } }
    if (event.type === 'cmd') { pane.command = event.value; pane.running = true; pane.prompt = false; stopAiLoader(); pane.stateLabel.textContent = 'Running'; pane.blocks.start(event.value); app.remember(pane, event.value); }
    if (event.type === 'exit') { pane.running = false; pane.exitCode = event.code; pane.blocks.finish(event.code, event.duration); pane.stateLabel.textContent = event.code ? 'Failed' : 'Ready'; app.finished(pane, event); }
    if (event.type === 'hint') { pane.hint.hidden = !event.value; if (event.value) pane.hint.textContent = `${event.value.source}  ${event.value.index}/${event.value.total}  ⌥/`; pane.hint.title = event.value?.detail ?? ''; }
    if (event.type === 'paste') {
      if (event.value) pane.paste.textContent = `▤ ${event.lines ?? 'Multiple'} lines pasted · ↵ review · ⌫ remove · ⌃G discard`;
      setVisible(pane.paste, event.value);
    }
    if (event.type === 'ai') { if (event.value === null) stopAiLoader(); else startAiLoader(); }
    if (event.type === 'list') pane.listings.show(event.value);
    if (event.type === 'clear') { stopAiLoader(); pane.blocks.clear(); pane.listings.clear(); term.clear(); }
    app.renderTabs();
    return true;
  });
  pane.disposables.push(term.onData((data) => { window.omen.pty.write({ id: pane.id, data }).catch(showError); }));
  pane.disposables.push(term.onSelectionChange(() => copySelection(term, app.settings.terminal.copyOnSelect, writeClipboard).catch(showError)));
  term.attachCustomKeyEventHandler(terminalKeyHandler(pane, {
    write: (data) => window.omen.pty.write({ id: pane.id, data }).catch(showError),
    copy: (value) => copy(value).catch(showError),
  }));
  let clickStart;
  const point = (event) => ({ x: event.clientX, y: event.clientY, time: event.timeStamp, button: event.button, metaKey: event.metaKey, altKey: event.altKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey });
  // xterm consumes mousedown while starting its selection; record it before
  // that handler so a normal click still has a matching down/up pair.
  pane.terminalHost.addEventListener('mousedown', (event) => { clickStart = point(event); }, true);
  pane.terminalHost.addEventListener('mouseup', (event) => {
    const start = clickStart; clickStart = null;
    const buffer = term.buffer.active, marker = pane.promptMarker;
    if (!pane.prompt || buffer.type !== 'normal' || !marker || marker.isDisposed || term.hasSelection()) return;
    const screen = pane.terminalHost.querySelector('.xterm-screen'); if (!screen) return;
    const rect = screen.getBoundingClientRect();
    const dimensions = term._core?._renderService?.dimensions?.css?.cell;
    const rows = pane.terminalHost.querySelector('.xterm-rows')?.getBoundingClientRect();
    const cell = cellAt({ x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, cellWidth: dimensions?.width || (rows?.width || rect.width) / term.cols, cellHeight: dimensions?.height || (rows?.height || rect.height) / term.rows, cols: term.cols, rows: term.rows, viewportY: buffer.viewportY });
    let lastInputRow = buffer.baseY + buffer.cursorY;
    for (let row = lastInputRow + 1; row < buffer.length; row++) if (buffer.getLine(row)?.translateToString(true).trim()) lastInputRow = row;
    const data = clickToMove({ start, end: point(event), cell, promptRow: marker.line, lastInputRow, prompt: pane.prompt, normal: buffer.type === 'normal', selection: term.hasSelection() });
    if (data) window.omen.pty.write({ id: pane.id, data }).catch(showError);
  });
  pane.element.addEventListener('pointerdown', () => app.focusPane(pane.id));
  pane.mount = (container) => {
    container.append(pane.element);
    if (!term.element) {
      term.open(pane.terminalHost);
      if (app.settings.appearance.ligatures) { pane.ligatures = new LigaturesAddon(); term.loadAddon(pane.ligatures); }
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => { webgl.dispose(); pane.webgl = null; });
        term.loadAddon(webgl); pane.webgl = webgl;
      } catch { /* xterm's built-in renderer remains active without WebGL. */ }
      // Fit before the shell starts so its first prompt uses the real width.
      try { if (pane.element.getBoundingClientRect().width) { pane.fitAddon.fit(); pane.lastSize = `${term.cols}x${term.rows}`; } } catch { /* Fit again on the next frame. */ }
      window.omen.pty.start({ id: pane.id, cols: term.cols, rows: term.rows }).catch(showError);
      pane.observer = new ResizeObserver(() => pane.scheduleFit()); pane.observer.observe(pane.terminalHost);
    }
    pane.scheduleFit();
  };
  pane.scheduleFit = () => {
    if (app.layoutChanging) return;
    cancelAnimationFrame(pane.fitFrame);
    pane.fitFrame = requestAnimationFrame(() => {
      if (!pane.element.isConnected || !pane.element.getBoundingClientRect().width || !term.element) return;
      try {
        pane.fitAddon.fit();
        pane.host.style.setProperty('--term-width', `${pane.terminalHost.clientWidth - 24}px`);
        const size = `${term.cols}x${term.rows}`;
        if (pane.lastSize !== size) { pane.lastSize = size; window.omen.pty.resize({ id: pane.id, cols: term.cols, rows: term.rows }).catch(showError); }
      } catch { /* A hidden tab is fit when it becomes visible. */ }
    });
  };
  pane.applySettings = () => {
    const a = app.settings.appearance;
    Object.assign(term.options, { fontFamily: a.fontFamily || defaultTerminalFont, fontSize: a.fontSize, lineHeight: a.lineHeight, fontWeight: 400, fontWeightBold: 700, letterSpacing: 0, cursorStyle: a.cursorStyle, cursorBlink: a.cursorBlink ?? true, scrollback: app.settings.terminal.scrollback, theme: terminalTheme(app.theme) });
    term.options.theme = terminalTheme(app.theme, a.opacity);
    pane.terminalHost.style.fontVariantLigatures = a.ligatures ? 'common-ligatures contextual' : 'none';
    if (term.element && !!pane.ligatures !== !!a.ligatures) {
      pane.webgl?.dispose(); pane.webgl = null;
      if (a.ligatures) { pane.ligatures = new LigaturesAddon(); term.loadAddon(pane.ligatures); }
      else { pane.ligatures?.dispose(); pane.ligatures = null; }
      try { const addon = new WebglAddon(); addon.onContextLoss(() => { addon.dispose(); pane.webgl = null; }); term.loadAddon(addon); pane.webgl = addon; } catch { /* Keep the built-in renderer. */ }
    }
    pane.scheduleFit();
  };
  pane.dispose = () => { stopAiLoader(); cancelAnimationFrame(pane.fitFrame); clearTimeout(hoverTimer); pane.observer?.disconnect(); pane.find.dispose(); pane.blocks.dispose(); pane.listings.dispose(); pane.disposables.forEach((value) => value.dispose()); term.dispose(); pane.element.remove(); };
  return pane;
}
