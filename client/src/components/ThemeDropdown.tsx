import { AVAILABLE_THEMES, ThemeName, useTheme } from "../hooks/useTheme";

// Theme picker dropdown: each option previews its own palette by scoping a tiny swatch
// strip with `data-theme`, so the dots always reflect that theme's real DaisyUI colors
// (no hardcoded hex values to keep in sync).
export function ThemeDropdown() {
  const { theme, setTheme } = useTheme();
  const current = AVAILABLE_THEMES.find((t) => t.name === theme);

  return (
    <div className="dropdown dropdown-end">
      <button tabIndex={0} className="btn btn-ghost btn-sm gap-2" aria-label="Choose theme">
        <ThemeSwatch name={theme} />
        <span className="hidden sm:inline">{current?.label ?? theme}</span>
        <ChevronIcon />
      </button>
      <ul
        tabIndex={0}
        className="menu dropdown-content z-30 mt-2 w-56 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg"
      >
        {AVAILABLE_THEMES.map((t) => (
          <li key={t.name}>
            <button
              onClick={() => setTheme(t.name)}
              className={`flex items-center justify-between ${theme === t.name ? "active" : ""}`}
            >
              <span className="flex items-center gap-2">
                <ThemeSwatch name={t.name} />
                {t.label}
              </span>
              {theme === t.name && <CheckIcon />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ThemeSwatch({ name }: { name: ThemeName }) {
  return (
    <span data-theme={name} className="flex gap-0.5 rounded-full bg-base-100 p-1">
      <span className="h-2.5 w-2.5 rounded-full bg-primary" />
      <span className="h-2.5 w-2.5 rounded-full bg-secondary" />
      <span className="h-2.5 w-2.5 rounded-full bg-accent" />
    </span>
  );
}

function ChevronIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 opacity-60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  );
}
