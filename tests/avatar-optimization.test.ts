import { afterEach, describe, expect, it, vi } from "vitest";
import { validateAvatarUploadBytes } from "@/features/profile/avatar-image";
import { AvatarOptimizationError, optimizeAvatarImage } from "@/features/profile/avatar-optimizer";

function pngBytes(width: number, height: number, extraBytes = 0): Uint8Array {
  const bytes = new Uint8Array(24 + extraBytes);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  bytes.set([0, 0, 0, 13, 73, 72, 68, 82], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function jpegBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(7, height);
  view.setUint16(9, width);
  return bytes;
}

function webpVp8xBytes(width: number, height: number, padding = 0): Uint8Array {
  const bytes = new Uint8Array(30 + padding);
  bytes.set(Buffer.from("RIFF"), 0);
  bytes.set(Buffer.from("WEBP"), 8);
  bytes.set(Buffer.from("VP8X"), 12);
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return bytes;
}

function webpVp8lBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set(Buffer.from("RIFF"), 0);
  bytes.set(Buffer.from("WEBP"), 8);
  bytes.set(Buffer.from("VP8L"), 12);
  bytes[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  bytes[21] = bits & 0xff;
  bytes[22] = (bits >> 8) & 0xff;
  bytes[23] = (bits >> 16) & 0xff;
  bytes[24] = (bits >>> 24) & 0xff;
  return bytes;
}

function webpVp8Bytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set(Buffer.from("RIFF"), 0);
  bytes.set(Buffer.from("WEBP"), 8);
  bytes.set(Buffer.from("VP8 "), 12);
  bytes.set([0x9d, 0x01, 0x2a], 23);
  const w = width & 0x3fff;
  const h = height & 0x3fff;
  bytes[26] = w & 0xff;
  bytes[27] = (w >> 8) & 0xff;
  bytes[28] = h & 0xff;
  bytes[29] = (h >> 8) & 0xff;
  return bytes;
}

