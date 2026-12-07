import { el, button } from './dom.js';
import { setVisible } from './motion.js';

export function createFind(pane) {
  const root = el('form', 'find-overlay'); root.hidden = true; root.setAttribute('role', 'search');
  const input = el('input'); input.type = 'search'; input.placeholder = 'Find in this pane'; input.setAttribute('aria-label', 'Find in terminal');
  const count = el('span', 'find-count', '0 matches'); count.setAttribute('role', 'status');
  const options = { regex: false, caseSensitive: false, wholeWord: false };
  function search(previous = false) {
    input.setCustomValidity('');
    if (options.regex) { try { new RegExp(input.value); } catch { count.textContent = 'Invalid regex'; return; } }
    if (!input.value) { pane.search.clearDecorations(); count.textContent = '0 matches'; return; }
    const settings = { ...options, incremental: true, decorations: { matchBackground: '#8c7436', matchBorder: '#d4b45e', matchOverviewRuler: '#d4b45e', activeMatchBackground: '#287b70', activeMatchBorder: '#a4d9cd', activeMatchColorOverviewRuler: '#a4d9cd' } };
    pane.search[previous ? 'findPrevious' : 'findNext'](input.value, settings);
  }
  root.append(input);
  for (const [key, label] of [['regex', '.*'], ['caseSensitive', 'Aa'], ['wholeWord', 'Word']]) {
    const toggle = button(label, () => { options[key] = !options[key]; toggle.setAttribute('aria-pressed', String(options[key])); search(); }); toggle.setAttribute('aria-pressed', 'false'); toggle.title = key; root.append(toggle);
  }
  const close = () => { setVisible(root, false); pane.search.clearDecorations(); pane.term.focus(); };
  root.append(count, button('Previous match', () => search(true), { glyph: 'down', className: 'icon-button up' }), button('Next match', () => search(), { glyph: 'down', className: 'icon-button' }), button('Close find', close, { glyph: 'close', className: 'icon-button' }));
  root.addEventListener('submit', (event) => { event.preventDefault(); search(); });
  input.addEventListener('input', () => search());
  input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); close(); } if (event.key === 'Enter') { event.preventDefault(); search(event.shiftKey); } });
  const disposable = pane.search.onDidChangeResults(({ resultIndex, resultCount }) => { count.textContent = resultCount ? `${resultIndex + 1} / ${resultCount}` : '0 matches'; });
  pane.host.append(root);
  return { open() { setVisible(root, true); input.focus(); input.select(); }, dispose() { disposable.dispose(); root.remove(); } };
}
