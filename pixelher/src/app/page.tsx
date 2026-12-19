import { AmbientParticles } from "@/components/AmbientParticles";
import { HeroSection } from "@/components/HeroSection";
import { PixelHerStudio } from "@/components/PixelHerStudio";

export default function HomePage() {
  return (
    <div className="relative min-h-screen bg-obsidian text-studio-ink">
      <a
        href="#studio"
        className="visually-hidden fixed left-4 top-4 z-50 rounded-md bg-studio-pink px-4 py-2 text-sm font-semibold text-obsidian"
      >
        Skip to studio
      </a>

      <AmbientParticles />

      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between border-b border-white/10 px-4 py-5 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid h-7 w-7 grid-cols-2 gap-0.5 rounded border border-white/20 bg-charcoal-900 p-1"
          >
            <span className="bg-studio-pink" />
            <span className="bg-white/85" />
            <span className="bg-studio-blue" />
            <span className="bg-studio-pink/40" />
          </span>
          <span className="font-display text-xl font-bold tracking-[-0.03em] text-white">
            PixelHer
          </span>
        </div>

        <nav aria-label="Primary">
          <ul className="flex items-center gap-6 font-mono text-xs uppercase tracking-wider text-studio-muted">
            <li>
              <a
                href="#studio"
                className="inline-flex min-h-[40px] items-center transition hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-studio-pinkSoft"
              >
                Studio
              </a>
            </li>
            <li>
              <a
                href="#downloads-heading"
                className="inline-flex min-h-[40px] items-center transition hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-studio-pinkSoft"
              >
                Download
              </a>
            </li>
          </ul>
        </nav>
      </header>

      <main>
        <HeroSection />
        <PixelHerStudio />
      </main>

      <footer className="relative z-10 border-t border-white/10 bg-charcoal-950/90 py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-4 text-xs text-studio-muted sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <p>
            <span className="font-display font-semibold tracking-tight text-white">
              PixelHer
            </span>{" "}
            — Describing her, one pixel at a time.
          </p>
          <p className="font-mono">
            HTML Canvas · Web Workers · gifenc · WebCodecs + mp4-muxer
          </p>
        </div>
      </footer>
    </div>
  );
}
