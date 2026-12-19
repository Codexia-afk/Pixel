# Pixel — Colored ASCII Photo & Particle Animation

Convert any photo into colored text-character (ASCII) art, either as a crisp static PNG image or as an animated particle-gathering sequence with an interactive live window and MP4 video export.

## Files

- `pixelher/` — Complete client-side Next.js web application (**PixelHer**: upload, live pixelation controls, 5-stage pixelation animation, before/after slider, and PNG/JPG/GIF/MP4 export). See [`pixelher/README.md`](pixelher/README.md) for setup and usage.
- `photo_ascii.py` — Generates a static colored text-character portrait PNG (`<name>_ascii.png`) on a dark `#050505` background.
- `photo_ascii_animation.py` — Animates thousands of scattered glowing particles swirling into the exact character grid from `photo_ascii.py`, morphing into characters, and holding with a subtle shimmer effect (live window or H.264 MP4 export).

---

## Prerequisites & Installation

- **Python:** 3.10+ (tested on macOS with Python 3.14)
- **Packages:** `pygame-ce`, `numpy`, `pillow`, `imageio`, `imageio-ffmpeg`

### 1. Clone the repository

```bash
git clone https://github.com/Codexia-afk/Pixel.git
cd Pixel
```

### 2. (Optional) Create and activate a virtual environment

```bash
python3 -m venv .venv
source .venv/bin/activate   # macOS / Linux
# .venv\Scripts\activate    # Windows
```

### 3. Install dependencies

For static images (`photo_ascii.py`) only:

```bash
python3 -m pip install pygame-ce numpy pillow
```

For both static images and animations / MP4 export (`photo_ascii_animation.py`):

```bash
python3 -m pip install pygame-ce numpy pillow imageio imageio-ffmpeg
```

> **Note for Python 3.14 / macOS users:** Install `pygame-ce` (Pygame Community Edition, which provides `import pygame`) instead of `pygame` (`2.6.1`), whose macOS Python 3.14 wheel omits `font` and extended PNG support. If you already have `pygame` installed and see a `font module not available` error, swap it with:
> ```bash
> python3 -m pip uninstall -y pygame
> python3 -m pip install pygame-ce
> ```

---

## Usage

### 1. Static Colored ASCII Image (`photo_ascii.py`)

Convert an image into `<image_stem>_ascii.png`:

```bash
python3 photo_ascii.py photo.png
```

Specify output path, width, character size, or edge sharpening:

```bash
python3 photo_ascii.py photo.png -o portrait_ascii.png --width 1080 --char-size 10 --edge-boost 1.5
```

#### Options (`photo_ascii.py`)

| Option | Default | Description |
| --- | --- | --- |
| `image` | *(required)* | Input image path (PNG, JPEG, etc.) |
| `-o`, `--output` | `<stem>_ascii.png` | Output PNG path |
| `--width` | `1080` | Target output width in pixels |
| `--char-size` | `10` | Font size in pixels (smaller = finer grid and more detail) |
| `--edge-boost` | `1.5` | Contrast/edge boost factor to sharpen details like eyes and lips |

#### How it works

1. Resizes the photo to fit the calculated monospace character grid (`cols × rows`) using Lanczos resampling.
2. Computes perceived luminance, stretches contrast (`2nd`–`98th` percentile), adds a gradient edge boost, and maps each cell to the character ramp `" .,:;i1tfLCG08@"`.
3. Renders an atlas of bold monospace glyphs (`consolas`, `jetbrainsmono`, `couriernew`, `dejavusansmono`, `menlo`, or `monospace`) with a `0.56` base cell fill.
4. Multiplies each cell by its photo color (`1.22×` brightness) over a `#050505` background and saves the PNG.

---

### 2. Particle-to-ASCII Animation (`photo_ascii_animation.py`)

`photo_ascii_animation.py` imports and reuses `photo_ascii.py`'s grid, ramp, font sizing, and color pipeline (`photo_ascii.py` must stay in the same directory). Every character cell becomes one vectorized NumPy particle.

#### A. Live Interactive Window Mode

Open a live window showing the animation:

```bash
python3 photo_ascii_animation.py photo.png
```

Loop continuously after each 2-second hold:

```bash
python3 photo_ascii_animation.py photo.png --loop
```

**Keyboard Controls (Live Mode):**

| Key | Action |
| --- | --- |
| `SPACE` | Pause / resume playback |
| `R` | Restart animation with a fresh random scatter |
| `ESC` (or window close) | Quit |

*(If your canvas is taller/wider than your screen, the window automatically scales to fit while keeping full internal rendering resolution, and the window can be resized freely.)*

#### B. MP4 Video Export Mode (`--export`)

Render headless and save an H.264 MP4 (`<image_stem>_ascii.mp4`) using `imageio` and `ffmpeg`:

```bash
python3 photo_ascii_animation.py photo.png --export
```

Custom output path, dimensions, timing, and seamless loop scatter-out:

```bash
python3 photo_ascii_animation.py photo.png --export -o out.mp4 --width 1080 --char-size 10 --seconds 4 --fps 30 --loop
```

#### Options (`photo_ascii_animation.py`)

| Option | Default | Description |
| --- | --- | --- |
| `image` | *(required)* | Input image path |
| `--export` | `False` | Export to MP4 offline instead of opening a live window |
| `-o`, `--output` | `<stem>_ascii.mp4` | Output MP4 path (used with `--export`) |
| `--width` | `1080` | Target output width in pixels (centered cleanly onto even dimensions for H.264) |
| `--char-size` | `10` | Font size in pixels (smaller = more particles and finer portrait detail) |
| `--seconds` | `4.0` | Gathering animation duration in seconds |
| `--loop` | `False` | Loop in live mode, or append a smooth `0.7s` scatter-out at the end of exported MP4 |
| `--fps` | `30` | Target frame rate |

#### Animation Stages

1. **Initial Scatter:** Particles start scattered across and just outside the `#050505` canvas as colorful glowing dots tinted in each cell's photo color.
2. **Swirl & Gather (`--seconds`, default `4s`):** With staggered random delays and arrival times, dots fly toward their grid positions along curved swirl trajectories using ease-out cubic motion, leaving soft decaying color trails.
3. **Character Morph:** As each dot approaches its slot (`u >= 0.78`), it cross-fades into its corresponding ASCII glyph, progressively sharpening the portrait.
4. **Hold & Shimmer (`2s`):** Once all particles settle, the completed portrait holds for 2 seconds with a gentle wave shimmer and breathing glow.

---

## Tips & Troubleshooting

- **`python: command not found` on macOS:** Use `python3` instead of `python`.
- **Using `.heic` photos on macOS:** Pillow requires PNG/JPEG by default. Convert `.heic` to `.png` first on macOS with:
  ```bash
  sips -s format png photo.heic --out photo.png
  ```
- **Detail vs. performance:** Lowering `--char-size` (e.g., `6` or `8`) or increasing `--width` produces sharper portraits with more particles; raising `--char-size` (e.g., `12` or `14`) gives a bolder retro look and renders faster.
- **No photos committed:** Keep personal images/videos out of git (`*.png`, `*.jpg`, `*.heic`, `*.mp4`) by adding them to `.gitignore` or passing explicit file paths when staging commits.
