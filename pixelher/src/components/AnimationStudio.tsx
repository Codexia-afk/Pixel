"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useReducedMotion } from "framer-motion";
import { Download, Film, Pause, Play, RotateCcw, X } from "lucide-react";
import {
  createAnimationRenderContext,
  renderAnimationFrame,
  type AnimationRenderContext,
} from "@/lib/animationEngine";
import { ANIMATION_SPEEDS, BASE_ANIMATION_DURATION_SEC } from "@/lib/constants";
import { renderPixelResultToContext } from "@/lib/pixelEngine";
import type {
  AnimationSpeed,
  ExportProgressState,
  LoadedImageAsset,
  PixelatedResult,
  VideoCapability,
} from "@/types/pixelher";

interface AnimationStudioProps {
  asset: LoadedImageAsset | null;
  result: PixelatedResult | null;
  speed: AnimationSpeed;
  onSpeedChange: (speed: AnimationSpeed) => void;
  capability: VideoCapability;
  exportState: ExportProgressState;
  onExportVideo: (format: "gif" | "mp4") => void;
  onCancelExport: () => void;
}

function describeStage(p: number): string {
  if (p < 0.12) return "Stage 1 · Original Photograph";
  if (p < 0.24) return "Stage 2 · Block Grid Overlay";
  if (p < 0.90) return "Stage 3–4 · Progressive Reveal & Particles";
  return "Stage 5 · Completed Pixel Artwork";
}

