export type PixelMode = "colour" | "bw";

export interface PixelControlsState {
  pixelSize: number;
  pixelDensity: number;
  brightness: number;
  contrast: number;
  saturation: number;
  colourIntensity: number;
  mode: PixelMode;
}

export interface LoadedImageAsset {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  originalWidth: number;
  originalHeight: number;
  workingWidth: number;
  workingHeight: number;
  wasDownscaled: boolean;
  /** Working-resolution RGBA pixel buffer of the oriented original image */
  rgba: Uint8ClampedArray;
}

export interface PixelatedResult {
  width: number;
  height: number;
  cols: number;
  rows: number;
  pixelSize: number;
  pixelDensity: number;
  /** cols * rows * 4 RGBA block colours after adjustments & average block sampling */
  blockRgba: Uint8ClampedArray;
}

export type AnimationSpeed = 0.25 | 0.5 | 1 | 1.5 | 2;

export type ExportFormat = "png" | "jpg" | "gif" | "mp4";

export interface ExportProgressState {
  active: boolean;
  format: ExportFormat | null;
  progress: number; // 0..100
  stage: string;
  error: string | null;
}

export interface VideoCapability {
  mp4Supported: boolean;
  reason: string | null;
}
