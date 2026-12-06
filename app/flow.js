export function createFlowControl(pause, resume, { high = 512 * 1024, low = 128 * 1024 } = {}) {
  let bytes = 0;
  let sequence = 0;
  let paused = false;
  const pending = new Map();
  return {
    issue(size) {
      const id = ++sequence;
      pending.set(id, size);
      bytes += size;
      if (!paused && bytes > high) { paused = true; pause(); }
      return id;
    },
    acknowledge(id) {
      if (!pending.has(id)) return false;
      bytes -= pending.get(id);
      pending.delete(id);
      if (paused && bytes < low) { paused = false; resume(); }
      return true;
    },
    get bytes() { return bytes; },
    get paused() { return paused; },
  };
}
