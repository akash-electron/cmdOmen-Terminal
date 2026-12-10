import { execFile } from 'node:child_process';
import { readFile, statfs } from 'node:fs/promises';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const runFile = promisify(execFile);

export function parseVmStat(text) {
  const pageSize = Number(/\bpage size of (\d+) bytes\b/.exec(text)?.[1]);
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0) return null;
  const pages = new Map();
  for (const [, name, value] of text.matchAll(/^Pages (active|wired down|occupied by compressor|purgeable):[ \t]*(\d+)\.?[ \t]*\r?$/gm)) {
    const count = Number(value);
    if (!Number.isSafeInteger(count) || pages.has(name)) return null;
    pages.set(name, count);
  }
  if (pages.size !== 4) return null;
  const used = Math.max(0, pages.get('active') + pages.get('wired down') + pages.get('occupied by compressor') - pages.get('purgeable')) * pageSize;
  return Number.isSafeInteger(used) ? used : null;
}

export function parseMeminfo(text) {
  const totalBytes = Number(/^MemTotal:[ \t]*(\d+)[ \t]+kB[ \t]*\r?$/m.exec(text)?.[1]) * 1024;
  const availableBytes = Number(/^MemAvailable:[ \t]*(\d+)[ \t]+kB[ \t]*\r?$/m.exec(text)?.[1]) * 1024;
  if (!Number.isSafeInteger(totalBytes) || !Number.isSafeInteger(availableBytes) || totalBytes <= 0 || availableBytes > totalBytes) return null;
  return { totalBytes, availableBytes };
}

export async function memoryStats({ platform = process.platform, totalBytes = os.totalmem(), freeBytes = os.freemem(),
  run = runFile, read = readFile } = {}) {
  try {
    if (platform === 'darwin') {
      const { stdout } = await run('/usr/bin/vm_stat', [], { encoding: 'utf8', timeout: 1000, maxBuffer: 128 * 1024 });
      const used = parseVmStat(stdout);
      if (used !== null) return { usedBytesEstimate: Math.min(totalBytes, used), totalBytes };
    } else if (platform === 'linux') {
      const memory = parseMeminfo(await read('/proc/meminfo', 'utf8'));
      if (memory) return { usedBytesEstimate: memory.totalBytes - memory.availableBytes, totalBytes: memory.totalBytes };
    }
  } catch { /* Keep stats available if the OS counter is missing, malformed or times out. */ }
  return { usedBytesEstimate: Math.max(0, Math.min(totalBytes, totalBytes - freeBytes)), totalBytes };
}

export function cpuTotals(cpus = os.cpus()) {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

export function cpuPercent(before, after) {
  if (!before || after.total <= before.total || after.idle < before.idle) return null;
  const total = after.total - before.total;
  return Math.round(100 * Math.max(0, Math.min(1, 1 - (after.idle - before.idle) / total)));
}

export async function diskStats(platform = process.platform) {
  try {
    const path = platform === 'win32' ? `${process.env.SystemDrive || 'C:'}\\` : '/';
    const { bsize, blocks, bavail } = await statfs(path);
    return { path, totalBytes: bsize * blocks, availableBytes: bsize * bavail };
  } catch {
    return null;
  }
}

function systemStats(cpu, disk, memory) {
  return {
    cpuPercent: cpu,
    memory,
    disk,
    uptimeSeconds: Math.floor(os.uptime()),
  };
}

export async function snapshot() {
  const before = cpuTotals();
  const [disk, memory] = await Promise.all([diskStats(), memoryStats(), delay(150)]);
  return systemStats(cpuPercent(before, cpuTotals()), disk, memory);
}

export function formatBytes(bytes) {
  const gib = bytes / 1024 ** 3;
  const value = gib >= 1 ? gib : bytes / 1024 ** 2;
  return `${Number(value.toFixed(1))} ${gib >= 1 ? 'GiB' : 'MiB'}`;
}

export function formatMetrics(stats) {
  const { usedBytesEstimate, totalBytes } = stats.memory;
  const used = formatBytes(usedBytesEstimate);
  const total = formatBytes(totalBytes);
  const unit = total.split(' ')[1];
  const memory = used.endsWith(` ${unit}`) ? used.slice(0, -(unit.length + 1)) : used;
  return {
    cpu: stats.cpuPercent === null ? '--' : `${stats.cpuPercent}%`,
    ram: `${memory}/${total}`,
    disk: stats.disk ? `${formatBytes(stats.disk.availableBytes)} free` : '--',
  };
}

export function formatStatus(stats) {
  const { cpu, ram, disk } = formatMetrics(stats);
  return `CPU ${cpu}  |  RAM ${ram}  |  Disk ${disk}`;
}

// Single sampler per session. Disk I/O is asynchronous and refreshed less often.
export function createSampler(publish, { interval = 2000, diskInterval = 30000, sampleMemory = memoryStats, sampleDisk = diskStats } = {}) {
  let timer;
  let previous;
  let latestCpu = null;
  let disk = null;
  let diskAt = -Infinity;
  let pending = false;
  let generation = 0;

  async function tick() {
    if (pending) return;
    pending = true;
    const started = generation;
    const current = cpuTotals();
    latestCpu = cpuPercent(previous, current) ?? latestCpu;
    previous = current;
    const refreshDisk = performance.now() - diskAt >= diskInterval;
    try {
      const [memory, nextDisk] = await Promise.all([sampleMemory(), refreshDisk ? sampleDisk() : disk]);
      // A stopped/restarted sampler must not publish an older async read.
      if (started !== generation || !timer) return;
      if (refreshDisk) {
        disk = nextDisk;
        diskAt = performance.now();
      }
      const stats = systemStats(latestCpu, disk, memory);
      publish(formatStatus(stats), stats);
    } finally {
      if (started === generation) pending = false;
    }
  }

  return {
    start() {
      if (timer) return;
      generation++;
      timer = setInterval(() => { void tick(); }, interval);
      timer.unref();
      void tick();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
      previous = undefined;
      generation++;
      pending = false;
    },
  };
}
