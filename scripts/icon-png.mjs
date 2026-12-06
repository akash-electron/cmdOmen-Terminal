import { deflateSync } from 'node:zlib';

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, bytes) {
  const name = Buffer.from(type);
  const result = Buffer.alloc(bytes.length + 12);
  result.writeUInt32BE(bytes.length); name.copy(result, 4); bytes.copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([name, bytes])), bytes.length + 8);
  return result;
}

// SDF coverage gives the same clean rounded square/diamond at every icon size.
// Rendering locally on the CPU also works on Macs without a captureable GPU.
export function renderIcon(size = 1024) {
  const pixels = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xx = (x + 0.5) / size * 1024 - 512, yy = (y + 0.5) / size * 1024 - 512;
      const qx = Math.abs(xx) - 248, qy = Math.abs(yy) - 248;
      const distance = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 216;
      const alpha = Math.max(0, Math.min(1, .5 - distance * size / 1024));
      const gradient = Math.max(0, Math.min(1, (xx * .25 + yy + 640) / 1280));
      let r = 48 * (1 - gradient) + 16 * gradient;
      let g = 59 * (1 - gradient) + 22 * gradient;
      let b = 70 * (1 - gradient) + 29 * gradient;
      const diamond = Math.abs(xx) + Math.abs(yy);
      const glyph = Math.max(Math.max(0, Math.min(1, .5 - (Math.abs(diamond - 278) - 30) * size / 1024)), Math.max(0, Math.min(1, .5 - (diamond - 105) * size / 1024)));
      r = r * (1 - glyph) + (181 - gradient * 98) * glyph;
      g = g * (1 - glyph) + (245 - gradient * 60) * glyph;
      b = b * (1 - glyph) + (221 - gradient * 39) * glyph;
      const index = y * (size * 4 + 1) + 1 + x * 4;
      pixels[index] = Math.round(r); pixels[index + 1] = Math.round(g); pixels[index + 2] = Math.round(b); pixels[index + 3] = Math.round(alpha * 255);
    }
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
