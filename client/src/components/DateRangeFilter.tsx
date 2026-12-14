import { useEffect, useState } from "react";
import {
  DateRangeSelection,
  Preset,
  selectionLabel,
  shiftSelection,
} from "../lib/dateRangeParam";

const PRESET_BUTTONS: [Preset, string][] = [
  ["all", "All"],
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["7d", "7 Days"],
  ["30d", "30 Days"],
  ["custom", "Custom"],
];

// Reusable date filter: quick presets (All/Today/Yesterday/7 Days/30 Days) + a custom date range.
// Controlled: the selection usually comes from useDateRangeParam (URL state). Used on Overview
// (Received in period), Overview > Status Changes and Logs.
export function DateRangeFilter({
  value,
  onSelect,
  navigation = false,
}: {
  value: DateRangeSelection;
  onSelect: (selection: DateRangeSelection) => void;
  // Show the ‹ › arrows (step to the previous/next period). Only on Overview.
  navigation?: boolean;
}) {
  // Picking "Custom" only opens the date inputs; nothing is selected until Apply.
  const [customOpen, setCustomOpen] = useState(value.preset === "custom");
  const [customFrom, setCustomFrom] = useState(value.from ?? "");
  const [customTo, setCustomTo] = useState(value.to ?? "");

  // Follow the selection when it changes from outside (Back/Forward, a link, Clear filters).
  useEffect(() => {
    setCustomOpen(value.preset === "custom");
    setCustomFrom(value.from ?? "");
    setCustomTo(value.to ?? "");
  }, [value.preset, value.from, value.to]);

  const active: Preset = customOpen ? "custom" : value.preset;

  function selectPreset(next: Preset) {
    if (next === "custom") {
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    onSelect({ preset: next });
  }

  function applyCustom() {
    onSelect({
      preset: "custom",
      from: customFrom || undefined,
      to: customTo || undefined,
    });
  }

  // Arrows step the current window back/forward by its own length (e.g. Yesterday -> the day
  // before, 7 Days -> the previous week), for looking at earlier periods without typing dates.
  const prev = shiftSelection(value, -1);
  const next = shiftSelection(value, 1);
  const label = customOpen && value.preset !== "custom" ? null : selectionLabel(value);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {navigation && (
        <div className="join">
          <button
            onClick={() => prev && onSelect(prev)}
            disabled={!prev}
            title="Previous period"
            aria-label="Previous period"
            className="join-item btn btn-sm btn-ghost border-base-300"
          >
            ‹
          </button>
          <button
            onClick={() => next && onSelect(next)}
            disabled={!next}
            title="Next period"
            aria-label="Next period"
            className="join-item btn btn-sm btn-ghost border-base-300"
          >
            ›
          </button>
        </div>
      )}
      <div className="join">
        {PRESET_BUTTONS.map(([preset, label]) => (
          <button
            key={preset}
            onClick={() => selectPreset(preset)}
            className={`join-item btn btn-sm ${active === preset ? "btn-primary" : "btn-ghost border-base-300"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* The day(s) the active selection covers; follows the presets and the ‹ › arrows. */}
      {label && <span className="text-sm text-base-content/60">{label}</span>}

      {customOpen && (
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="input input-bordered input-sm"
          />
          <span className="text-sm text-base-content/40">to</span>
          <input
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            className="input input-bordered input-sm"
          />
          <button onClick={applyCustom} className="btn btn-sm btn-primary">
            Apply
          </button>
        </div>
      )}
    </div>
  );
}
