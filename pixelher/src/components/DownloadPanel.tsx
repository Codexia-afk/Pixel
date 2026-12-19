"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  Image as ImageIcon,
  X,
} from "lucide-react";
import { computeBoundedVideoDimensions } from "@/lib/exporter";
import type {
  ExportProgressState,
  LoadedImageAsset,
  PixelatedResult,
  VideoCapability,
} from "@/types/pixelher";

interface DownloadPanelProps {
  asset: LoadedImageAsset | null;
  result: PixelatedResult | null;
  capability: VideoCapability;
  exportState: ExportProgressState;
  statusMessage: string | null;
  onExportImage: (format: "png" | "jpg") => void;
  onExportVideo: (format: "gif" | "mp4") => void;
  onCancelExport: () => void;
}

export function DownloadPanel({
  asset,
  result,
  capability,
  exportState,
  statusMessage,
  onExportImage,
  onExportVideo,
  onCancelExport,
}: DownloadPanelProps) {
  const boundedDims = result
    ? computeBoundedVideoDimensions(result.width, result.height)
    : null;

  const isDisabled = !asset || !result || exportState.active;

  return (
    <section
      aria-labelledby="downloads-heading"
      className="rounded-xl border border-white/15 bg-charcoal-900 p-5 shadow-studio sm:p-6"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-studio-muted">
            05 / Export
          </p>
          <h3
            id="downloads-heading"
            className="mt-0.5 font-display text-xl font-semibold tracking-[-0.025em] text-white sm:text-2xl"
          >
            Download Picture &amp; Animated Video
          </h3>
          <p className="mt-0.5 text-sm text-studio-muted">
            {boundedDims
              ? `Picture at ${result?.width}×${result?.height}px · Animated video bounded to ${boundedDims.exportWidth}×${boundedDims.exportHeight}px @ 24 fps.`
              : "Download your generated pixel artwork (PNG / JPG) or animated reveal (MP4 / GIF)."}
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ExportButton
          label="Download Picture (PNG)"
          sublabel="Lossless pixel artwork"
          icon={<ImageIcon aria-hidden="true" className="h-4 w-4 text-studio-pinkSoft" />}
          disabled={isDisabled}
          onClick={() => onExportImage("png")}
        />
        <ExportButton
          label="Download Picture (JPG)"
          sublabel="Compact photo format"
          icon={<ImageIcon aria-hidden="true" className="h-4 w-4 text-studio-blue" />}
          disabled={isDisabled}
          onClick={() => onExportImage("jpg")}
        />
        <ExportButton
          label="Download Animated GIF"
          sublabel="Universal animated loop"
          icon={<Film aria-hidden="true" className="h-4 w-4 text-studio-pinkSoft" />}
          disabled={isDisabled}
          onClick={() => onExportVideo("gif")}
        />
        <ExportButton
          label="Download Animated MP4"
          sublabel={capability.mp4Supported ? "WebCodecs H.264 video" : "Unavailable here"}
          icon={<Download aria-hidden="true" className="h-4 w-4 text-studio-blue" />}
          disabled={isDisabled || !capability.mp4Supported}
          onClick={() => onExportVideo("mp4")}
        />
      </div>

      {/* WebCodecs MP4 graceful degradation & GIF fallback notice */}
      {!capability.mp4Supported && capability.reason && (
        <div className="mt-4 flex flex-col gap-3 rounded-lg border border-amber-300/25 bg-amber-950/35 px-4 py-3 text-sm text-amber-100 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
            />
            <div>
              <p className="font-medium text-amber-100">MP4 export unavailable in this browser</p>
              <p className="mt-0.5 text-xs text-amber-200/85">{capability.reason}</p>
            </div>
          </div>

          <button
            type="button"
            disabled={isDisabled}
            onClick={() => onExportVideo("gif")}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-md border border-amber-300/40 bg-amber-300/15 px-3.5 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-300/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 disabled:opacity-45"
          >
            <Film aria-hidden="true" className="h-3.5 w-3.5" />
            <span>Download GIF instead</span>
          </button>
        </div>
      )}

      {/* Progress indicator & cancellation */}
      {exportState.active && (
        <div className="mt-4 rounded-lg border border-white/15 bg-obsidian/80 p-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <label
                htmlFor="export-progress-bar"
                className="block truncate text-sm font-medium text-white"
              >
                {exportState.stage || `Exporting ${exportState.format?.toUpperCase()}…`}
              </label>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs tabular-nums text-studio-pinkSoft">
                {exportState.progress}%
              </span>
              {(exportState.format === "gif" || exportState.format === "mp4") && (
                <button
                  type="button"
                  onClick={onCancelExport}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-white/15 bg-charcoal-850 px-3 py-1 text-xs font-medium text-white transition hover:border-red-400/50 hover:text-red-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-300"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Cancel</span>
                </button>
              )}
            </div>
          </div>

          <progress
            id="export-progress-bar"
            max={100}
            value={exportState.progress}
            className="studio-progress"
          />
        </div>
      )}

      {/* Polite status announcement on completion */}
      {statusMessage && !exportState.active && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-400/25 bg-emerald-950/35 px-4 py-2.5 text-sm text-emerald-100"
        >
          <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-300" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Failure / cancellation alert */}
      {exportState.error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-400/35 bg-red-950/50 px-4 py-3 text-sm text-red-200"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
          <span>{exportState.error}</span>
        </div>
      )}
    </section>
  );
}

function ExportButton({
  label,
  sublabel,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  sublabel: string;
  icon: React.ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-[60px] items-center gap-3 rounded-lg border border-white/15 bg-obsidian/80 px-4 py-3 text-left transition hover:border-studio-pink/55 hover:bg-charcoal-850 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-pinkSoft disabled:cursor-not-allowed disabled:opacity-45"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-white/10 bg-charcoal-900">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-white">
          {label}
        </span>
        <span className="block truncate font-mono text-[11px] text-studio-muted">
          {sublabel}
        </span>
      </span>
    </button>
  );
}
