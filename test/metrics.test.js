import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpuPercent, cpuTotals, formatBytes, formatStatus, snapshot } from '../lib/metrics.js';

test('CPU usage is the busy percentage between two samples', () => {
  const core = (user, nice, sys, idle, irq) => ({ times: { user, nice, sys, idle, irq } });
  const before = cpuTotals([core(1, 2, 3, 40, 4), core(4, 3, 2, 50, 1)]);
  const after = cpuTotals([core(5, 2, 5, 54, 4), core(5, 3, 3, 68, 1)]);
  assert.deepEqual(before, { idle: 90, total: 110 });
  assert.equal(cpuPercent(before, after), 20);
  assert.equal(cpuPercent(before, before), null);
  assert.equal(cpuPercent(undefined, after), null);
  assert.equal(cpuPercent(after, before), null);
});

test('status reports meaningful units and unavailable values', () => {
  const gib = 1024 ** 3;
  assert.equal(formatBytes(512 * 1024 ** 2), '512 MiB');
  assert.equal(formatStatus({
    cpuPercent: 12,
    memory: { usedBytesEstimate: 9.25 * gib, totalBytes: 16 * gib },
    disk: { availableBytes: 84 * gib },
  }), 'CPU 12%  |  RAM 9.3/16 GiB  |  Disk 84 GiB free');
  assert.equal(formatStatus({
    cpuPercent: null,
    memory: { usedBytesEstimate: gib / 2, totalBytes: 16 * gib },
    disk: null,
  }), 'CPU --  |  RAM 512 MiB/16 GiB  |  Disk --');
});

test('system snapshot returns bounded measurements', async () => {
  const stats = await snapshot();
  assert.ok(stats.memory.totalBytes > 0);
  assert.ok(stats.memory.usedBytesEstimate >= 0);
  assert.ok(stats.memory.usedBytesEstimate <= stats.memory.totalBytes);
  assert.ok(stats.cpuPercent === null || (stats.cpuPercent >= 0 && stats.cpuPercent <= 100));
  assert.ok(stats.uptimeSeconds >= 0);
  if (stats.disk) assert.ok(stats.disk.totalBytes >= stats.disk.availableBytes);
});
