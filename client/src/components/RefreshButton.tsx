import { useEffect, useRef, useState } from "react";

// Icon-only refresh control shared by Overview and Logs (Email Processing / eSIM Status
// History) - all three previously repeated the same text+spinner button. `title` doubles as the
// accessible name since there's no visible label on the icon.
//
// The icon spins for at least MIN_SPIN_MS on click, not just while isFetching is true - React
// Query can resolve a cached/instant refetch fast enough that isFetching never renders visibly,
// which would make the click feel like it did nothing.
const MIN_SPIN_MS = 500;

export function RefreshButton({
  onClick,
  isFetching,
  title = "Refresh",
}: {
  onClick: () => void;
  isFetching: boolean;
  title?: string;
}) {
  const [spinning, setSpinning] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timeoutRef.current), []);

  function handleClick() {
    onClick();
    setSpinning(true);
    clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => setSpinning(false), MIN_SPIN_MS);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isFetching}
      title={title}
      aria-label={title}
      className="btn btn-square btn-sm"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`h-4 w-4 ${isFetching || spinning ? "animate-spin" : ""}`}
      >
        <path d="M3 12a9 9 0 0 1 15.36-6.36L21 8" />
        <path d="M21 3v5h-5" />
        <path d="M21 12a9 9 0 0 1-15.36 6.36L3 16" />
        <path d="M3 21v-5h5" />
      </svg>
    </button>
  );
}
