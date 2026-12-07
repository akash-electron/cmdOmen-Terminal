import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { columnWidths, titlebarColumns, titlebarAction } from '../app/renderer/titlebar.js';
import { flipOffset, interpolateValue } from '../app/renderer/motion.js';
import { chartGeometry, sampleHistory, interpolateSamples, metricPercentages } from '../app/renderer/stats-panel.js';

test('app FLIP offsets and number tweens preserve endpoints and bound progress', () => {
  assert.deepEqual(flipOffset({ left: 10, top: 80 }, { left: 20, top: 40 }), { x: -10, y: 40 });
  assert.equal(interpolateValue(10, 90, -1), 10);
  assert.equal(interpolateValue(10, 90, 2), 90);
  assert.ok(interpolateValue(10, 90, .5) > 50);
  assert.deepEqual(interpolateSamples([10, 30], [20, 40, 80], 0), [10, 30, 30]);
  assert.deepEqual(interpolateSamples([10, 30], [20, 40, 80], 1), [20, 40, 80]);
});

test('app charts retain 120 real samples and use a fixed scale with smooth area and current dot', () => {
  let history = [];
  for (let i = 0; i < 140; i++) history = sampleHistory(history, i % 101);
  assert.equal(history.length, 120); assert.equal(history[0], 20); assert.equal(history.at(-1), 38);
  assert.deepEqual(sampleHistory([1, 2], null), [1, 2]);
  assert.deepEqual(chartGeometry([]), { line: '', area: '', dot: null });
  assert.deepEqual(chartGeometry([NaN, 100]).dot, { x: 160, y: 2 });
  const geometry = chartGeometry([0, 50, 100]);
  assert.equal(geometry.line, 'M0.00,62.00 C40.00,62.00 40.00,32.00 80.00,32.00 C120.00,32.00 120.00,2.00 160.00,2.00');
  assert.match(geometry.area, /L160.00,64 L0.00,64 Z$/);
  assert.equal(chartGeometry([10, 10]).dot.y, chartGeometry([0, 10, 100, 10]).dot.y, 'history must not rescale a value');
  assert.deepEqual(metricPercentages({ cpuPercent: NaN, memory: { totalBytes: 1, usedBytesEstimate: NaN } }), { cpu: 0, ram: 0, disk: 0 });
});

test('app titlebar and content share the same columns through collapse, resize and narrow windows', () => {
  assert.deepEqual(columnWidths(), { left: 248, right: 312 });
  assert.equal(titlebarColumns({ left: 300, right: 400 }), '300px minmax(0, 1fr) 400px');
  assert.equal(titlebarColumns({ tabsHidden: true }), '0px minmax(0, 1fr) 312px');
  assert.equal(titlebarColumns({ contextHidden: true }), '248px minmax(0, 1fr) 0px');
  assert.equal(titlebarColumns({ tabsHidden: true, contextHidden: true }), '0px minmax(0, 1fr) 0px');
  for (const width of [760, 900, 1100, 1380]) {
    const { left, right } = columnWidths({ width, left: 9999, right: 9999 });
    assert.ok(left + right <= width - 248);
  }
  assert.deepEqual(columnWidths({ width: NaN, left: NaN, right: -10 }), { left: 248, right: 272 });
});

test('app titlebar double-click honours macOS minimize/none and defaults to zoom', () => {
  assert.equal(titlebarAction('Minimize'), 'minimize');
  assert.equal(titlebarAction('None'), 'none');
  for (const preference of ['Maximize', 'Zoom', '', undefined]) assert.equal(titlebarAction(preference), 'zoom');
});

test('app titlebar uses a single 44px grid row with inherited columns and reduced motion', async () => {
  const css = await readFile(new URL('../app/renderer/styles.css', import.meta.url), 'utf8');
  assert.match(css, /grid-template-rows: 44px minmax\(0, 1fr\)/);
  assert.match(css, /grid-template-columns: subgrid/);
  assert.match(css, /--ease-out: cubic-bezier\(\.2,\.8,\.2,1\)/);
  assert.match(css, /--fast: 140ms; --medium: 220ms/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none !important; transition: none !important/);
  assert.doesNotMatch(css, /\.workspace-titlebar\s*\{/);
});
