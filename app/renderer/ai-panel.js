import { el, button, icon, copy, dialogForm, showError } from './dom.js';
import { readBlockOutput } from './blocks.js';
import { destructiveCommand, parsePlan } from './safety.js';

export function renderMarkdown(root, text, insert) {
  root.replaceChildren();
  let code = null, language = '', lines = [];
  function inline(node, value) {
    // Only explicitly created DOM nodes are allowed; model HTML stays text.
    const parts = value.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('`') && part.endsWith('`')) node.append(el('code', '', part.slice(1, -1)));
      else if (part.startsWith('**') && part.endsWith('**')) node.append(el('strong', '', part.slice(2, -2)));
      else node.append(document.createTextNode(part));
    }
  }
  function flush() {
    if (code === null) return;
    const source = lines.join('\n').trimEnd();
    const wrapper = el('div', 'code-answer');
    const actions = el('div', 'code-actions');
    actions.append(el('span', 'muted', language || 'code'), button('Copy', () => copy(source), { glyph: 'copy' }));
    if (!language || /^(sh|bash|zsh|shell|console)$/.test(language)) actions.append(button('Insert', () => insert(source), { glyph: 'arrow' }));
    const pre = el('pre'); pre.append(el('code', '', source)); wrapper.append(actions, pre); root.append(wrapper);
    code = null; lines = [];
  }
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) { if (code !== null) flush(); else { code = true; language = line.slice(3).trim().slice(0, 20); } continue; }
    if (code !== null) { lines.push(line); continue; }
    if (!line.trim()) continue;
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const node = el(heading ? 'h4' : 'p', /^[-*]\s/.test(line) ? 'markdown-bullet' : '');
    inline(node, heading ? heading[2] : line); root.append(node);
  }
  flush();
}

// Keep in step with CLI_BACKENDS in lib/ai.js: [id, tab label, full name, model used when blank].
export const AI_BACKENDS = [
  ['auto', 'Auto', 'Auto-detect', ''],
  ['opencode-agentrouter', 'XingchiAPI', 'XingchiAPI / AgentRouter', 'xingchiapi/gpt-6.1-sol'],
  ['claude-code', 'Claude', 'Claude Code', ''],
  ['opencode', 'OpenCode', 'OpenCode', ''],
  ['codex', 'Codex', 'Codex CLI', ''],
  ['gemini', 'Gemini', 'Gemini CLI', ''],
  ['custom', 'Custom', 'Custom CLI', ''],
  ['openai', 'API', 'OpenAI-compatible API', ''],
];
const backendInfo = (id) => AI_BACKENDS.find(([value]) => value === id) || AI_BACKENDS[0];
const modelKey = (backend) => backend === 'openai' ? 'model' : 'cliModel';
const shortModel = (id) => id.slice(id.indexOf('/') + 1);
const aliasDetail = { fable: 'Latest Fable · most capable', opus: 'Latest Opus', sonnet: 'Latest Sonnet · balanced', haiku: 'Latest Haiku · fastest' };

