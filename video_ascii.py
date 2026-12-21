"""Convert a video into the colored ASCII-character style of photo_ascii.py.

Usage:
    python3 video_ascii.py clip.mp4
    python3 video_ascii.py clip.mp4 --width 1280 --char-size 8 --smooth 0.5 --start 2 --end 10
"""
from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from collections import deque
from dataclasses import dataclass
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any, Iterator

import numpy as np
from PIL import Image
from tqdm import tqdm

try:
    import cv2  # type: ignore
except ImportError:
    cv2 = None


_LUM_WEIGHTS = np.array([0.30, 0.59, 0.11], dtype=np.float32)


@dataclass(frozen=True)
class VideoMetadata:
    width: int
    height: int
    fps: float
    duration: float | None
    has_audio: bool
    rotation: int


@dataclass(frozen=True)
class AsciiGridConfig:
    cols: int
    rows: int
    cell_w: int
    cell_h: int
    grid_w: int
    grid_h: int
    canvas_w: int
    canvas_h: int
    x0: int
    y0: int
    atlas_norm: np.ndarray  # (n_glyphs, cell_h, cell_w) float32 in [0, 1]
    background: tuple[int, int, int]
    brightness: float
    n_glyphs: int


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="Video -> temporally stable colored ASCII-character MP4/GIF"
    )
    p.add_argument("video", type=Path, help="Input video path (mp4, mov, mkv, webm, ...)")
    p.add_argument("-o", "--output", type=Path, help="Output path (default: <stem>_ascii.mp4)")
    p.add_argument("--width", type=int, default=1080, help="Target width in pixels (default: 1080)")
    p.add_argument("--char-size", type=int, default=10, help="Font size in pixels (default: 10)")
    p.add_argument(
        "--edge-boost",
        type=float,
        default=1.5,
        help="Gradient edge boost for character density (default: 1.5)",
    )
    p.add_argument("--fps", type=float, default=None, help="Output FPS (default: source FPS)")
    p.add_argument("--start", type=float, default=None, help="Trim start time in seconds")
    p.add_argument("--end", type=float, default=None, help="Trim end time in seconds")
    p.add_argument("--max-frames", type=int, default=None, help="Limit frames processed (for testing)")
    p.add_argument(
        "--smooth",
        type=float,
        default=0.35,
        help="Temporal EMA smoothing in [0, 1) (default: 0.35)",
    )
    p.add_argument(
        "--keep-audio",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="Preserve trimmed source audio track (default: on; use --no-keep-audio to mute)",
    )
    p.add_argument("--preview", action="store_true", help="Show live preview window while rendering")
    p.add_argument("--crf", type=int, default=18, help="H.264 CRF quality (lower=better, default: 18)")
    p.add_argument(
        "--scene-cut",
        action="store_true",
        help="Detect abrupt scene cuts and reset temporal smoothing",
    )
    p.add_argument(
        "--workers",
        type=int,
        default=1,
        help="Worker processes for parallel frame preprocessing (default: 1)",
    )
    p.add_argument(
        "--mode",
        choices=("color", "mono", "green"),
        default="color",
        help="Color style: color (default), mono (white-on-black), or green (Matrix)",
    )
    p.add_argument("--invert", action="store_true", help="Invert luminance before glyph selection")
    p.add_argument(
        "--particle-intro",
        action="store_true",
        help="Add a short ParticleAnimator gather intro using the first frame",
    )
    p.add_argument(
        "--gif",
        action="store_true",
        help="Export as animated GIF instead of MP4 (or alongside --output .gif)",
    )
    return p.parse_args(argv)


