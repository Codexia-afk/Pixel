"use client";

import { useEffect, useRef, useState } from "react";
import { MoveHorizontal } from "lucide-react";
import { renderPixelResultToContext } from "@/lib/pixelEngine";
import type { LoadedImageAsset, PixelatedResult } from "@/types/pixelher";

interface BeforeAfterSliderProps {
  asset: LoadedImageAsset | null;
  result: PixelatedResult | null;
}

export function BeforeAfterSlider({ asset, result }: BeforeAfterSliderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pixelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [position, setPosition] = useState(50);

  useEffect(() => {
    const origCanvas = origCanvasRef.current;
    const pixelCanvas = pixelCanvasRef.current;
    if (!origCanvas || !pixelCanvas || !asset || !result) return;

    origCanvas.width = result.width;
    origCanvas.height = result.height;
    const oCtx = origCanvas.getContext("2d");
    if (oCtx) {
      const imgData = oCtx.createImageData(asset.workingWidth, asset.workingHeight);
      imgData.data.set(asset.rgba);
      oCtx.putImageData(imgData, 0, 0);
    }

    pixelCanvas.width = result.width;
    pixelCanvas.height = result.height;
    const pCtx = pixelCanvas.getContext("2d");
    if (pCtx) {
      renderPixelResultToContext(pCtx, result, result.width, result.height);
    }
  }, [asset, result]);

  const updateFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.max(0, Math.min(100, pct)));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      setPosition((prev) => Math.max(0, prev - step));
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      setPosition((prev) => Math.min(100, prev + step));
    } else if (e.key === "Home") {
      e.preventDefault();
      setPosition(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setPosition(100);
    }
  };

  const roundedPos = Math.round(position);

  return (
    <section
      aria-labelledby="comparison-heading"
      className="rounded-xl border border-white/15 bg-charcoal-900 p-5 shadow-studio sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-studio-muted">
            04 / Compare
          </p>
          <h3
            id="comparison-heading"
            className="mt-0.5 font-display text-xl font-semibold tracking-[-0.025em] text-white sm:text-2xl"
          >
            Before / After Comparison
          </h3>
          <p className="mt-0.5 text-sm text-studio-muted">
            Drag the divider or focus the handle and use arrow keys.
          </p>
        </div>

        {result && (
          <span className="font-mono text-xs tabular-nums text-studio-pinkSoft">
            Split {roundedPos}% / {100 - roundedPos}%
          </span>
        )}
      </div>

      {asset && result ? (
        <div
          ref={containerRef}
          onPointerDown={(e) => {
            if (e.button !== 0 && e.pointerType === "mouse") return;
            e.currentTarget.setPointerCapture(e.pointerId);
            updateFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 0 && e.pointerType === "mouse") return;
            if (!e.currentTarget.hasPointerCapture(e.pointerId) && e.pointerType === "mouse") {
              return;
            }
            updateFromClientX(e.clientX);
          }}
          style={{
            aspectRatio: `${result.width} / ${result.height}`,
            width: `min(100%, calc(560px * ${result.width} / ${result.height}))`,
            touchAction: "pan-y",
          }}
          className="relative mx-auto cursor-ew-resize select-none overflow-hidden rounded-xl border border-white/10 bg-obsidian"
        >
          {/* RIGHT base layer: Generated Pixel Artwork */}
          <canvas
            ref={pixelCanvasRef}
            aria-label="Generated Pixel Artwork"
            className="pixel-canvas absolute inset-0 h-full w-full object-contain"
          />

          {/* LEFT clipped layer: Original Photograph */}
          <div
            aria-hidden="true"
            style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
            className="absolute inset-0"
          >
            <canvas
              ref={origCanvasRef}
              className="h-full w-full object-contain"
            />
          </div>

          {/* Panel badges */}
          <div className="pointer-events-none absolute left-3 top-3 rounded-md border border-white/15 bg-obsidian/80 px-2.5 py-1 font-mono text-[11px] font-medium text-white backdrop-blur">
            Original Photograph
          </div>
          <div className="pointer-events-none absolute right-3 top-3 rounded-md border border-studio-pink/40 bg-obsidian/80 px-2.5 py-1 font-mono text-[11px] font-medium text-studio-pinkSoft backdrop-blur">
            Generated Pixel Artwork
          </div>

          {/* Divider line & keyboard-accessible ARIA slider handle */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Before and after comparison slider"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={roundedPos}
            aria-valuetext={`${roundedPos}% Original Photograph, ${100 - roundedPos}% Generated Pixel Artwork`}
            onKeyDown={handleKeyDown}
            style={{ left: `${position}%` }}
            className="group absolute inset-y-0 -ml-5 flex w-10 cursor-ew-resize items-center justify-center focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              className="h-full w-0.5 bg-white/90 shadow-[0_0_14px_rgba(255,77,141,0.8)]"
            />
            <span
              aria-hidden="true"
              className="absolute flex h-11 w-11 items-center justify-center rounded-full border-2 border-studio-pink bg-obsidian text-white shadow-glow-pink transition group-hover:scale-105 group-focus-visible:ring-2 group-focus-visible:ring-studio-pinkSoft group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-obsidian"
            >
              <MoveHorizontal className="h-4 w-4" />
            </span>
          </div>
        </div>
      ) : (
        <div className="flex min-h-[240px] items-center justify-center rounded-xl border border-white/10 bg-obsidian px-6 text-center text-sm text-studio-muted">
          Upload a photograph to inspect the side-by-side before &amp; after reveal.
        </div>
      )}
    </section>
  );
}
