import { GIFEncoder, applyPalette, quantize } from "gifenc";
import {
  createAnimationRenderContext,
  renderAnimationFrame,
} from "@/lib/animationEngine";
import {
  BASE_ANIMATION_DURATION_SEC,
  EXPORT_FPS,
  MAX_EXPORT_VIDEO_DIMENSION,
  STUDIO_BG_HEX,
} from "@/lib/constants";
import { renderPixelResultToContext } from "@/lib/pixelEngine";
import type {
  AnimationSpeed,
  LoadedImageAsset,
  PixelatedResult,
  VideoCapability,
} from "@/types/pixelher";
import type {
  ExportWorkerRequest,
  ExportWorkerResponse,
} from "@/workers/export.worker";

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function buildBaseDownloadName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const clean = stem
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `pixelher-${clean || "portrait"}`;
}

/**
 * Compute bounded export dimensions (max 720px on longest edge, even width & height for H.264).
 */
export function computeBoundedVideoDimensions(
  width: number,
  height: number
): { exportWidth: number; exportHeight: number } {
  const longest = Math.max(width, height);
  const scale =
    longest > MAX_EXPORT_VIDEO_DIMENSION ? MAX_EXPORT_VIDEO_DIMENSION / longest : 1;
  let exportWidth = Math.max(16, Math.round(width * scale));
  let exportHeight = Math.max(16, Math.round(height * scale));
  exportWidth -= exportWidth % 2;
  exportHeight -= exportHeight % 2;
  return {
    exportWidth: Math.max(16, exportWidth),
    exportHeight: Math.max(16, exportHeight),
  };
}

/**
 * Feature-detect WebCodecs VideoEncoder + H.264 support.
 */
export async function detectMp4Capability(
  width = 640,
  height = 480
): Promise<VideoCapability> {
  if (typeof window === "undefined") {
    return { mp4Supported: false, reason: "Not running in browser environment." };
  }
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
    return {
      mp4Supported: false,
      reason:
        "WebCodecs VideoEncoder is not available in this browser (e.g. Firefox or older Safari). Use GIF export instead.",
    };
  }
  if (typeof OffscreenCanvas === "undefined") {
    return {
      mp4Supported: false,
      reason:
        "OffscreenCanvas is required for worker MP4 encoding. Use GIF export instead.",
    };
  }

  const codecs = [
    "avc1.4d002a",
    "avc1.42001f",
    "avc1.42E01E",
    "avc1.640028",
  ];
  for (const codec of codecs) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width: width - (width % 2) || 640,
        height: height - (height % 2) || 480,
        bitrate: 3_000_000,
        framerate: EXPORT_FPS,
        avc: { format: "avc" },
      });
      if (support.supported) {
        return { mp4Supported: true, reason: null };
      }
    } catch {
      // Try next profile
    }
  }

  return {
    mp4Supported: false,
    reason:
      "Hardware or software H.264 encoding via WebCodecs is disabled on this device. Use GIF export instead.",
  };
}

/**
 * Render final pixel artwork to PNG or JPG Blob matching the live preview exactly.
 */
