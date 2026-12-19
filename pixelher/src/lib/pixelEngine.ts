import { STUDIO_BG_HEX, STUDIO_BG_RGB } from "@/lib/constants";
import type { PixelControlsState, PixelatedResult } from "@/types/pixelher";

export type Canvas2DLike =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

export type CanvasElementLike = HTMLCanvasElement | OffscreenCanvas;

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

export function computeBlockDimensions(
  width: number,
  height: number,
  pixelSize: number
): { cols: number; rows: number } {
  const safeBlock = Math.max(2, Math.min(64, Math.round(pixelSize)));
  return {
    cols: Math.max(4, Math.round(width / safeBlock)),
    rows: Math.max(4, Math.round(height / safeBlock)),
  };
}

/**
 * Step 1 of pixel pipeline:
 * Apply brightness, contrast, saturation, colour intensity, and B&W/Colour mode
 * directly to an RGBA buffer.
 */
export function applyImageAdjustments(
  srcRgba: Uint8ClampedArray,
  controls: PixelControlsState
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(srcRgba.length);
  const brightnessOffset = controls.brightness * 1.4;
  const cVal = Math.max(-254, Math.min(254, controls.contrast * 2.55));
  const contrastFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));
  const satFactor = Math.max(0, 1 + controls.saturation / 100);
  const intensityScale = Math.max(0, controls.colourIntensity / 100);
  const isBW = controls.mode === "bw";

  for (let i = 0; i < srcRgba.length; i += 4) {
    let r = (srcRgba[i] ?? 0) + brightnessOffset;
    let g = (srcRgba[i + 1] ?? 0) + brightnessOffset;
    let b = (srcRgba[i + 2] ?? 0) + brightnessOffset;
    const a = srcRgba[i + 3] ?? 255;

    // Contrast around mid-grey 128
    r = contrastFactor * (r - 128) + 128;
    g = contrastFactor * (g - 128) + 128;
    b = contrastFactor * (b - 128) + 128;

    // Perceptual luminance (Rec. 709)
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    if (isBW) {
      const mono = clampByte(lum * intensityScale);
      out[i] = mono;
      out[i + 1] = mono;
      out[i + 2] = mono;
      out[i + 3] = a;
      continue;
    }

    // Saturation interpolation around perceptual luminance
    r = lum + (r - lum) * satFactor;
    g = lum + (g - lum) * satFactor;
    b = lum + (b - lum) * satFactor;

    // Colour intensity: scales energy + extra chroma punch above 100%
    if (intensityScale !== 1) {
      const postLum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const chromaBoost =
        intensityScale > 1 ? 1 + (intensityScale - 1) * 0.45 : intensityScale;
      const gain = 0.35 + 0.65 * intensityScale;
      r = postLum * gain + (r - postLum) * chromaBoost;
      g = postLum * gain + (g - postLum) * chromaBoost;
      b = postLum * gain + (b - postLum) * chromaBoost;
    }

    out[i] = clampByte(r);
    out[i + 1] = clampByte(g);
    out[i + 2] = clampByte(b);
    out[i + 3] = a;
  }

  return out;
}

/**
 * Step 2 of pixel pipeline:
 * Block-sample the adjusted RGBA buffer by averaging every pixel inside each block cell.
 */
export function sampleBlockAverages(
  adjustedRgba: Uint8ClampedArray,
  width: number,
  height: number,
  cols: number,
  rows: number
): Uint8ClampedArray {
  const blocks = new Uint8ClampedArray(cols * rows * 4);

  for (let row = 0; row < rows; row++) {
    const y0 = Math.floor((row * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((row + 1) * height) / rows));

    for (let col = 0; col < cols; col++) {
      const x0 = Math.floor((col * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((col + 1) * width) / cols));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let count = 0;

      for (let y = y0; y < y1; y++) {
        const rowOffset = y * width * 4;
        for (let x = x0; x < x1; x++) {
          const idx = rowOffset + x * 4;
          sumR += adjustedRgba[idx] ?? 0;
          sumG += adjustedRgba[idx + 1] ?? 0;
          sumB += adjustedRgba[idx + 2] ?? 0;
          sumA += adjustedRgba[idx + 3] ?? 255;
          count++;
        }
      }

      const outIdx = (row * cols + col) * 4;
      const inv = 1 / Math.max(1, count);
      blocks[outIdx] = Math.round(sumR * inv);
      blocks[outIdx + 1] = Math.round(sumG * inv);
      blocks[outIdx + 2] = Math.round(sumB * inv);
      blocks[outIdx + 3] = Math.round(sumA * inv);
    }
  }

  return blocks;
}