// A compact pill in the composer opens a searchable popover: backend tabs on top,
// models grouped by provider below. Choosing a model saves backend and model together.
function createModelPicker(anchor) {
  const pill = el('button', 'model-pill'); pill.type = 'button';
  pill.setAttribute('aria-haspopup', 'listbox'); pill.setAttribute('aria-expanded', 'false');
  const pillText = el('span', 'model-pill-text', 'Model'); pill.append(icon('spark'), pillText, icon('down'));
  const pop = el('div', 'model-popover'); pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Choose AI model');
  const tabs = el('div', 'model-tabs'); tabs.setAttribute('role', 'tablist');
  const search = el('input', 'model-search'); search.placeholder = 'Search models…'; search.setAttribute('aria-label', 'Search models'); search.autocomplete = 'off'; search.spellcheck = false;
  const list = el('div', 'model-list'); list.setAttribute('role', 'listbox');
  const footer = el('div', 'model-footer');
  const note = el('span', 'muted');
  const refresh = button('Refresh', () => load(true), { glyph: 'refresh' });
  footer.append(note, refresh);
  pop.append(tabs, search, list, footer); anchor.append(pop);
  let config = {}; let viewing = 'auto'; let detected = null; let models = []; let active = 0; let loading = 0; let failure = '';
  for (const [id, label] of AI_BACKENDS) {
    const tab = button(label, () => { viewing = id; search.value = ''; load(); search.focus(); });
    tab.dataset.backend = id; tab.setAttribute('role', 'tab'); tabs.append(tab);
  }
  // For Auto, ask the main process which installed CLI it will use.
  function detect() {
    window.omen.ai.detect().then((id) => { detected = id || ''; label(); if (!pop.hidden) render(); }).catch(() => { detected = ''; label(); });
  }
  function label() {
    const backend = config.backend || 'auto';
    if (backend === 'auto') {
      pillText.textContent = detected ? `Auto · ${backendInfo(detected)[1]}` : 'Auto';
      pill.title = detected ? `Auto-detect · using ${backendInfo(detected)[2]}` : detected === '' ? 'Auto-detect · no AI CLI found' : 'Auto-detect';
      return;
    }
    const chosen = config[modelKey(backend)] || backendInfo(backend)[3];
    pillText.textContent = chosen ? shortModel(chosen) : backendInfo(backend)[1];
    pill.title = `${backendInfo(backend)[2]} · ${chosen || 'default model'}`;
  }
  function items() {
    const query = search.value.trim().toLowerCase();
    if (viewing === 'auto') return [{ id: '', name: 'Auto-detect', detail: detected ? `Using ${backendInfo(detected)[2]}` : detected === '' ? 'No AI CLI found yet' : 'Checking installed CLIs…', group: '' }];
    const fallback = backendInfo(viewing)[3];
    const rows = [{ id: '', name: 'Default', detail: fallback || 'from the CLI configuration', group: '' }];
    for (const id of models) rows.push({ id, name: shortModel(id), detail: aliasDetail[id] || '', group: id.includes('/') ? id.slice(0, id.indexOf('/')) : '' });
    // A typed name that is not listed can still be used, e.g. a new model id.
    if (query && !models.some((id) => id.toLowerCase() === query)) rows.push({ id: search.value.trim(), name: search.value.trim(), detail: 'Use this model name', group: '', custom: true });
    return rows.filter((row) => row.custom || !query || `${row.id} ${row.name} ${row.detail}`.toLowerCase().includes(query));
  }
  function render() {
    for (const tab of tabs.children) tab.setAttribute('aria-selected', String(tab.dataset.backend === viewing));
    const current = viewing === config.backend ? config[modelKey(viewing)] || '' : null;
    const rows = items(); active = Math.min(active, Math.max(0, rows.length - 1));
    const nodes = []; let group = null;
    rows.forEach((row, index) => {
      if (row.group !== group && row.group) nodes.push(el('div', 'model-group', row.group));
      group = row.group;
      const option = el('button', 'model-option'); option.type = 'button'; option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(current === row.id)); option.classList.toggle('active', index === active);
      const check = el('span', 'model-check'); if (current === row.id) check.append(icon('check'));
      const text = el('span', 'model-option-text'); text.append(el('span', 'model-name', row.name)); if (row.detail) text.append(el('span', 'model-detail muted', row.detail));
      option.append(check, text);
      option.addEventListener('mousemove', () => { if (active !== index) { active = index; for (const node of list.querySelectorAll('.model-option')) node.classList.toggle('active', node === option); } });
      option.addEventListener('click', () => choose(row.id));
      nodes.push(option);
    });
    if (loading) nodes.push(el('p', 'model-empty muted shimmer-text', 'Loading models…'));
    else if (failure) nodes.push(el('p', 'model-empty danger', failure));
    else if (viewing === 'auto') nodes.push(el('p', 'model-empty muted', 'Uses the first installed CLI: XingchiAPI, Claude Code, OpenCode, Codex, then Gemini.'));
    else if (rows.length === 1 && !models.length && !search.value) nodes.push(el('p', 'model-empty muted', 'This backend has no model list. Type a model name above.'));
    list.replaceChildren(...nodes);
    note.textContent = loading ? '' : models.length ? `${models.length} models` : '';
    list.querySelector('.model-option.active')?.scrollIntoView({ block: 'nearest' });
  }
  async function load(refreshing = false) {
    const ticket = ++loading === 0 ? ++loading : loading; failure = ''; models = []; active = 0; render();
    if (viewing === 'auto') detect();
    try {
      const result = await window.omen.ai.models({ backend: viewing, refresh: refreshing });
      if (ticket === loading) models = result;
    } catch (error) { if (ticket === loading) failure = error.message; }
    if (ticket === loading) { loading = 0; render(); }
  }
  async function choose(id) {
    close();
    const patch = viewing === 'auto' ? { backend: 'auto', cliModel: '' } : { backend: viewing, [modelKey(viewing)]: id };
    config = { ...config, ...patch }; label();
    try { config = (await window.omen.settings.save({ ai: patch })).ai || config; label(); }
    catch (error) { showError(error); }
  }
  function open() {
    viewing = config.backend || 'auto'; search.value = '';
    pop.hidden = false; pill.setAttribute('aria-expanded', 'true'); load(); search.focus();
    document.addEventListener('pointerdown', outside, true);
  }
  function close() {
    if (pop.hidden) return;
    pop.hidden = true; pill.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', outside, true);
  }
  function outside(event) { if (!pop.contains(event.target) && !pill.contains(event.target)) close(); }
  pill.addEventListener('click', () => pop.hidden ? open() : close());
  search.addEventListener('input', () => { active = search.value.trim() ? 1 : 0; render(); });
  pop.addEventListener('keydown', (event) => {
    const rows = items();
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); pill.focus(); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); active = (active + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; render(); }
    else if (event.key === 'Enter' && event.target === search) { event.preventDefault(); if (rows[active]) choose(rows[active].id); }
    else if (event.key === 'Tab' && event.target === search && !event.shiftKey) {
      // Tab cycles backends without leaving the search box.
      event.preventDefault(); const index = AI_BACKENDS.findIndex(([id]) => id === viewing); viewing = AI_BACKENDS[(index + 1) % AI_BACKENDS.length][0]; load();
    }
  });
  function apply(next) { config = next || {}; label(); if ((config.backend || 'auto') === 'auto') detect(); if (!pop.hidden) render(); }
  window.omen.settings.get().then((settings) => apply(settings.ai)).catch(showError);
  window.omen.settings.onChange((settings) => apply(settings.ai));
  return pill;
}

