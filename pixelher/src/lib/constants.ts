import type { AnimationSpeed, PixelControlsState } from "@/types/pixelher";

export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_FILE_SIZE_LABEL = "15 MB";

export const ACCEPTED_MIME_TYPES = new Set<string>([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const ACCEPTED_EXTENSIONS = new Set<string>([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
]);

export const MAX_WORKING_DIMENSION = 1152;
export const MAX_WORKING_PIXELS = 1152 * 1152;

export const MAX_EXPORT_VIDEO_DIMENSION = 720;
export const EXPORT_FPS = 24;
export const BASE_ANIMATION_DURATION_SEC = 4.0;

export const STUDIO_BG_HEX = "#050507";
export const STUDIO_BG_RGB: readonly [number, number, number] = [5, 5, 7];

export const ANIMATION_SPEEDS: readonly AnimationSpeed[] = [
  0.25, 0.5, 1, 1.5, 2,
];

export const DEFAULT_CONTROLS: PixelControlsState = {
  pixelSize: 12,
  pixelDensity: 100,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  colourIntensity: 100,
  mode: "colour",
};
