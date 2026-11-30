import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'public', 'icons');

// Standard CRC32 table for PNG chunks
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

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter type None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

// Signed distance to a 2D polygon (negative = inside)
function sdPolygon(px, py, poly) {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const ex = xj - xi;
    const ey = yj - yi;
    const wx = px - xi;
    const wy = py - yi;
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
    const dx = wx - ex * t;
    const dy = wy - ey * t;
    d = Math.min(d, dx * dx + dy * dy);

    const cond1 = yi > py;
    const cond2 = yj > py;
    if (cond1 !== cond2 && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return (inside ? -1 : 1) * Math.sqrt(d);
}

function sdRoundedBox(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

function blendOver(dst, idx, r, g, b, alpha) {
  if (alpha <= 0) return;
  const a = Math.max(0, Math.min(1, alpha));
  const inv = 1 - a;
  const dstA = dst[idx + 3] / 255;
  const outA = a + dstA * inv;
  if (outA <= 0) return;
  dst[idx] = Math.round((r * a + dst[idx] * dstA * inv) / outA);
  dst[idx + 1] = Math.round((g * a + dst[idx + 1] * dstA * inv) / outA);
  dst[idx + 2] = Math.round((b * a + dst[idx + 2] * dstA * inv) / outA);
  dst[idx + 3] = Math.round(outA * 255);
}

function renderFlightIcon(size, maskable = false) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.25 / size; // normalized anti-aliasing width

  // Swept-wing navigation dart / aircraft in local aircraft coordinates (nose at +Y)
  const rawPlane = [
    [0.0, 0.34],
    [0.045, 0.16],
    [0.31, -0.04],
    [0.31, -0.11],
    [0.05, -0.03],
    [0.04, -0.21],
    [0.14, -0.29],
    [0.14, -0.34],
    [0.0, -0.29],
    [-0.14, -0.34],
    [-0.14, -0.29],
    [-0.04, -0.21],
    [-0.05, -0.03],
    [-0.31, -0.11],
    [-0.31, -0.04],
    [-0.045, 0.16]
  ];

  // Rotate 42 deg clockwise (heading NE) and scale for maskable safe-zone
  const scale = maskable ? 0.8 : 1.0;
  const angle = (42 * Math.PI) / 180;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const planeShiftX = 0.04 * scale;
  const planeShiftY = -0.04 * scale;

  const planePoly = rawPlane.map(([x, y]) => {
    const sx = x * scale;
    const sy = -y * scale; // screen Y down
    const rx = sx * cosA - sy * sinA;
    const ry = sx * sinA + sy * cosA;
    return [0.5 + rx + planeShiftX, 0.5 + ry + planeShiftY];
  });

  const wp1 = [0.5 - 0.25 * scale, 0.5 + 0.25 * scale];

  for (let py = 0; py < size; py++) {
    const ny = (py + 0.5) / size;
    for (let px = 0; px < size; px++) {
      const nx = (px + 0.5) / size;
      const idx = (py * size + px) * 4;

      // 1. Background squircle (or full bleed for maskable / iOS)
      let bgAlpha = 1;
      if (!maskable) {
        const sdBg = sdRoundedBox(nx, ny, 0.5, 0.5, 0.49, 0.49, 0.21);
        bgAlpha = Math.max(0, Math.min(1, 0.5 - sdBg / aa));
      }
      if (bgAlpha <= 0) continue;

      const radDist = Math.hypot(nx - 0.38, ny - 0.32);
      const glow = Math.max(0, 1 - radDist * 1.15);
      const bgR = Math.round(15 + glow * 16);
      const bgG = Math.round(23 + glow * 26);
      const bgB = Math.round(42 + glow * 44);
      blendOver(rgba, idx, bgR, bgG, bgB, bgAlpha);

      // Subtle avionics compass ring
      const ringR = 0.35 * scale;
      const ringDist = Math.abs(Math.hypot(nx - 0.5, ny - 0.5) - ringR);
      const ringAlpha = Math.max(0, Math.min(1, 0.5 - (ringDist - 0.006) / aa)) * 0.22 * bgAlpha;
      blendOver(rgba, idx, 56, 189, 248, ringAlpha);

      // Subtle border on non-maskable icon
      if (!maskable) {
        const sdBorder = Math.abs(sdRoundedBox(nx, ny, 0.5, 0.5, 0.482, 0.482, 0.205));
        const bAlpha = Math.max(0, Math.min(1, 0.5 - (sdBorder - 0.006) / aa)) * 0.35;
        blendOver(rgba, idx, 56, 189, 248, bAlpha);
      }

      // 2. Magenta route line from departure waypoint toward aircraft tail
      const tailPt = [0.5 - 0.09 * scale, 0.5 + 0.09 * scale];
      const vx = tailPt[0] - wp1[0];
      const vy = tailPt[1] - wp1[1];
      const tProj = Math.max(
        0,
        Math.min(1, ((nx - wp1[0]) * vx + (ny - wp1[1]) * vy) / (vx * vx + vy * vy))
      );
      const segDist = Math.hypot(nx - (wp1[0] + vx * tProj), ny - (wp1[1] + vy * tProj));
      const routeAlpha =
        Math.max(0, Math.min(1, 0.5 - (segDist - 0.016 * scale) / aa)) * bgAlpha;
      blendOver(rgba, idx, 217, 70, 239, routeAlpha);

      // 3. Departure emerald waypoint circle (white casing + emerald core)
      const wpDist = Math.hypot(nx - wp1[0], ny - wp1[1]);
      const wpOuter = Math.max(0, Math.min(1, 0.5 - (wpDist - 0.052 * scale) / aa)) * bgAlpha;
      blendOver(rgba, idx, 255, 255, 255, wpOuter);
      const wpInner = Math.max(0, Math.min(1, 0.5 - (wpDist - 0.036 * scale) / aa)) * bgAlpha;
      blendOver(rgba, idx, 16, 185, 129, wpInner);

      // 4. Aircraft silhouette (soft dark shadow + sky-cyan body)
      const sdShadow = sdPolygon(nx - 0.008, ny - 0.014, planePoly);
      const shadowAlpha = Math.max(0, Math.min(1, 0.5 - sdShadow / (aa * 2.5))) * 0.45 * bgAlpha;
      blendOver(rgba, idx, 2, 6, 23, shadowAlpha);

      const sdPlane = sdPolygon(nx, ny, planePoly);
      const planeAlpha = Math.max(0, Math.min(1, 0.5 - sdPlane / aa)) * bgAlpha;
      if (planeAlpha > 0) {
        const shade = Math.max(0, Math.min(1, 0.65 - (nx - ny) * 0.8));
        const pR = Math.round(56 + shade * 55);
        const pG = Math.round(189 + shade * 32);
        const pB = Math.round(248 + shade * 7);
        blendOver(rgba, idx, pR, pG, pB, planeAlpha);
      }
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

await fs.mkdir(outDir, { recursive: true });

const specs = [
  { file: 'icon-180.png', size: 180, maskable: true }, // iOS masks its own squircle; full-bleed avoids black corners!
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-maskable-512.png', size: 512, maskable: true }
];

for (const { file, size, maskable } of specs) {
  const buf = renderFlightIcon(size, maskable);
  const full = path.join(outDir, file);
  await fs.writeFile(full, buf);
  console.log(`✔ Generated ${file} (${size}x${size}) -> ${(buf.length / 1024).toFixed(1)} KB`);
}
