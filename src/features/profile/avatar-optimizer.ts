import { validateAvatarFileBytes } from "@/features/profile/avatar-image";
import {
  AVATAR_TARGET_SIZE_BYTES,
  AVATAR_WEBP_QUALITY_STEPS,
  MAX_AVATAR_DIMENSION,
  MAX_AVATAR_SIZE_BYTES,
  MAX_AVATAR_SOURCE_DIMENSION,
  MAX_AVATAR_SOURCE_PIXELS,
  MAX_AVATAR_SOURCE_SIZE_BYTES,
} from "@/features/profile/schemas";

const HEADER_SLICE_BYTES = 1024 * 1024;

export class AvatarOptimizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AvatarOptimizationError";
  }
}

export interface OptimizedAvatarResult {
  file: File;
  width: number;
  height: number;
  originalBytes: number;
  optimizedBytes: number;
  /** True when the selected file was already a <=512px, <=200KB WebP image. */
  skipped: boolean;
  mime: string;
}

function validateSource(file: File, bytes: Uint8Array) {
  return validateAvatarFileBytes({
    bytes,
    declaredMime: file.type,
    size: file.size,
    maxBytes: MAX_AVATAR_SOURCE_SIZE_BYTES,
    maxDimension: MAX_AVATAR_SOURCE_DIMENSION,
    maxPixels: MAX_AVATAR_SOURCE_PIXELS,
    sizeErrorMessage: "Image must be 20 MB or smaller.",
    dimensionErrorMessage:
      "Image dimensions are too large. Choose a photo under 10000 × 10000 pixels.",
  });
}

function validateOptimizedUpload(file: File, bytes: Uint8Array) {
  return validateAvatarFileBytes({
    bytes,
    declaredMime: file.type,
    size: file.size,
    maxBytes: MAX_AVATAR_SIZE_BYTES,
    maxDimension: MAX_AVATAR_DIMENSION,
    sizeErrorMessage: "Optimized avatar must be 2 MB or smaller.",
    dimensionErrorMessage: "Optimized avatar must be 512 × 512 pixels or smaller.",
  });
}

async function readHeaderBytes(file: File): Promise<Uint8Array> {
  const slice = file.slice(0, Math.min(file.size, HEADER_SLICE_BYTES));
  return new Uint8Array(await slice.arrayBuffer());
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to the HTMLImageElement decoder for older browsers.
    }
  }

  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") {
    throw new AvatarOptimizationError("Could not read this image. Try another photo.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.decoding = "async";
      element.onload = () => resolve(element);
      element.onerror = () =>
        reject(new AvatarOptimizationError("Could not read this image. Try another photo."));
      element.src = objectUrl;
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

interface EncodeCanvas {
  draw(source: CanvasImageSource, width: number, height: number): void;
  encode(type: string, quality: number): Promise<Blob>;
  dispose(): void;
}

function createEncodeCanvas(width: number, height: number): EncodeCanvas {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d") as
      CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (context) {
      return {
        draw(source, targetWidth, targetHeight) {
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = "high";
          context.clearRect(0, 0, targetWidth, targetHeight);
          context.drawImage(source, 0, 0, targetWidth, targetHeight);
        },
        encode(type, quality) {
          return canvas.convertToBlob({ type, quality });
        },
        dispose() {
          canvas.width = 0;
          canvas.height = 0;
        },
      };
    }
  }

  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new AvatarOptimizationError("Image optimization is not supported in this browser.");
    }
    return {
      draw(source, targetWidth, targetHeight) {
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = "high";
        context.clearRect(0, 0, targetWidth, targetHeight);
        context.drawImage(source, 0, 0, targetWidth, targetHeight);
      },
      encode(type, quality) {
        return new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (blob) => {
              if (blob) resolve(blob);
              else reject(new AvatarOptimizationError("Could not optimize this image."));
            },
            type,
            quality,
          );
        });
      },
      dispose() {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }

  throw new AvatarOptimizationError("Image optimization is not supported in this browser.");
}

