import { processPixelData } from "@/lib/pixelEngine";
import type { PixelControlsState } from "@/types/pixelher";

export interface PixelWorkerRequest {
  requestId: number;
  width: number;
  height: number;
  rgbaBuffer: ArrayBuffer;
  controls: PixelControlsState;
}

export interface PixelWorkerSuccess {
  requestId: number;
  ok: true;
  width: number;
  height: number;
  cols: number;
  rows: number;
  pixelSize: number;
  pixelDensity: number;
  blockRgbaBuffer: ArrayBuffer;
}

export interface PixelWorkerFailure {
  requestId: number;
  ok: false;
  error: string;
}

export type PixelWorkerResponse = PixelWorkerSuccess | PixelWorkerFailure;

interface WorkerScope {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<PixelWorkerRequest>) => void
  ) => void;
  postMessage: (message: PixelWorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = globalThis as unknown as WorkerScope;

workerScope.addEventListener("message", (event: MessageEvent<PixelWorkerRequest>) => {
  const { requestId, width, height, rgbaBuffer, controls } = event.data;
  try {
    const srcRgba = new Uint8ClampedArray(rgbaBuffer);
    const result = processPixelData(srcRgba, width, height, controls);
    const outBuffer = result.blockRgba.buffer as ArrayBuffer;

    workerScope.postMessage(
      {
        requestId,
        ok: true,
        width: result.width,
        height: result.height,
        cols: result.cols,
        rows: result.rows,
        pixelSize: result.pixelSize,
        pixelDensity: result.pixelDensity,
        blockRgbaBuffer: outBuffer,
      },
      [outBuffer]
    );
  } catch (err) {
    workerScope.postMessage({
      requestId,
      ok: false,
      error: err instanceof Error ? err.message : "Failed to process image pixels.",
    });
  }
});
