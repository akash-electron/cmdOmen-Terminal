const visibilityTimers = new WeakMap();
const numberTweens = new WeakMap();

export function reducedMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

export function setVisible(node, visible) {
  clearTimeout(visibilityTimers.get(node));
  if (visible) { node.hidden = false; node.classList.remove('leaving'); }
  else if (reducedMotion() || node.hidden) { node.hidden = true; node.classList.remove('leaving'); }
  else {
    node.classList.add('leaving');
    visibilityTimers.set(node, setTimeout(() => { node.hidden = true; node.classList.remove('leaving'); }, 140));
  }
}

export function flipOffset(before, after) { return { x: before.left - after.left, y: before.top - after.top }; }

export function reorderWithMotion(parent, change, selector) {
  const previous = new Map([...parent.querySelectorAll(selector)].map((node) => [node, node.getBoundingClientRect()]));
  const focused = document.activeElement;
  change();
  if (focused?.isConnected && document.activeElement !== focused && parent.contains(focused)) focused.focus({ preventScroll: true });
  if (reducedMotion()) return;
  for (const [node, before] of previous) {
    if (!node.isConnected) continue;
    const { x, y } = flipOffset(before, node.getBoundingClientRect());
    if (x || y) node.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
}

export async function collapseRow(node) {
  if (!node || reducedMotion()) { node?.remove(); return; }
  node.inert = true;
  const style = getComputedStyle(node);
  const animation = node.animate([{ height: `${node.getBoundingClientRect().height}px`, opacity: 1, marginBottom: style.marginBottom, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom }, { height: '0px', opacity: 0, marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
  await animation.finished.catch(() => {});
  node.remove();
}

export function interpolateValue(from, to, progress) {
  const t = Math.max(0, Math.min(1, progress));
  return from + (to - from) * (1 - (1 - t) ** 3);
}

export function tweenNumber(node, target, format = (value) => String(Math.round(value))) {
  const previous = numberTweens.get(node);
  if (previous) cancelAnimationFrame(previous.frame);
  const state = { value: previous?.value ?? target, frame: null };
  numberTweens.set(node, state);
  const from = state.value, started = performance.now();
  function paint(now) {
    const progress = reducedMotion() ? 1 : Math.min(1, (now - started) / 300);
    state.value = interpolateValue(from, target, progress); node.textContent = format(state.value);
    if (progress < 1) state.frame = requestAnimationFrame(paint);
  }
  paint(started);
}

export async function closeDialog(dialog, result = '') {
  if (!dialog.open || dialog.classList.contains('leaving')) return;
  if (!reducedMotion()) {
    dialog.classList.add('leaving');
    await new Promise((resolve) => setTimeout(resolve, 140));
    dialog.classList.remove('leaving');
  }
  dialog.close(result);
}