export function AnimationStudio({
  asset,
  result,
  speed,
  onSpeedChange,
  capability,
  exportState,
  onExportVideo,
  onCancelExport,
}: AnimationStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animCtxRef = useRef<AnimationRenderContext | null>(null);
  const progressRef = useRef<number>(0);
  const speedRef = useRef<AnimationSpeed>(speed);
  const prefersReducedMotion = useReducedMotion();

  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    if (!asset || !result) {
      animCtxRef.current = null;
      setIsPlaying(false);
      setProgress(0);
      progressRef.current = 0;
      return;
    }

    const w = result.width;
    const h = result.height;

    const origCanvas = document.createElement("canvas");
    origCanvas.width = w;
    origCanvas.height = h;
    const origCtx = origCanvas.getContext("2d");
    if (!origCtx) return;
    const origData = origCtx.createImageData(w, h);
    origData.data.set(asset.rgba);
    origCtx.putImageData(origData, 0, 0);

    const pixelCanvas = document.createElement("canvas");
    pixelCanvas.width = w;
    pixelCanvas.height = h;
    const pixelCtx = pixelCanvas.getContext("2d");
    if (!pixelCtx) return;
    renderPixelResultToContext(pixelCtx, result, w, h);

    const animCtx = createAnimationRenderContext(
      w,
      h,
      origCanvas,
      pixelCanvas,
      result.cols,
      result.rows,
      result.blockRgba
    );
    animCtxRef.current = animCtx;

    const displayCanvas = canvasRef.current;
    if (displayCanvas) {
      displayCanvas.width = w;
      displayCanvas.height = h;
      const dCtx = displayCanvas.getContext("2d");
      if (dCtx) {
        const initialP = prefersReducedMotion ? 1 : 0;
        progressRef.current = initialP;
        setProgress(initialP);
        renderAnimationFrame(dCtx, animCtx, initialP);
      }
    }

    setIsPlaying(!prefersReducedMotion);
  }, [asset, result, prefersReducedMotion]);

  const drawAt = useCallback((p: number) => {
    const animCtx = animCtxRef.current;
    const canvas = canvasRef.current;
    if (!animCtx || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const clamped = Math.max(0, Math.min(1, p));
    progressRef.current = clamped;
    setProgress(clamped);
    renderAnimationFrame(ctx, animCtx, clamped);
  }, []);

  useEffect(() => {
    if (!isPlaying || !animCtxRef.current) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSync = 0;

    const step = (now: number) => {
      const animCtx = animCtxRef.current;
      const canvas = canvasRef.current;
      if (!animCtx || !canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const durationSec = BASE_ANIMATION_DURATION_SEC / speedRef.current;
      const nextP = Math.min(1, progressRef.current + dtSec / durationSec);
      progressRef.current = nextP;

      renderAnimationFrame(ctx, animCtx, nextP);

      if (now - lastUiSync >= 50 || nextP >= 1) {
        lastUiSync = now;
        setProgress(nextP);
      }

      if (nextP >= 1) {
        setIsPlaying(false);
        return;
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const handlePlayPause = () => {
    if (!animCtxRef.current) return;
    if (!isPlaying && progressRef.current >= 0.999) {
      drawAt(0);
    }
    setIsPlaying((prev) => !prev);
  };

  const handleReplay = () => {
    if (!animCtxRef.current) return;
    drawAt(0);
    setIsPlaying(true);
  };

  const scrubPercent = Math.round(progress * 100);
  const scrubStyle = {
    "--slider-progress": `${scrubPercent}%`,
  } as CSSProperties;

  const disableVideoDownload = !result || exportState.active;
  const isVideoExporting =
    exportState.active && (exportState.format === "mp4" || exportState.format === "gif");

  return (
    <section
      aria-labelledby="animation-heading"
      className="rounded-xl border border-white/15 bg-charcoal-900 p-5 shadow-studio sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-studio-muted">
            03 / Motion
          </p>
          <h3
            id="animation-heading"
            className="mt-0.5 font-display text-xl font-semibold tracking-[-0.025em] text-white sm:text-2xl"
          >
            Pixelation Animation
          </h3>
          <p className="mt-0.5 font-mono text-xs text-studio-blue">
            {result ? describeStage(progress) : "Deterministic frame-addressable studio renderer"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disableVideoDownload || !capability.mp4Supported}
            onClick={() => onExportVideo("mp4")}
            title={!capability.mp4Supported && capability.reason ? capability.reason : undefined}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-studio-blue px-4 py-2 text-xs font-semibold tracking-tight text-obsidian transition hover:bg-sky-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-blue disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
            <span>Download Video (MP4)</span>
          </button>

          <button
            type="button"
            disabled={disableVideoDownload}
            onClick={() => onExportVideo("gif")}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-md border border-white/20 bg-charcoal-850 px-3.5 py-2 font-mono text-xs font-medium text-white transition hover:border-studio-pink/60 hover:text-studio-pinkSoft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-pinkSoft disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Film aria-hidden="true" className="h-3.5 w-3.5" />
            <span>Download GIF</span>
          </button>
        </div>
      </div>

      <div className="relative flex min-h-[280px] items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-obsidian p-3 sm:min-h-[360px]">
        {result ? (
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="Pixelation animation canvas"
            className="pixel-canvas max-h-[500px] w-auto max-w-full rounded shadow-studio"
          />
        ) : (
          <p className="px-6 text-center text-sm text-studio-muted">
            Upload a photograph to preview the progressive block-reveal animation.
          </p>
        )}
      </div>

      {/* Scrubbing timeline */}
      <div className="mt-4">
        <div className="flex items-center justify-between text-xs text-studio-muted">
          <label htmlFor="anim-scrubber" className="font-medium text-studio-ink">
            Timeline
          </label>
          <span className="font-mono tabular-nums">
            {(progress * (BASE_ANIMATION_DURATION_SEC / speed)).toFixed(2)}s /{" "}
            {(BASE_ANIMATION_DURATION_SEC / speed).toFixed(2)}s ({scrubPercent}%)
          </span>
        </div>
        <input
          id="anim-scrubber"
          type="range"
          min={0}
          max={1000}
          step={1}
          value={Math.round(progress * 1000)}
          disabled={!result}
          style={scrubStyle}
          aria-valuetext={`${scrubPercent}% animation progress`}
          onChange={(e) => {
            setIsPlaying(false);
            drawAt(Number(e.target.value) / 1000);
          }}
          className="studio-range disabled:cursor-not-allowed disabled:opacity-45"
        />
      </div>

      {/* Playback controls */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handlePlayPause}
            disabled={!result}
            className="inline-flex min-h-[44px] min-w-[104px] items-center justify-center gap-2 rounded-md bg-studio-pink px-5 py-2.5 text-sm font-semibold tracking-tight text-obsidian transition hover:bg-studio-pinkSoft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-pinkSoft disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isPlaying ? (
              <>
                <Pause aria-hidden="true" className="h-4 w-4" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play aria-hidden="true" className="h-4 w-4" />
                <span>Play</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleReplay}
            disabled={!result}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-white/15 bg-charcoal-850 px-5 py-2.5 text-sm font-medium text-white transition hover:border-studio-blue/50 hover:text-studio-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-blue disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw aria-hidden="true" className="h-4 w-4" />
            <span>Replay</span>
          </button>
        </div>

        <div
          role="group"
          aria-label="Animation playback speed"
          className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-obsidian/80 p-1"
        >
          {ANIMATION_SPEEDS.map((s) => {
            const active = speed === s;
            return (
              <button
                key={s}
                type="button"
                aria-pressed={active}
                disabled={!result}
                onClick={() => onSpeedChange(s)}
                className={`min-h-[38px] rounded px-2.5 py-1.5 font-mono text-xs font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-pinkSoft disabled:opacity-40 ${
                  active
                    ? "bg-white text-obsidian"
                    : "text-studio-muted hover:text-white"
                }`}
              >
                {s}×
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline video export progress right inside Animation panel */}
      {isVideoExporting && (
        <div className="mt-4 rounded-lg border border-white/15 bg-obsidian/85 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="truncate font-mono text-xs text-white">
              {exportState.stage}
            </span>
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs tabular-nums text-studio-pinkSoft">
                {exportState.progress}%
              </span>
              <button
                type="button"
                onClick={onCancelExport}
                className="inline-flex min-h-[32px] items-center gap-1 rounded border border-white/20 bg-charcoal-850 px-2.5 py-1 font-mono text-xs text-white transition hover:border-red-400/50 hover:text-red-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-300"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
          <progress
            aria-label="Animated video export progress"
            max={100}
            value={exportState.progress}
            className="studio-progress"
          />
        </div>
      )}
    </section>
  );
}
