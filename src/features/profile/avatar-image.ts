import {
  ALLOWED_AVATAR_MIME_TYPES,
  MAX_AVATAR_DIMENSION,
  MAX_AVATAR_SIZE_BYTES,
} from "@/features/profile/schemas";

export type AvatarImageFormat = "jpeg" | "png" | "webp";
export type AvatarMimeType = (typeof ALLOWED_AVATAR_MIME_TYPES)[number];

export interface AvatarImageMetadata {
  format: AvatarImageFormat;
  mime: AvatarMimeType;
  width: number;
  height: number;
}

export type AvatarValidationResult =
  ({ ok: true } & AvatarImageMetadata) | { ok: false; error: string };

function matchesAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
}

function parsePng(bytes: Uint8Array): AvatarImageMetadata | null {
  if (bytes.length < 24) return null;
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < signature.length; i++) {
    if (bytes[i] !== signature[i]) return null;
  }
  if (!matchesAscii(bytes, 12, "IHDR")) return null;
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  if (width < 1 || height < 1) return null;
  return { format: "png", mime: "image/png", width, height };
}

function parseJpeg(bytes: Uint8Array): AvatarImageMetadata | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset]!;
    offset += 1;

    // Standalone markers without a length field.
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }
    if (marker === 0xda) return null; // Start of scan reached without SOF.
    if (offset + 1 >= bytes.length) return null;

    const segmentLength = readUint16BE(bytes, offset);
    if (segmentLength < 2) return null;

    const isStartOfFrame =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isStartOfFrame) {
      // offset points at length; data = precision(1), height(2), width(2)
      if (offset + 7 > bytes.length) return null;
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      if (width < 1 || height < 1) return null;
      return { format: "jpeg", mime: "image/jpeg", width, height };
    }

    offset += segmentLength;
  }

  return null;
}

function parseWebp(bytes: Uint8Array): AvatarImageMetadata | null {
  if (bytes.length < 30) return null;
  if (!matchesAscii(bytes, 0, "RIFF") || !matchesAscii(bytes, 8, "WEBP")) return null;

  if (matchesAscii(bytes, 12, "VP8X")) {
    const width = readUint24LE(bytes, 24) + 1;
    const height = readUint24LE(bytes, 27) + 1;
    if (width < 1 || height < 1) return null;
    return { format: "webp", mime: "image/webp", width, height };
  }

  if (matchesAscii(bytes, 12, "VP8L")) {
    if (bytes[20] !== 0x2f) return null;
    const bits = (bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)) >>> 0;
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    if (width < 1 || height < 1) return null;
    return { format: "webp", mime: "image/webp", width, height };
  }

  if (matchesAscii(bytes, 12, "VP8 ")) {
    // Key-frame start code at bytes 23..25, then 14-bit width/height (LE).
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff;
    const height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff;
    if (width < 1 || height < 1) return null;
    return { format: "webp", mime: "image/webp", width, height };
  }

  return null;
}

/**
 * Reads image dimensions and format from the file's binary header.
 * Supports PNG, JPEG, and WebP without decoding pixel data.
 */
export function readAvatarImageMetadata(bytes: Uint8Array): AvatarImageMetadata | null {
  return parsePng(bytes) ?? parseJpeg(bytes) ?? parseWebp(bytes);
}

export function validateAvatarFileBytes(params: {
  bytes: Uint8Array;
  declaredMime: string;
  size: number;
  maxBytes: number;
  maxDimension: number;
  maxPixels?: number;
  dimensionErrorMessage?: string;
  sizeErrorMessage?: string;
}): AvatarValidationResult {
  const { bytes, declaredMime, size, maxBytes, maxDimension } = params;

  if (!(ALLOWED_AVATAR_MIME_TYPES as readonly string[]).includes(declaredMime)) {
    return { ok: false, error: "Choose a JPG, PNG, or WebP image." };
  }
  if (size <= 0) {
    return { ok: false, error: "Choose a non-empty image file." };
  }
  if (size > maxBytes) {
    return {
      ok: false,
      error:
        params.sizeErrorMessage ??
        `Image must be ${Math.round(maxBytes / (1024 * 1024))} MB or smaller.`,
    };
  }

  const metadata = readAvatarImageMetadata(bytes);
  if (!metadata) {
    return { ok: false, error: "Choose a valid JPG, PNG, or WebP image." };
  }
  if (metadata.mime !== declaredMime) {
    return { ok: false, error: "This file does not match its image type." };
  }
  if (
    metadata.width > maxDimension ||
    metadata.height > maxDimension ||
    (params.maxPixels !== undefined && metadata.width * metadata.height > params.maxPixels)
  ) {
    return {
      ok: false,
      error:
        params.dimensionErrorMessage ??
        `Avatar image must be ${maxDimension} × ${maxDimension} pixels or smaller.`,
    };
  }

  return { ok: true, ...metadata };
}

/** Strict validation for the optimized avatar file received by the server action. */
export function validateAvatarUploadBytes(
  bytes: Uint8Array,
  declaredMime: string,
): AvatarValidationResult {
  return validateAvatarFileBytes({
    bytes,
    declaredMime,
    size: bytes.byteLength,
    maxBytes: MAX_AVATAR_SIZE_BYTES,
    maxDimension: MAX_AVATAR_DIMENSION,
    sizeErrorMessage: "Avatar image must be 2 MB or smaller.",
    dimensionErrorMessage: "Avatar image must be 512 × 512 pixels or smaller.",
  });
}
