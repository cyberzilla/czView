import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const SIZES = [16, 48, 128];

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let b = 0; b < 8; b++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function insideRoundedRect(x, y, size, margin, radius) {
  const min = margin;
  const max = size - 1 - margin;
  if (x < min || x > max || y < min || y > max) return false;
  const cx = x < min + radius ? min + radius : x > max - radius ? max - radius : x;
  const cy = y < min + radius ? min + radius : y > max - radius ? max - radius : y;
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const margin = Math.max(1, Math.floor(size / 16));
  const radius = Math.max(2, Math.floor(size / 4.5));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      if (!insideRoundedRect(x, y, size, margin, radius)) {
        rgba[idx + 3] = 0;
        continue;
      }

      const nx = x / size;
      const ny = y / size;

      // Document glyph inset
      const inDoc = nx >= 0.25 && nx <= 0.75 && ny >= 0.2 && ny <= 0.8;
      const inFold = nx >= 0.57 && nx <= 0.75 && ny >= 0.2 && ny <= 0.38 && nx - 0.57 > ny - 0.2;
      const inEye =
        Math.hypot((nx - 0.5) / 0.14, (ny - 0.56) / 0.09) <= 1.0 &&
        Math.hypot(nx - 0.5, ny - 0.56) >= 0.038;

      if (inDoc && !inFold && !inEye) {
        // Crisp light slate sheet inside cobalt badge
        rgba[idx] = 248;
        rgba[idx + 1] = 250;
        rgba[idx + 2] = 252;
        rgba[idx + 3] = 255;
      } else {
        // Deep cobalt-to-indigo gradient background
        const t = (nx + ny) * 0.5;
        rgba[idx] = Math.round(37 + t * 25);
        rgba[idx + 1] = Math.round(99 - t * 20);
        rgba[idx + 2] = Math.round(235 - t * 15);
        rgba[idx + 3] = 255;
      }
    }
  }
  return encodePng(size, size, rgba);
}

const outDir = resolve(process.cwd(), 'public', 'icons');
mkdirSync(outDir, { recursive: true });
for (const size of SIZES) {
  const target = resolve(outDir, `icon-${size}.png`);
  writeFileSync(target, renderIcon(size));
  console.log(`Generated ${target} (${size}x${size})`);
}
