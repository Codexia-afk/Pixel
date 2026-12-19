"""Turn a photo into the same colored text-character style as lily_bouquet.py.

Usage:
    python photo_ascii.py photo.png
    python photo_ascii.py photo.png -o out.png --char-size 10 --width 1080
Needs:  pip install pygame numpy pillow
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

os.environ.setdefault("SDL_VIDEODRIVER", "dummy")  # no window needed

import numpy as np
import pygame
from PIL import Image

BACKGROUND = (5, 5, 5)
CELL_FILL = 0.56          # base brightness of each glyph cell (same idea as the lily script)
BRIGHTNESS = 1.22
LINE_HEIGHT = 0.95
FONT_NAMES = "consolas,jetbrainsmono,couriernew,dejavusansmono,menlo,monospace"

# dark -> bright; same flavour of tokens as the lily script
RAMP = " .,:;i1tfLCG08@"


def build_atlas(font: pygame.font.Font, cell_w: int, cell_h: int) -> np.ndarray:
    atlas = np.zeros((len(RAMP), cell_w, cell_h), np.uint32)
    for i, ch in enumerate(RAMP):
        cell = pygame.Surface((cell_w, cell_h), 0, 32)
        glyph = font.render(ch, True, (255, 255, 255))
        cell.blit(glyph, (0, (cell_h - glyph.get_height()) // 2))
        ink = pygame.surfarray.array3d(cell)[:, :, 0] / 255.0
        gray = np.rint(255 * (CELL_FILL + (1 - CELL_FILL) * ink)).astype(np.uint32)
        atlas[i] = gray * 0x010101
    return atlas


def convert(src: Path, dst: Path, width: int, char_size: int, edge_boost: float) -> None:
    pygame.init()
    pygame.display.set_mode((1, 1), pygame.HIDDEN)
    font = pygame.font.SysFont(FONT_NAMES, char_size, bold=True)
    cell_w = max(4, font.size("M")[0])
    cell_h = max(6, round(font.get_linesize() * LINE_HEIGHT))

    img = Image.open(src).convert("RGB")
    cols = max(8, width // cell_w)
    rows = max(8, round(cols * (img.height / img.width) * cell_w / cell_h))
    small = np.asarray(img.resize((cols, rows), Image.LANCZOS), np.float32)

    # luminance -> glyph index (with a little contrast stretch + edge boost for facial detail)
    lum = small @ np.array([0.30, 0.59, 0.11], np.float32) / 255.0
    lo, hi = np.percentile(lum, 2), np.percentile(lum, 98)
    lum = np.clip((lum - lo) / max(hi - lo, 1e-6), 0, 1)
    gy, gx = np.gradient(lum)
    lum = np.clip(lum + edge_boost * np.hypot(gx, gy), 0, 1)
    idx = np.minimum((lum * len(RAMP)).astype(int), len(RAMP) - 1)

    atlas = build_atlas(font, cell_w, cell_h)
    size = (cols * cell_w, rows * cell_h)
    pixels = atlas[idx.T].transpose(0, 2, 1, 3).reshape(size)

    mask = pygame.Surface(size, 0, 32)
    pygame.surfarray.blit_array(mask, pixels)

    color = np.clip(small * BRIGHTNESS, 0, 255).astype(np.uint8)
    tint = pygame.surfarray.make_surface(color.transpose(1, 0, 2))
    tint = pygame.transform.scale(tint, size).convert(mask)
    mask.blit(tint, (0, 0), special_flags=pygame.BLEND_RGB_MULT)

    canvas = pygame.Surface(size, 0, 32)
    canvas.fill(BACKGROUND)
    canvas.blit(mask, (0, 0), special_flags=pygame.BLEND_RGB_MAX)
    pygame.image.save(canvas, str(dst))
    print(f"Saved: {dst}  ({size[0]}x{size[1]}, {cols}x{rows} characters)")
    pygame.quit()


def main() -> None:
    p = argparse.ArgumentParser(description="Photo -> colored text-character art")
    p.add_argument("image", type=Path)
    p.add_argument("-o", "--output", type=Path)
    p.add_argument("--width", type=int, default=1080, help="output width in pixels")
    p.add_argument("--char-size", type=int, default=10, help="font size (smaller = more detail)")
    p.add_argument("--edge-boost", type=float, default=1.5, help="sharpen features like eyes/lips")
    a = p.parse_args()
    out = a.output or a.image.with_name(a.image.stem + "_ascii.png")
    convert(a.image, out, a.width, a.char_size, a.edge_boost)


if __name__ == "__main__":
    main()
