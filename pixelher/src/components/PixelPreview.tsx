"use client";

import { useEffect, useRef } from "react";
import { Download } from "lucide-react";
import { renderPixelResultToContext } from "@/lib/pixelEngine";
import type { ExportFormat, ExportProgressState, PixelatedResult } from "@/types/pixelher";

interface PixelPreviewProps {
  result: PixelatedResult | null;
  isProcessing: boolean;
  fileName: string | null;
  exportState: ExportProgressState;
  onExportImage: (format: Extract<ExportFormat, "png" | "jpg">) => void;
}

export function PixelPreview({
  result,
  isProcessing,
  fileName,
  exportState,
  onExportImage,
}: PixelPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !result) return;
    canvas.width = result.width;
    canvas.height = result.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    renderPixelResultToContext(ctx, result, result.width, result.height);
  }, [result]);

  const disableDownload = !result || exportState.active;

  return (
    <section
      aria-labelledby="preview-heading"
      className="rounded-xl border border-white/15 bg-charcoal-900 p-5 shadow-studio sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3
            id="preview-heading"
            className="font-display text-xl font-semibold tracking-[-0.025em] text-white sm:text-2xl"
          >
            Live Pixel Preview
          </h3>
          <p className="mt-0.5 font-mono text-xs text-studio-muted">
            {result
              ? `${result.cols} × ${result.rows} blocks · ${result.width} × ${result.height}px`
              : "Upload a photograph to render live pixel art"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isProcessing && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-2 rounded-md border border-studio-pink/35 bg-studio-pink/15 px-3 py-1.5 font-mono text-xs text-studio-pinkSoft"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-studio-pink" />
              Rendering…
            </span>
          )}

          <button
            type="button"
            disabled={disableDownload}
            onClick={() => onExportImage("png")}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-studio-pink px-4 py-2 text-xs font-semibold tracking-tight text-obsidian transition hover:bg-studio-pinkSoft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-pinkSoft disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
            <span>Download Picture (PNG)</span>
          </button>

          <button
            type="button"
            disabled={disableDownload}
            onClick={() => onExportImage("jpg")}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-md border border-white/20 bg-charcoal-850 px-3.5 py-2 font-mono text-xs font-medium text-white transition hover:border-studio-blue/60 hover:text-studio-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-blue disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
            <span>JPG</span>
          </button>
        </div>
      </div>

      <div className="relative flex min-h-[300px] items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-obsidian p-3 sm:min-h-[380px]">
        {result ? (
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={`Generated pixel artwork preview${fileName ? ` for ${fileName}` : ""}`}
            className="pixel-canvas max-h-[520px] w-auto max-w-full rounded shadow-studio"
          />
        ) : (
          <p className="px-6 text-center text-sm text-studio-muted">
            Your generated pixel artwork will appear here in real time.
          </p>
        )}
      </div>
    </section>
  );
}
