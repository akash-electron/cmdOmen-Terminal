// Build the app icon (build/icon.svg → icon.png → icon.icns) from the cmdOmen
// mark: a rounded diamond frame around a ">" prompt and a "_" cursor
// (the "Monolith >_" design), on a dark macOS tile with a mint glow.
// Run: npm run icon
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import electron from 'electron';

const root = fileURLToPath(new URL('../build/', import.meta.url));

// The mark on a 64×64 grid; the renderer uses the same shapes (app/renderer/dom.js).
export const MARK = '<rect x="11" y="11" width="42" height="42" rx="8.5" transform="rotate(45 32 32)" fill="none" stroke="currentColor" stroke-width="3.8"/><path fill="currentColor" d="M24.5 18 39.5 26 24.5 34V29.2L31.4 26 24.5 22.8Z"/><rect x="24.5" y="38.5" width="15" height="3.8" rx="1.9" fill="currentColor"/>';

// macOS grid: an 824px tile inset 100px in the 1024px canvas; the mark is ~60% of the tile.
const tile = 'x="100" y="100" width="824" height="824" rx="185"';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs>
  <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#172025"/><stop offset="1" stop-color="#0D1215"/></linearGradient>
  <radialGradient id="glow" cx="0.5" cy="0.34" r="0.82"><stop offset="0" stop-color="#A4D9CD" stop-opacity=".20"/><stop offset=".55" stop-color="#A4D9CD" stop-opacity=".04"/><stop offset="1" stop-color="#A4D9CD" stop-opacity="0"/></radialGradient>
  <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".10"/><stop offset=".12" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>
  <clipPath id="clip"><rect ${tile}/></clipPath>
  <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="20" stdDeviation="20" flood-color="#000" flood-opacity=".45"/></filter>
  <filter id="markglow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="16" result="blur"/><feFlood flood-color="#A4D9CD" flood-opacity=".38"/><feComposite in2="blur" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<rect ${tile} fill="url(#tile)" filter="url(#shadow)"/>
<rect ${tile} fill="url(#glow)"/>
<g clip-path="url(#clip)" fill="none" stroke="#A4D9CD">${[70, 52, 36, 22, 10].map((width) => `<rect ${tile} stroke-opacity=".035" stroke-width="${width}"/>`).join('')}</g>
<rect ${tile} fill="url(#sheen)"/>
<rect x="103" y="103" width="818" height="818" rx="182" fill="none" stroke="#A4D9CD" stroke-opacity=".25" stroke-width="5"/>
<g filter="url(#markglow)"><g transform="translate(262 262) scale(7.8125)" color="#A4D9CD">${MARK}</g></g>
</svg>`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await mkdir(root, { recursive: true });
  await writeFile(`${root}/icon.svg`, svg);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const rendered = spawnSync(electron, [fileURLToPath(new URL('./icon-render.mjs', import.meta.url)), `${root}/icon.svg`, `${root}/icon.png`], { stdio: 'inherit', env });
  if (rendered.status !== 0) throw new Error('icon-render failed');
  await mkdir(`${root}/icon.iconset`, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const target = `${root}/icon.iconset/icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
      const result = spawnSync('sips', ['-z', String(size * scale), String(size * scale), `${root}/icon.png`, '--out', target], { stdio: 'ignore' });
      if (result.status !== 0) throw new Error('sips failed');
    }
  }
  const result = spawnSync('iconutil', ['-c', 'icns', `${root}/icon.iconset`, '-o', `${root}/icon.icns`], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('iconutil failed');
  console.log(`Created ${root}/icon.icns`);
}
