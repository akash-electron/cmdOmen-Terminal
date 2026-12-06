import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

await mkdir(new URL('../app/dist/', import.meta.url), { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('../app/renderer/index.js', import.meta.url))],
  bundle: true,
  outfile: fileURLToPath(new URL('../app/dist/renderer.js', import.meta.url)),
  format: 'iife',
  target: 'chrome130',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
});
await copyFile(new URL('../app/renderer/index.html', import.meta.url), new URL('../app/dist/index.html', import.meta.url));