async function encodeBestWebp(canvas: EncodeCanvas): Promise<Blob> {
  let lastBlob: Blob | null = null;

  for (const quality of AVATAR_WEBP_QUALITY_STEPS) {
    const blob = await canvas.encode("image/webp", quality);
    // Browsers without WebP encoding fall back to PNG; keep that output rather than re-encoding.
    if (blob.type !== "image/webp") return blob;
    lastBlob = blob;
    if (blob.size <= AVATAR_TARGET_SIZE_BYTES) return blob;
  }

  if (!lastBlob) {
    throw new AvatarOptimizationError("Could not optimize this image.");
  }
  return lastBlob;
}

/**
 * Validates, resizes (max 512×512), and converts a profile photo to an optimized WebP.
 * Already-optimized WebP avatars are returned untouched to avoid repeated lossy compression.
 */
export async function optimizeAvatarImage(file: File): Promise<OptimizedAvatarResult> {
  // Fast synchronous checks before reading any bytes.
  if (file.type !== "image/jpeg" && file.type !== "image/png" && file.type !== "image/webp") {
    throw new AvatarOptimizationError("Choose a JPG, PNG, or WebP image.");
  }
  if (file.size <= 0) {
    throw new AvatarOptimizationError("Choose a non-empty image file.");
  }
  if (file.size > MAX_AVATAR_SOURCE_SIZE_BYTES) {
    throw new AvatarOptimizationError("Image must be 20 MB or smaller.");
  }

  let headerBytes = await readHeaderBytes(file);
  let validation = validateSource(file, headerBytes);
  if (!validation.ok && file.size > HEADER_SLICE_BYTES) {
    // Some JPEGs carry large metadata before the dimensions header; read the full file only if needed.
    headerBytes = new Uint8Array(await file.arrayBuffer());
    validation = validateSource(file, headerBytes);
  }
  if (!validation.ok) {
    throw new AvatarOptimizationError(validation.error);
  }

  if (
    validation.format === "webp" &&
    validation.width <= MAX_AVATAR_DIMENSION &&
    validation.height <= MAX_AVATAR_DIMENSION &&
    file.size <= AVATAR_TARGET_SIZE_BYTES
  ) {
    return {
      file,
      width: validation.width,
      height: validation.height,
      originalBytes: file.size,
      optimizedBytes: file.size,
      skipped: true,
      mime: file.type,
    };
  }

  const decoded = await decodeImage(file);
  let canvas: EncodeCanvas | null = null;
  try {
    if (decoded.width < 1 || decoded.height < 1) {
      throw new AvatarOptimizationError("Could not read this image's dimensions.");
    }
    if (
      decoded.width > MAX_AVATAR_SOURCE_DIMENSION ||
      decoded.height > MAX_AVATAR_SOURCE_DIMENSION ||
      decoded.width * decoded.height > MAX_AVATAR_SOURCE_PIXELS
    ) {
      throw new AvatarOptimizationError(
        "Image dimensions are too large. Choose a photo under 10000 × 10000 pixels.",
      );
    }
    const longestSide = Math.max(decoded.width, decoded.height);
    const scale = Math.min(1, MAX_AVATAR_DIMENSION / longestSide);
    const targetWidth = Math.max(1, Math.round(decoded.width * scale));
    const targetHeight = Math.max(1, Math.round(decoded.height * scale));

    canvas = createEncodeCanvas(targetWidth, targetHeight);
    canvas.draw(decoded.source, targetWidth, targetHeight);
    const blob = await encodeBestWebp(canvas);
    const mime = blob.type === "image/webp" ? "image/webp" : "image/png";
    const extension = mime === "image/webp" ? "webp" : "png";
    const optimizedFile = new File([blob], `avatar-optimized.${extension}`, {
      type: mime,
      lastModified: Date.now(),
    });

    // Defensive check so a browser encoder cannot silently emit an oversized/invalid avatar.
    const optimizedBytes = new Uint8Array(await optimizedFile.arrayBuffer());
    const outputValidation = validateOptimizedUpload(optimizedFile, optimizedBytes);
    if (!outputValidation.ok) {
      throw new AvatarOptimizationError(outputValidation.error);
    }

    return {
      file: optimizedFile,
      width: outputValidation.width,
      height: outputValidation.height,
      originalBytes: file.size,
      optimizedBytes: optimizedFile.size,
      skipped: false,
      mime: optimizedFile.type,
    };
  } finally {
    canvas?.dispose();
    decoded.cleanup();
  }
}
