import { useEffect, useState } from "react";

// Keep in sync with the `daisyui.themes` list in tailwind.config.js.
export const AVAILABLE_THEMES = [
  { name: "tracker", label: "Light" },
  { name: "trackerdark", label: "Dark" },
  { name: "corporate", label: "Corporate" },
  { name: "business", label: "Business" },
  { name: "night", label: "Night" },
  { name: "dracula", label: "Dracula" },
  { name: "winter", label: "Winter" },
  { name: "nord", label: "Nord" },
] as const;

export type ThemeName = (typeof AVAILABLE_THEMES)[number]["name"];

const STORAGE_KEY = "esim_tracker_theme";
const THEME_NAMES = AVAILABLE_THEMES.map((t) => t.name) as string[];

function getInitialTheme(): ThemeName {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored && THEME_NAMES.includes(stored)) return stored as ThemeName;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "trackerdark" : "tracker";
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeName>(getInitialTheme);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_KEY, theme);
  }, [theme]);

  function setTheme(next: ThemeName) {
    setThemeState(next);
  }

  return { theme, setTheme };
}
