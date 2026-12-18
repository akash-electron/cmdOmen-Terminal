const control = /[\x00-\x1f\x7f-\x9f]/u;
const maxPayload = 32768;
const windowsPath = /^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/;
const listingTypes = ['d', 'f', 'x', 'l'];

function decode(value, maxText = 12000, maxEncoded = 24000) {
  if (!value || value.length > maxEncoded || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  try {
    const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!text.trim() || text.length > maxText || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(text)) return null;
    return text;
  } catch { return null; }
}

// A directory listing card: { dir, cols, rows, items: [{ n, t, s? }] }. The shell
// owns the layout, so the renderer only draws what it is given. Anything that
// does not match the shape exactly is dropped instead of half-rendered.
export function parseListing(object) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) return null;
  const { dir, cols, rows, items } = object;
  if (typeof dir !== 'string' || !dir || dir.length > 4096 || control.test(dir)) return null;
  if (!dir.startsWith('/') && !windowsPath.test(dir)) return null;
  if (!Number.isInteger(cols) || cols < 1 || cols > 40) return null;
  if (!Number.isInteger(rows) || rows < 1 || rows > 200) return null;
  if (!Array.isArray(items) || items.length > 400) return null;
  const clean = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const { n, t, s } = item;
    if (typeof n !== 'string' || !n.length || n.length > 255 || control.test(n) || n.includes('/')) return null;
    if (!listingTypes.includes(t)) return null;
    const entry = { n, t };
    if (s !== undefined) {
      if (!Number.isSafeInteger(s) || s < 0) return null;
      entry.s = s;
    }
    clean.push(entry);
  }
  return { dir, cols, rows, items: clean };
}

export function parseOsc(payload) {
  if (typeof payload !== 'string' || payload.length > maxPayload || control.test(payload)) return null;
  const equals = payload.indexOf('=');
  if (equals < 1) return null;
  const type = payload.slice(0, equals);
  const value = payload.slice(equals + 1);
  if (['prompt', 'paste'].includes(type) && ['on', 'off'].includes(value)) return { type, value: value === 'on' };
  if (type === 'paste' && /^on\|[1-9]\d{0,5}$/.test(value)) return { type, value: true, lines: Number(value.slice(3)) };
  if (type === 'clear' && value === 'output') return { type, value };
  if (type === 'cwd' && value.length <= 120) return { type, value };
  if (type === 'path' && (windowsPath.test(value) || value.startsWith('/')) && value.length <= 4096) return { type, value };
  if (type === 'branch' && /^[a-zA-Z0-9._/-]{0,24}$/.test(value)) return { type, value };
  if (type === 'ai' && value === 'done') return { type, value: null };
  if (type === 'list') {
    if (value.length > 32000) return null;
    const decoded = decode(value, 24000, 32000);
    if (decoded === null) return null;
    let object;
    try { object = JSON.parse(decoded); } catch { return null; }
    const listing = parseListing(object);
    return listing === null ? null : { type: 'list', value: listing };
  }
  if (type === 'cmd' || type === 'ai') {
    const decoded = decode(value);
    return decoded === null ? null : { type, value: decoded };
  }
  if (type === 'exit' && /^\d{1,3}\|\d{1,13}$/.test(value)) {
    const [code, duration] = value.split('|').map(Number);
    if (code <= 255 && duration <= 604800000) return { type, code, duration };
  }
  if (type === 'hint') {
    if (!value) return { type, value: null };
    const parts = value.split('|');
    if (parts.length !== 4) return null;
    const [source, index, total, detail] = parts;
    if (!/^[\w -]{1,32}$/.test(source) || !/^\d{1,4}$/.test(index) || !/^\d{1,4}$/.test(total) || detail.length > 240) return null;
    if (Number(index) < 1 || Number(total) < Number(index) || Number(total) > 2000) return null;
    return { type, value: { source, index: Number(index), total: Number(total), detail } };
  }
  return null;
}

// Scan in the main process too: notifications and close confirmations must not
// depend on a renderer claiming whether its shell is idle. Memory stays bounded.
export function createOscScanner(publish) {
  let pending = '';
  return (chunk) => {
    const text = pending + chunk;
    pending = '';
    let offset = 0;
    while (offset < text.length) {
      const start = text.indexOf('\x1b]6977;', offset);
      if (start < 0) {
        pending = text.slice(-7);
        return;
      }
      const endST = text.indexOf('\x1b\\', start + 7);
      const endBEL = text.indexOf('\x07', start + 7);
      const end = endST < 0 ? endBEL : endBEL < 0 ? endST : Math.min(endST, endBEL);
      if (end < 0) {
        pending = text.length - start <= maxPayload + 7 ? text.slice(start) : '';
        return;
      }
      const event = parseOsc(text.slice(start + 7, end));
      if (event) publish(event);
      offset = end + (end === endST ? 2 : 1);
    }
  };
}
