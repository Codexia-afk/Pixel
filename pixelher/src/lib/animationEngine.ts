import type { Canvas2DLike, CanvasElementLike } from "@/lib/pixelEngine";

export interface AnimationBlockPlan {
  cols: number;
  rows: number;
  /** Normalized threshold [0, 0.86] when each block begins transitioning */
  thresholds: Float32Array;
  /** Deterministic jitter per block for active-front glowing particles */
  seeds: Float32Array;
}

export interface AnimationRenderContext {
  width: number;
  height: number;
  originalCanvas: CanvasElementLike;
  pixelatedCanvas: CanvasElementLike;
  maskCanvas: CanvasElementLike;
  compositeCanvas: CanvasElementLike;
  maskImageData: ImageData;
  plan: AnimationBlockPlan;
  blockRgba: Uint8ClampedArray;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeOutCubic(x: number): number {
  const inv = 1 - x;
  return 1 - inv * inv * inv;
}

/** Deterministic integer hash -> [0, 1) */
function hash2D(col: number, row: number, salt: number): number {
  let h = (col * 374761393 + row * 668265263 + salt * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function createCanvas(width: number, height: number): CanvasElementLike {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

/**
 * Build deterministic wave + jitter thresholds for every block in the grid.
 * Ensures animation state at any progress p in [0, 1] is strictly deterministic.
 */
export function buildAnimationBlockPlan(
  cols: number,
  rows: number,
  seedSalt = 42
): AnimationBlockPlan {
  const total = cols * rows;
  const thresholds = new Float32Array(total);
  const seeds = new Float32Array(total);
  const span = 0.84;

  for (let r = 0; r < rows; r++) {
    const ny = rows > 1 ? r / (rows - 1) : 0.5;
    for (let c = 0; c < cols; c++) {
      const nx = cols > 1 ? c / (cols - 1) : 0.5;
      const idx = r * cols + c;
      const jitter = hash2D(c, r, seedSalt);
      const wave = 0.58 * (0.62 * nx + 0.38 * ny) + 0.42 * jitter;
      thresholds[idx] = Math.max(0, Math.min(span, wave * span));
      seeds[idx] = hash2D(c, r, seedSalt + 97);
    }
  }

  return { cols, rows, thresholds, seeds };
}

export function createAnimationRenderContext(
  width: number,
  height: number,
  originalCanvas: CanvasElementLike,
  pixelatedCanvas: CanvasElementLike,
  cols: number,
  rows: number,
  blockRgba: Uint8ClampedArray
): AnimationRenderContext {
  const maskCanvas = createCanvas(cols, rows);
  const maskCtx = maskCanvas.getContext("2d") as Canvas2DLike | null;
  if (!maskCtx) {
    throw new Error("Could not initialize 2D context for animation mask canvas.");
  }
  const maskImageData = maskCtx.createImageData(cols, rows);
  const compositeCanvas = createCanvas(width, height);

  return {
    width,
    height,
    originalCanvas,
    pixelatedCanvas,
    maskCanvas,
    compositeCanvas,
    maskImageData,
    plan: buildAnimationBlockPlan(cols, rows),
    blockRgba,
  };
}

/**
 * Deterministic, frame-addressable 5-stage pixelation renderer:
 * 1. [0.00 - 0.12) Original photograph
 * 2. [0.12 - 0.24) Grid overlay divides the image into blocks
 * 3. [0.24 - 0.90) Progressive block reveal + blend from original to pixel art
 * 4.               Subtle glowing particles along the active reveal front
 * 5. [0.90 - 1.00] Clean completed pixel art
 */
export function renderAnimationFrame(
  ctx: Canvas2DLike,
  anim: AnimationRenderContext,
  progress01: number
): void {
  const p = clamp01(progress01);
  const { width, height, originalCanvas, pixelatedCanvas, maskCanvas, compositeCanvas, maskImageData, plan, blockRgba } = anim;
  const { cols, rows, thresholds, seeds } = plan;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // Stage 5 fast path: final completed pixel art
  if (p >= 0.93) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(pixelatedCanvas, 0, 0, width, height);
    ctx.restore();
    return;
  }

  // Stage 1: Base original photograph
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(originalCanvas, 0, 0, width, height);

  // Stages 3 & 4: Progressive reveal & blend [0.24 -> 0.90]
  const revealStart = 0.24;
  const revealEnd = 0.90;
  const blockSpan = 0.16;

  if (p >= revealStart) {
    const r = clamp01((p - revealStart) / (revealEnd - revealStart));
    const maskData = maskImageData.data;

    for (let i = 0; i < thresholds.length; i++) {
      const t = thresholds[i] ?? 0;
      const local = clamp01((r - t) / blockSpan);
      const alpha = Math.round(easeOutCubic(local) * 255);
      const px = i * 4;
      maskData[px] = 255;
      maskData[px + 1] = 255;
      maskData[px + 2] = 255;
      maskData[px + 3] = alpha;
    }

    const maskCtx = maskCanvas.getContext("2d") as Canvas2DLike | null;
    const compCtx = compositeCanvas.getContext("2d") as Canvas2DLike | null;
    if (maskCtx && compCtx) {
      maskCtx.putImageData(maskImageData, 0, 0);

      compCtx.save();
      compCtx.clearRect(0, 0, width, height);
      compCtx.globalCompositeOperation = "source-over";
      compCtx.imageSmoothingEnabled = false;
      compCtx.drawImage(maskCanvas, 0, 0, width, height);

      compCtx.globalCompositeOperation = "source-in";
      compCtx.imageSmoothingEnabled = false;
      compCtx.drawImage(pixelatedCanvas, 0, 0, width, height);
      compCtx.restore();

      ctx.drawImage(compositeCanvas, 0, 0, width, height);
    }
  }

  // Stage 2 -> 4: Grid overlay (appears [0.12 - 0.24], fades out [0.85 - 0.93])
  if (p >= 0.10) {
    let gridAlpha = 0;
    if (p < 0.24) {
      gridAlpha = clamp01((p - 0.10) / 0.14) * 0.28;
    } else if (p < 0.85) {
      gridAlpha = 0.28 - clamp01((p - 0.24) / 0.61) * 0.14;
    } else {
      gridAlpha = (1 - clamp01((p - 0.85) / 0.08)) * 0.14;
    }

    if (gridAlpha > 0.005) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 255, 255, ${gridAlpha.toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();

      // Cap rendered lines if blocks are tiny so grid remains crisp and fast
      const colStep = Math.max(1, Math.ceil(cols / 160));
      const rowStep = Math.max(1, Math.ceil(rows / 160));

      for (let c = 1; c < cols; c += colStep) {
        const x = Math.floor((c * width) / cols) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let r = 1; r < rows; r += rowStep) {
        const y = Math.floor((r * height) / rows) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // Stage 4: Glowing deterministic particles on the active reveal front
  if (p >= revealStart && p < 0.93) {
    const r = clamp01((p - revealStart) / (revealEnd - revealStart));
    const cellW = width / cols;
    const cellH = height / rows;
    const maxParticles = 420;
    let drawn = 0;
    const stride = Math.max(1, Math.floor((cols * rows) / 2400));

    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    for (let i = 0; i < thresholds.length && drawn < maxParticles; i += stride) {
      const t = thresholds[i] ?? 0;
      const local = (r - t) / blockSpan;
      if (local <= 0.04 || local >= 0.94) continue;

      const row = Math.floor(i / cols);
      const col = i - row * cols;
      const seed = seeds[i] ?? 0.5;

      const baseX = (col + 0.5) * cellW;
      const baseY = (row + 0.5) * cellH;
      const driftAngle = seed * Math.PI * 2;
      const driftDist = (1 - local) * Math.min(18, Math.max(4, cellW * 0.9));
      const px = baseX + Math.cos(driftAngle) * driftDist;
      const py = baseY + Math.sin(driftAngle) * driftDist;

      const pulse = Math.sin(Math.PI * local);
      const radius = Math.max(1.4, Math.min(4.2, Math.min(cellW, cellH) * 0.24)) * (0.6 + 0.6 * pulse);

      const bIdx = i * 4;
      const cr = blockRgba[bIdx] ?? 255;
      const cg = blockRgba[bIdx + 1] ?? 110;
      const cb = blockRgba[bIdx + 2] ?? 170;

      // Blend block colour with subtle studio pink/blue highlight
      const tintPink = seed > 0.5;
      const ar = Math.round(cr * 0.65 + (tintPink ? 255 : 125) * 0.35);
      const ag = Math.round(cg * 0.65 + (tintPink ? 77 : 211) * 0.35);
      const ab = Math.round(cb * 0.65 + (tintPink ? 141 : 252) * 0.35);

      ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${(pulse * 0.28).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, radius * 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(255, 255, 255, ${(pulse * 0.55).toFixed(3)})`;
      ctx.fillRect(px - radius * 0.45, py - radius * 0.45, radius * 0.9, radius * 0.9);
      drawn++;
    }

    ctx.restore();
  }

  ctx.restore();
}
