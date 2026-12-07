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
  const hint = el('p', 'composer-hint muted', '⌘↵ to send · ↵ for a new line'); hint.id = 'composer-hint';
  function grow() { input.style.height = 'auto'; input.style.height = `${Math.min(176, Math.max(64, input.scrollHeight))}px`; }
  input.addEventListener('input', grow);
  const controls = el('div', 'composer-controls');
  const agent = el('label', 'agent-toggle'); const checkbox = el('input'); checkbox.type = 'checkbox'; agent.append(checkbox, document.createTextNode('Ask AI to do it'));
  const submit = button('Send', () => ask(input.value), { glyph: 'arrow', className: 'primary', title: 'Send message  ⌘↵' });
  const stop = button('Stop', cancel, { glyph: 'stop' }); stop.hidden = true;
  controls.append(agent, stop, submit); form.append(input, controls);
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
    const response = el('div', 'chat-assistant'); response.append(el('p', 'muted shimmer-text', mode === 'plan' ? 'Writing a plan…' : 'Thinking…')); messages.append(response);
    const requestId = crypto.randomUUID(); currentRequest = requestId;
    const request = { root: response, text: '', mode, paneId: target.id }; pending.set(requestId, request);
    history.push({ role: 'user', content: message }); while (history.length > 30) history.splice(0, 2);
    submit.disabled = true; submit.hidden = true; stop.hidden = false; form.classList.add('streaming'); status.textContent = mode === 'plan' ? 'Every command needs your approval.' : 'Commands are inserted for you to review.';
    try {
      const selected = enabled.selection ? target.term.getSelection().slice(0, 6000) : '';
      await window.omen.ai.start({ id: target.id, requestId, mode, messages: history.slice(-30), selected, block: block || (enabled.block ? blockContext(target) : null), context: { cwd: enabled.cwd, branch: enabled.branch } });
    } catch (error) { pending.delete(requestId); currentRequest = null; submit.disabled = false; submit.hidden = false; stop.hidden = true; form.classList.remove('streaming'); response.replaceChildren(el('p', 'danger', error.message)); }
    messages.scrollTop = messages.scrollHeight;
  }
  async function ask(message) { return start({ message, mode: checkbox.checked ? 'plan' : 'chat' }); }
  window.omen.ai.onChunk((event) => {
    const request = pending.get(event.requestId); if (!request) return;
    if (event.text) request.text += event.text;
    cancelAnimationFrame(frame);
    function paint() {
      if (request.mode !== 'plan' || !event.done) renderMarkdown(request.root, request.text || 'Thinking…', (command) => app.insert(command));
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
  window.omen.app.onClearAI(() => { cancel(); pending.clear(); history.length = 0; currentRequest = null; messages.replaceChildren(empty); submit.disabled = false; submit.hidden = false; stop.hidden = true; form.classList.remove('streaming'); status.textContent = ''; });
  form.addEventListener('submit', (event) => { event.preventDefault(); ask(input.value).catch(showError); });
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.metaKey && !event.isComposing) { event.preventDefault(); ask(input.value).catch(showError); } });
  return { ask, focus() { grow(); input.focus(); }, explain(pane, block) { return start({ message: `Explain why this command failed and suggest a fix: ${block.command}`, mode: 'explain', block: blockContext(pane, block), target: pane }); } };
}