// Working indicator: a cycling star glyph, a shimmering verb and elapsed time.
// It stays under the streamed answer until the response finishes.
const VERBS = { chat: ['Electronning', 'Devving', 'Thinking', 'Reading context', 'Working it out', 'Composing'], explain: ['Electronning', 'Reading the error', 'Devving', 'Tracing the cause', 'Finding a fix'], plan: ['Electronning', 'Planning', 'Devving', 'Breaking it down', 'Writing steps'] };
function createLoader(mode) {
  const root = el('div', 'ai-loader'); root.setAttribute('role', 'status');
  const glyph = el('span', 'ai-loader-glyph'); glyph.setAttribute('aria-hidden', 'true');
  const verb = el('span', 'ai-loader-verb'); const time = el('span', 'ai-loader-time muted');
  root.append(glyph, verb, time);
  const verbs = VERBS[mode] || VERBS.chat; const started = performance.now(); let tick = 0;
  const update = () => {
    const seconds = Math.floor((performance.now() - started) / 1000);
    verb.textContent = `${verbs[Math.floor(tick / 4) % verbs.length]}…`; verb.dataset.text = verb.textContent;
    time.textContent = seconds ? `${seconds}s · Esc to stop` : 'Esc to stop'; tick++;
  };
  update(); const timer = setInterval(update, 1000);
  return { root, stop() { clearInterval(timer); root.remove(); } };
}

