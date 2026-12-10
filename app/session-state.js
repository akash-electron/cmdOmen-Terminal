export function serializeSession(input) {
  const seen = new Set();
  let count = 0;
  function tree(node, depth = 0) {
    if (!node || depth > 12 || ++count > 256) return null;
    if (node.type === 'pane') {
      if (typeof node.id !== 'string' || !/^[\w-]{1,80}$/.test(node.id) || seen.has(node.id)) return null;
      if (typeof node.cwd !== 'string' || !(/^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(node.cwd) || node.cwd.startsWith('/')) || node.cwd.length > 4096 || /[\x00-\x1f\x7f]/.test(node.cwd)) return null;
      seen.add(node.id);
      return { type: 'pane', id: node.id, cwd: node.cwd };
    }
    if (node.type !== 'split' || !['horizontal', 'vertical'].includes(node.direction)) return null;
    const first = tree(node.first, depth + 1);
    const second = tree(node.second, depth + 1);
    if (!first || !second) return first || second;
    const ratio = typeof node.ratio === 'number' && Number.isFinite(node.ratio) ? Math.max(0.15, Math.min(0.85, node.ratio)) : 0.5;
    return { type: 'split', direction: node.direction, ratio, first, second };
  }
  const tabs = [];
  for (const tab of Array.isArray(input?.tabs) ? input.tabs.slice(0, 24) : []) {
    if (!tab || typeof tab.id !== 'string' || !/^[\w-]{1,80}$/.test(tab.id)) continue;
    const layout = tree(tab.layout);
    if (!layout) continue;
    tabs.push({ id: tab.id, title: typeof tab.title === 'string' ? tab.title.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 80) : '', layout });
  }
  return { version: 1, tabs, active: tabs.some((tab) => tab.id === input?.active) ? input.active : tabs[0]?.id ?? null };
}

export function paneLeaves(node) {
  if (!node) return [];
  return node.type === 'pane' ? [node] : [...paneLeaves(node.first), ...paneLeaves(node.second)];
}

export function splitPane(node, id, newPane, direction) {
  if (node.type === 'pane') return node.id === id ? { type: 'split', direction, ratio: 0.5, first: node, second: newPane } : node;
  return { ...node, first: splitPane(node.first, id, newPane, direction), second: splitPane(node.second, id, newPane, direction) };
}

export function removePane(node, id) {
  if (node.type === 'pane') return node.id === id ? null : node;
  const first = removePane(node.first, id);
  const second = removePane(node.second, id);
  return !first ? second : !second ? first : { ...node, first, second };
}
