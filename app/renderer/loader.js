import { el } from './dom.js';

// Working indicator: a cycling star glyph, a shimmering verb and elapsed time.
// Used under streamed chat answers and inline after a `# request` at the prompt.
const VERBS = { chat: ['Electronning', 'Devving', 'Thinking', 'Reading context', 'Working it out', 'Composing'], explain: ['Electronning', 'Reading the error', 'Devving', 'Tracing the cause', 'Finding a fix'], plan: ['Electronning', 'Planning', 'Devving', 'Breaking it down', 'Writing steps'], command: ['Electronning', 'Devving', 'Finding the command', 'Thinking', 'Almost there'] };
export function createLoader(mode, stopHint = 'Esc to stop') {
  const root = el('div', 'ai-loader'); root.setAttribute('role', 'status');
  const glyph = el('span', 'ai-loader-glyph'); glyph.setAttribute('aria-hidden', 'true');
  const verb = el('span', 'ai-loader-verb'); const time = el('span', 'ai-loader-time muted');
  root.append(glyph, verb, time);
  const verbs = VERBS[mode] || VERBS.chat; const started = performance.now(); let tick = 0;
  const update = () => {
    const seconds = Math.floor((performance.now() - started) / 1000);
    verb.textContent = `${verbs[Math.floor(tick / 4) % verbs.length]}…`; verb.dataset.text = verb.textContent;
    time.textContent = [seconds ? `${seconds}s` : '', stopHint].filter(Boolean).join(' · '); tick++;
  };
  update(); const timer = setInterval(update, 1000);
  return { root, stop() { clearInterval(timer); root.remove(); } };
}
