import { spawn } from 'node:child_process';

function writeClipboard(file, args, text, env) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { env, stdio: ['pipe', 'ignore', 'ignore'], timeout: 1500, killSignal: 'SIGKILL' });
    child.once('error', () => resolve(false));
    child.once('close', (code) => resolve(code === 0));
    child.stdin.on('error', () => resolve(false));
    child.stdin.end(text);
  });
}

export async function copyText(text, env = process.env) {
  const tools = process.platform === 'darwin' ? [['pbcopy']] : [
    ...(env.WAYLAND_DISPLAY ? [['wl-copy']] : []),
    ...(env.DISPLAY ? [['xclip', '-selection', 'clipboard'], ['xsel', '--clipboard', '--input']] : []),
  ];
  for (const [file, ...args] of tools) {
    if (await writeClipboard(file, args, text, env)) return true;
  }
  return false;
}

export function parseOsc52(data) {
  if (typeof data !== 'string' || data.length > 1_398_110) return null;
  const separator = data.indexOf(';');
  if (separator < 0 || !/^[cps]*$/.test(data.slice(0, separator))) return null;
  const encoded = data.slice(separator + 1);
  if (encoded === '?' || /[^A-Za-z0-9+/=]/.test(encoded) || !/^[^=]*={0,2}$/.test(encoded)) return null;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > 1024 * 1024 || bytes.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) return null;
  if (encoded.includes('=') && bytes.toString('base64') !== encoded) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return null; }
}
