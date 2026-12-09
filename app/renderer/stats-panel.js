import { el, icon } from './dom.js';
import { tweenNumber, reducedMotion, interpolateValue } from './motion.js';

function percentage(value) { return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0; }

export function metricPercentages(stats) {
  return {
    cpu: percentage(stats.cpuPercent),
    ram: stats.memory?.totalBytes > 0 ? percentage(stats.memory.usedBytesEstimate / stats.memory.totalBytes * 100) : 0,
    disk: stats.disk?.totalBytes > 0 ? percentage((1 - stats.disk.availableBytes / stats.disk.totalBytes) * 100) : 0,
  };
}

// Memory uses 1024-based units like Activity Monitor; disk uses 1000-based units like Finder.
export function formatSize(bytes, base = 1024) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB']; let value = bytes, unit = 0;
  while (value >= base && unit < units.length - 1) { value /= base; unit++; }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function metricDetails(stats, cores = 0) {
  const details = { cpu: '', ram: '', disk: '' };
  if (Number.isFinite(stats.cpuPercent)) {
    const used = percentage(stats.cpuPercent);
    details.cpu = `${Math.round(used)}% used · ${Math.round(100 - used)}% idle${cores > 0 ? ` · ${cores} cores` : ''}`;
  }
  if (stats.memory?.totalBytes > 0 && Number.isFinite(stats.memory.usedBytesEstimate)) {
    const { usedBytesEstimate: used, totalBytes: total } = stats.memory;
    details.ram = `${formatSize(used)} used · ${formatSize(Math.max(0, total - used))} free of ${formatSize(total)}`;
  }
  if (stats.disk?.totalBytes > 0 && Number.isFinite(stats.disk.availableBytes)) {
    const { availableBytes: free, totalBytes: total } = stats.disk;
    details.disk = `${formatSize(total - free, 1000)} used · ${formatSize(free, 1000)} free of ${formatSize(total, 1000)}`;
  }
  return details;
}

export function sparkline(values, width = 112, height = 28) {
  if (!values.length) return '';
  return values.map((value, index) => `${(index / Math.max(1, values.length - 1) * width).toFixed(1)},${(height - Math.max(0, Math.min(100, value)) / 100 * (height - 4) - 2).toFixed(1)}`).join(' ');
}

export function sampleHistory(history, value, limit = 120) {
  return [...history.filter(Number.isFinite), ...(Number.isFinite(value) ? [percentage(value)] : [])].slice(-Math.max(60, limit));
}

