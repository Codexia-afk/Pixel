import { GIFEncoder, applyPalette, quantize } from "gifenc";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import {
  createAnimationRenderContext,
  renderAnimationFrame,
} from "@/lib/animationEngine";
import { renderPixelResultToContext } from "@/lib/pixelEngine";
import type { PixelatedResult } from "@/types/pixelher";

export interface ExportWorkerStartRequest {
  type: "export";
  id: string;
  format: "gif" | "mp4";
  exportWidth: number;
  exportHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  cols: number;
  rows: number;
  pixelSize: number;
  pixelDensity: number;
  origRgbaBuffer: ArrayBuffer;
  blockRgbaBuffer: ArrayBuffer;
  totalFrames: number;
  fps: number;
}

export interface ExportWorkerCancelRequest {
  type: "cancel";
  id: string;
}

export type ExportWorkerRequest =
  | ExportWorkerStartRequest
  | ExportWorkerCancelRequest;

export interface ExportWorkerProgress {
  type: "progress";
  id: string;
  progress: number;
  stage: string;
}

export interface ExportWorkerDone {
  type: "done";
  id: string;
  format: "gif" | "mp4";
  buffer: ArrayBuffer;
}

export interface ExportWorkerError {
  type: "error";
  id: string;
  code:
    | "CANCELLED"
    | "OFFSCREEN_UNSUPPORTED"
    | "WEBCODECS_UNSUPPORTED"
    | "ENCODING_FAILED";
  message: string;
}

export type ExportWorkerResponse =
  | ExportWorkerProgress
  | ExportWorkerDone
  | ExportWorkerError;

interface WorkerScope {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<ExportWorkerRequest>) => void
  ) => void;
  postMessage: (message: ExportWorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = globalThis as unknown as WorkerScope;
const cancelledIds = new Set<string>();

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function buildOffscreenCanvases(req: ExportWorkerStartRequest) {
  const {
    exportWidth,
    exportHeight,
    sourceWidth,
    sourceHeight,
    cols,
    rows,
    pixelSize,
    pixelDensity,
    origRgbaBuffer,
    blockRgbaBuffer,
  } = req;

  const srcCanvas = new OffscreenCanvas(sourceWidth, sourceHeight);
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) {
    throw new Error("Could not initialize OffscreenCanvas 2D context.");
  }
  const srcImage = srcCtx.createImageData(sourceWidth, sourceHeight);
  srcImage.data.set(new Uint8ClampedArray(origRgbaBuffer));
  srcCtx.putImageData(srcImage, 0, 0);

  const origScaledCanvas = new OffscreenCanvas(exportWidth, exportHeight);
  const origScaledCtx = origScaledCanvas.getContext("2d");
  if (!origScaledCtx) {
    throw new Error("Could not initialize export source canvas.");
  }
  origScaledCtx.imageSmoothingEnabled = true;
  origScaledCtx.imageSmoothingQuality = "high";
  origScaledCtx.drawImage(srcCanvas, 0, 0, exportWidth, exportHeight);

  const pixelCanvas = new OffscreenCanvas(exportWidth, exportHeight);
  const pixelCtx = pixelCanvas.getContext("2d");
  if (!pixelCtx) {
    throw new Error("Could not initialize export pixel canvas.");
  }

  const blockRgba = new Uint8ClampedArray(blockRgbaBuffer);
  const pixelResult: PixelatedResult = {
    width: exportWidth,
    height: exportHeight,
    cols,
    rows,
    pixelSize,
    pixelDensity,
    blockRgba,
  };
  renderPixelResultToContext(pixelCtx, pixelResult, exportWidth, exportHeight);

  const animCtx = createAnimationRenderContext(
    exportWidth,
    exportHeight,
    origScaledCanvas,
    pixelCanvas,
    cols,
    rows,
    blockRgba
  );

  const frameCanvas = new OffscreenCanvas(exportWidth, exportHeight);
  const frameCtx = frameCanvas.getContext("2d", { willReadFrequently: true });
  if (!frameCtx) {
    throw new Error("Could not allocate frame rendering canvas.");
  }

  return { animCtx, frameCanvas, frameCtx };
}

async function encodeGif(req: ExportWorkerStartRequest): Promise<void> {
  const { id, exportWidth, exportHeight, totalFrames, fps } = req;
  const { animCtx, frameCtx } = buildOffscreenCanvases(req);

  const gif = GIFEncoder();
  const delayMs = Math.round(1000 / fps);

  for (let i = 0; i < totalFrames; i++) {
    if (cancelledIds.has(id)) {
      throw new Error("CANCELLED");
    }

    const p = totalFrames <= 1 ? 1 : i / (totalFrames - 1);
    renderAnimationFrame(frameCtx, animCtx, p);
    const frameRgba = frameCtx.getImageData(0, 0, exportWidth, exportHeight).data;
    const palette = quantize(frameRgba, 256, { format: "rgb565" });
    const indexed = applyPalette(frameRgba, palette, "rgb565");

    gif.writeFrame(indexed, exportWidth, exportHeight, {
      palette,
      delay: delayMs,
      repeat: 0,
    });

    const pct = Math.max(2, Math.min(96, Math.round(((i + 1) / totalFrames) * 95)));
    workerScope.postMessage({
      type: "progress",
      id,
      progress: pct,
      stage: `Encoding GIF frame ${i + 1} of ${totalFrames}…`,
    });

    if (i % 2 === 1) {
      await yieldToEventLoop();
    }
  }

  if (cancelledIds.has(id)) {
    throw new Error("CANCELLED");
  }

  gif.finish();
  const bytes = gif.bytes();
  const outBuffer = bytes.slice().buffer;
  workerScope.postMessage(
    {
      type: "done",
      id,
      format: "gif",
      buffer: outBuffer,
    },
    [outBuffer]
  );
}