/**
 * Run adjustments + block sampling in one pure function (used inside Web Worker & sync helpers).
 */
export function processPixelData(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  controls: PixelControlsState
): PixelatedResult {
  const { cols, rows } = computeBlockDimensions(width, height, controls.pixelSize);
  const adjusted = applyImageAdjustments(srcRgba, controls);
  const blockRgba = sampleBlockAverages(adjusted, width, height, cols, rows);

  return {
    width,
    height,
    cols,
    rows,
    pixelSize: controls.pixelSize,
    pixelDensity: controls.pixelDensity,
    blockRgba,
  };
}

function createScratchCanvas(width: number, height: number): CanvasElementLike {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

/**
 * Step 3 of pixel pipeline:
 * Render the sampled blocks using nearest-neighbour scaling (`imageSmoothingEnabled = false`).
 * When pixelDensity < 100, builds a crisp sub-grid matrix tile so density visibly tightens/opens
 * the pixel mosaic while preserving hard nearest-neighbour edges.
 */
export function renderPixelResultToContext(
  ctx: Canvas2DLike,
  result: PixelatedResult,
  targetWidth: number = result.width,
  targetHeight: number = result.height
): void {
  const { cols, rows, blockRgba, pixelDensity } = result;
  const densityRatio = Math.max(0.25, Math.min(1, pixelDensity / 100));

  ctx.save();
  ctx.fillStyle = STUDIO_BG_HEX;
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.imageSmoothingEnabled = false;

  if (densityRatio >= 0.99) {
    const tiny = createScratchCanvas(cols, rows);
    const tinyCtx = tiny.getContext("2d") as Canvas2DLike | null;
    if (tinyCtx) {
      const imgData = tinyCtx.createImageData(cols, rows);
      imgData.data.set(blockRgba);
      tinyCtx.putImageData(imgData, 0, 0);
      ctx.drawImage(tiny, 0, 0, targetWidth, targetHeight);
    }
    ctx.restore();
    return;
  }

  // Crisp matrix packing at sub-block resolution (4x4 per block) with nearest-neighbour upscale
  const sub = 4;
  const subW = cols * sub;
  const subH = rows * sub;
  const activeSpan = Math.max(1, Math.min(sub, Math.round(sub * densityRatio)));
  const padStart = Math.floor((sub - activeSpan) / 2);
  const padEnd = padStart + activeSpan;

  const matrixCanvas = createScratchCanvas(subW, subH);
  const matrixCtx = matrixCanvas.getContext("2d") as Canvas2DLike | null;
  if (matrixCtx) {
    const matrixData = matrixCtx.createImageData(subW, subH);
    const dst = matrixData.data;
    const [bgR, bgG, bgB] = STUDIO_BG_RGB;

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const bIdx = (row * cols + col) * 4;
        const r = blockRgba[bIdx] ?? 0;
        const g = blockRgba[bIdx + 1] ?? 0;
        const b = blockRgba[bIdx + 2] ?? 0;
        const a = blockRgba[bIdx + 3] ?? 255;

        for (let sy = 0; sy < sub; sy++) {
          const py = row * sub + sy;
          const insideY = sy >= padStart && sy < padEnd;
          for (let sx = 0; sx < sub; sx++) {
            const px = col * sub + sx;
            const dIdx = (py * subW + px) * 4;
            if (insideY && sx >= padStart && sx < padEnd) {
              dst[dIdx] = r;
              dst[dIdx + 1] = g;
              dst[dIdx + 2] = b;
              dst[dIdx + 3] = a;
            } else {
              dst[dIdx] = bgR;
              dst[dIdx + 1] = bgG;
              dst[dIdx + 2] = bgB;
              dst[dIdx + 3] = 255;
            }
          }
        }
      }
    }

    matrixCtx.putImageData(matrixData, 0, 0);
    ctx.drawImage(matrixCanvas, 0, 0, targetWidth, targetHeight);
  }

  ctx.restore();
}
