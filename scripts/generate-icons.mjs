import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// CRC32 implementation for PNG chunks
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, pixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (stride + 1);
    raw[rowOffset] = 0; // filter type None
    pixels.copy(raw, rowOffset + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function blendPixel(pixels, width, x, y, r, g, b, a) {
  const idx = (y * width + x) * 4;
  const alpha = Math.max(0, Math.min(1, a));
  const inv = 1 - alpha;
  pixels[idx] = Math.round(r * alpha + pixels[idx] * inv);
  pixels[idx + 1] = Math.round(g * alpha + pixels[idx + 1] * inv);
  pixels[idx + 2] = Math.round(b * alpha + pixels[idx + 2] * inv);
  pixels[idx + 3] = 255;
}

function sdfRoundedRect(px, py, cx, cy, hw, hh, radius) {
  const dx = Math.abs(px - cx) - hw + radius;
  const dy = Math.abs(py - cy) - hh + radius;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const inv = 1 / (dot00 * dot11 - dot01 * dot01);
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

/**
 * Generates clean Outsee mountain-compass brand icons without external native deps.
 * Supersampled slightly via analytical coverage for crisp edges.
 */
function renderIcon(size, maskable = false) {
  const pixels = Buffer.alloc(size * size * 4);
  const bg = { r: 31, g: 92, b: 69 }; // #1f5c45 forest spruce
  const bgDark = { r: 22, g: 66, b: 50 };
  const peak = { r: 247, g: 246, b: 242 }; // #f7f6f2 alabaster
  const ridge = { r: 214, g: 229, b: 221 };
  const sun = { r: 224, g: 142, b: 82 }; // #e08e52 campfire amber

  const scale = maskable ? 0.62 : 0.78;
  const cornerRadius = maskable ? 0 : size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = x + 0.5;
      const ny = y + 0.5;

      // Background rounded rect (or full bleed for maskable)
      if (!maskable) {
        const d = sdfRoundedRect(nx, ny, size / 2, size / 2, size / 2, size / 2, cornerRadius);
        if (d > 0.7) {
          pixels[idx + 3] = 0;
          continue;
        }
        const edgeAlpha = d < -0.7 ? 1 : 0.5 - d / 1.4;
        const grad = ny / size;
        pixels[idx] = Math.round(bg.r * (1 - grad) + bgDark.r * grad);
        pixels[idx + 1] = Math.round(bg.g * (1 - grad) + bgDark.g * grad);
        pixels[idx + 2] = Math.round(bg.b * (1 - grad) + bgDark.b * grad);
        pixels[idx + 3] = Math.round(edgeAlpha * 255);
      } else {
        const grad = ny / size;
        pixels[idx] = Math.round(bg.r * (1 - grad) + bgDark.r * grad);
        pixels[idx + 1] = Math.round(bg.g * (1 - grad) + bgDark.g * grad);
        pixels[idx + 2] = Math.round(bg.b * (1 - grad) + bgDark.b * grad);
        pixels[idx + 3] = 255;
      }

      // Normalize into [-1, 1] artboard
      const ux = ((nx / size) * 2 - 1) / scale;
      const uy = ((ny / size) * 2 - 1) / scale;

      // Rising campfire sun circle
      const sunDist = Math.hypot(ux - 0.34, uy + 0.42);
      if (sunDist < 0.22) {
        const a = Math.min(1, (0.22 - sunDist) * size * 0.14);
        blendPixel(pixels, size, x, y, sun.r, sun.g, sun.b, a);
      }

      // Secondary mountain ridge (right)
      if (pointInTriangle(ux, uy, -0.05, 0.52, 0.4, -0.18, 0.88, 0.52)) {
        blendPixel(pixels, size, x, y, ridge.r, ridge.g, ridge.b, 0.92);
      }

      // Primary mountain peak (left/center)
      if (pointInTriangle(ux, uy, -0.84, 0.52, -0.18, -0.5, 0.5, 0.52)) {
        blendPixel(pixels, size, x, y, peak.r, peak.g, peak.b, 1);
      }

      // Trail arc cutout accent inside main peak
      const trailDist = Math.abs(Math.hypot(ux + 0.18, uy - 0.72) - 0.56);
      if (ux > -0.35 && ux < 0.08 && uy > 0.16 && uy < 0.52 && trailDist < 0.045) {
        blendPixel(pixels, size, x, y, bg.r, bg.g, bg.b, 0.95);
      }
    }
  }

  return encodePng(size, size, pixels);
}

const outDir = path.resolve(process.cwd(), "public", "icons");
fs.mkdirSync(outDir, { recursive: true });

const targets = [
  { name: "icon-192.png", size: 192, maskable: false },
  { name: "icon-512.png", size: 512, maskable: false },
  { name: "icon-maskable-512.png", size: 512, maskable: true },
  { name: "apple-touch-icon.png", size: 180, maskable: false },
];

for (const target of targets) {
  const png = renderIcon(target.size, target.maskable);
  fs.writeFileSync(path.join(outDir, target.name), png);
  console.log(`Generated public/icons/${target.name} (${png.length} bytes)`);
}
