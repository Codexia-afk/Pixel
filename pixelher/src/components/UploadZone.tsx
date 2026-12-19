"use client";

import { useId, useRef, useState } from "react";
import { AlertCircle, ImagePlus, RefreshCw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { MAX_FILE_SIZE_LABEL } from "@/lib/constants";
import type { LoadedImageAsset } from "@/types/pixelher";

interface UploadZoneProps {
  asset: LoadedImageAsset | null;
  isLoading: boolean;
  error: string | null;
  onFileSelected: (file: File) => void;
  onRemove: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UploadZone({
  asset,
  isLoading,
  error,
  onFileSelected,
  onRemove,
}: UploadZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dropHelpId = useId();

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const openPicker = () => {
    if (inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.click();
    }
  };

  return (
    <div className="rounded-xl border border-white/15 bg-charcoal-900 p-5 shadow-studio sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-studio-muted">
            01 / Input
          </p>
          <h3 className="mt-0.5 font-display text-xl font-semibold tracking-[-0.025em] text-white sm:text-2xl">
            Upload Photograph
          </h3>
          <p className="mt-1 text-sm text-studio-muted">
            JPG, JPEG, PNG, or WEBP up to {MAX_FILE_SIZE_LABEL}.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 rounded-md border border-emerald-400/25 bg-emerald-400/10 px-3 py-1.5 font-mono text-[11px] text-emerald-200">
          <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-emerald-300" />
          <span>Images never leave your device</span>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        onChange={(e) => handleFiles(e.target.files)}
        className="visually-hidden"
        aria-label="Choose a photograph file"
      />

      {!asset ? (
        <div
          role="region"
          aria-describedby={dropHelpId}
          onDragEnter={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
            isDragging
              ? "border-studio-pink bg-studio-pink/10 shadow-glow-pink"
              : "border-white/15 bg-obsidian/70 hover:border-white/30"
          }`}
        >
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-charcoal-850 text-studio-pinkSoft">
            {isLoading ? (
              <RefreshCw aria-hidden="true" className="h-5 w-5 animate-spin" />
            ) : (
              <ImagePlus aria-hidden="true" className="h-5 w-5" />
            )}
          </div>

          <p className="text-base font-medium text-white">
            {isLoading
              ? "Decoding photograph locally…"
              : "Drag and drop your photograph here"}
          </p>
          <p id={dropHelpId} className="mt-1.5 text-sm text-studio-muted">
            Supports EXIF orientation & safe high-resolution downscaling.
          </p>

          <button
            type="button"
            onClick={openPicker}
            disabled={isLoading}
            className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-md border border-studio-pink/60 bg-studio-pink/15 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-studio-pink/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-studio-pinkSoft disabled:opacity-50"
          >
            <Upload aria-hidden="true" className="h-4 w-4 text-studio-pinkSoft" />
            <span>Browse files</span>
          </button>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`flex flex-col gap-4 rounded-xl border p-4 transition sm:flex-row sm:items-center sm:justify-between ${
            isDragging
              ? "border-studio-pink bg-studio-pink/10"
              : "border-white/10 bg-obsidian/70"
          }`}
        >
          <div className="flex min-w-0 items-center gap-4">
            <ThumbnailPreview asset={asset} />

            <div className="min-w-0">
              <p className="truncate font-medium text-white">{asset.fileName}</p>
              <p className="mt-0.5 font-mono text-xs text-studio-muted">
                {formatFileSize(asset.fileSize)} · Original{" "}
                {asset.originalWidth}×{asset.originalHeight}
                {asset.wasDownscaled
                  ? ` → Working ${asset.workingWidth}×${asset.workingHeight}`
                  : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={openPicker}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/15 bg-charcoal-850 px-4 py-2 text-sm font-medium text-white transition hover:border-studio-blue/50 hover:text-studio-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-blue disabled:opacity-50"
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              <span>Replace</span>
            </button>

            <button
              type="button"
              onClick={onRemove}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-red-400/25 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-200 transition hover:bg-red-500/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-300 disabled:opacity-50"
            >
              <Trash2 aria-hidden="true" className="h-4 w-4" />
              <span>Remove</span>
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-400/35 bg-red-950/50 px-4 py-3 text-sm text-red-200"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}

function ThumbnailPreview({ asset }: { asset: LoadedImageAsset }) {
  const canvasRef = (canvas: HTMLCanvasElement | null) => {
    if (!canvas) return;
    canvas.width = asset.workingWidth;
    canvas.height = asset.workingHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const imgData = ctx.createImageData(asset.workingWidth, asset.workingHeight);
    imgData.data.set(asset.rgba);
    ctx.putImageData(imgData, 0, 0);
  };

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`Uploaded thumbnail of ${asset.fileName}`}
      className="h-16 w-16 shrink-0 rounded-lg border border-white/10 bg-charcoal-950 object-cover"
    />
  );
}
