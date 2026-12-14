import daisyui from "daisyui";

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Poppins", "ui-sans-serif", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [daisyui],
  daisyui: {
    themes: [
      // Custom theme built with the DaisyUI theme generator (https://daisyui.com/theme-generator/) -
      // professional blue/teal palette for the operations dashboard. Listed first so it's the default.
      {
        tracker: {
          "color-scheme": "light",
          primary: "#2563eb",
          "primary-content": "#eff6ff",
          secondary: "#0d9488",
          "secondary-content": "#f0fdfa",
          accent: "#7c3aed",
          "accent-content": "#f5f3ff",
          neutral: "#1e293b",
          "neutral-content": "#f1f5f9",
          "base-100": "#ffffff",
          "base-200": "#f8fafc",
          "base-300": "#e2e8f0",
          "base-content": "#0f172a",
          info: "#0ea5e9",
          success: "#16a34a",
          warning: "#d97706",
          error: "#dc2626",
          "--rounded-box": "0.75rem",
          "--rounded-btn": "0.5rem",
          "--rounded-badge": "1rem",
        },
      },
      {
        trackerdark: {
          "color-scheme": "dark",
          primary: "#3b82f6",
          "primary-content": "#eff6ff",
          secondary: "#2dd4bf",
          "secondary-content": "#042f2e",
          accent: "#a78bfa",
          "accent-content": "#2e1065",
          neutral: "#0f172a",
          "neutral-content": "#e2e8f0",
          "base-100": "#0f172a",
          "base-200": "#1e293b",
          "base-300": "#334155",
          "base-content": "#e2e8f0",
          info: "#38bdf8",
          success: "#22c55e",
          warning: "#f59e0b",
          error: "#ef4444",
          "--rounded-box": "0.75rem",
          "--rounded-btn": "0.5rem",
          "--rounded-badge": "1rem",
        },
      },
      // A curated pick of DaisyUI's built-in themes, so users can freely choose an
      // alternate look from the theme dropdown without us hand-authoring every palette.
      "corporate",
      "business",
      "night",
      "dracula",
      "winter",
      "nord",
    ],
    darkTheme: "trackerdark",
  },
};
