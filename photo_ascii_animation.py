"""Animate a photo gathering from scattered glowing particles into colored ASCII art.

Usage:
    python3 photo_ascii_animation.py Her.png
    python3 photo_ascii_animation.py Her.png --export
    python3 photo_ascii_animation.py Her.png --export --width 1080 --char-size 10 --seconds 4 --loop
"""
from __future__ import annotations

import argparse
import os
import sys
from dataclasses import dataclass
from pathlib import Path

import imageio
import numpy as np
from PIL import Image

HOLD_SECONDS = 2.0
EDGE_BOOST = 1.5
MORPH_START_U = 0.78
TRAIL_HALF_LIFE_FRAMES = 0.83
_STENCIL_OFFSETS = np.array(
    [
        (0, -2),
        (-1, -1), (0, -1), (1, -1),
        (-2, 0), (-1, 0), (0, 0), (1, 0), (2, 0),
        (-1, 1), (0, 1), (1, 1),
        (0, 2),
    ],
    dtype=np.int32,
)
_STENCIL_WEIGHTS = np.array(
    [
        0.16,
        0.34, 0.58, 0.34,
        0.16, 0.58, 1.00, 0.58, 0.16,
        0.34, 0.58, 0.34,
        0.16,
    ],
    dtype=np.float32,
)


@dataclass
class PortraitGrid:
    """Precomputed character-cell data matching photo_ascii.py."""

    final_cells: np.ndarray  # (rows, cols, cell_h, cell_w, 3) float32
    cell_colors: np.ndarray  # (N, 3) float32
    target_xy: np.ndarray    # (N, 2) float32
    canvas_w: int
    canvas_h: int
    grid_w: int
    grid_h: int
    x0: int
    y0: int
    rows: int
    cols: int
    cell_w: int
    cell_h: int
    background: tuple[int, int, int]


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Animated particle -> colored ASCII art")
    p.add_argument("image", type=Path, help="input photo path")
    p.add_argument("--export", action="store_true", help="export animation to MP4")
    p.add_argument("-o", "--output", type=Path, help="output MP4 path (used with --export)")
    p.add_argument("--char-size", type=int, default=10, help="font size (default: 10)")
    p.add_argument("--width", type=int, default=1080, help="output width in pixels (default: 1080)")
    p.add_argument("--seconds", type=float, default=4.0, help="gathering duration in seconds (default: 4)")
    p.add_argument("--loop", action="store_true", help="loop animation after holding")
    p.add_argument("--fps", type=int, default=30, help="frames per second (default: 30)")
    return p.parse_args()


def load_photo_ascii(headless: bool):
    """Import photo_ascii without forcing SDL_VIDEODRIVER=dummy in live window mode."""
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


