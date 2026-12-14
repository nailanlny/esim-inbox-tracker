import { ESIM_STATUSES, EsimStatus } from "../constants";

// Parses a comma-separated multi-select filter query param (e.g. "FAILED,DUPLICATE,DEACTIVATED")
// against a fixed set of allowed values, dropping anything that doesn't match. Shared by every
// list/export endpoint that supports a multi-select status-like filter (eSIM status, physical
// SIM status, ...).
export function parseMultiFilter<T extends string>(raw: unknown, allowed: readonly T[]): T[] | undefined {
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  const values = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is T => (allowed as readonly string[]).includes(s));
  return values.length > 0 ? values : undefined;
}

export function parseStatusFilter(raw: unknown): EsimStatus[] | undefined {
  return parseMultiFilter(raw, ESIM_STATUSES);
}