export function createAIPanel(app, root) {
  const heading = el('div', 'section-heading'); heading.append(icon('spark'), el('h2', '', 'Ask AI'), button('Clear chat', () => window.omen.app.clearAI(), { glyph: 'close', className: 'icon-button' }));
  const chips = el('div', 'context-chips');
  const enabled = { cwd: true, branch: true, block: false, selection: false };
  for (const [key, label] of [['cwd', 'Directory'], ['branch', 'Branch'], ['block', 'Last block'], ['selection', 'Selection']]) {
    const chip = button(label, () => { enabled[key] = !enabled[key]; chip.setAttribute('aria-pressed', String(enabled[key])); }); chip.setAttribute('aria-pressed', String(enabled[key])); chips.append(chip);
  }
  const messages = el('div', 'chat-messages'); messages.setAttribute('role', 'log'); messages.setAttribute('aria-label', 'AI conversation');
  const empty = el('div', 'ai-empty'); empty.append(icon('spark'), el('h3', '', 'What are you working on?'), el('p', 'muted', 'Understand an error, find the next command, or make a plan for this project.'));
  messages.append(empty);
  const form = el('form', 'ai-composer');
  const input = el('textarea'); input.rows = 2; input.placeholder = 'Ask about this project…'; input.setAttribute('aria-label', 'Message to AI'); input.setAttribute('aria-describedby', 'composer-hint');
  const hint = el('p', 'composer-hint muted', '↵ to send · ⇧↵ for a new line'); hint.id = 'composer-hint';
  function grow() { input.style.height = 'auto'; input.style.height = `${Math.min(176, Math.max(64, input.scrollHeight))}px`; }
  input.addEventListener('input', grow);
  const controls = el('div', 'composer-controls');
  const agent = el('label', 'agent-toggle'); const checkbox = el('input'); checkbox.type = 'checkbox'; agent.append(checkbox, document.createTextNode('Do it')); agent.title = 'Ask AI to do it: get a step-by-step plan you approve one command at a time';
  const submit = button('Send', () => ask(input.value), { glyph: 'arrow', className: 'primary', title: 'Send message  ↵' });
  const stop = button('Stop', cancel, { glyph: 'stop' }); stop.hidden = true;
  controls.append(createModelPicker(form), agent, stop, submit); form.append(input, controls);
  const status = el('p', 'ai-status muted'); status.setAttribute('role', 'status');
  root.append(heading, chips, messages, status, form, hint);
  const history = []; const pending = new Map(); let currentRequest; let frame;
  function cancel() { if (currentRequest) window.omen.ai.cancel({ requestId: currentRequest }).catch(showError); }
  function blockContext(pane, block = pane.blocks.current()) {
    if (!block || block.running) return null;
    return { command: block.command, output: readBlockOutput(pane.term, block).slice(-6000), exitCode: block.exitCode ?? 0 };
  }
  function renderPlan(root, plan, paneId) {
    root.replaceChildren(el('p', 'muted', 'Review each command. Run starts only that step.'));
    plan.forEach((step, index) => {
      const row = el('div', 'plan-step');
      const title = el('div', 'plan-step-title'); title.append(el('span', 'step-number', String(index + 1)), el('p', '', step.explanation));
      const command = el('pre', '', step.command); const warning = el('p', 'danger');
      const actions = el('div', 'plan-actions');
      const word = el('input'); word.placeholder = 'Type run'; word.setAttribute('aria-label', 'Type run to approve a destructive command'); word.autocomplete = 'off';
      const run = button('Run', async () => {
        const danger = destructiveCommand(step.command);
        if (danger && word.value !== 'run') { word.focus(); throw new Error('Type run to approve this command'); }
        await window.omen.pty.runApproved({ id: paneId, command: step.command, approved: true, confirmation: word.value });
        step.status = 'ran'; actions.replaceChildren(el('span', 'muted', 'Started · review the terminal before the next step'));
      }, { glyph: 'play' });
      const edit = button('Edit', async () => {
        const value = await dialogForm('Edit command', step.command, { label: 'Shell command', confirm: 'Update' });
        if (value !== null) { step.command = value; command.textContent = value; refreshWarning(); }
      });
      const skip = button('Skip', () => { step.status = 'skipped'; actions.replaceChildren(el('span', 'muted', 'Skipped')); });
      function refreshWarning() { const danger = destructiveCommand(step.command); warning.textContent = danger; warning.hidden = !danger; word.hidden = !danger; word.value = ''; row.classList.toggle('destructive', !!danger); }
      refreshWarning(); actions.append(word, run, edit, skip); row.append(title, command, warning, actions); root.append(row);
    });
  }
  async function start({ message, mode, block = null, target = app.activePane() }) {
    if (!message.trim() || !target || currentRequest) return;
    app.showContext('ai'); empty.remove(); input.value = ''; grow();
    messages.append(el('div', 'chat-user', message));
    const response = el('div', 'chat-assistant'); const loader = createLoader(mode); response.append(loader.root); messages.append(response);
    const requestId = crypto.randomUUID(); currentRequest = requestId;
    const request = { root: response, text: '', mode, paneId: target.id, loader }; pending.set(requestId, request);
    history.push({ role: 'user', content: message }); while (history.length > 30) history.splice(0, 2);
    submit.disabled = true; submit.hidden = true; stop.hidden = false; form.classList.add('streaming'); status.textContent = mode === 'plan' ? 'Every command needs your approval.' : 'Commands are inserted for you to review.';
    try {
      const selected = enabled.selection ? target.term.getSelection().slice(0, 6000) : '';
      await window.omen.ai.start({ id: target.id, requestId, mode, messages: history.slice(-30), selected, block: block || (enabled.block ? blockContext(target) : null), context: { cwd: enabled.cwd, branch: enabled.branch } });
    } catch (error) { loader.stop(); pending.delete(requestId); currentRequest = null; submit.disabled = false; submit.hidden = false; stop.hidden = true; form.classList.remove('streaming'); response.replaceChildren(el('p', 'danger', error.message)); }
    messages.scrollTop = messages.scrollHeight;
  }
  async function ask(message) { return start({ message, mode: checkbox.checked ? 'plan' : 'chat' }); }
  window.omen.ai.onChunk((event) => {
    const request = pending.get(event.requestId); if (!request) return;
    if (event.text) request.text += event.text;
    cancelAnimationFrame(frame);
    function paint() {
      if (request.text && (request.mode !== 'plan' || !event.done)) renderMarkdown(request.root, request.text, (command) => app.insert(command));
      if (!event.done && request.root.lastChild !== request.loader.root) request.root.append(request.loader.root);
      if (event.done) { request.loader.stop(); if (!request.text && !event.error && request.mode !== 'plan') request.root.append(el('p', 'muted', 'No answer was returned.')); }
      if (event.done) {
        if (event.error) request.root.append(el('p', 'danger', event.error));
        else if (request.mode === 'plan') { try { renderPlan(request.root, parsePlan(request.text), request.paneId); } catch (error) { request.root.append(el('p', 'danger', error.message)); } }
        if (request.text) history.push({ role: 'assistant', content: request.text.slice(0, 24000) });
        pending.delete(event.requestId); currentRequest = null; submit.disabled = false; submit.hidden = false; stop.hidden = true; form.classList.remove('streaming');
      }
      messages.scrollTop = messages.scrollHeight;
    }
    frame = requestAnimationFrame(paint);
  });
  window.omen.app.onClearAI(() => { cancel(); for (const request of pending.values()) request.loader.stop(); pending.clear(); history.length = 0; currentRequest = null; messages.replaceChildren(empty); submit.disabled = false; submit.hidden = false; stop.hidden = true; form.classList.remove('streaming'); status.textContent = ''; });
  root.addEventListener('keydown', (event) => { if (event.key === 'Escape' && currentRequest && !event.target.closest?.('.model-popover')) { event.preventDefault(); cancel(); } });
  form.addEventListener('submit', (event) => { event.preventDefault(); ask(input.value).catch(showError); });
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.isComposing) { event.preventDefault(); ask(input.value).catch(showError); } });
  return { ask, focus() { grow(); input.focus(); }, explain(pane, block) { return start({ message: `Explain why this command failed and suggest a fix: ${block.command}`, mode: 'explain', block: blockContext(pane, block), target: pane }); } };
}
