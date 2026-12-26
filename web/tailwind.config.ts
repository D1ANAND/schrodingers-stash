import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        obsidian: "#07090F",
        surface: "#0E131F",
        card: "#12192A",
        border: "#1F2A44",
        quantum: "#7C5CFF",
        cyanflux: "#22D3EE",
        emeraldok: "#10B981",
        amberwarn: "#F59E0B",
        rosefail: "#F43F5E",
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
