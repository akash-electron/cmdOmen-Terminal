export function readCommandEvent(data) {
  const exit = /^exit=(\d{1,3})\|(\d{1,12})$/.exec(data);
  if (exit) {
    const exitCode = Number(exit[1]);
    const durationMs = Number(exit[2]);
    return exitCode <= 255 && durationMs <= 604800000 ? { type: 'exit', exitCode, durationMs } : null;
  }
  if (typeof data !== 'string' || data.length > 87390 || !/^(?:cmd|ai)=/.test(data)) return null;
  const separator = data.indexOf('=');
  const encoded = data.slice(separator + 1);
  if (!encoded || /[^A-Za-z0-9+/=]/.test(encoded) || !/^[^=]*={0,2}$/.test(encoded)) return null;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > 65536 || bytes.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) return null;
  if (encoded.includes('=') && bytes.toString('base64') !== encoded) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return null;
    return { type: data.slice(0, separator), text };
  } catch { return null; }
}

export function commandOutput(buffer, start, end) {
  const lines = [];
  for (let row = Math.max(0, start ?? 0, end - 199); row <= Math.min(end, buffer.length - 1); row++) {
    const line = buffer.getLine(row);
    if (line) lines.push(line.translateToString(true));
  }
  return lines.join('\n').trimEnd();
}

export function commandStatus(exitCode, durationMs) {
  return `${exitCode === 0 ? '✓' : `✗ exit ${exitCode} ·`} ${(durationMs / 1000).toFixed(1)}s`;
}