def find_ffmpeg_tools() -> tuple[str, str]:
    """Locate ffmpeg and ffprobe binaries, raising a clear install hint if missing."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        try:
            import imageio_ffmpeg  # type: ignore

            ffmpeg_bin = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            ffmpeg_bin = None

    ffprobe_bin = shutil.which("ffprobe")
    if not ffmpeg_bin:
        raise RuntimeError(
            "ffmpeg not found on PATH. Install it on macOS with:\n  brew install ffmpeg"
        )
    if not ffprobe_bin:
        # Check sibling of ffmpeg_bin
        candidate = str(Path(ffmpeg_bin).with_name("ffprobe"))
        if Path(candidate).exists():
            ffprobe_bin = candidate
        else:
            raise RuntimeError(
                "ffprobe not found on PATH. Install FFmpeg tools with:\n  brew install ffmpeg"
            )
    return ffmpeg_bin, ffprobe_bin


def load_photo_ascii_module(headless: bool):
    """Import photo_ascii from this folder while respecting live preview SDL settings."""
    prev_driver = os.environ.get("SDL_VIDEODRIVER")
    if headless:
        os.environ.setdefault("SDL_VIDEODRIVER", "dummy")

    script_dir = str(Path(__file__).resolve().parent)
    if script_dir not in sys.path:
        sys.path.insert(0, script_dir)

    import photo_ascii  # noqa: E402

    if not headless:
        if prev_driver is None:
            os.environ.pop("SDL_VIDEODRIVER", None)
        else:
            os.environ["SDL_VIDEODRIVER"] = prev_driver
    return photo_ascii


def _parse_fps(rate_str: str | None) -> float | None:
    if not rate_str or rate_str in ("0/0", "N/A"):
        return None
    if "/" in rate_str:
        num_s, den_s = rate_str.split("/", 1)
        try:
            num, den = float(num_s), float(den_s)
            if den > 0 and num > 0:
                return num / den
        except ValueError:
            return None
    try:
        val = float(rate_str)
        return val if val > 0 else None
    except ValueError:
        return None


def probe_video(ffprobe_bin: str, video_path: Path) -> VideoMetadata:
    """Inspect video resolution, rotation metadata, FPS, duration, and audio presence."""
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        str(video_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(
            f"Could not read video metadata for {video_path.name}:\n{proc.stderr.strip()}"
        )

    info: dict[str, Any] = json.loads(proc.stdout or "{}")
    streams: list[dict[str, Any]] = info.get("streams", [])
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    if v_stream is None:
        raise RuntimeError(f"No video stream found in {video_path}")

    has_audio = any(s.get("codec_type") == "audio" for s in streams)

    raw_w = int(v_stream["width"])
    raw_h = int(v_stream["height"])

    # Detect display rotation from stream tags or Display Matrix side data
    rotation = 0
    tags = v_stream.get("tags") or {}
    if "rotate" in tags:
        try:
            rotation = int(round(float(tags["rotate"])))
        except ValueError:
            rotation = 0
    for sd in v_stream.get("side_data_list") or []:
        if "rotation" in sd:
            try:
                rotation = int(round(float(sd["rotation"])))
            except (ValueError, TypeError):
                pass

    # ffmpeg autorotates frames on decode when rotation is +-90 or +-270
    if abs(rotation) % 180 == 90:
        width, height = raw_h, raw_w
    else:
        width, height = raw_w, raw_h

    fps = (
        _parse_fps(v_stream.get("avg_frame_rate"))
        or _parse_fps(v_stream.get("r_frame_rate"))
        or 30.0
    )
    fps = float(min(max(fps, 1.0), 120.0))

    fmt = info.get("format") or {}
    dur_raw = v_stream.get("duration") or fmt.get("duration")
    duration: float | None = None
    if dur_raw is not None:
        try:
            d = float(dur_raw)
            if d > 0:
                duration = d
        except ValueError:
            duration = None

    return VideoMetadata(
        width=width,
        height=height,
        fps=fps,
        duration=duration,
        has_audio=has_audio,
        rotation=rotation,
    )


def build_ascii_config(
    photo_ascii,
    pygame,
    src_w: int,
    src_h: int,
    target_width: int,
    char_size: int,
) -> AsciiGridConfig:
    """Build the glyph atlas once via photo_ascii.py and convert it to a float32 NumPy array."""
    font = pygame.font.SysFont(photo_ascii.FONT_NAMES, char_size, bold=True)
    cell_w = max(4, font.size("M")[0])
    cell_h = max(6, round(font.get_linesize() * photo_ascii.LINE_HEIGHT))

    cols = max(8, target_width // cell_w)
    rows = max(8, round(cols * (src_h / src_w) * cell_w / cell_h))
    grid_w = cols * cell_w
    grid_h = rows * cell_h

    # Ensure even output canvas dimensions for H.264 yuv420p compatibility
    canvas_w = grid_w + (grid_w % 2)
    canvas_h = grid_h + (grid_h % 2)
    x0 = (canvas_w - grid_w) // 2
    y0 = (canvas_h - grid_h) // 2

    atlas_u32 = photo_ascii.build_atlas(font, cell_w, cell_h)  # (n_glyphs, cell_w, cell_h)
    atlas_norm = (atlas_u32 & 0xFF).transpose(0, 2, 1).astype(np.float32) / 255.0

    return AsciiGridConfig(
        cols=cols,
        rows=rows,
        cell_w=cell_w,
        cell_h=cell_h,
        grid_w=grid_w,
        grid_h=grid_h,
        canvas_w=canvas_w,
        canvas_h=canvas_h,
        x0=x0,
        y0=y0,
        atlas_norm=atlas_norm,
        background=photo_ascii.BACKGROUND,
        brightness=float(photo_ascii.BRIGHTNESS),
        n_glyphs=len(photo_ascii.RAMP),
    )


def resize_frame_to_grid(frame_rgb: np.ndarray, cols: int, rows: int) -> np.ndarray:
    """Resize an RGB uint8 frame to (rows, cols, 3) float32 using Lanczos resampling."""
    if cv2 is not None:
        resized = cv2.resize(frame_rgb, (cols, rows), interpolation=cv2.INTER_LANCZOS4)
        return resized.astype(np.float32, copy=False)
    pil_img = Image.fromarray(frame_rgb, mode="RGB").resize((cols, rows), Image.LANCZOS)
    return np.asarray(pil_img, dtype=np.float32)


def _preprocess_raw_frame(task: tuple[bytes, int, int, int, int]) -> tuple[np.ndarray, np.ndarray]:
    """Worker-friendly pure function: decode bytes -> (small_f32, lum_f32)."""
    raw_bytes, src_w, src_h, cols, rows = task
    frame = np.frombuffer(raw_bytes, dtype=np.uint8).reshape((src_h, src_w, 3))
    small = resize_frame_to_grid(frame, cols, rows)
    lum = (small @ _LUM_WEIGHTS) / 255.0
    return small, lum


def iter_ffmpeg_frames(
    ffmpeg_bin: str,
    video_path: Path,
    src_w: int,
    src_h: int,
    fps: float,
    start: float | None,
    end: float | None,
    max_frames: int | None,
) -> Iterator[bytes]:
    """Stream raw RGB24 frames from ffmpeg stdout one frame at a time."""
    cmd = [ffmpeg_bin, "-v", "error"]
    if start is not None and start > 0:
        cmd.extend(["-ss", f"{start:.6f}"])
    cmd.extend(["-i", str(video_path)])
    if end is not None:
        dur = end - (start or 0.0)
        if dur > 0:
            cmd.extend(["-t", f"{dur:.6f}"])

    cmd.extend(["-vf", f"fps={fps:.6f}", "-fps_mode", "cfr"])
    if max_frames is not None and max_frames > 0:
        cmd.extend(["-frames:v", str(max_frames)])
    cmd.extend(["-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"])

    frame_bytes = src_w * src_h * 3
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdout is not None
    assert proc.stderr is not None

    try:
        while True:
            chunk = proc.stdout.read(frame_bytes)
            if len(chunk) < frame_bytes:
                break
            yield chunk
    finally:
        proc.stdout.close()
        stderr_out = proc.stderr.read().decode("utf-8", errors="replace").strip()
        proc.stderr.close()
        ret = proc.wait()
        if ret != 0 and stderr_out:
            raise RuntimeError(f"ffmpeg decode failed (exit {ret}): {stderr_out}")


def estimate_contrast_percentiles(
    ffmpeg_bin: str,
    video_path: Path,
    meta: VideoMetadata,
    cfg: AsciiGridConfig,
    fps: float,
    start: float | None,
    end: float | None,
    max_frames: int | None,
    sample_count: int = 30,
) -> tuple[float, float]:
    """Pre-pass across evenly spaced sample frames to compute fixed 2nd/98th luminance percentiles."""
    t0 = max(0.0, start or 0.0)
    if meta.duration is not None:
        t1 = min(meta.duration, end) if end is not None else meta.duration
    else:
        t1 = end if end is not None else (t0 + 10.0)

    if max_frames is not None and max_frames > 0:
        t1 = min(t1, t0 + max_frames / fps)

    span = max(0.05, t1 - t0)
    n_samples = min(sample_count, max(1, int(round(span * fps))))
    frame_bytes = cfg.cols * cfg.rows * 3
    lum_samples: list[np.ndarray] = []

    # Fast single-process pre-pass for short clips/trims: downscale inside ffmpeg directly
    if span <= 15.0:
        sample_fps = max(0.2, n_samples / span)
        cmd = [
            ffmpeg_bin,
            "-v",
            "error",
            "-ss",
            f"{t0:.6f}",
            "-i",
            str(video_path),
            "-t",
            f"{span:.6f}",
            "-vf",
            f"fps={sample_fps:.6f},scale={cfg.cols}:{cfg.rows}:flags=lanczos",
            "-frames:v",
            str(n_samples),
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "pipe:1",
        ]
        proc = subprocess.run(cmd, capture_output=True)
        if proc.returncode == 0 and len(proc.stdout) >= frame_bytes:
            n_got = len(proc.stdout) // frame_bytes
            arr = np.frombuffer(proc.stdout[: n_got * frame_bytes], dtype=np.uint8).reshape(
                (n_got, cfg.rows, cfg.cols, 3)
            )
            lum = (arr.astype(np.float32) @ _LUM_WEIGHTS) / 255.0
            lum_samples.append(lum.ravel())

    # Fallback / long-video path: parallel fast-seeks with in-ffmpeg downscaling
    if not lum_samples:
        timestamps = np.linspace(t0, max(t0, t1 - 1.0 / fps), n_samples)

        def _grab(ts: float) -> np.ndarray | None:
            cmd = [
                ffmpeg_bin,
                "-v",
                "error",
                "-ss",
                f"{ts:.6f}",
                "-i",
                str(video_path),
                "-frames:v",
                "1",
                "-vf",
                f"scale={cfg.cols}:{cfg.rows}:flags=lanczos",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1",
            ]
            p = subprocess.run(cmd, capture_output=True)
            if p.returncode != 0 or len(p.stdout) < frame_bytes:
                return None
            small = np.frombuffer(p.stdout[:frame_bytes], dtype=np.uint8).reshape(
                (cfg.rows, cfg.cols, 3)
            )
            return ((small.astype(np.float32) @ _LUM_WEIGHTS) / 255.0).ravel()

        with ThreadPoolExecutor(max_workers=min(6, n_samples)) as pool:
            for item in pool.map(_grab, timestamps):
                if item is not None:
                    lum_samples.append(item)

    if not lum_samples:
        return 0.0, 1.0

    all_lum = np.concatenate(lum_samples)
    lo, hi = np.percentile(all_lum, (2.0, 98.0))
    return float(lo), max(float(hi), float(lo) + 1e-6)


class AsciiFrameRenderer:
    """Temporally stable, fully vectorized ASCII frame composer with preallocated buffers."""

    def __init__(
        self,
        cfg: AsciiGridConfig,
        lo: float,
        hi: float,
        edge_boost: float,
        smooth: float,
        mode: str,
        invert: bool,
        scene_cut: bool,
    ) -> None:
        self.cfg = cfg
        self.lo = lo
        self.inv_range = 1.0 / max(hi - lo, 1e-6)
        self.edge_boost = edge_boost
        self.smooth = float(np.clip(smooth, 0.0, 0.99))
        self.alpha = 1.0 - self.smooth
        self.mode = mode
        self.invert = invert
        self.scene_cut = scene_cut

        # Preallocated buffers (zero per-frame heap churn for canvas)
        self.bg_u8 = np.array(cfg.background, dtype=np.uint8)
        self.buf_glyphs = np.empty((cfg.rows, cfg.cols, cfg.cell_h, cfg.cell_w), dtype=np.float32)
        self.buf_lit = np.empty(
            (cfg.rows, cfg.cols, cfg.cell_h, cfg.cell_w, 3), dtype=np.float32
        )
        self.buf_lit_u8 = np.empty(
            (cfg.rows, cfg.cols, cfg.cell_h, cfg.cell_w, 3), dtype=np.uint8
        )
        self.buf_canvas = np.full(
            (cfg.canvas_h, cfg.canvas_w, 3), cfg.background, dtype=np.uint8
        )

        # Temporal state
        self.ema_lum: np.ndarray | None = None
        self.ema_rgb: np.ndarray | None = None
        self.prev_raw_lum: np.ndarray | None = None
        self.prev_idx: np.ndarray | None = None
        self.prev_glyph_lum: np.ndarray | None = None

        # Hysteresis threshold scales gently with smoothing to avoid glyph chatter
        self.hyst_thresh = (
            (0.35 / cfg.n_glyphs) * (0.35 + 0.65 * self.smooth) if self.smooth > 0.0 else 0.0
        )

    def _compute_cell_colors(self, rgb: np.ndarray, norm_lum: np.ndarray) -> np.ndarray:
        if self.mode == "mono":
            mono = (norm_lum * 255.0)[..., None]
            col = np.repeat(mono, 3, axis=2)
        elif self.mode == "green":
            # Matrix-style phosphor green
            v = norm_lum * 255.0
            col = np.empty_like(rgb)
            col[:, :, 0] = v * 0.16
            col[:, :, 1] = np.minimum(255.0, v * 1.15)
            col[:, :, 2] = v * 0.24
        else:
            col = rgb

        return np.clip(col * self.cfg.brightness, 0.0, 255.0)

    def render_from_grid(
        self, small: np.ndarray, raw_lum: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray]:
        """Compose one ASCII frame from pre-resized (rows, cols, 3) grid & raw luminance."""
        cfg = self.cfg

        is_cut = False
        if self.scene_cut and self.prev_raw_lum is not None:
            diff = float(np.mean(np.abs(raw_lum - self.prev_raw_lum)))
            if diff > 0.18:
                is_cut = True
        self.prev_raw_lum = raw_lum

        if self.ema_lum is None or self.ema_rgb is None or is_cut or self.alpha >= 1.0:
            self.ema_lum = raw_lum.copy()
            self.ema_rgb = small.copy()
        else:
            one_minus_a = 1.0 - self.alpha
            np.multiply(self.ema_lum, one_minus_a, out=self.ema_lum)
            self.ema_lum += self.alpha * raw_lum
            np.multiply(self.ema_rgb, one_minus_a, out=self.ema_rgb)
            self.ema_rgb += self.alpha * small

        # Fixed contrast stretch
        norm_lum = np.clip((self.ema_lum - self.lo) * self.inv_range, 0.0, 1.0)
        if self.invert:
            norm_lum = 1.0 - norm_lum

        # Gradient edge boost for sharper detail
        gy, gx = np.gradient(norm_lum)
        boosted_lum = np.clip(norm_lum + self.edge_boost * np.hypot(gx, gy), 0.0, 1.0)

        cand_idx = np.minimum(
            (boosted_lum * cfg.n_glyphs).astype(np.int32), cfg.n_glyphs - 1
        )

        # Hysteresis: avoid single-bin flicker on nearly static pixels
        if self.prev_idx is None or self.prev_glyph_lum is None or is_cut or self.hyst_thresh <= 0.0:
            idx = cand_idx
            self.prev_idx = cand_idx.copy()
            self.prev_glyph_lum = boosted_lum.copy()
        else:
            change_mask = (cand_idx != self.prev_idx) & (
                np.abs(boosted_lum - self.prev_glyph_lum) > self.hyst_thresh
            )
            self.prev_idx[change_mask] = cand_idx[change_mask]
            self.prev_glyph_lum[change_mask] = boosted_lum[change_mask]
            idx = self.prev_idx

        cell_rgb = self._compute_cell_colors(self.ema_rgb, norm_lum)

        # Vectorized fancy indexing + tint multiply + contiguous uint8 cast + background max-composite
        np.take(cfg.atlas_norm, idx, axis=0, out=self.buf_glyphs)
        np.multiply(
            self.buf_glyphs[..., None],
            cell_rgb[:, :, None, None, :],
            out=self.buf_lit,
        )
        np.copyto(self.buf_lit_u8, self.buf_lit, casting="unsafe")
        np.maximum(self.buf_lit_u8, self.bg_u8, out=self.buf_lit_u8)

        self.buf_canvas[
            cfg.y0 : cfg.y0 + cfg.grid_h, cfg.x0 : cfg.x0 + cfg.grid_w
        ] = self.buf_lit_u8.transpose(0, 2, 1, 3, 4).reshape(cfg.grid_h, cfg.grid_w, 3)

        return self.buf_canvas, cell_rgb


def render_particle_intro_frames(
    cfg: AsciiGridConfig,
    first_frame_u8: np.ndarray,
    first_cell_rgb: np.ndarray,
    fps: float,
    intro_seconds: float = 2.0,
) -> list[bytes]:
    """Reuse ParticleAnimator from photo_ascii_animation.py to render a gather intro."""
    import photo_ascii_animation as anim_mod  # noqa: E402

    grid_slice = first_frame_u8[cfg.y0 : cfg.y0 + cfg.grid_h, cfg.x0 : cfg.x0 + cfg.grid_w]
    final_cells = (
        grid_slice.astype(np.float32)
        .reshape(cfg.rows, cfg.cell_h, cfg.cols, cfg.cell_w, 3)
        .transpose(0, 2, 1, 3, 4)
        .copy()
    )

    col_centers = cfg.x0 + (np.arange(cfg.cols, dtype=np.float32) + 0.5) * cfg.cell_w
    row_centers = cfg.y0 + (np.arange(cfg.rows, dtype=np.float32) + 0.5) * cfg.cell_h
    gx_grid, gy_grid = np.meshgrid(col_centers, row_centers)
    target_xy = np.column_stack((gx_grid.ravel(), gy_grid.ravel())).astype(np.float32)

    portrait = anim_mod.PortraitGrid(
        final_cells=final_cells,
        cell_colors=first_cell_rgb.reshape(-1, 3).astype(np.float32),
        target_xy=target_xy,
        canvas_w=cfg.canvas_w,
        canvas_h=cfg.canvas_h,
        grid_w=cfg.grid_w,
        grid_h=cfg.grid_h,
        x0=cfg.x0,
        y0=cfg.y0,
        rows=cfg.rows,
        cols=cfg.cols,
        cell_w=cfg.cell_w,
        cell_h=cfg.cell_h,
        background=cfg.background,
    )

    animator = anim_mod.ParticleAnimator(portrait, gather_seconds=intro_seconds, seed=42)
    n_intro = max(1, int(round(intro_seconds * fps)))
    dt = 1.0 / fps
    frames: list[bytes] = []
    for i in range(n_intro):
        t = (i / max(1, n_intro - 1)) * intro_seconds
        frames.append(animator.render_frame(t, dt).tobytes())
    return frames


def open_ffmpeg_encoder(
    ffmpeg_bin: str,
    out_mp4: Path,
    width: int,
    height: int,
    fps: float,
    crf: int,
) -> subprocess.Popen[bytes]:
    """Open an ffmpeg stdin pipe writing H.264 yuv420p MP4 with bt709 metadata."""
    cmd = [
        ffmpeg_bin,
        "-y",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{width}x{height}",
        "-r",
        f"{fps:.6f}",
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        str(crf),
        "-pix_fmt",
        "yuv420p",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-movflags",
        "+faststart",
        str(out_mp4),
    ]
    return subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)


def mux_audio_track(
    ffmpeg_bin: str,
    video_only_mp4: Path,
    source_video: Path,
    final_mp4: Path,
    start: float | None,
    end: float | None,
    audio_offset: float,
) -> None:
    """Mux source audio into video_only_mp4 with matching trim and optional intro offset."""
    cmd = [ffmpeg_bin, "-y", "-v", "error", "-i", str(video_only_mp4)]
    if audio_offset > 0:
        cmd.extend(["-itsoffset", f"{audio_offset:.6f}"])
    if start is not None and start > 0:
        cmd.extend(["-ss", f"{start:.6f}"])
    cmd.extend(["-i", str(source_video)])
    if end is not None:
        dur = end - (start or 0.0)
        if dur > 0:
            cmd.extend(["-t", f"{dur:.6f}"])

    # Try lossless copy when untrimmed; otherwise re-encode AAC for sample-accurate trim sync
    use_copy = (start is None or start <= 0) and end is None and audio_offset <= 0
    cmd.extend(
        [
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "copy" if use_copy else "aac",
        ]
    )
    if not use_copy:
        cmd.extend(["-b:a", "192k"])
    cmd.extend(["-shortest", "-movflags", "+faststart", str(final_mp4)])

    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0 and use_copy:
        # Fallback to AAC if source audio codec is incompatible with MP4 container (e.g. Opus/Vorbis in MKV/WebM)
        idx_a = cmd.index("-c:a") + 1
        cmd[idx_a] = "aac"
        cmd.insert(idx_a + 1, "-b:a")
        cmd.insert(idx_a + 2, "192k")
        proc = subprocess.run(cmd, capture_output=True, text=True)

    if proc.returncode != 0:
        raise RuntimeError(f"Audio muxing failed:\n{proc.stderr.strip()}")


def convert_mp4_to_gif(ffmpeg_bin: str, src_mp4: Path, out_gif: Path) -> None:
    """Convert rendered MP4 to a crisp palette-optimized animated GIF via ffmpeg."""
    cmd = [
        ffmpeg_bin,
        "-y",
        "-v",
        "error",
        "-i",
        str(src_mp4),
        "-vf",
        "split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer",
        str(out_gif),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"GIF export failed:\n{proc.stderr.strip()}")


def _iter_preprocessed_frames(
    raw_iter: Iterator[bytes],
    src_w: int,
    src_h: int,
    cols: int,
    rows: int,
    workers: int,
) -> Iterator[tuple[np.ndarray, np.ndarray]]:
    """Yield (small_f32, lum_f32) in exact frame order, optionally parallelized across workers."""
    if workers <= 1:
        for raw_bytes in raw_iter:
            yield _preprocess_raw_frame((raw_bytes, src_w, src_h, cols, rows))
        return

    max_inflight = max(4, workers * 3)
    with ProcessPoolExecutor(max_workers=workers) as pool:
        pending: deque[Any] = deque()
        for raw_bytes in raw_iter:
            pending.append(
                pool.submit(_preprocess_raw_frame, (raw_bytes, src_w, src_h, cols, rows))
            )
            if len(pending) >= max_inflight:
                yield pending.popleft().result()
        while pending:
            yield pending.popleft().result()


def convert_video(args: argparse.Namespace) -> Path:
    """Run the full video -> ASCII MP4/GIF pipeline and return output path."""
    src: Path = args.video
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"Input video not found: {src}")
    if args.start is not None and args.start < 0:
        raise ValueError("--start must be >= 0")
    if args.end is not None and args.start is not None and args.end <= args.start:
        raise ValueError("--end must be greater than --start")
    if args.crf < 0 or args.crf > 51:
        raise ValueError("--crf must be between 0 and 51")

    ffmpeg_bin, ffprobe_bin = find_ffmpeg_tools()
    meta = probe_video(ffprobe_bin, src)
    fps = float(args.fps) if args.fps is not None else meta.fps
    if fps <= 0:
        raise ValueError("--fps must be > 0")

    default_ext = ".gif" if args.gif else ".mp4"
    out_path = args.output or src.with_name(f"{src.stem}_ascii{default_ext}")
    want_gif = args.gif or out_path.suffix.lower() == ".gif"

    photo_ascii = load_photo_ascii_module(headless=not args.preview)
    import pygame

    pygame.init()
    try:
        if not args.preview:
            pygame.display.set_mode((1, 1), pygame.HIDDEN)

        cfg = build_ascii_config(
            photo_ascii,
            pygame,
            meta.width,
            meta.height,
            args.width,
            args.char_size,
        )

        # Estimate total frames for tqdm progress bar
        est_frames: int | None = None
        if meta.duration is not None:
            t0 = max(0.0, args.start or 0.0)
            t1 = min(meta.duration, args.end) if args.end is not None else meta.duration
            est_frames = max(1, int(round(max(0.0, t1 - t0) * fps)))
        if args.max_frames is not None and args.max_frames > 0:
            est_frames = (
                min(est_frames, args.max_frames) if est_frames is not None else args.max_frames
            )

        print(
            f"Input: {src.name} ({meta.width}x{meta.height} @ {meta.fps:.2f} fps"
            f"{f', rotated {meta.rotation}°' if meta.rotation else ''}) -> "
            f"Output grid: {cfg.cols}x{cfg.rows} chars ({cfg.canvas_w}x{cfg.canvas_h} @ {fps:.2f} fps)"
        )

        lo, hi = estimate_contrast_percentiles(
            ffmpeg_bin,
            src,
            meta,
            cfg,
            fps,
            args.start,
            args.end,
            args.max_frames,
        )

        renderer = AsciiFrameRenderer(
            cfg=cfg,
            lo=lo,
            hi=hi,
            edge_boost=args.edge_boost,
            smooth=args.smooth,
            mode=args.mode,
            invert=args.invert,
            scene_cut=args.scene_cut,
        )

        screen = None
        preview_surf = None
        if args.preview:
            desktops = pygame.display.get_desktop_sizes()
            max_w = int(desktops[0][0] * 0.85) if desktops else cfg.canvas_w
            max_h = int(desktops[0][1] * 0.82) if desktops else cfg.canvas_h
            scale = min(1.0, max_w / cfg.canvas_w, max_h / cfg.canvas_h)
            win_w = max(320, int(round(cfg.canvas_w * scale)))
            win_h = max(320, int(round(cfg.canvas_h * scale)))
            screen = pygame.display.set_mode((win_w, win_h), pygame.RESIZABLE)
            pygame.display.set_caption(f"ASCII Video Preview - {src.name}")
            preview_surf = pygame.Surface((cfg.canvas_w, cfg.canvas_h), 0, screen)

        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_video = Path(tmp_dir) / "video_only.mp4"
            enc_proc = open_ffmpeg_encoder(
                ffmpeg_bin, tmp_video, cfg.canvas_w, cfg.canvas_h, fps, args.crf
            )
            assert enc_proc.stdin is not None
            assert enc_proc.stderr is not None

            t_start = time.perf_counter()
            frames_done = 0
            intro_seconds = 2.0 if args.particle_intro else 0.0

            try:
                raw_iter = iter_ffmpeg_frames(
                    ffmpeg_bin,
                    src,
                    meta.width,
                    meta.height,
                    fps,
                    args.start,
                    args.end,
                    args.max_frames,
                )
                pre_iter = _iter_preprocessed_frames(
                    raw_iter, meta.width, meta.height, cfg.cols, cfg.rows, max(1, args.workers)
                )

                with tqdm(total=est_frames, unit="frame", desc="Rendering ASCII") as bar:
                    for small, lum in pre_iter:
                        frame_u8, cell_rgb = renderer.render_from_grid(small, lum)

                        if args.particle_intro and frames_done == 0:
                            intro_bytes = render_particle_intro_frames(
                                cfg, frame_u8, cell_rgb, fps, intro_seconds=intro_seconds
                            )
                            for ib in intro_bytes:
                                enc_proc.stdin.write(ib)

                        enc_proc.stdin.write(memoryview(frame_u8))
                        frames_done += 1
                        bar.update(1)

                        if screen is not None and preview_surf is not None:
                            for event in pygame.event.get():
                                if event.type == pygame.QUIT or (
                                    event.type == pygame.KEYDOWN and event.key == pygame.K_ESCAPE
                                ):
                                    raise KeyboardInterrupt("Preview closed by user")
                            pygame.surfarray.blit_array(preview_surf, frame_u8.swapaxes(0, 1))
                            cur_size = screen.get_size()
                            if cur_size == (cfg.canvas_w, cfg.canvas_h):
                                screen.blit(preview_surf, (0, 0))
                            else:
                                pygame.transform.smoothscale(preview_surf, cur_size, screen)
                            pygame.display.flip()
            finally:
                enc_proc.stdin.close()
                enc_err = enc_proc.stderr.read().decode("utf-8", errors="replace").strip()
                enc_proc.stderr.close()
                enc_ret = enc_proc.wait()

            if enc_ret != 0:
                raise RuntimeError(f"ffmpeg encode failed (exit {enc_ret}): {enc_err}")
            if frames_done == 0:
                raise RuntimeError("No frames were decoded from the input video.")

            if want_gif:
                convert_mp4_to_gif(ffmpeg_bin, tmp_video, out_path)
            elif args.keep_audio and meta.has_audio:
                mux_audio_track(
                    ffmpeg_bin,
                    tmp_video,
                    src,
                    out_path,
                    args.start,
                    args.end,
                    audio_offset=intro_seconds,
                )
            else:
                shutil.copyfile(tmp_video, out_path)

            elapsed = time.perf_counter() - t_start
            avg_ms = (elapsed / frames_done) * 1000.0
            eff_fps = frames_done / max(elapsed, 1e-6)
            print(
                f"Saved: {out_path} ({frames_done} frames in {elapsed:.2f}s | "
                f"{avg_ms:.2f} ms/frame | {eff_fps:.2f} fps)"
            )
            return out_path
    finally:
        pygame.quit()


def main() -> None:
    args = parse_args()
    try:
        convert_video(args)
    except KeyboardInterrupt as exc:
        print(f"\nInterrupted: {exc}", file=sys.stderr)
        sys.exit(130)
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
