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

export async function copyText(text, env) {
  const tools = process.platform === 'darwin' ? [['pbcopy']] : [
    ...(env.WAYLAND_DISPLAY ? [['wl-copy']] : []),
    ...(env.DISPLAY ? [['xclip', '-selection', 'clipboard'], ['xsel', '--clipboard', '--input']] : []),
  ];
  for (const [file, ...args] of tools) {
    if (await writeClipboard(file, args, text, env)) return true;
  }
  return false;
}
