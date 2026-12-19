import { el, button, icon, showError, toast } from './dom.js';
import { themes, getTheme, applyTheme } from './themes.js';

export function createSettings(boot) {
  const root = document.querySelector('#app'); root.className = 'settings-app';
  let config = boot.settings;
  const sidebar = el('nav', 'settings-nav'); sidebar.setAttribute('aria-label', 'Settings sections');
  const brand = el('div', 'settings-brand'); brand.append(icon('omen'), el('h1', '', 'Settings')); sidebar.append(brand);
  const body = el('main', 'settings-body'); root.append(sidebar, body);
  const status = el('p', 'settings-status'); status.setAttribute('role', 'status');
  let section = new URLSearchParams(location.search).get('section') || 'General';
  function field(form, label, group, key, options = {}) {
    const wrapper = el('label', options.type === 'checkbox' ? 'toggle-field' : 'field');
    wrapper.append(el('span', '', label)); let input;
    const value = config[group]?.[key] ?? options.fallback ?? '';
    if (options.choices) {
      input = el('select');
      for (const [id, name] of options.choices) { const choice = el('option', '', name); choice.value = id; input.append(choice); } input.value = value;
    } else {
      input = el('input'); input.type = options.type || 'text';
      if (input.type === 'checkbox') input.checked = !!value; else input.value = value;
      if (options.min !== undefined) input.min = options.min;
      if (options.max !== undefined) input.max = options.max;
      if (options.step) input.step = options.step;
      if (options.placeholder) input.placeholder = options.placeholder;
    }
    input.dataset.group = group; input.dataset.key = key; input.autocomplete = 'off'; wrapper.append(input);
    if (options.help) wrapper.append(el('small', 'muted', options.help)); form.append(wrapper); return input;
  }
  async function save(form) {
    const patch = {};
    for (const input of form.querySelectorAll('[data-group]')) {
      patch[input.dataset.group] ??= {};
      patch[input.dataset.group][input.dataset.key] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
    }
    status.textContent = 'Saving…';
    try { config = await window.omen.settings.save(patch); status.textContent = 'Saved'; }
    catch (error) { status.textContent = error.message; throw error; }
  }
  function render(name) {
    section = name;
    for (const node of sidebar.querySelectorAll('button')) node.setAttribute('aria-current', node.textContent === name ? 'page' : 'false');
    body.replaceChildren(el('h2', '', name));
    const form = el('form', 'settings-form');
    const description = {
      General: 'Make the workspace feel like home.', Appearance: 'A calm canvas for the work in front of you.', Terminal: 'The small details of a good shell.', AI: 'Your assistant, with your own provider.', Shortcuts: 'Keep your hands on the keyboard.', About: 'The terminal, and the person who builds it.', Privacy: window.omen.platform === 'win32' ? 'Choose what cmdOmen remembers on Windows.' : 'Choose what this Mac remembers.',
    };
    body.append(el('p', 'settings-description muted', description[name]), form);
    if (name === 'General') {
      field(form, 'Restore tabs and splits on launch', 'session', 'restoreTabs', { type: 'checkbox' });
      field(form, 'Enable the Quake window', 'general', 'quake', { type: 'checkbox', help: 'A global shortcut opens a drop-down terminal.' });
      field(form, 'Quake shortcut', 'general', 'quakeShortcut', { fallback: 'Control+`', help: 'Electron accelerator, for example Control+` or Control+Shift+Space.' });
      field(form, 'Check for updates automatically', 'general', 'autoUpdate', { type: 'checkbox', fallback: true, help: 'New versions download in the background and install when you restart.' });
      const updateRow = el('div', 'update-row'); const updateText = el('span', 'muted', `cmdOmen ${boot.version}`);
      const describe = (status) => {
        const text = { checking: 'Checking for updates…', current: `cmdOmen ${boot.version} is the latest version.`, available: `cmdOmen ${status.version} is available.`, downloading: `Downloading cmdOmen ${status.version}…${status.percent ? ` ${status.percent}%` : ''}`, ready: `cmdOmen ${status.version} is downloaded. Restart to install it.` }[status.state];
        updateText.textContent = text || status.message || `cmdOmen ${boot.version}`;
        install.hidden = !['available', 'ready'].includes(status.state);
        install.lastChild.textContent = status.state === 'ready' ? 'Restart to update' : 'Download';
      };
      const checkNow = button('Check for updates', async () => describe(await window.omen.updates.check()), { glyph: 'search' });
      const install = button('Download', () => window.omen.updates.install(), { glyph: 'arrow', className: 'primary' }); install.hidden = true;
      updateRow.append(updateText, checkNow, install); form.append(updateRow);
      window.omen.updates.status().then(describe).catch(() => {});
      const offStatus = window.omen.updates.onStatus((status) => { if (updateRow.isConnected) describe(status); else offStatus(); });
    }
    if (name === 'Appearance') {
      field(form, 'Theme', 'appearance', 'theme', { choices: [['system', `System (follow ${window.omen.platform === 'win32' ? 'Windows' : 'macOS'})`], ...Object.entries(themes).map(([key, theme]) => [key, theme.name])] });
      const swatches = el('div', 'theme-swatches');
      for (const [id, theme] of Object.entries(themes)) {
        const swatch = button(theme.name, async () => { config = await window.omen.settings.save({ appearance: { theme: id } }); render('Appearance'); }); swatch.style.background = theme.bg; swatch.style.color = theme.text; swatch.style.borderColor = theme.accent; swatches.append(swatch);
      }
      form.append(swatches);
      field(form, 'Terminal font', 'appearance', 'fontFamily', { placeholder: 'JetBrains Mono (default), SF Mono, Menlo…' });
      const row = el('div', 'form-columns');
      field(row, 'Font size', 'appearance', 'fontSize', { type: 'number', min: 9, max: 32 });
      field(row, 'Line height', 'appearance', 'lineHeight', { type: 'number', min: 1, max: 2, step: '0.05' }); form.append(row);
      field(form, 'Font ligatures', 'appearance', 'ligatures', { type: 'checkbox', help: 'Join common programming symbols when the font supports them.' });
      field(form, 'Cursor style', 'appearance', 'cursorStyle', { choices: [['bar', 'Bar'], ['block', 'Block'], ['underline', 'Underline']] });
      field(form, 'Blink cursor', 'appearance', 'cursorBlink', { type: 'checkbox', fallback: true });
      field(form, 'Background opacity', 'appearance', 'opacity', { type: 'number', min: 0.5, max: 1, step: '0.05' });
      if (window.omen.platform !== 'win32') field(form, 'Translucent sidebars', 'appearance', 'vibrancy', { type: 'checkbox', fallback: true });
    }
    if (name === 'Terminal') {
      field(form, 'Scrollback lines', 'terminal', 'scrollback', { type: 'number', min: 1000, max: 100000 });
      field(form, 'Copy selected text automatically', 'terminal', 'copyOnSelect', { type: 'checkbox' });
      field(form, 'Review multi-line pastes', 'terminal', 'confirmMultilinePaste', { type: 'checkbox', help: 'Applies to new tabs and panes. Turn off to paste directly into the shell input.' });
      field(form, 'Notify after this many seconds', 'terminal', 'notifyAfterSeconds', { type: 'number', min: 0, max: 3600, help: 'Only when the command finishes in the background.' });
    }
    if (name === 'AI') {
      // Keep in step with CLI_BACKENDS in lib/ai.js.
      const presets = {
        opencode: ['opencode', '', 'OpenCode', 'provider/model from `opencode models`; blank uses its default'],
        'claude-code': ['claude', '', 'Claude Code', 'sonnet, opus, haiku or a full model id; blank uses its default'],
        codex: ['codex', '', 'Codex CLI', 'Needs `codex login`. Blank uses its default model'],
        gemini: ['gemini', '', 'Gemini CLI', 'Blank uses its default model'],
        custom: ['', '', 'Custom CLI (plain text)', 'The prompt is passed as the last argument; stdout is shown as the answer'],
      };
      const backend = field(form, 'Backend', 'ai', 'backend', { choices: [['auto', 'Auto-detect (first installed AI CLI)'], ...Object.entries(presets).map(([value, item]) => [value, item[2]]), ['openai', 'OpenAI-compatible API (OpenRouter, Ollama…)']] });
      const cli = el('div', 'settings-group');
      const command = field(cli, 'CLI command', 'ai', 'cliCommand');
      const cliModel = field(cli, 'CLI model', 'ai', 'cliModel', { help: 'Blank uses the default for this backend.' });
      const cliHelp = cliModel.parentElement?.querySelector('small');
      cliModel.setAttribute('list', 'ai-cli-models');
      const cliModels = el('datalist'); cliModels.id = 'ai-cli-models'; cli.append(cliModels);
      cli.append(button('Fetch models', async () => { await save(form); const values = await window.omen.ai.models({ refresh: true }); cliModels.replaceChildren(...values.map((value) => { const node = el('option'); node.value = value; return node; })); status.textContent = values.length ? `${values.length} models available` : 'Type a model name for this CLI.'; }));
      const api = el('div', 'settings-group');
      field(api, 'Base URL', 'ai', 'baseURL', { placeholder: 'https://api.example.com/v1' });
      const model = field(api, 'Model', 'ai', 'model'); model.setAttribute('list', 'ai-models');
      const models = el('datalist'); models.id = 'ai-models'; api.append(models);
      api.append(button('Fetch models', async () => { await save(form); const values = await window.omen.ai.models({ refresh: true }); models.replaceChildren(...values.map((value) => { const node = el('option'); node.value = value; return node; })); status.textContent = values.length ? `${values.length} models available` : 'This backend does not list models.'; }));
      field(api, 'API format', 'ai', 'api', { choices: [['chat', 'Chat completions'], ['responses', 'Responses API']] });
      const keyLabel = el('label', 'field'); keyLabel.append(el('span', '', 'API key'));
      const key = el('input'); key.type = 'password'; key.autocomplete = 'new-password'; key.placeholder = window.omen.platform === 'win32' ? 'Set CMDOMEN_AI_KEY in your environment' : 'Saved in macOS Keychain'; keyLabel.append(key);
      const keyStatus = el('small', 'muted', 'No key saved'); keyLabel.append(keyStatus);
      window.omen.ai.key().then((mask) => { keyStatus.textContent = mask || 'No key saved'; }).catch((error) => { keyStatus.textContent = error.message; });
      api.append(keyLabel, button('Save API key', async () => { const mask = await window.omen.ai.key({ key: key.value }); key.value = ''; keyStatus.textContent = mask; toast(window.omen.platform === 'win32' ? 'Set CMDOMEN_AI_KEY in your environment' : 'API key saved in Keychain'); }));
      form.append(cli, api);
      const defaults = new Set(Object.values(presets).map((item) => item[0]).filter(Boolean));
      function backendChanged(event) {
        const preset = presets[backend.value];
        cli.hidden = !preset; api.hidden = backend.value !== 'openai';
        if (!preset) return;
        // Switching backends swaps a leftover default command for the new one.
        if (event && (!command.value || defaults.has(command.value))) { command.value = preset[0]; cliModel.value = ''; }
        command.placeholder = preset[0] || 'my-ai-cli';
        cliModel.placeholder = preset[1] || 'default';
        if (cliHelp) cliHelp.textContent = preset[3];
      }
      backend.addEventListener('change', backendChanged); backendChanged();
      field(form, 'Timeout (milliseconds)', 'ai', 'timeoutMs', { type: 'number', min: 1000, max: 300000 });
      form.append(button('Test connection', async (event) => {
        const button = event.currentTarget; button.disabled = true; status.textContent = 'Testing connection…';
        try { await save(form); status.textContent = 'Testing connection…'; const result = await window.omen.ai.test(); status.textContent = result.message; status.classList.toggle('danger', !result.ok); }
        finally { button.disabled = false; }
      }, { glyph: 'spark' }));
    }
    if (name === 'Shortcuts') {
      const table = el('table', 'shortcuts-table');
      for (const [label, shortcut] of boot.shortcuts) { const row = el('tr'); const key = el('td'); key.append(el('kbd', '', shortcut)); row.append(el('td', '', label), key); table.append(row); }
      form.append(table, el('p', 'muted', window.omen.platform === 'win32' ? 'PowerShell suggestions and paste review are not implemented on Windows yet.' : 'Also: Alt+/ cycles shell suggestions. Ctrl+G discards a staged paste. Option+Up/Down reorders a focused tab or to-do.'));
    }
    if (name === 'Privacy') {
      form.append(el('p', 'muted', window.omen.platform === 'win32' ? 'Session restore keeps folder paths, tab names, and split layout on Windows. Command output and AI conversations stay in memory. Set CMDOMEN_AI_KEY in your environment for API access.' : 'Session restore keeps folder paths, tab names, and split layout on this Mac. Command output and AI conversations stay in memory. API keys are stored in macOS Keychain.'));
      form.append(button('Clear saved session', async () => { if (await window.omen.app.confirm({ message: 'Clear the saved workspace layout?' })) { await window.omen.app.clearSession(); status.textContent = 'Saved session cleared'; } }));
      form.append(button('Clear AI history', async () => { await window.omen.app.clearAI(); status.textContent = 'AI history cleared'; }));
    }
    if (name === 'About') {
      const card = el('section', 'about-card');
      const logo = el('div', 'about-logo'); logo.append(icon('omen'));
      const title = el('div', 'about-title'); title.append(el('h3', '', 'cmdOmen'), el('span', 'muted', `Version ${boot.version}`));
      const head = el('div', 'about-head'); head.append(logo, title);
      const credit = el('p', 'about-credit');
      credit.append('Made with ', el('span', 'about-heart', '❤'), ' · Built by ', el('strong', '', 'E l e c T r o N'));
      card.append(head, el('p', 'muted', 'An AI terminal that shows your work clearly: folders as folders, errors in plain words, and help one keystroke away.'), credit);
      const links = el('div', 'about-links');
      for (const [glyph, site, handle, url] of [
        ['instagram', 'Instagram', '@dev_electron', 'https://instagram.com/dev_electron'],
        ['linkedin', 'LinkedIn', 'akash-electron', 'https://www.linkedin.com/in/akash-electron/'],
        ['github', 'GitHub', 'akash-electron', 'https://github.com/akash-electron'],
      ]) {
        const link = button(site, () => window.omen.app.openLink({ url }), { className: `about-link ${glyph}`, title: url });
        link.replaceChildren(icon(glyph), el('span', 'about-site', site), el('span', 'about-handle muted', handle), icon('arrow'));
        links.append(link);
      }
      form.append(card, el('h4', 'about-subhead', 'FIND E l e c T r o N'), links);
    }
    if (!['Shortcuts', 'Privacy', 'About'].includes(name)) {
      const actions = el('div', 'settings-actions'); actions.append(button('Save changes', () => save(form), { className: 'primary' })); form.append(actions);
    }
    form.addEventListener('submit', (event) => { event.preventDefault(); save(form).catch(showError); }); body.append(status);
  }
  for (const name of ['General', 'Appearance', 'Terminal', 'AI', 'Shortcuts', 'Privacy', 'About']) sidebar.append(button(name, () => render(name)));
  sidebar.append(el('span', 'settings-version muted', `cmdOmen ${boot.version}`));
  window.omen.settings.onChange((next) => { config = next; applyTheme(getTheme(config.appearance.theme, boot.dark), config.appearance.opacity); });
  window.omen.app.onTheme((dark) => { boot.dark = dark; applyTheme(getTheme(config.appearance.theme, dark), config.appearance.opacity); });
  window.omen.app.onAction((action) => { if (action.type === 'settings-section') render(action.section); });
  applyTheme(getTheme(config.appearance.theme, boot.dark)); render(section);
}
