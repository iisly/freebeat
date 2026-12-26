import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const publicDir = join(rootDir, 'public');
const iconsDir = join(publicDir, 'icons');

mkdirSync(iconsDir, { recursive: true });

// CRC32 lookup table for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, y * stride + stride);
  }

  const compressed = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

// Signed distance to rounded rectangle centered at (cx, cy) with half-sizes (hx, hy)
function roundedRectSdf(px, py, cx, cy, hx, hy, r) {
  const dx = Math.abs(px - cx) - (hx - r);
  const dy = Math.abs(py - cy) - (hy - r);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - r;
}

function blendPixel(buf, idx, r, g, b, alpha) {
  const inv = 1 - alpha;
  buf[idx] = Math.round(buf[idx] * inv + r * alpha);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * alpha);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * alpha);
  buf[idx + 3] = 255;
}

// Teenage Engineering Pocket Operator inspired 4x4 step pad pattern
const PAD_COLORS = [
  ['#FF5500', '#24242B', '#24242B', '#FF5500'],
  ['#24242B', '#FFB800', '#24242B', '#FFB800'],
  ['#24242B', '#24242B', '#00E5FF', '#24242B'],
  ['#FF5500', '#24242B', '#FF5500', '#F4F4F6'],
];

function renderIconPng(size, maskable) {
  const buf = Buffer.alloc(size * size * 4);
  const [bgR, bgG, bgB] = hexToRgb('#000000');
  for (let i = 0; i < size * size * 4; i += 4) {
    buf[i] = bgR;
    buf[i + 1] = bgG;
    buf[i + 2] = bgB;
    buf[i + 3] = 255;
  }

  const padding = maskable ? size * 0.2 : size * 0.08;
  const innerSize = size - padding * 2;
  const center = size / 2;

  // Chassis rounded square
  const [chassisR, chassisG, chassisB] = hexToRgb('#0E0E11');
  const [borderR, borderG, borderB] = hexToRgb('#26262E');
  const chassisHalf = innerSize / 2;
  const chassisRadius = innerSize * 0.16;
  const borderWidth = Math.max(1.5, size * 0.008);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const d = roundedRectSdf(px, py, center, center, chassisHalf, chassisHalf, chassisRadius);
      if (d < 1.0) {
        const idx = (y * size + x) * 4;
        const cov = Math.max(0, Math.min(1, 0.5 - d));
        if (d > -borderWidth) {
          blendPixel(buf, idx, borderR, borderG, borderB, cov);
        } else {
          blendPixel(buf, idx, chassisR, chassisG, chassisB, cov);
        }
      }
    }
  }

  // 4x4 step pad grid inside chassis
  const gridInset = innerSize * 0.14;
  const gridSize = innerSize - gridInset * 2;
  const gap = gridSize * 0.08;
  const cellSize = (gridSize - gap * 3) / 4;
  const cellRadius = cellSize * 0.22;
  const startX = padding + gridInset;
  const startY = padding + gridInset;

  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const [pr, pg, pb] = hexToRgb(PAD_COLORS[row][col]);
      const cx = startX + col * (cellSize + gap) + cellSize / 2;
      const cy = startY + row * (cellSize + gap) + cellSize / 2;
      const hx = cellSize / 2;
      const hy = cellSize / 2;

      const minX = Math.max(0, Math.floor(cx - hx - 2));
      const maxX = Math.min(size - 1, Math.ceil(cx + hx + 2));
      const minY = Math.max(0, Math.floor(cy - hy - 2));
      const maxY = Math.min(size - 1, Math.ceil(cy + hy + 2));

      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const d = roundedRectSdf(x + 0.5, y + 0.5, cx, cy, hx, hy, cellRadius);
          if (d < 1.0) {
            const cov = Math.max(0, Math.min(1, 0.5 - d));
            const idx = (y * size + x) * 4;
            blendPixel(buf, idx, pr, pg, pb, cov);
          }
        }
      }
    }
  }

  return encodePng(size, size, buf);
}

function renderIconSvg() {
  const size = 512;
  const pad = 40;
  const inner = size - pad * 2;
  const inset = inner * 0.14;
  const grid = inner - inset * 2;
  const gap = grid * 0.08;
  const cell = (grid - gap * 3) / 4;
  const rx = (cell * 0.22).toFixed(1);

  const rects = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const x = (pad + inset + c * (cell + gap)).toFixed(1);
      const y = (pad + inset + r * (cell + gap)).toFixed(1);
      const s = cell.toFixed(1);
      rects.push(`  <rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${rx}" fill="${PAD_COLORS[r][c]}"/>`);
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
  <rect width="${size}" height="${size}" fill="#000000"/>
  <rect x="${pad}" y="${pad}" width="${inner}" height="${inner}" rx="${(inner * 0.16).toFixed(1)}" fill="#0E0E11" stroke="#26262E" stroke-width="4"/>
${rects.join('\n')}
</svg>
`;
}

const svg = renderIconSvg();
writeFileSync(join(publicDir, 'favicon.svg'), svg, 'utf8');
writeFileSync(join(iconsDir, 'icon.svg'), svg, 'utf8');
writeFileSync(join(iconsDir, 'icon-192.png'), renderIconPng(192, false));
writeFileSync(join(iconsDir, 'icon-512.png'), renderIconPng(512, false));
writeFileSync(join(iconsDir, 'icon-maskable-512.png'), renderIconPng(512, true));
writeFileSync(join(iconsDir, 'apple-touch-icon.png'), renderIconPng(180, false));

console.log('Generated SVG and PNG PWA icons in public/');
