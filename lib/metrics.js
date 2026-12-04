import { statfs } from 'node:fs/promises';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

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

async function diskStats() {
  try {
    const { bsize, blocks, bavail } = await statfs('/');
    return { path: '/', totalBytes: bsize * blocks, availableBytes: bsize * bavail };
  } catch {
    return null;
  }
}

function systemStats(cpu, disk) {
  const totalBytes = os.totalmem();
  return {
    cpuPercent: cpu,
    memory: { usedBytesEstimate: Math.max(0, totalBytes - os.freemem()), totalBytes },
    disk,
    uptimeSeconds: Math.floor(os.uptime()),
  };
}

export async function snapshot() {
  const before = cpuTotals();
  const [disk] = await Promise.all([diskStats(), delay(150)]);
  return systemStats(cpuPercent(before, cpuTotals()), disk);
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
export function createSampler(publish, { interval = 2000, diskInterval = 30000 } = {}) {
  let timer;
  let previous;
  let latestCpu = null;
  let disk = null;
  let diskAt = -Infinity;
  let diskPending = false;

  function emit() {
    const stats = systemStats(latestCpu, disk);
    publish(formatStatus(stats), stats);
  }

  function tick() {
    const current = cpuTotals();
    latestCpu = cpuPercent(previous, current) ?? latestCpu;
    previous = current;
    emit();

    if (diskPending || performance.now() - diskAt < diskInterval) return;
    diskPending = true;
    void diskStats().then((value) => {
      disk = value;
      diskAt = performance.now();
      diskPending = false;
      if (timer) emit();
    });
  }

  return {
    start() {
      if (timer) return;
      timer = setInterval(tick, interval);
      timer.unref();
      tick();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
      previous = undefined;
    },
  };
}
