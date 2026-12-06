import { el, icon } from './dom.js';

export function metricPercentages(stats) {
  return {
    cpu: Math.max(0, Math.min(100, stats.cpuPercent ?? 0)),
    ram: stats.memory?.totalBytes > 0 ? Math.max(0, Math.min(100, stats.memory.usedBytesEstimate / stats.memory.totalBytes * 100)) : 0,
    disk: stats.disk?.totalBytes > 0 ? Math.max(0, Math.min(100, (1 - stats.disk.availableBytes / stats.disk.totalBytes) * 100)) : 0,
  };
}

export function sparkline(values, width = 112, height = 28) {
  if (!values.length) return '';
  return values.map((value, index) => `${(index / Math.max(1, values.length - 1) * width).toFixed(1)},${(height - Math.max(0, Math.min(100, value)) / 100 * (height - 4) - 2).toFixed(1)}`).join(' ');
}

export function createStatsPanel(app, root) {
  const heading = el('div', 'section-heading'); heading.append(icon('branch'), el('h2', '', 'Git & system'));
  const git = el('div', 'git-summary'); const metrics = el('div', 'metrics');
  root.append(heading, git, metrics);
  const history = { cpu: [], ram: [], disk: [] };
  const rows = {};
  for (const [key, label] of [['cpu', 'CPU'], ['ram', 'Memory'], ['disk', 'Disk used']]) {
    const row = el('div', 'metric'); const title = el('div', 'metric-title'); const value = el('span', '', '—'); title.append(el('span', 'muted', label), value);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 112 28'); svg.setAttribute('aria-hidden', 'true');
    const line = document.createElementNS(svg.namespaceURI, 'polyline'); line.setAttribute('fill', 'none'); line.setAttribute('stroke', 'currentColor'); line.setAttribute('stroke-width', '1.5'); svg.append(line); row.append(title, svg); metrics.append(row); rows[key] = { value, line };
  }
  function refreshGit() {
    git.replaceChildren(); const pane = app.activePane(); const status = pane?.git;
    if (!status?.repository) { git.append(el('p', 'empty', 'Git context appears inside a repository.')); return; }
    const branch = el('div', 'git-branch'); branch.append(icon('branch'), el('strong', '', status.branch || pane.branch || 'Detached HEAD')); git.append(branch);
    const detail = el('div', 'git-details'); detail.append(el('span', '', `${status.changed} changed`), el('span', '', `↑ ${status.ahead}   ↓ ${status.behind}`)); git.append(detail);
  }
  window.omen.git.onChange(({ id, ...status }) => { const pane = app.workspace.panes.get(id); if (pane) { pane.git = status; if (pane.id === app.activePane()?.id) refreshGit(); } });
  window.omen.stats.onChange((stats) => {
    const percentages = metricPercentages(stats);
    for (const [key, value] of Object.entries(percentages)) { history[key].push(value); if (history[key].length > 48) history[key].shift(); rows[key].line.setAttribute('points', sparkline(history[key])); rows[key].value.textContent = key === 'cpu' && stats.cpuPercent === null ? '—' : `${Math.round(value)}%`; }
    rows.ram.value.title = `${(stats.memory.usedBytesEstimate / 1024 ** 3).toFixed(1)} / ${(stats.memory.totalBytes / 1024 ** 3).toFixed(1)} GiB`;
    rows.disk.value.title = stats.disk ? `${(stats.disk.availableBytes / 1024 ** 3).toFixed(1)} GiB free` : 'Unavailable';
  });
  return { refresh: refreshGit };
}