export async function exportStaticImageBlob(
  result: PixelatedResult,
  format: "png" | "jpg"
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = result.width;
  canvas.height = result.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to create 2D canvas for image export.");
  }

  if (format === "jpg") {
    ctx.fillStyle = STUDIO_BG_HEX;
    ctx.fillRect(0, 0, result.width, result.height);
  }
  renderPixelResultToContext(ctx, result, result.width, result.height);

  const mime = format === "png" ? "image/png" : "image/jpeg";
  const quality = format === "jpg" ? 0.92 : undefined;

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Browser failed to encode ${format.toUpperCase()} image.`));
          return;
        }
        resolve(blob);
      },
      mime,
      quality
    );
  });
}

async function exportGifMainThreadFallback(
  asset: LoadedImageAsset,
  result: PixelatedResult,
  exportWidth: number,
  exportHeight: number,
  totalFrames: number,
  fps: number,
  signal: AbortSignal,
  onProgress: (progress: number, stage: string) => void
): Promise<Blob> {
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = asset.workingWidth;
  srcCanvas.height = asset.workingHeight;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) throw new Error("Unable to create source canvas.");
  const srcData = srcCtx.createImageData(asset.workingWidth, asset.workingHeight);
  srcData.data.set(asset.rgba);
  srcCtx.putImageData(srcData, 0, 0);

  const origScaled = document.createElement("canvas");
  origScaled.width = exportWidth;
  origScaled.height = exportHeight;
  const origScaledCtx = origScaled.getContext("2d");
  if (!origScaledCtx) throw new Error("Unable to create scaled source canvas.");
  origScaledCtx.imageSmoothingEnabled = true;
  origScaledCtx.imageSmoothingQuality = "high";
  origScaledCtx.drawImage(srcCanvas, 0, 0, exportWidth, exportHeight);

  const pixelCanvas = document.createElement("canvas");
  pixelCanvas.width = exportWidth;
  pixelCanvas.height = exportHeight;
  const pixelCtx = pixelCanvas.getContext("2d");
  if (!pixelCtx) throw new Error("Unable to create pixelated canvas.");
  renderPixelResultToContext(pixelCtx, result, exportWidth, exportHeight);

  const animCtx = createAnimationRenderContext(
    exportWidth,
    exportHeight,
    origScaled,
    pixelCanvas,
    result.cols,
    result.rows,
    result.blockRgba
  );

  const frameCanvas = document.createElement("canvas");
  frameCanvas.width = exportWidth;
  frameCanvas.height = exportHeight;
  const frameCtx = frameCanvas.getContext("2d", { willReadFrequently: true });
  if (!frameCtx) throw new Error("Unable to create frame canvas.");

  const gif = GIFEncoder();
  const delayMs = Math.round(1000 / fps);

  for (let i = 0; i < totalFrames; i++) {
    if (signal.aborted) {
      throw new DOMException("Export cancelled.", "AbortError");
    }
    const p = totalFrames <= 1 ? 1 : i / (totalFrames - 1);
    renderAnimationFrame(frameCtx, animCtx, p);
    const rgba = frameCtx.getImageData(0, 0, exportWidth, exportHeight).data;
    const palette = quantize(rgba, 256, { format: "rgb565" });
    const index = applyPalette(rgba, palette, "rgb565");
    gif.writeFrame(index, exportWidth, exportHeight, {
      palette,
      delay: delayMs,
      repeat: 0,
    });

    onProgress(
      Math.round(((i + 1) / totalFrames) * 95),
      `Encoding GIF frame ${i + 1} of ${totalFrames}…`
    );
    await new Promise((r) => setTimeout(r, 0));
  }

  gif.finish();
  return new Blob([gif.bytes().slice().buffer], { type: "image/gif" });
}

export async function exportAnimatedVideo(options: {
  format: "gif" | "mp4";
  asset: LoadedImageAsset;
  result: PixelatedResult;
  speed: AnimationSpeed;
  signal: AbortSignal;
  onProgress: (progress: number, stage: string) => void;
}): Promise<Blob> {
  const { format, asset, result, speed, signal, onProgress } = options;

  if (signal.aborted) {
    throw new DOMException("Export cancelled.", "AbortError");
  }

  const { exportWidth, exportHeight } = computeBoundedVideoDimensions(
    result.width,
    result.height
  );
  // Clamp export duration to 3.0s - 6.0s at 24 fps for reliable mobile/desktop encoding
  const rawDuration = BASE_ANIMATION_DURATION_SEC / speed;
  const boundedDuration = Math.max(3.0, Math.min(6.0, rawDuration));
  const fps = EXPORT_FPS;
  const totalFrames = Math.round(boundedDuration * fps);

  if (typeof Worker === "undefined") {
    if (format === "mp4") {
      throw new Error(
        "Web Workers are unavailable in this browser for MP4 encoding. Try GIF export."
      );
    }
    return exportGifMainThreadFallback(
      asset,
      result,
      exportWidth,
      exportHeight,
      totalFrames,
      fps,
      signal,
      onProgress
    );
  }

  const exportId = `exp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const worker = new Worker(new URL("../workers/export.worker.ts", import.meta.url), {
    type: "module",
  });

  const origCopy = asset.rgba.slice().buffer;
  const blockCopy = result.blockRgba.slice().buffer;

  return new Promise<Blob>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      worker.terminate();
    };

    const onAbort = () => {
      const cancelMsg: ExportWorkerRequest = { type: "cancel", id: exportId };
      worker.postMessage(cancelMsg);
      if (!settled) {
        settled = true;
        cleanup();
        reject(new DOMException("Export cancelled.", "AbortError"));
      }
    };

    signal.addEventListener("abort", onAbort);

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(err.message || "Export worker crashed unexpectedly."));
    };

    worker.onmessage = async (event: MessageEvent<ExportWorkerResponse>) => {
      const msg = event.data;
      if (msg.id !== exportId || settled) return;

      if (msg.type === "progress") {
        onProgress(msg.progress, msg.stage);
        return;
      }

      if (msg.type === "done") {
        settled = true;
        cleanup();
        const mime = msg.format === "gif" ? "image/gif" : "video/mp4";
        onProgress(100, "Complete");
        resolve(new Blob([msg.buffer], { type: mime }));
        return;
      }

      if (msg.type === "error") {
        if (msg.code === "OFFSCREEN_UNSUPPORTED" && format === "gif") {
          settled = true;
          cleanup();
          try {
            const fallbackBlob = await exportGifMainThreadFallback(
              asset,
              result,
              exportWidth,
              exportHeight,
              totalFrames,
              fps,
              signal,
              onProgress
            );
            resolve(fallbackBlob);
          } catch (fbErr) {
            reject(fbErr);
          }
          return;
        }

        settled = true;
        cleanup();
        if (msg.code === "CANCELLED") {
          reject(new DOMException("Export cancelled.", "AbortError"));
        } else {
          reject(new Error(msg.message));
        }
      }
    };

    onProgress(1, `Preparing ${format.toUpperCase()} export (${exportWidth}×${exportHeight})…`);

    const startMsg: ExportWorkerRequest = {
      type: "export",
      id: exportId,
      format,
      exportWidth,
      exportHeight,
      sourceWidth: asset.workingWidth,
      sourceHeight: asset.workingHeight,
      cols: result.cols,
      rows: result.rows,
      pixelSize: result.pixelSize,
      pixelDensity: result.pixelDensity,
      origRgbaBuffer: origCopy,
      blockRgbaBuffer: blockCopy,
      totalFrames,
      fps,
    };

    worker.postMessage(startMsg, [origCopy, blockCopy]);
  });
}