async function findSupportedH264Config(
  width: number,
  height: number,
  fps: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
    return null;
  }

  const codecs = [
    "avc1.4d002a",
    "avc1.42001f",
    "avc1.42E01E",
    "avc1.640028",
  ];

  for (const codec of codecs) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: 3_000_000,
      framerate: fps,
      avc: { format: "avc" },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) {
        return config;
      }
    } catch {
      // Try next profile
    }
  }
  return null;
}

async function encodeMp4(req: ExportWorkerStartRequest): Promise<void> {
  const { id, exportWidth, exportHeight, totalFrames, fps } = req;
  const videoConfig = await findSupportedH264Config(exportWidth, exportHeight, fps);
  if (!videoConfig) {
    workerScope.postMessage({
      type: "error",
      id,
      code: "WEBCODECS_UNSUPPORTED",
      message:
        "This browser does not support H.264 WebCodecs MP4 encoding in a worker. Download the GIF animation instead.",
    });
    return;
  }

  const { animCtx, frameCanvas, frameCtx } = buildOffscreenCanvases(req);
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: "avc",
      width: exportWidth,
      height: exportHeight,
    },
    fastStart: "in-memory",
  });

  let encoderFailure: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta ?? undefined);
    },
    error: (err) => {
      encoderFailure = err instanceof Error ? err : new Error("VideoEncoder error.");
    },
  });

  encoder.configure(videoConfig);

  const frameDurationUs = Math.round(1_000_000 / fps);

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (cancelledIds.has(id)) {
        throw new Error("CANCELLED");
      }
      if (encoderFailure) {
        throw encoderFailure;
      }

      while (encoder.encodeQueueSize > 8) {
        await yieldToEventLoop();
        if (cancelledIds.has(id)) {
          throw new Error("CANCELLED");
        }
      }

      const p = totalFrames <= 1 ? 1 : i / (totalFrames - 1);
      renderAnimationFrame(frameCtx, animCtx, p);

      const videoFrame = new VideoFrame(frameCanvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      try {
        encoder.encode(videoFrame, { keyFrame: i % fps === 0 });
      } finally {
        videoFrame.close();
      }

      const pct = Math.max(2, Math.min(92, Math.round(((i + 1) / totalFrames) * 90)));
      workerScope.postMessage({
        type: "progress",
        id,
        progress: pct,
        stage: `Encoding MP4 frame ${i + 1} of ${totalFrames}…`,
      });

      if (i % 2 === 1) {
        await yieldToEventLoop();
      }
    }

    if (cancelledIds.has(id)) {
      throw new Error("CANCELLED");
    }

    workerScope.postMessage({
      type: "progress",
      id,
      progress: 96,
      stage: "Finalizing MP4 container…",
    });

    await encoder.flush();
    if (encoderFailure) {
      throw encoderFailure;
    }

    muxer.finalize();
    const buffer = target.buffer;
    workerScope.postMessage(
      {
        type: "done",
        id,
        format: "mp4",
        buffer,
      },
      [buffer]
    );
  } finally {
    if (encoder.state !== "closed") {
      encoder.close();
    }
  }
}

workerScope.addEventListener("message", async (event: MessageEvent<ExportWorkerRequest>) => {
  const data = event.data;
  if (data.type === "cancel") {
    cancelledIds.add(data.id);
    return;
  }

  if (typeof OffscreenCanvas === "undefined") {
    workerScope.postMessage({
      type: "error",
      id: data.id,
      code: "OFFSCREEN_UNSUPPORTED",
      message: "OffscreenCanvas is unavailable inside Web Worker.",
    });
    return;
  }

  try {
    if (data.format === "gif") {
      await encodeGif(data);
    } else {
      await encodeMp4(data);
    }
  } catch (err) {
    if (err instanceof Error && err.message === "CANCELLED") {
      workerScope.postMessage({
        type: "error",
        id: data.id,
        code: "CANCELLED",
        message: "Export cancelled.",
      });
    } else {
      workerScope.postMessage({
        type: "error",
        id: data.id,
        code: "ENCODING_FAILED",
        message:
          err instanceof Error
            ? err.message
            : "Encoding failed due to browser memory or codec limits.",
      });
    }
  } finally {
    cancelledIds.delete(data.id);
  }
});
