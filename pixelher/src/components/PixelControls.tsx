"use client";

import type { CSSProperties } from "react";
import { RotateCcw } from "lucide-react";
import { DEFAULT_CONTROLS } from "@/lib/constants";
import type { PixelControlsState, PixelMode } from "@/types/pixelher";

interface PixelControlsProps {
  controls: PixelControlsState;
  disabled: boolean;
  onChange: (next: PixelControlsState) => void;
  onReset: () => void;
}

interface SliderSpec {
  key: Exclude<keyof PixelControlsState, "mode">;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

const SLIDERS: readonly SliderSpec[] = [
  { key: "pixelSize", label: "Pixel size", min: 4, max: 40, step: 1, unit: "px" },
  { key: "pixelDensity", label: "Pixel density", min: 25, max: 100, step: 1, unit: "%" },
  { key: "brightness", label: "Brightness", min: -100, max: 100, step: 1 },
  { key: "contrast", label: "Contrast", min: -100, max: 100, step: 1 },
  { key: "saturation", label: "Saturation", min: -100, max: 100, step: 1 },
  {
    key: "colourIntensity",
    label: "Colour intensity",
    min: 0,
    max: 200,
    step: 1,
    unit: "%",
  },
];

function sliderStyle(value: number, min: number, max: number): CSSProperties {
  const pct = ((value - min) / Math.max(1, max - min)) * 100;
  return {
    "--slider-progress": `${pct.toFixed(2)}%`,
  } as CSSProperties;
}

export function PixelControls({
  controls,
  disabled,
  onChange,
  onReset,
}: PixelControlsProps) {
  const isDefault =
    controls.pixelSize === DEFAULT_CONTROLS.pixelSize &&
    controls.pixelDensity === DEFAULT_CONTROLS.pixelDensity &&
    controls.brightness === DEFAULT_CONTROLS.brightness &&
    controls.contrast === DEFAULT_CONTROLS.contrast &&
    controls.saturation === DEFAULT_CONTROLS.saturation &&
    controls.colourIntensity === DEFAULT_CONTROLS.colourIntensity &&
    controls.mode === DEFAULT_CONTROLS.mode;

  const setMode = (mode: PixelMode) => {
    onChange({ ...controls, mode });
  };

  return (
    <section
      aria-labelledby="controls-heading"
      className="rounded-xl border border-white/15 bg-charcoal-900 p-5 shadow-studio sm:p-6"
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-studio-muted">
            02 / Parameters
          </p>
          <h3
            id="controls-heading"
            className="mt-0.5 font-display text-xl font-semibold tracking-[-0.025em] text-white sm:text-2xl"
          >
            Pixelation Controls
          </h3>
          <p className="mt-0.5 text-xs text-studio-muted">
            Adjustments → block average → nearest-neighbour
          </p>
        </div>

        <button
          type="button"
          onClick={onReset}
          disabled={disabled || isDefault}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-white/15 bg-charcoal-850 px-3 py-2 font-mono text-xs font-medium text-white transition hover:border-studio-pink/50 hover:text-studio-pinkSoft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-pinkSoft disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          <span>Reset to defaults</span>
        </button>
      </div>

      {/* Mode toggle */}
      <div className="mb-5">
        <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-studio-muted">
          Colour Mode
        </span>
        <div
          role="radiogroup"
          aria-label="Colour mode"
          className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-obsidian/80 p-1"
        >
          <button
            type="button"
            role="radio"
            aria-checked={controls.mode === "colour"}
            disabled={disabled}
            onClick={() => setMode("colour")}
            className={`min-h-[42px] rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-pinkSoft disabled:opacity-50 ${
              controls.mode === "colour"
                ? "bg-studio-pink text-obsidian shadow-glow-pink"
                : "text-studio-muted hover:text-white"
            }`}
          >
            Colour
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={controls.mode === "bw"}
            disabled={disabled}
            onClick={() => setMode("bw")}
            className={`min-h-[42px] rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-blue disabled:opacity-50 ${
              controls.mode === "bw"
                ? "bg-white text-obsidian"
                : "text-studio-muted hover:text-white"
            }`}
          >
            Black &amp; White
          </button>
        </div>
      </div>

      <div className="space-y-3.5">
        {SLIDERS.map((spec) => {
          const val = controls[spec.key];
          const inputId = `control-${spec.key}`;
          const formatted = `${val > 0 && spec.min < 0 ? "+" : ""}${val}${spec.unit ?? ""}`;

          return (
            <div key={spec.key}>
              <div className="mb-0.5 flex items-center justify-between text-sm">
                <label htmlFor={inputId} className="font-medium text-studio-ink">
                  {spec.label}
                </label>
                <span className="font-mono text-xs tabular-nums text-studio-pinkSoft">
                  {formatted}
                </span>
              </div>
              <input
                id={inputId}
                type="range"
                min={spec.min}
                max={spec.max}
                step={spec.step}
                value={val}
                disabled={disabled}
                style={sliderStyle(val, spec.min, spec.max)}
                onChange={(e) =>
                  onChange({
                    ...controls,
                    [spec.key]: Number(e.target.value),
                  })
                }
                className="studio-range disabled:cursor-not-allowed disabled:opacity-45"
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