function fakeFile(type: string, bytes: Uint8Array, name = "photo"): File {
  return new File([bytes as unknown as BlobPart], name, { type });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("avatar server/upload validation", () => {
  it("accepts valid PNG, JPEG, and WebP headers up to 512×512", () => {
    expect(validateAvatarUploadBytes(pngBytes(512, 256), "image/png")).toMatchObject({
      ok: true,
      format: "png",
      width: 512,
      height: 256,
    });
    expect(validateAvatarUploadBytes(jpegBytes(300, 400), "image/jpeg")).toMatchObject({
      ok: true,
      format: "jpeg",
      width: 300,
      height: 400,
    });
    for (const bytes of [webpVp8xBytes(512, 512), webpVp8lBytes(128, 64), webpVp8Bytes(200, 100)]) {
      expect(validateAvatarUploadBytes(bytes, "image/webp")).toMatchObject({
        ok: true,
        format: "webp",
      });
    }
  });

  it("rejects mismatched MIME/magic bytes, unsupported formats, and malformed files", () => {
    expect(validateAvatarUploadBytes(pngBytes(64, 64), "image/jpeg")).toMatchObject({
      ok: false,
      error: "This file does not match its image type.",
    });
    expect(validateAvatarUploadBytes(new Uint8Array([1, 2, 3]), "image/png")).toMatchObject({
      ok: false,
    });
    expect(validateAvatarUploadBytes(new Uint8Array([1, 2, 3]), "image/gif")).toMatchObject({
      ok: false,
      error: "Choose a JPG, PNG, or WebP image.",
    });
  });

  it("rejects uploads over 512px dimensions and over 2 MB", () => {
    expect(validateAvatarUploadBytes(pngBytes(513, 512), "image/png")).toMatchObject({
      ok: false,
      error: "Avatar image must be 512 × 512 pixels or smaller.",
    });
    expect(validateAvatarUploadBytes(pngBytes(512, 513), "image/png")).toMatchObject({
      ok: false,
    });
    expect(validateAvatarUploadBytes(webpVp8xBytes(600, 200), "image/webp")).toMatchObject({
      ok: false,
    });

    const oversized = pngBytes(512, 512, 2 * 1024 * 1024);
    expect(validateAvatarUploadBytes(oversized, "image/png")).toMatchObject({
      ok: false,
      error: "Avatar image must be 2 MB or smaller.",
    });
  });
});

describe("client avatar optimizer", () => {
  it("skips recompression for an already optimized <=512px <=200KB WebP", async () => {
    const bitmapSpy = vi.fn();
    vi.stubGlobal("createImageBitmap", bitmapSpy);

    const source = fakeFile("image/webp", webpVp8xBytes(400, 300, 1024), "already.webp");
    const result = await optimizeAvatarImage(source);

    expect(bitmapSpy).not.toHaveBeenCalled();
    expect(result.file).toBe(source);
    expect(result.skipped).toBe(true);
    expect(result.width).toBe(400);
    expect(result.height).toBe(300);
  });

  it("rejects unsupported file types and malformed images before decoding", async () => {
    const bitmapSpy = vi.fn();
    vi.stubGlobal("createImageBitmap", bitmapSpy);

    await expect(
      optimizeAvatarImage(fakeFile("image/gif", new Uint8Array([1, 2, 3]), "anim.gif")),
    ).rejects.toThrow("Choose a JPG, PNG, or WebP image.");
    await expect(
      optimizeAvatarImage(fakeFile("image/png", new Uint8Array([1, 2, 3]), "bad.png")),
    ).rejects.toThrow("Choose a valid JPG, PNG, or WebP image.");
    await expect(
      optimizeAvatarImage(fakeFile("image/png", new Uint8Array(), "empty.png")),
    ).rejects.toThrow("Choose a non-empty image file.");

    expect(bitmapSpy).not.toHaveBeenCalled();
  });

  it("optimizes a >2 MB photo to a <=512px WebP while preserving aspect ratio", async () => {
    const source = fakeFile(
      "image/png",
      pngBytes(3000, 2000, Math.floor(2.2 * 1024 * 1024)),
      "huge-photo.png",
    );
    expect(source.size).toBeGreaterThan(2 * 1024 * 1024);

    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 3000, height: 2000, close }),
    );

    const qualities: number[] = [];
    const drawCalls: Array<[number, number]> = [];
    const context = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
      clearRect: vi.fn(),
      drawImage: vi.fn((_src: unknown, _x: number, _y: number, w: number, h: number) => {
        drawCalls.push([w, h]);
      }),
    };

    class FakeOffscreenCanvas {
      width: number;
      height: number;

      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }

      getContext() {
        return context;
      }

      async convertToBlob(options: { type: string; quality: number }) {
        qualities.push(options.quality);
        const output = webpVp8xBytes(this.width, this.height, 80 * 1024);
        return new Blob([output as unknown as BlobPart], { type: options.type });
      }
    }

    vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);

    const result = await optimizeAvatarImage(source);

    expect(result.skipped).toBe(false);
    expect(result.width).toBe(512);
    expect(result.height).toBe(341);
    expect(result.mime).toBe("image/webp");
    expect(result.file.type).toBe("image/webp");
    expect(result.file.name).toBe("avatar-optimized.webp");
    expect(result.optimizedBytes).toBeLessThan(result.originalBytes);
    expect(drawCalls).toEqual([[512, 341]]);
    expect(context.imageSmoothingEnabled).toBe(true);
    expect(context.imageSmoothingQuality).toBe("high");
    expect(qualities).toEqual([0.85]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("steps WebP quality down only until the target size is met", async () => {
    const source = fakeFile("image/jpeg", jpegBytes(1200, 1200), "portrait.jpg");
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 1200, height: 1200, close: vi.fn() }),
    );

    const qualities: number[] = [];
    const context = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
      clearRect: vi.fn(),
      drawImage: vi.fn(),
    };

    class FakeOffscreenCanvas {
      width: number;
      height: number;

      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }

      getContext() {
        return context;
      }

      async convertToBlob(options: { type: string; quality: number }) {
        qualities.push(options.quality);
        const padding = options.quality === 0.8 ? 50 * 1024 : 250 * 1024;
        const output = webpVp8xBytes(this.width, this.height, padding);
        return new Blob([output as unknown as BlobPart], { type: options.type });
      }
    }

    vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);

    const result = await optimizeAvatarImage(source);

    expect(result.width).toBe(512);
    expect(result.height).toBe(512);
    expect(qualities).toEqual([0.85, 0.82, 0.8]);
    expect(result.optimizedBytes).toBeLessThanOrEqual(200 * 1024);
  });

  it("rejects decoded images whose real dimensions exceed the safety limit", async () => {
    const source = fakeFile("image/png", pngBytes(1000, 1000), "spoofed.png");
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 20_000, height: 20_000, close }),
    );

    await expect(optimizeAvatarImage(source)).rejects.toBeInstanceOf(AvatarOptimizationError);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