export function chartGeometry(values, width = 160, height = 64) {
  const samples = values.filter(Number.isFinite).map(percentage);
  if (!samples.length) return { line: '', area: '', dot: null };
  const points = samples.map((value, index) => ({ x: samples.length === 1 ? width : index / (samples.length - 1) * width, y: height - 2 - value / 100 * (height - 4) }));
  const pair = (point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
  let line = `M${pair(points[0])}`;
  for (let i = 1; i < points.length; i++) {
    const middle = ((points[i - 1].x + points[i].x) / 2).toFixed(2);
    line += ` C${middle},${points[i - 1].y.toFixed(2)} ${middle},${points[i].y.toFixed(2)} ${pair(points[i])}`;
  }
  const dot = points.at(-1);
  return { line, area: `${line} L${dot.x.toFixed(2)},${height} L${points[0].x.toFixed(2)},${height} Z`, dot };
}

export function interpolateSamples(previous, next, progress) {
  return next.map((value, index) => interpolateValue(previous[Math.min(index, previous.length - 1)] ?? value, value, progress));
}

export function createStatsPanel(app, root) {
  const heading = el('div', 'section-heading'); heading.append(icon('branch'), el('h2', '', 'Git & system'));
  const git = el('div', 'git-summary'); const metrics = el('div', 'metrics');
  const gitEmpty = el('p', 'empty', 'Open a project folder to see its branch and changes.');
  const gitBranch = el('div', 'git-branch'), branchName = el('strong'); gitBranch.append(icon('branch'), branchName);
  const gitDetails = el('div', 'git-details'), changed = el('span'), ahead = el('span'), behind = el('span'); gitDetails.append(changed, ahead, behind); git.append(gitEmpty, gitBranch, gitDetails);
  root.append(heading, git, metrics, el('p', 'chart-caption muted', 'Last 120 samples · fixed 0–100% scale'));
  const history = { cpu: [], ram: [], disk: [] };
  const rows = {};
  for (const [key, label] of [['cpu', 'CPU'], ['ram', 'Memory'], ['disk', 'Disk used']]) {
    const row = el('div', 'metric'); const title = el('div', 'metric-title'); const value = el('span', '', '—'); title.append(el('span', 'muted', label), value);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 160 64'); svg.setAttribute('aria-hidden', 'true');
    const make = (tag, attrs) => { const node = document.createElementNS(svg.namespaceURI, tag); for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value); return node; };
    const gradientId = `metric-${key}-${crypto.randomUUID()}`;
    const defs = make('defs', {}), gradient = make('linearGradient', { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' });
    gradient.append(make('stop', { offset: '0%', 'stop-color': 'currentColor', 'stop-opacity': '.35' }), make('stop', { offset: '100%', 'stop-color': 'currentColor', 'stop-opacity': '.02' })); defs.append(gradient);
    const grid = make('path', { d: 'M0,2H160 M0,32H160 M0,62H160', class: 'chart-grid' });
    const area = make('path', { fill: `url(#${gradientId})`, class: 'chart-area' });
    const line = make('path', { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', class: 'chart-line' });
    const dot = make('circle', { r: '2.5', fill: 'currentColor', class: 'chart-dot' }); dot.style.opacity = '0';
    const detail = el('p', 'metric-detail muted', '—');
    svg.append(defs, grid, area, line, dot); row.append(title, svg, detail); metrics.append(row); rows[key] = { value, detail, line, area, dot, displayed: [], frame: null };
  }
  function refreshGit() {
    const pane = app.activePane(); const status = pane?.git;
    gitEmpty.hidden = !!status?.repository; gitBranch.hidden = gitDetails.hidden = !status?.repository;
    if (!status?.repository) return;
    branchName.textContent = status.branch || pane.branch || 'Detached HEAD';
    tweenNumber(changed, status.changed, (value) => `${Math.round(value)} changed`); tweenNumber(ahead, status.ahead, (value) => `↑ ${Math.round(value)}`); tweenNumber(behind, status.behind, (value) => `↓ ${Math.round(value)}`);
  }
  window.omen.git.onChange(({ id, ...status }) => { const pane = app.workspace.panes.get(id); if (pane) { pane.git = status; if (pane.id === app.activePane()?.id) refreshGit(); app.renderTabs(); } });
  window.omen.stats.onChange((stats) => {
    const percentages = metricPercentages(stats);
    const available = { cpu: Number.isFinite(stats.cpuPercent), ram: stats.memory?.totalBytes > 0 && Number.isFinite(stats.memory.usedBytesEstimate), disk: stats.disk?.totalBytes > 0 && Number.isFinite(stats.disk.availableBytes) };
    const details = metricDetails(stats, navigator.hardwareConcurrency || 0);
    for (const [key, value] of Object.entries(percentages)) {
      const row = rows[key]; row.detail.textContent = details[key] || 'Unavailable';
      if (!available[key]) { row.value.textContent = '—'; continue; }
      history[key] = sampleHistory(history[key], value);
      tweenNumber(row.value, value, (number) => `${Math.round(number)}%`);
      cancelAnimationFrame(row.frame);
      const previous = row.displayed, started = performance.now();
      function paint(now) {
        const progress = reducedMotion() ? 1 : Math.min(1, (now - started) / 300);
        row.displayed = interpolateSamples(previous, history[key], progress);
        const geometry = chartGeometry(row.displayed); row.line.setAttribute('d', geometry.line); row.area.setAttribute('d', geometry.area);
        if (geometry.dot) { row.dot.setAttribute('cx', geometry.dot.x); row.dot.setAttribute('cy', geometry.dot.y); row.dot.style.opacity = '1'; }
        if (progress < 1) row.frame = requestAnimationFrame(paint);
      }
      paint(started);
    }
  });
  return { refresh: refreshGit };
}