def build_portrait_grid(
    photo_ascii,
    pygame,
    src: Path,
    width: int,
    char_size: int,
) -> PortraitGrid:
    """Build the same character grid, glyphs, and colors as photo_ascii.py."""
    font = pygame.font.SysFont(photo_ascii.FONT_NAMES, char_size, bold=True)
    cell_w = max(4, font.size("M")[0])
    cell_h = max(6, round(font.get_linesize() * photo_ascii.LINE_HEIGHT))

    img = Image.open(src).convert("RGB")
    cols = max(8, width // cell_w)
    rows = max(8, round(cols * (img.height / img.width) * cell_w / cell_h))
    small = np.asarray(img.resize((cols, rows), Image.LANCZOS), np.float32)

    lum = small @ np.array([0.30, 0.59, 0.11], np.float32) / 255.0
    lo, hi = np.percentile(lum, 2), np.percentile(lum, 98)
    lum = np.clip((lum - lo) / max(hi - lo, 1e-6), 0, 1)
    gy, gx = np.gradient(lum)
    lum = np.clip(lum + EDGE_BOOST * np.hypot(gx, gy), 0, 1)
    idx = np.minimum((lum * len(photo_ascii.RAMP)).astype(int), len(photo_ascii.RAMP) - 1)

    atlas = photo_ascii.build_atlas(font, cell_w, cell_h)
    grid_w, grid_h = cols * cell_w, rows * cell_h
    grid_size = (grid_w, grid_h)
    pixels = atlas[idx.T].transpose(0, 2, 1, 3).reshape(grid_size)

    mask = pygame.Surface(grid_size, 0, 32)
    pygame.surfarray.blit_array(mask, pixels)

    color = np.clip(small * photo_ascii.BRIGHTNESS, 0, 255).astype(np.uint8)
    tint = pygame.surfarray.make_surface(color.transpose(1, 0, 2))
    tint = pygame.transform.scale(tint, grid_size).convert(mask)
    mask.blit(tint, (0, 0), special_flags=pygame.BLEND_RGB_MULT)

    canvas = pygame.Surface(grid_size, 0, 32)
    canvas.fill(photo_ascii.BACKGROUND)
    canvas.blit(mask, (0, 0), special_flags=pygame.BLEND_RGB_MAX)

    # Convert Pygame (W, H, 3) surface array into (rows, cols, cell_h, cell_w, 3)
    grid_hw3 = pygame.surfarray.array3d(canvas).transpose(1, 0, 2).astype(np.float32)
    final_cells = (
        grid_hw3.reshape(rows, cell_h, cols, cell_w, 3).transpose(0, 2, 1, 3, 4).copy()
    )

    # Keep exact target width when grid_w is just shy of width (e.g. 1078 -> 1080),
    # and enforce even dimensions for H.264 MP4 compatibility.
    canvas_w = max(width, grid_w)
    canvas_w += canvas_w % 2
    canvas_h = grid_h + (grid_h % 2)
    x0 = (canvas_w - grid_w) // 2
    y0 = (canvas_h - grid_h) // 2

    col_centers = x0 + (np.arange(cols, dtype=np.float32) + 0.5) * cell_w
    row_centers = y0 + (np.arange(rows, dtype=np.float32) + 0.5) * cell_h
    gx_grid, gy_grid = np.meshgrid(col_centers, row_centers)
    target_xy = np.column_stack((gx_grid.ravel(), gy_grid.ravel())).astype(np.float32)

    return PortraitGrid(
        final_cells=final_cells,
        cell_colors=color.astype(np.float32).reshape(-1, 3),
        target_xy=target_xy,
        canvas_w=canvas_w,
        canvas_h=canvas_h,
        grid_w=grid_w,
        grid_h=grid_h,
        x0=x0,
        y0=y0,
        rows=rows,
        cols=cols,
        cell_w=cell_w,
        cell_h=cell_h,
        background=photo_ascii.BACKGROUND,
    )


class ParticleAnimator:
    """Vectorized particle gather, glow/trail, morph, and shimmer renderer."""

    def __init__(self, grid: PortraitGrid, gather_seconds: float, seed: int | None = None) -> None:
        self.grid = grid
        self.gather_seconds = max(0.2, float(gather_seconds))
        self.rng = np.random.default_rng(seed)

        self.n = grid.rows * grid.cols
        self.bg_arr = np.array(grid.background, dtype=np.float32)
        self.cell_delta = grid.final_cells - self.bg_arr

        self.frame_buf = np.empty((grid.canvas_h, grid.canvas_w, 3), dtype=np.float32)
        self.dot_buf = np.empty((grid.canvas_h, grid.canvas_w, 3), dtype=np.float32)
        self.trail_buf = np.zeros((grid.canvas_h, grid.canvas_w, 3), dtype=np.float32)
        self.out_uint8 = np.empty((grid.canvas_h, grid.canvas_w, 3), dtype=np.uint8)

        # Shimmer spatial phase across the character grid
        c_idx = np.arange(grid.cols, dtype=np.float32)[None, :]
        r_idx = np.arange(grid.rows, dtype=np.float32)[:, None]
        jitter = self.rng.uniform(0.0, 2.0 * np.pi, (grid.rows, grid.cols)).astype(np.float32)
        self.shimmer_phase = 0.045 * c_idx + 0.035 * r_idx + 0.35 * jitter

        # Preserve hue/saturation of each cell while giving dark cells gentle visibility
        c = grid.cell_colors
        c_max = np.maximum(c.max(axis=1, keepdims=True), 1.0)
        lifted = np.where(c_max < 42.0, c * (42.0 / c_max), c)
        mean_c = lifted.mean(axis=1, keepdims=True)
        # Boost chroma slightly while keeping proportions intact so colors pop in flight
        vivid = np.clip(mean_c + (lifted - mean_c) * 1.25, 0.0, 255.0)
        self.fly_colors = (vivid * np.minimum(1.18, 255.0 / np.maximum(vivid.max(axis=1, keepdims=True), 1.0))).astype(np.float32)
        self.reset(reseed=False)

    def reset(self, reseed: bool = False) -> None:
        """Reset particle positions and trail buffer for a fresh playback."""
        if reseed or not hasattr(self, "start_xy"):
            w, h = float(self.grid.canvas_w), float(self.grid.canvas_h)
            in_canvas = self.rng.random(self.n) < 0.78
            sx = np.where(
                in_canvas,
                self.rng.uniform(0.01 * w, 0.99 * w, self.n),
                self.rng.uniform(-0.18 * w, 1.18 * w, self.n),
            )
            sy = np.where(
                in_canvas,
                self.rng.uniform(0.01 * h, 0.99 * h, self.n),
                self.rng.uniform(-0.18 * h, 1.18 * h, self.n),
            )
            self.start_xy = np.column_stack((sx, sy)).astype(np.float32)

            t_g = self.gather_seconds
            arrive = self.rng.uniform(0.25 * t_g, 0.99 * t_g, self.n).astype(np.float32)
            dur = self.rng.uniform(0.38 * t_g, 0.68 * t_g, self.n).astype(np.float32)
            self.delay = np.maximum(0.0, arrive - dur).astype(np.float32)
            self.inv_dur = (1.0 / np.maximum(arrive - self.delay, 1e-4)).astype(np.float32)

            swirl_sign = self.rng.choice(
                np.array([-1.0, 1.0], dtype=np.float32), size=self.n, p=[0.2, 0.8]
            )
            self.swirl_amp = (swirl_sign * self.rng.uniform(0.55, 1.35, self.n)).astype(np.float32)

        self.prev_xy = self.start_xy.copy()
        self.trail_buf.fill(0.0)

    def _stamp_particles(
        self,
        buf: np.ndarray,
        xy: np.ndarray,
        colors: np.ndarray,
        soft: bool = True,
    ) -> None:
        """Accumulate glowing particles into buf via vectorized np.bincount."""
        if xy.shape[0] == 0:
            return
        w, h = self.grid.canvas_w, self.grid.canvas_h
        xi = np.rint(xy[:, 0]).astype(np.int32)
        yi = np.rint(xy[:, 1]).astype(np.int32)

        if soft:
            valid = (xi >= 2) & (xi < w - 2) & (yi >= 2) & (yi < h - 2)
            if not np.any(valid):
                return
            xi, yi, col = xi[valid], yi[valid], colors[valid]
            ox = (xi[:, None] + _STENCIL_OFFSETS[None, :, 0]).ravel()
            oy = (yi[:, None] + _STENCIL_OFFSETS[None, :, 1]).ravel()
            flat = oy * w + ox
            buf_flat = buf.reshape(-1, 3)
            for ch in range(3):
                weights = (col[:, ch : ch + 1] * _STENCIL_WEIGHTS[None, :]).ravel()
                buf_flat[:, ch] += np.bincount(flat, weights=weights, minlength=w * h)
        else:
            valid = (xi >= 0) & (xi < w) & (yi >= 0) & (yi < h)
            if not np.any(valid):
                return
            flat = yi[valid] * w + xi[valid]
            col = colors[valid]
            buf_flat = buf.reshape(-1, 3)
            for ch in range(3):
                buf_flat[:, ch] += np.bincount(flat, weights=col[:, ch], minlength=w * h)

    def render_frame(self, t: float, dt: float, scatter_back: float = 0.0) -> np.ndarray:
        """Compute one animation frame as (H, W, 3) uint8 RGB array."""
        g = self.grid
        t_g = self.gather_seconds

        # Background fill
        self.frame_buf[:] = self.bg_arr
        self.dot_buf.fill(0.0)

        if t < t_g or scatter_back > 0.0:
            if scatter_back > 0.0:
                # Smooth optional scatter-out at the end of a looping MP4 export
                u = np.clip(1.0 - scatter_back, 0.0, 1.0)
                u = np.full(self.n, u, dtype=np.float32)
            else:
                u = np.clip((t - self.delay) * self.inv_dur, 0.0, 1.0)

            inv_u = 1.0 - u
            e = 1.0 - inv_u * inv_u * inv_u  # ease-out cubic

            # Curved swirl trajectory from start_xy -> target_xy
            delta = (self.start_xy - g.target_xy) * (1.0 - e)[:, None]
            theta = self.swirl_amp * np.sin(np.pi * u) * (1.0 - 0.4 * u)
            cos_t = np.cos(theta)
            sin_t = np.sin(theta)
            cur_xy = np.empty_like(g.target_xy)
            cur_xy[:, 0] = g.target_xy[:, 0] + delta[:, 0] * cos_t - delta[:, 1] * sin_t
            cur_xy[:, 1] = g.target_xy[:, 1] + delta[:, 0] * sin_t + delta[:, 1] * cos_t

            # Morph factor per cell as particles settle into their slots
            m = np.clip((u - MORPH_START_U) / (1.0 - MORPH_START_U), 0.0, 1.0)
            cell_alpha = (m * m * (3.0 - 2.0 * m)).reshape(g.rows, g.cols, 1, 1, 1)
            arrival_flash = (1.0 + 0.25 * np.sin(np.pi * m)).reshape(g.rows, g.cols, 1, 1, 1)

            grid_rgb = (
                (self.cell_delta * (cell_alpha * arrival_flash) + self.bg_arr)
                .transpose(0, 2, 1, 3, 4)
                .reshape(g.grid_h, g.grid_w, 3)
            )
            self.frame_buf[g.y0 : g.y0 + g.grid_h, g.x0 : g.x0 + g.grid_w] = grid_rgb

            # Trail decay + motion streaks along prev_xy -> cur_xy
            decay = TRAIL_HALF_LIFE_FRAMES ** max(dt * 30.0, 0.25)
            self.trail_buf *= decay

            in_flight = (u > 0.0) & (u < 0.96)
            if np.any(in_flight):
                p0 = self.prev_xy[in_flight]
                p1 = cur_xy[in_flight]
                fade_trail = max(0.0, 1.0 - scatter_back) if scatter_back > 0.0 else 1.0
                streak_col = self.fly_colors[in_flight] * (0.26 * fade_trail)
                self._stamp_particles(self.trail_buf, p0 + 0.33 * (p1 - p0), streak_col * 0.85, soft=False)
                self._stamp_particles(self.trail_buf, p0 + 0.67 * (p1 - p0), streak_col, soft=False)
                self._stamp_particles(self.trail_buf, p1, streak_col * 1.1, soft=True)

            # Active un-settled glowing dots
            not_settled = u < 1.0
            if np.any(not_settled):
                u_ns = u[not_settled]
                dot_fade = (1.0 - cell_alpha.ravel()[not_settled])
                # Waiting dots glow softly; moving dots shine brighter mid-flight
                flight_boost = np.where(u_ns > 0.0, 1.0 + 0.35 * np.sin(np.pi * u_ns), 0.72)
                dot_col = self.fly_colors[not_settled] * (dot_fade * flight_boost)[:, None]
                self._stamp_particles(self.dot_buf, cur_xy[not_settled], dot_col, soft=True)

            self.prev_xy = cur_xy
        else:
            # Hold phase: finished portrait with subtle breathing and shimmer
            self.trail_buf *= 0.65
            hold_u = np.clip((t - t_g) / HOLD_SECONDS, 0.0, 1.0)
            env = float(np.sin(np.pi * hold_u))
            shimmer = np.sin(self.shimmer_phase - (3.0 * np.pi) * hold_u)
            mod = (1.0 + env * (0.04 + 0.065 * shimmer))[:, :, None, None, None]

            grid_rgb = (
                (self.cell_delta * mod + self.bg_arr)
                .transpose(0, 2, 1, 3, 4)
                .reshape(g.grid_h, g.grid_w, 3)
            )
            self.frame_buf[g.y0 : g.y0 + g.grid_h, g.x0 : g.x0 + g.grid_w] = grid_rgb

        np.add(self.frame_buf, self.trail_buf, out=self.frame_buf)
        np.add(self.frame_buf, self.dot_buf, out=self.frame_buf)
        np.clip(self.frame_buf, 0.0, 255.0, out=self.frame_buf)
        np.copyto(self.out_uint8, self.frame_buf, casting="unsafe")
        return self.out_uint8


def run_export(args: argparse.Namespace, pygame, grid: PortraitGrid) -> None:
    """Render the full animation offline and write an MP4 via imageio-ffmpeg."""
    fps = max(1, args.fps)
    out_path = args.output or args.image.with_name(args.image.stem + "_ascii.mp4")
    animator = ParticleAnimator(grid, args.seconds, seed=42)

    gather_frames = max(1, int(round(animator.gather_seconds * fps)))
    hold_frames = max(1, int(round(HOLD_SECONDS * fps)))
    scatter_frames = max(1, int(round(0.7 * fps))) if args.loop else 0
    total_frames = gather_frames + hold_frames + scatter_frames
    dt = 1.0 / fps

    with imageio.get_writer(
        str(out_path),
        fps=fps,
        codec="libx264",
        pixelformat="yuv420p",
        macro_block_size=1,
        quality=None,
        ffmpeg_params=[
            "-crf", "18",
            "-preset", "medium",
            "-colorspace", "bt709",
            "-color_primaries", "bt709",
            "-color_trc", "bt709",
        ],
    ) as writer:
        for i in range(total_frames):
            if i < gather_frames + hold_frames:
                t = i * dt
                frame = animator.render_frame(t, dt)
            else:
                scatter_u = (i - (gather_frames + hold_frames) + 1) / scatter_frames
                frame = animator.render_frame(0.0, dt, scatter_back=scatter_u)
            writer.append_data(frame)

    print(
        f"Saved: {out_path}  ({grid.canvas_w}x{grid.canvas_h}, "
        f"{total_frames} frames @ {fps} FPS, {grid.cols}x{grid.rows} characters)"
    )


def run_live(args: argparse.Namespace, pygame, grid: PortraitGrid) -> None:
    """Open an interactive pygame window (SPACE pause, R restart, ESC quit)."""
    desktops = pygame.display.get_desktop_sizes()
    max_w = int(desktops[0][0] * 0.88) if desktops else grid.canvas_w
    max_h = int(desktops[0][1] * 0.85) if desktops else grid.canvas_h
    scale = min(1.0, max_w / grid.canvas_w, max_h / grid.canvas_h)
    win_w = max(320, int(round(grid.canvas_w * scale)))
    win_h = max(320, int(round(grid.canvas_h * scale)))

    screen = pygame.display.set_mode((win_w, win_h), pygame.RESIZABLE)
    pygame.display.set_caption(f"ASCII Particle Portrait - {args.image.name}")
    frame_surf = pygame.Surface((grid.canvas_w, grid.canvas_h), 0, screen)

    animator = ParticleAnimator(grid, args.seconds)
    clock = pygame.time.Clock()
    total_duration = animator.gather_seconds + HOLD_SECONDS

    t = 0.0
    paused = False
    running = True
    frame_rgb = animator.render_frame(0.0, 1.0 / max(1, args.fps))

    while running:
        dt = min(clock.tick(max(1, args.fps)) / 1000.0, 0.1)

        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                running = False
            elif event.type == pygame.KEYDOWN:
                if event.key == pygame.K_ESCAPE:
                    running = False
                elif event.key == pygame.K_SPACE:
                    paused = not paused
                elif event.key == pygame.K_r:
                    t = 0.0
                    paused = False
                    animator.reset(reseed=True)
                    frame_rgb = animator.render_frame(t, dt)

        if not paused:
            if t < total_duration:
                t = min(total_duration, t + dt)
                frame_rgb = animator.render_frame(t, dt)
            elif args.loop:
                t = 0.0
                animator.reset(reseed=True)
                frame_rgb = animator.render_frame(t, dt)

        pygame.surfarray.blit_array(frame_surf, frame_rgb.swapaxes(0, 1))
        cur_size = screen.get_size()
        if cur_size == (grid.canvas_w, grid.canvas_h):
            screen.blit(frame_surf, (0, 0))
        else:
            pygame.transform.smoothscale(frame_surf, cur_size, screen)
        pygame.display.flip()


def main() -> None:
    args = parse_args()
    photo_ascii = load_photo_ascii(headless=args.export)
    import pygame

    pygame.init()
    if args.export:
        pygame.display.set_mode((1, 1), pygame.HIDDEN)

    grid = build_portrait_grid(photo_ascii, pygame, args.image, args.width, args.char_size)

    try:
        if args.export:
            run_export(args, pygame, grid)
        else:
            run_live(args, pygame, grid)
    finally:
        pygame.quit()


if __name__ == "__main__":
    main()
