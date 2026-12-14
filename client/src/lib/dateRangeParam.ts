// Date range filters kept in the URL, so a filtered view survives a refresh, can be shared as a
// link, and is still there after going to another page and coming back.
//
// The URL holds what the user picked, not timestamps: a preset (?range=7d) or local calendar days
// (?from=2026-11-01&to=2026-11-06). A link saying "today" still means today when opened tomorrow,
// and nothing shifts with the viewer's time zone. The ISO timestamps the API wants are derived from
// it (selectionToRange). Several filters on one page each get a prefix: "" -> range/from/to,
// "changes" -> changesRange/changesFrom/changesTo.

export interface DateRange {
  from?: string; // ISO datetime
  to?: string; // ISO datetime
}

export type Preset = "all" | "today" | "yesterday" | "7d" | "30d" | "custom";

export const PRESETS: readonly Preset[] = ["all", "today", "yesterday", "7d", "30d", "custom"];

export interface DateRangeSelection {
  preset: Preset;
  // Local calendar days (YYYY-MM-DD), only for "custom"; either side may be open.
  from?: string;
  to?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function startOfDay(d: Date) {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function endOfDay(d: Date) {
  const copy = new Date(d);
  copy.setHours(23, 59, 59, 999);
  return copy;
}

// `new Date("2026-09-16")` parses a date-only string as UTC midnight, then startOfDay/endOfDay's
// setHours(...) applies in the *local* time zone - for any zone behind UTC that silently shifts
// the picked day back by one. Parsing the Y/M/D parts and constructing a local Date avoids the
// UTC round-trip entirely.
function parseDay(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function isValidDay(value: string | null | undefined): value is string {
  if (!value || !DAY.test(value)) return false;
  const d = parseDay(value);
  return d.getFullYear() === Number(value.slice(0, 4)) && d.getMonth() + 1 === Number(value.slice(5, 7)) && d.getDate() === Number(value.slice(8, 10));
}

export function presetToRange(preset: Preset, now = new Date()): DateRange {
  if (preset === "today") return { from: startOfDay(now).toISOString(), to: endOfDay(now).toISOString() };
  if (preset === "yesterday") {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return { from: startOfDay(yesterday).toISOString(), to: endOfDay(yesterday).toISOString() };
  }
  if (preset === "7d" || preset === "30d") {
    const from = new Date(now);
    from.setDate(from.getDate() - (preset === "7d" ? 6 : 29));
    return { from: startOfDay(from).toISOString(), to: endOfDay(now).toISOString() };
  }
  return {};
}

// The API range for a selection. "custom" covers whole local days: from 00:00 of the first to
// 23:59:59.999 of the last.
export function selectionToRange(selection: DateRangeSelection, now = new Date()): DateRange {
  if (selection.preset !== "custom") return presetToRange(selection.preset, now);
  return {
    from: selection.from ? startOfDay(parseDay(selection.from)).toISOString() : undefined,
    to: selection.to ? endOfDay(parseDay(selection.to)).toISOString() : undefined,
  };
}

function keys(prefix: string) {
  const name = (key: string) => (prefix ? `${prefix}${key[0].toUpperCase()}${key.slice(1)}` : key);
  return { range: name("range"), from: name("from"), to: name("to") };
}

// Reads a selection from the URL. Anything missing or invalid (a hand-edited link) falls back to
// the filter's default, so a bad URL never breaks the page.
export function readDateRangeParams(params: URLSearchParams, prefix = "", defaultPreset: Preset = "all"): DateRangeSelection {
  const k = keys(prefix);
  const from = params.get(k.from);
  const to = params.get(k.to);
  const fromOk = isValidDay(from);
  const toOk = isValidDay(to);
  if (fromOk || toOk) return { preset: "custom", ...(fromOk ? { from } : {}), ...(toOk ? { to } : {}) };
  const range = params.get(k.range) as Preset | null;
  if (range && range !== "custom" && PRESETS.includes(range)) return { preset: range };
  return { preset: defaultPreset };
}

// A copy of `params` with this filter's keys set for `selection`; other keys are kept. The
// default selection leaves no keys behind, so an unfiltered page keeps a clean URL. A custom
// selection with no days at all is treated as the default (there is nothing to filter on).
export function writeDateRangeParams(params: URLSearchParams, selection: DateRangeSelection, prefix = "", defaultPreset: Preset = "all"): URLSearchParams {
  const k = keys(prefix);
  const next = new URLSearchParams(params);
  next.delete(k.range);
  next.delete(k.from);
  next.delete(k.to);
  if (selection.preset === "custom") {
    if (isValidDay(selection.from)) next.set(k.from, selection.from);
    if (isValidDay(selection.to)) next.set(k.to, selection.to);
    if (next.has(k.from) || next.has(k.to) || defaultPreset === "all") return next;
    next.set(k.range, "all");
    return next;
  }
  if (selection.preset !== defaultPreset) next.set(k.range, selection.preset);
  return next;
}

export function isDefaultSelection(selection: DateRangeSelection, defaultPreset: Preset = "all") {
  return selection.preset === defaultPreset && !selection.from && !selection.to;
}

function dayString(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDays(day: string, n: number) {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return dayString(d);
}

// The selection as whole local days, or null when it has no fixed window (All, open-ended custom).
function selectionDays(selection: DateRangeSelection, now: Date): { from: string; to: string } | null {
  const today = dayString(now);
  if (selection.preset === "today") return { from: today, to: today };
  if (selection.preset === "yesterday") return { from: addDays(today, -1), to: addDays(today, -1) };
  if (selection.preset === "7d") return { from: addDays(today, -6), to: today };
  if (selection.preset === "30d") return { from: addDays(today, -29), to: today };
  if (selection.preset === "custom" && isValidDay(selection.from) && isValidDay(selection.to)) return { from: selection.from, to: selection.to };
  return null;
}

// Human label for the selected window: one day -> "Tuesday, 17 Nov"; several days ->
// "Wed, 11 Nov – Tue, 17 Nov". Null when there is no fixed window (All, open-ended custom).
export function selectionLabel(selection: DateRangeSelection, now = new Date()): string | null {
  const days = selectionDays(selection, now);
  if (!days) return null;
  const fmt = (day: string, weekday: "long" | "short") => {
    const d = parseDay(day);
    const name = d.toLocaleDateString("en-GB", { weekday });
    const month = d.toLocaleDateString("en-GB", { month: "short" });
    return `${name}, ${d.getDate()} ${month}`;
  };
  if (days.from === days.to) return fmt(days.from, "long");
  return `${fmt(days.from, "short")} – ${fmt(days.to, "short")}`;
}

// Step the window back (-1) or forward (+1) by its own length: Yesterday -> the day before,
// 7 Days -> the 7 days before that, a custom range -> the same number of days earlier. A result that
// lands on a preset's window becomes that preset again. Null when there is nothing to step (All,
// open-ended custom) or stepping forward would go past today.
export function shiftSelection(selection: DateRangeSelection, direction: -1 | 1, now = new Date()): DateRangeSelection | null {
  const days = selectionDays(selection, now);
  if (!days) return null;
  const span = Math.round((parseDay(days.to).getTime() - parseDay(days.from).getTime()) / 86_400_000) + 1;
  const from = addDays(days.from, span * direction);
  const to = addDays(days.to, span * direction);
  const today = dayString(now);
  if (to > today) return null;
  for (const preset of ["today", "yesterday", "7d", "30d"] as const) {
    const p = selectionDays({ preset }, now)!;
    if (p.from === from && p.to === to) return { preset };
  }
  return { preset: "custom", from, to };
}
