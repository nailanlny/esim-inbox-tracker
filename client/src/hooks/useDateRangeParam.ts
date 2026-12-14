import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { DateRangeSelection, Preset, isDefaultSelection, readDateRangeParams, selectionToRange, writeDateRangeParams } from "../lib/dateRangeParam";

// A date range filter whose state lives in the URL (see lib/dateRangeParam.ts). `range` is what
// goes to the API; it stays the same object until the selection (or the calendar day) changes, so
// it is safe in a query key. Changing the filter replaces the history entry instead of adding one,
// so Back leaves the page rather than stepping through every filter click.
export function useDateRangeParam({ prefix = "", defaultPreset = "all" }: { prefix?: string; defaultPreset?: Preset } = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const selection = readDateRangeParams(searchParams, prefix, defaultPreset);
  // "today" / "7 days" move at midnight: recompute when the local day changes on a re-render.
  const day = new Date().toDateString();
  const { preset, from, to } = selection;
  const range = useMemo(() => selectionToRange({ preset, from, to }), [preset, from, to, day]);
  const memoSelection = useMemo<DateRangeSelection>(() => ({ preset, from, to }), [preset, from, to]);

  const setSelection = useCallback(
    (next: DateRangeSelection) => setSearchParams((prev) => writeDateRangeParams(prev, next, prefix, defaultPreset), { replace: true }),
    [setSearchParams, prefix, defaultPreset]
  );
  const reset = useCallback(() => setSelection({ preset: defaultPreset }), [setSelection, defaultPreset]);

  return { selection: memoSelection, range, setSelection, reset, isDefault: isDefaultSelection(memoSelection, defaultPreset) };
}
