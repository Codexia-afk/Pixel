import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        obsidian: "#050507",
        charcoal: {
          950: "#09090d",
          900: "#101016",
          850: "#16161f",
          800: "#1d1d28",
          700: "#2b2b3b",
        },
        studio: {
          pink: "#ff4d8d",
          pinkSoft: "#ff85b3",
          blue: "#7dd3fc",
          ink: "#f5f5f8",
          muted: "#b2b3c2",
        },
      },
      fontFamily: {
        display: ["var(--font-display)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        "glow-pink": "0 0 36px -8px rgba(255, 77, 141, 0.35)",
        "glow-blue": "0 0 36px -8px rgba(125, 211, 252, 0.25)",
        studio: "0 24px 80px -24px rgba(0, 0, 0, 0.85)",
      },
    },
  },
  plugins: [],
};

export default config;
