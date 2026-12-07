import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { promisify } from 'node:util';
import { cpuPercent, cpuTotals, createSampler, formatBytes, formatStatus, memoryStats, parseMeminfo, parseVmStat, snapshot } from '../lib/metrics.js';

const vmStat = readFileSync(new URL('./fixtures/vm_stat.txt', import.meta.url), 'utf8');
const meminfo = readFileSync(new URL('./fixtures/meminfo.txt', import.meta.url), 'utf8');
const gib = 1024 ** 3;

test('vm_stat memory excludes file cache and counts physical compressed pages at the header page size', () => {
  assert.equal(parseVmStat(vmStat), 375000 * 16384);
  assert.equal(parseVmStat(vmStat.replace('16384 bytes', '4096 bytes')), 375000 * 4096);
  assert.equal(parseVmStat(vmStat.replace('100000.', '900000.').replace('500000.', '950000.')), 375000 * 16384);
  assert.equal(parseVmStat(vmStat.replace(/Pages purgeable:[ \t]*25000\./, 'Pages purgeable: 999999.')), 0);
  for (const text of ['', vmStat.replace('16384 bytes', '0 bytes'), vmStat.replace('16384 bytes', 'bad bytes'),
    vmStat.replace(/Pages active:.*\n/, ''), vmStat.replace('200000.', '-1.'),
    vmStat.replace('200000.', '9007199254740999.')]) assert.equal(parseVmStat(text), null, text);
});

test('Linux memory uses MemAvailable rather than MemFree or cache totals', () => {
  assert.deepEqual(parseMeminfo(meminfo), { totalBytes: 16 * gib, availableBytes: 8 * gib });
  assert.deepEqual(parseMeminfo(meminfo.replace('16384 kB', '0 kB')), { totalBytes: 16 * gib, availableBytes: 8 * gib });
  assert.deepEqual(parseMeminfo('MemTotal: 10 kB\nMemAvailable: 0 kB\n'), { totalBytes: 10240, availableBytes: 0 });
  for (const text of ['', 'MemTotal: 1 kB\n', 'MemTotal: 0 kB\nMemAvailable: 0 kB\n',
    'MemTotal: 1 kB\nMemAvailable: 2 kB\n', 'MemTotal: 10 MB\nMemAvailable: 2 MB\n',
    meminfo.replace('16777216', '9007199254740999')]) assert.equal(parseMeminfo(text), null, text);
});

test('memory sampling executes vm_stat once asynchronously with a one-second timeout and bounded fallback', async () => {
  let calls = 0;
  const base = { platform: 'darwin', totalBytes: 16 * gib, freeBytes: gib / 100 };
  const stats = await memoryStats({ ...base, run: async (file, args, options) => {
    calls++;
    assert.equal(file, '/usr/bin/vm_stat');
    assert.deepEqual(args, []);
    assert.equal(options.timeout, 1000);
    assert.equal(options.encoding, 'utf8');
    return { stdout: vmStat };
  } });
  assert.equal(calls, 1);
  assert.deepEqual(stats, { totalBytes: 16 * gib, usedBytesEstimate: 375000 * 16384 });
  for (const run of [async () => { throw new Error('timeout'); }, async () => ({ stdout: 'invalid' })]) {
    assert.deepEqual(await memoryStats({ ...base, run }), { totalBytes: base.totalBytes, usedBytesEstimate: base.totalBytes - base.freeBytes });
  }
  assert.equal((await memoryStats({ ...base, totalBytes: gib, run: async () => ({ stdout: vmStat }) })).usedBytesEstimate, gib);
  assert.deepEqual(await memoryStats({ platform: 'linux', totalBytes: gib, freeBytes: 0, read: async (path, encoding) => {
    assert.equal(path, '/proc/meminfo');
    assert.equal(encoding, 'utf8');
    return meminfo;
  } }), { totalBytes: 16 * gib, usedBytesEstimate: 8 * gib });
  assert.deepEqual(await memoryStats({ ...base, platform: 'linux', read: async () => { throw new Error('not found'); } }),
    { totalBytes: base.totalBytes, usedBytesEstimate: base.totalBytes - base.freeBytes });
  assert.deepEqual(await memoryStats({ platform: 'other', totalBytes: gib, freeBytes: 2 * gib }), { totalBytes: gib, usedBytesEstimate: 0 });
});

test('a timed-out memory child is terminated without blocking the event loop', { timeout: 5000 }, async () => {
  let responsive = false;
  let terminated = false;
  const ready = setImmediate().then(() => { responsive = true; });
  const stats = await memoryStats({ platform: 'darwin', totalBytes: 16 * gib, freeBytes: 4 * gib,
    run: async (_file, _args, options) => {
      try {
        return await promisify(execFile)(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], options);
      } catch (error) {
        terminated = error.killed;
        throw error;
      }
    } });
  assert.equal(responsive, true);
  assert.equal(terminated, true);
  assert.deepEqual(stats, { totalBytes: 16 * gib, usedBytesEstimate: 12 * gib });
  await ready;
});

test('sampler does not overlap memory reads, refresh on disk emits or publish stale samples after stop/restart', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const pending = [];
  const published = [];
  let disks = 0;
  const sampler = createSampler((line, stats) => published.push({ line, stats }), {
    interval: 10,
    sampleMemory: () => new Promise((resolve) => pending.push(resolve)),
    sampleDisk: async () => { disks++; return null; },
  });
  t.after(() => sampler.stop());
  const memory = { usedBytesEstimate: 6 * gib, totalBytes: 16 * gib };
  sampler.start();
  sampler.start();
  t.mock.timers.tick(100);
  assert.equal(pending.length, 1);
  assert.equal(published.length, 0);
  pending[0](memory);
  await setImmediate();
  assert.equal(published.length, 1);
  assert.deepEqual(published[0].stats.memory, memory);
  assert.match(published[0].line, /RAM 6\/16 GiB/);
  assert.equal(disks, 1);
  t.mock.timers.tick(10);
  assert.equal(pending.length, 2);
  sampler.stop();
  sampler.start();
  assert.equal(pending.length, 3);
  pending[1]({ usedBytesEstimate: gib, totalBytes: 16 * gib });
  await setImmediate();
  assert.equal(published.length, 1);
  pending[2](memory);
  await setImmediate();
  assert.equal(published.length, 2);
  assert.equal(disks, 1);
  sampler.stop();
  t.mock.timers.tick(100);
  assert.equal(pending.length, 3);
});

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
