import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_LABEL,
  MAX_WORKING_DIMENSION,
  MAX_WORKING_PIXELS,
} from "@/lib/constants";
import type { LoadedImageAsset } from "@/types/pixelher";

export class ImageLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageLoadError";
  }
}

function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : "";
}

async function validateImageSignature(file: File): Promise<string> {
  const headerBuf = await file.slice(0, 12).arrayBuffer();
  const bytes = new Uint8Array(headerBuf);
  if (bytes.length < 4) {
    throw new ImageLoadError("The selected file is empty or corrupted.");
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  throw new ImageLoadError(
    "This file does not appear to be a valid JPG, PNG, or WEBP image (corrupt or unsupported header)."
  );
}

async function decodeWithImageElement(file: File): Promise<{
  source: HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () =>
        reject(new ImageLoadError("Could not decode this image file. It may be corrupted."));
      img.src = objectUrl;
    });

    if (typeof img.decode === "function") {
      await img.decode().catch(() => undefined);
    }

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width <= 0 || height <= 0) {
      throw new ImageLoadError("Decoded image has invalid dimensions (0×0).");
    }

    return {
      source: img,
      width,
      height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    if (err instanceof ImageLoadError) throw err;
    throw new ImageLoadError("Failed to decode image. Please try another JPG, PNG, or WEBP file.");
  }
}

async function decodeOrientedImage(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      // imageOrientation: "from-image" respects EXIF orientation tags automatically
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      if (bitmap.width <= 0 || bitmap.height <= 0) {
        bitmap.close();
        throw new ImageLoadError("Decoded image has invalid dimensions.");
      }
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement if options or bitmap decode fails
    }
  }
  return decodeWithImageElement(file);
}

export function computeSafeWorkingDimensions(
  originalWidth: number,
  originalHeight: number
): { width: number; height: number; wasDownscaled: boolean } {
  const longest = Math.max(originalWidth, originalHeight);
  let scale = longest > MAX_WORKING_DIMENSION ? MAX_WORKING_DIMENSION / longest : 1;

  let width = Math.max(16, Math.round(originalWidth * scale));
  let height = Math.max(16, Math.round(originalHeight * scale));

  if (width * height > MAX_WORKING_PIXELS) {
    const pixelScale = Math.sqrt(MAX_WORKING_PIXELS / (width * height));
    scale *= pixelScale;
    width = Math.max(16, Math.round(originalWidth * scale));
    height = Math.max(16, Math.round(originalHeight * scale));
  }

  return {
    width,
    height,
    wasDownscaled: width < originalWidth || height < originalHeight,
  };
}

/**
 * Validate, decode (with EXIF orientation), and safely downscale a user-uploaded image
 * entirely on-device.
 */
export async function loadImageFileLocally(file: File): Promise<LoadedImageAsset> {
  if (!file) {
    throw new ImageLoadError("No file was provided.");
  }

  if (file.size === 0) {
    throw new ImageLoadError("The selected file is empty (0 bytes).");
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    const actualMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new ImageLoadError(
      `File is too large (${actualMb} MB). Maximum supported size is ${MAX_FILE_SIZE_LABEL}.`
    );
  }

  const ext = getFileExtension(file.name);
  if (!ACCEPTED_EXTENSIONS.has(ext)) {
    throw new ImageLoadError(
      `Unsupported file extension "${ext || "unknown"}". Please upload a JPG, JPEG, PNG, or WEBP image.`
    );
  }

  if (file.type && !ACCEPTED_MIME_TYPES.has(file.type.toLowerCase())) {
    throw new ImageLoadError(
      `Unsupported file type "${file.type}". Accepted formats are JPG, JPEG, PNG, and WEBP.`
    );
  }

  const detectedMime = await validateImageSignature(file);
  const decoded = await decodeOrientedImage(file);

  try {
    const { width, height, wasDownscaled } = computeSafeWorkingDimensions(
      decoded.width,
      decoded.height
    );

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new ImageLoadError("Your browser could not allocate a 2D canvas for this image.");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(decoded.source, 0, 0, width, height);

    let imgData: ImageData;
    try {
      imgData = ctx.getImageData(0, 0, width, height);
    } catch {
      throw new ImageLoadError(
        "Canvas memory limit exceeded while reading image pixels. Try a smaller image."
      );
    }

    return {
      id: `${file.name}-${file.size}-${Date.now()}`,
      fileName: file.name,
      fileSize: file.size,
      mimeType: detectedMime,
      originalWidth: decoded.width,
      originalHeight: decoded.height,
      workingWidth: width,
      workingHeight: height,
      wasDownscaled,
      rgba: imgData.data,
    };
  } finally {
    decoded.cleanup();
  }
}

/**
 * Load a bundled static demo image URL (used exclusively for the isolated Hero demo loop).
 */
export async function loadSampleImageUrl(url: string): Promise<LoadedImageAsset> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new ImageLoadError("Could not load bundled demo artwork.");
  }
  const blob = await response.blob();
  const file = new File([blob], "hero-demo.png", { type: "image/png" });
  return loadImageFileLocally(file);
}
