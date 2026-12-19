"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowDown, Pause, Play } from "lucide-react";
import {
  createAnimationRenderContext,
  renderAnimationFrame,
  type AnimationRenderContext,
} from "@/lib/animationEngine";
import { DEFAULT_CONTROLS } from "@/lib/constants";
import { loadSampleImageUrl } from "@/lib/imageLoader";
import { processPixelData, renderPixelResultToContext } from "@/lib/pixelEngine";

export function HeroSection() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animCtxRef = useRef<AnimationRenderContext | null>(null);
  const progressRef = useRef<number>(0);
  const percentTextRef = useRef<HTMLSpanElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const [demoReady, setDemoReady] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    setIsPlaying(!prefersReducedMotion);
  }, [prefersReducedMotion]);

  useEffect(() => {
    let active = true;
    const initDemo = async () => {
      try {
        const asset = await loadSampleImageUrl("/sample/hero-demo.png");
        if (!active) return;

        const w = asset.workingWidth;
        const h = asset.workingHeight;

        const origCanvas = document.createElement("canvas");
        origCanvas.width = w;
        origCanvas.height = h;
        const origCtx = origCanvas.getContext("2d");
        if (!origCtx) throw new Error("Canvas context unavailable.");
        const imgData = origCtx.createImageData(w, h);
        imgData.data.set(asset.rgba);
        origCtx.putImageData(imgData, 0, 0);

        const result = processPixelData(asset.rgba, w, h, {
          ...DEFAULT_CONTROLS,
          pixelSize: 14,
          colourIntensity: 108,
        });

        const pixelCanvas = document.createElement("canvas");
        pixelCanvas.width = w;
        pixelCanvas.height = h;
        const pixelCtx = pixelCanvas.getContext("2d");
        if (!pixelCtx) throw new Error("Pixel canvas context unavailable.");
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

        const initialP = prefersReducedMotion ? 1 : 0;
        progressRef.current = initialP;
        if (percentTextRef.current) {
          percentTextRef.current.textContent = `${Math.round(initialP * 100)}%`;
        }
        const displayCanvas = canvasRef.current;
        if (displayCanvas) {
          displayCanvas.width = w;
          displayCanvas.height = h;
          const dCtx = displayCanvas.getContext("2d");
          if (dCtx) {
            renderAnimationFrame(dCtx, animCtx, initialP);
          }
        }
        setDemoReady(true);
      } catch {
        if (active) {
          setDemoError("Sample preview unavailable.");
        }
      }
    };

    initDemo();
    return () => {
      active = false;
    };
  }, [prefersReducedMotion]);

  useEffect(() => {
    if (!demoReady || !isPlaying) return;
    const animCtx = animCtxRef.current;
    const canvas = canvasRef.current;
    if (!animCtx || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const cycleDurationMs = 5600;
    const startTs = performance.now() - progressRef.current * 4000;
    let lastLabelSync = 0;

    const frame = (now: number) => {
      const elapsed = (now - startTs) % cycleDurationMs;
      const p = Math.min(1, elapsed / 4000);
      progressRef.current = p;
      renderAnimationFrame(ctx, animCtx, p);
      if (percentTextRef.current && now - lastLabelSync > 80) {
        lastLabelSync = now;
        percentTextRef.current.textContent = `${Math.round(p * 100)}%`;
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [demoReady, isPlaying]);

  const scrollToStudio = () => {
    const studioEl = document.getElementById("studio");
    studioEl?.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
  };

  return (
    <section className="relative z-10 mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6 lg:px-8 lg:pt-14">
      <div className="grid items-center gap-12 lg:grid-cols-[1.15fr_0.85fr]">
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-6"
        >
          <p className="border-l-2 border-studio-pink pl-3 font-mono text-xs uppercase tracking-[0.18em] text-studio-muted">
            PixelHer · Describing her, one pixel at a time
          </p>

          <h1 className="font-display text-4xl font-bold leading-[1.03] tracking-[-0.035em] text-white sm:text-5xl lg:text-[3.5rem]">
            Some memories deserve a{" "}
            <span className="text-studio-pinkSoft">different resolution.</span>
          </h1>

          <p className="max-w-lg text-base leading-relaxed text-studio-muted sm:text-[1.05rem]">
            Turn your favourite photographs into pixelated memories, one pixel at
            a time. Processed and encoded strictly on your device—no uploads, no
            external APIs.
          </p>

          <div className="flex flex-wrap items-center gap-5 pt-2">
            <button
              type="button"
              onClick={scrollToStudio}
              className="group inline-flex min-h-[48px] items-center gap-2.5 rounded-md bg-studio-pink px-6 py-3 text-sm font-semibold tracking-tight text-obsidian transition hover:bg-studio-pinkSoft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-studio-pinkSoft"
            >
              <span>Create Your Pixel Art</span>
              <ArrowDown
                aria-hidden="true"
                className="h-4 w-4 transition-transform group-hover:translate-y-0.5"
              />
            </button>

            <span className="font-mono text-xs uppercase tracking-wider text-studio-muted">
              PNG · JPG · GIF · MP4
            </span>
          </div>
        </motion.div>

        {/* Isolated Hero Sample Loop — clearly separate from user's workspace */}
        <motion.aside
          aria-label="Demonstration loop showing sample pixelation"
          initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
          className="relative"
        >
          <div className="overflow-hidden rounded-xl border border-white/15 bg-charcoal-900 p-3.5 shadow-studio">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2.5">
                <span className="rounded border border-studio-blue/40 bg-studio-blue/10 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-studio-blue">
                  Demo Loop
                </span>
                <span className="font-mono text-xs text-studio-muted">
                  Sample artwork
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsPlaying((prev) => !prev)}
                disabled={!demoReady}
                aria-label={isPlaying ? "Pause sample demo" : "Play sample demo"}
                className="inline-flex min-h-[36px] min-w-[36px] items-center gap-1.5 rounded-md border border-white/15 bg-charcoal-850 px-3 py-1.5 font-mono text-xs text-white transition hover:border-studio-pink/60 hover:text-studio-pinkSoft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-pinkSoft disabled:opacity-50"
              >
                {isPlaying ? (
                  <>
                    <Pause aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Play</span>
                  </>
                )}
              </button>
            </div>

            <div className="relative aspect-[3/4] w-full overflow-hidden rounded-lg border border-white/10 bg-obsidian">
              <canvas
                ref={canvasRef}
                role="img"
                aria-label="Looping pixelation demonstration on bundled sample artwork"
                className="pixel-canvas h-full w-full object-contain"
              />
              {!demoReady && !demoError && (
                <div className="absolute inset-0 flex items-center justify-center font-mono text-xs text-studio-muted">
                  Loading sample loop…
                </div>
              )}
              {demoError && (
                <div className="absolute inset-0 flex items-center justify-center px-4 text-center font-mono text-xs text-studio-muted">
                  {demoError}
                </div>
              )}
            </div>

            <div className="mt-2.5 flex items-center justify-between px-0.5 font-mono text-[11px] text-studio-muted">
              <span>Sample preview · Upload your photo below</span>
              <span ref={percentTextRef}>0%</span>
            </div>
          </div>
        </motion.aside>
      </div>
    </section>
  );
}
