# PixelHer

**Describing her, one pixel at a time.**

Client-side Next.js (App Router) studio for converting photographs into pixel art, playing deterministic 5-stage pixelation animations, comparing before/after interactively, and exporting PNG, JPG, GIF, and MP4 files directly in the browser.

## Tech Stack

- Next.js 15 (App Router), React 19, TypeScript (strict)
- Tailwind CSS & Framer Motion
- Self-hosted fonts (`@fontsource/space-grotesk`, `@fontsource/inter`, `@fontsource/ibm-plex-mono`)
- HTML Canvas `ImageData` + Web Workers (`OffscreenCanvas` where supported)
- GIF export: `gifenc`
- MP4 export: WebCodecs `VideoEncoder` + `mp4-muxer` (with graceful GIF fallback when unsupported)

## Installation & Local Run

```bash
cd pixelher
npm install
npm run dev
```

Open `http://localhost:3000`.

### Scripts

- `npm run dev` — Start local development server
- `npm run build` — Build optimized production bundle
- `npm run start` — Serve production build
- `npm run lint` — Run ESLint
- `npm run typecheck` — Run TypeScript compiler checks (`tsc --noEmit`)

## Browser Support Notes

- **PNG, JPG & GIF:** Supported across modern Chrome, Edge, Safari, and Firefox.
- **MP4 (WebCodecs + `mp4-muxer`):** Requires `VideoEncoder`, `VideoFrame`, `OffscreenCanvas`, and H.264 (`avc1.*`) encoding support (Chrome/Edge 94+, Safari 16.4+). Browsers without H.264 WebCodecs support (such as Firefox) automatically disable the MP4 action, explain the limitation, and provide a one-click **Download GIF instead** fallback.
- **Export Bounds:** Video exports are bounded to `720px` max edge (even width/height), `24 fps`, and `3–6 seconds` for reliable mobile encoding.
