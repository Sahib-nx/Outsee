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

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Decodes non-interlaced 8-bit RGBA/RGB PNGs (used for the supplied logo asset). */
function decodePng(buffer) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buffer.subarray(0, 8).equals(signature)) {
    throw new Error("Not a PNG file");
  }

  let width = 0;
  let height = 0;
  let colorType = 0;
  let bitDepth = 0;
  let interlace = 0;
  const idatChunks = [];

  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  if (!width || !height) throw new Error("PNG is missing IHDR dimensions");
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) {
    throw new Error("Unsupported PNG format; expected 8-bit non-interlaced RGB/RGBA");
  }

  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const unfiltered = Buffer.alloc(stride * height);

  let rawOffset = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rawOffset++];
    for (let x = 0; x < stride; x++) {
      const value = raw[rawOffset++];
      const left = x >= channels ? unfiltered[y * stride + x - channels] : 0;
      const up = y > 0 ? unfiltered[(y - 1) * stride + x] : 0;
      const upLeft = x >= channels && y > 0 ? unfiltered[(y - 1) * stride + x - channels] : 0;
      let decoded;
      if (filter === 0) decoded = value;
      else if (filter === 1) decoded = (value + left) & 0xff;
      else if (filter === 2) decoded = (value + up) & 0xff;
      else if (filter === 3) decoded = (value + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) decoded = (value + paeth(left, up, upLeft)) & 0xff;
      else throw new Error(`Unsupported PNG filter ${filter}`);
      unfiltered[y * stride + x] = decoded;
    }
  }

  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    pixels[i * 4] = unfiltered[j];
    pixels[i * 4 + 1] = unfiltered[j + 1];
    pixels[i * 4 + 2] = unfiltered[j + 2];
    pixels[i * 4 + 3] = channels === 4 ? unfiltered[j + 3] : 255;
  }

  return { width, height, pixels };
}

/**
 * Resizes a square crop of the source, flattening RGBA over black first so the
 * supplied logo's dark transparency renders consistently as an app icon.
 */
function renderIconFromLogo(logo, cropSize, targetSize) {
  // The supplied logo mark is centered in the 1536×1024 lockup at this position.
  const markCenterX = Math.round(logo.width * 0.2337);
  const markCenterY = Math.round(logo.height * 0.4746);
  const cropLeft = Math.max(
    0,
    Math.min(logo.width - cropSize, markCenterX - Math.round(cropSize / 2)),
  );
  const cropTop = Math.max(
    0,
    Math.min(logo.height - cropSize, markCenterY - Math.round(cropSize / 2)),
  );

  // Composite the crop onto black (opaque), preserving the logo's original pixels.
  const crop = Buffer.alloc(cropSize * cropSize * 4);
  for (let y = 0; y < cropSize; y++) {
    for (let x = 0; x < cropSize; x++) {
      const srcIdx = ((cropTop + y) * logo.width + (cropLeft + x)) * 4;
      const dstIdx = (y * cropSize + x) * 4;
      const alpha = logo.pixels[srcIdx + 3] / 255;
      crop[dstIdx] = Math.round(logo.pixels[srcIdx] * alpha);
      crop[dstIdx + 1] = Math.round(logo.pixels[srcIdx + 1] * alpha);
      crop[dstIdx + 2] = Math.round(logo.pixels[srcIdx + 2] * alpha);
      crop[dstIdx + 3] = 255;
    }
  }

  // Area-average resampling handles both downscaling and modest upscaling smoothly.
  const out = Buffer.alloc(targetSize * targetSize * 4);
  const scale = cropSize / targetSize;
  for (let dy = 0; dy < targetSize; dy++) {
    const sy0 = dy * scale;
    const sy1 = (dy + 1) * scale;
    const yStart = Math.floor(sy0);
    const yEnd = Math.min(cropSize - 1, Math.ceil(sy1) - 1);
    for (let dx = 0; dx < targetSize; dx++) {
      const sx0 = dx * scale;
      const sx1 = (dx + 1) * scale;
      const xStart = Math.floor(sx0);
      const xEnd = Math.min(cropSize - 1, Math.ceil(sx1) - 1);

      let r = 0;
      let g = 0;
      let b = 0;
      let totalWeight = 0;
      for (let sy = yStart; sy <= yEnd; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        for (let sx = xStart; sx <= xEnd; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const weight = wx * wy;
          const srcIdx = (sy * cropSize + sx) * 4;
          r += crop[srcIdx] * weight;
          g += crop[srcIdx + 1] * weight;
          b += crop[srcIdx + 2] * weight;
          totalWeight += weight;
        }
      }

      const dstIdx = (dy * targetSize + dx) * 4;
      out[dstIdx] = Math.round(r / totalWeight);
      out[dstIdx + 1] = Math.round(g / totalWeight);
      out[dstIdx + 2] = Math.round(b / totalWeight);
      out[dstIdx + 3] = 255;
    }
  }

  return encodePng(targetSize, targetSize, out);
}

const outDir = path.resolve(process.cwd(), "public", "icons");
const logoPath = path.join(outDir, "logo.png");

if (!fs.existsSync(logoPath)) {
  throw new Error("Missing public/icons/logo.png source logo asset");
}

const logo = decodePng(fs.readFileSync(logoPath));
const regularCrop = Math.round(logo.width * 0.2344); // mark + glow margin
const maskableCrop = Math.round(logo.width * 0.28); // extra safe-zone padding

const targets = [
  { name: "icon-192.png", size: 192, cropSize: regularCrop },
  { name: "icon-512.png", size: 512, cropSize: regularCrop },
  { name: "icon-maskable-512.png", size: 512, cropSize: maskableCrop },
  { name: "apple-touch-icon.png", size: 180, cropSize: regularCrop },
];

for (const target of targets) {
  const png = renderIconFromLogo(logo, target.cropSize, target.size);
  fs.writeFileSync(path.join(outDir, target.name), png);
  console.log(`Generated public/icons/${target.name} (${png.length} bytes)`);
}
