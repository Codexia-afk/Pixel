"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimationStudio } from "@/components/AnimationStudio";
import { BeforeAfterSlider } from "@/components/BeforeAfterSlider";
import { DownloadPanel } from "@/components/DownloadPanel";
import { PixelControls } from "@/components/PixelControls";
import { PixelPreview } from "@/components/PixelPreview";
import { UploadZone } from "@/components/UploadZone";
import { DEFAULT_CONTROLS } from "@/lib/constants";
import {
  buildBaseDownloadName,
  computeBoundedVideoDimensions,
  detectMp4Capability,
  exportAnimatedVideo,
  exportStaticImageBlob,
  triggerBlobDownload,
} from "@/lib/exporter";
import { ImageLoadError, loadImageFileLocally } from "@/lib/imageLoader";
import { processPixelData } from "@/lib/pixelEngine";
import type {
  AnimationSpeed,
  ExportProgressState,
  LoadedImageAsset,
  PixelControlsState,
  PixelatedResult,
  VideoCapability,
} from "@/types/pixelher";
import type {
  PixelWorkerRequest,
  PixelWorkerResponse,
} from "@/workers/pixel.worker";

export function PixelHerStudio() {
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);
  const exportAbortRef = useRef<AbortController | null>(null);

  const [asset, setAsset] = useState<LoadedImageAsset | null>(null);
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [controls, setControls] = useState<PixelControlsState>(DEFAULT_CONTROLS);
  const [result, setResult] = useState<PixelatedResult | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processError, setProcessError] = useState<string | null>(null);

  const [speed, setSpeed] = useState<AnimationSpeed>(1);

  const [capability, setCapability] = useState<VideoCapability>({
    mp4Supported: true,
    reason: null,
  });
  const [exportStatusMessage, setExportStatusMessage] = useState<string | null>(null);
  const [exportState, setExportState] = useState<ExportProgressState>({
    active: false,
    format: null,
    progress: 0,
    stage: "",
    error: null,
  });

  // Initialize pixel-processing Web Worker
  useEffect(() => {
    if (typeof Worker === "undefined") return;
    const worker = new Worker(
      new URL("../workers/pixel.worker.ts", import.meta.url),
      { type: "module" }
    );
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<PixelWorkerResponse>) => {
      const msg = event.data;
      if (msg.requestId !== requestIdRef.current) return;

      setIsProcessing(false);
      if (!msg.ok) {
        setProcessError(msg.error);
        return;
      }

      setProcessError(null);
      setResult({
        width: msg.width,
        height: msg.height,
        cols: msg.cols,
        rows: msg.rows,
        pixelSize: msg.pixelSize,
        pixelDensity: msg.pixelDensity,
        blockRgba: new Uint8ClampedArray(msg.blockRgbaBuffer),
      });
    };

    worker.onerror = () => {
      setIsProcessing(false);
      setProcessError("Pixel processing worker encountered an unexpected error.");
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
      exportAbortRef.current?.abort();
    };
  }, []);

  // Detect WebCodecs MP4 availability for current target dimensions
  useEffect(() => {
    let active = true;
    const dims = result
      ? computeBoundedVideoDimensions(result.width, result.height)
      : { exportWidth: 640, exportHeight: 480 };

    detectMp4Capability(dims.exportWidth, dims.exportHeight).then((cap) => {
      if (active) setCapability(cap);
    });
    return () => {
      active = false;
    };
  }, [result]);

  // Debounced off-main-thread pixelation pipeline whenever image or controls change
  useEffect(() => {
    if (!asset) {
      setResult(null);
      setIsProcessing(false);
      setProcessError(null);
      return;
    }

    setIsProcessing(true);
    const delayMs = 55;
    const timer = window.setTimeout(() => {
      const nextId = ++requestIdRef.current;
      const worker = workerRef.current;

      if (worker) {
        const bufferCopy = asset.rgba.slice().buffer;
        const payload: PixelWorkerRequest = {
          requestId: nextId,
          width: asset.workingWidth,
          height: asset.workingHeight,
          rgbaBuffer: bufferCopy,
          controls,
        };
        worker.postMessage(payload, [bufferCopy]);
      } else {
        try {
          const syncRes = processPixelData(
            asset.rgba,
            asset.workingWidth,
            asset.workingHeight,
            controls
          );
          if (nextId === requestIdRef.current) {
            setResult(syncRes);
            setProcessError(null);
          }
        } catch (err) {
          if (nextId === requestIdRef.current) {
            setProcessError(
              err instanceof Error ? err.message : "Failed to process pixels."
            );
          }
        } finally {
          if (nextId === requestIdRef.current) {
            setIsProcessing(false);
          }
        }
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [asset, controls]);

  const handleFileSelected = useCallback(async (file: File) => {
    setUploadLoading(true);
    setUploadError(null);
    setProcessError(null);
    setExportStatusMessage(null);

    try {
      const loaded = await loadImageFileLocally(file);
      setAsset(loaded);
    } catch (err) {
      const message =
        err instanceof ImageLoadError
          ? err.message
          : "Could not load this image file. Please try another JPG, PNG, or WEBP.";
      setUploadError(message);
    } finally {
      setUploadLoading(false);
    }
  }, []);

  const handleRemove = useCallback(() => {
    requestIdRef.current++;
    exportAbortRef.current?.abort();
    setAsset(null);
    setResult(null);
    setUploadError(null);
    setProcessError(null);
    setExportStatusMessage(null);
  }, []);

  const handleResetControls = useCallback(() => {
    setControls(DEFAULT_CONTROLS);
  }, []);

  const handleExportImage = useCallback(
    async (format: "png" | "jpg") => {
      if (!asset || !result || exportState.active) return;
      setExportStatusMessage(null);
      setExportState({
        active: true,
        format,
        progress: 50,
        stage: `Rendering ${format.toUpperCase()} picture…`,
        error: null,
      });

      try {
        const blob = await exportStaticImageBlob(result, format);
        const base = buildBaseDownloadName(asset.fileName);
        triggerBlobDownload(blob, `${base}.${format}`);
        setExportState({
          active: false,
          format: null,
          progress: 100,
          stage: "",
          error: null,
        });
        setExportStatusMessage(`Downloaded picture: ${base}.${format}`);
      } catch (err) {
        setExportState({
          active: false,
          format: null,
          progress: 0,
          stage: "",
          error:
            err instanceof Error
              ? err.message
              : `Failed to export ${format.toUpperCase()} picture.`,
        });
      }
    },
    [asset, result, exportState.active]
  );

  const handleExportVideo = useCallback(
    async (format: "gif" | "mp4") => {
      if (!asset || !result || exportState.active) return;
      setExportStatusMessage(null);

      const controller = new AbortController();
      exportAbortRef.current = controller;

      setExportState({
        active: true,
        format,
        progress: 2,
        stage: `Starting ${format.toUpperCase()} video encoder…`,
        error: null,
      });

      try {
        const blob = await exportAnimatedVideo({
          format,
          asset,
          result,
          speed,
          signal: controller.signal,
          onProgress: (progress, stage) => {
            setExportState((prev) => ({
              ...prev,
              progress,
              stage,
            }));
          },
        });

        const base = buildBaseDownloadName(asset.fileName);
        triggerBlobDownload(blob, `${base}.${format}`);
        setExportState({
          active: false,
          format: null,
          progress: 100,
          stage: "",
          error: null,
        });
        setExportStatusMessage(`Downloaded animated video: ${base}.${format}`);
      } catch (err) {
        const cancelled =
          err instanceof DOMException && err.name === "AbortError";
        setExportState({
          active: false,
          format: null,
          progress: 0,
          stage: "",
          error: cancelled
            ? `${format.toUpperCase()} export was cancelled.`
            : err instanceof Error
              ? err.message
              : `Failed to encode ${format.toUpperCase()} animation.`,
        });
      } finally {
        exportAbortRef.current = null;
      }
    },
    [asset, result, speed, exportState.active]
  );

  const handleCancelExport = useCallback(() => {
    exportAbortRef.current?.abort();
  }, []);

  return (
    <section
      id="studio"
      tabIndex={-1}
      aria-label="PixelHer interactive studio"
      className="relative z-10 mx-auto max-w-6xl space-y-8 px-4 pb-24 pt-6 sm:px-6 lg:px-8"
    >
      <div className="border-t border-white/10 pt-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.18em] text-studio-pinkSoft">
              Studio Workspace
            </p>
            <h2 className="mt-1 font-display text-3xl font-bold tracking-[-0.03em] text-white sm:text-4xl">
              Craft, Animate &amp; Download
            </h2>
          </div>
          <p className="font-mono text-xs text-studio-muted">
            Local processing · Web Workers · Deterministic export
          </p>
        </div>
      </div>

      {/* Section 2: Upload */}
      <UploadZone
        asset={asset}
        isLoading={uploadLoading}
        error={uploadError}
        onFileSelected={handleFileSelected}
        onRemove={handleRemove}
      />

      {processError && (
        <div
          role="alert"
          className="rounded-lg border border-red-400/35 bg-red-950/50 px-4 py-3 text-sm text-red-200"
        >
          {processError}
        </div>
      )}

      {/* Section 3: Controls + Live Pixel Preview with Download Picture buttons */}
      <div className="grid items-start gap-8 lg:grid-cols-[360px_1fr]">
        <PixelControls
          controls={controls}
          disabled={!asset}
          onChange={setControls}
          onReset={handleResetControls}
        />

        <PixelPreview
          result={result}
          isProcessing={isProcessing}
          fileName={asset?.fileName ?? null}
          exportState={exportState}
          onExportImage={handleExportImage}
        />
      </div>

      {/* Section 4: Deterministic Pixelation Animation with Download Video buttons */}
      <AnimationStudio
        asset={asset}
        result={result}
        speed={speed}
        onSpeedChange={setSpeed}
        capability={capability}
        exportState={exportState}
        onExportVideo={handleExportVideo}
        onCancelExport={handleCancelExport}
      />

      {/* Section 5: Before / After Comparison Slider */}
      <BeforeAfterSlider asset={asset} result={result} />

      {/* Section 6: Full Export & Downloads Panel */}
      <DownloadPanel
        asset={asset}
        result={result}
        capability={capability}
        exportState={exportState}
        statusMessage={exportStatusMessage}
        onExportImage={handleExportImage}
        onExportVideo={handleExportVideo}
        onCancelExport={handleCancelExport}
      />
    </section>
  );
}
