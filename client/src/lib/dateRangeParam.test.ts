import { describe, expect, it } from "vitest";
import { presetToRange, readDateRangeParams, selectionToRange, shiftSelection, writeDateRangeParams } from "./dateRangeParam";

const params = (query: string) => new URLSearchParams(query);
// A fixed local moment: 6 Nov 2026, 10:30.
const NOW = new Date(2026, 10, 6, 10, 30);
const localDay = (iso: string | undefined) => {
  const d = new Date(iso!);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${d.getHours()}:${d.getMinutes()}`;
};

describe("readDateRangeParams", () => {
  it("falls back to the default when the URL says nothing", () => {
    expect(readDateRangeParams(params(""))).toEqual({ preset: "all" });
    expect(readDateRangeParams(params(""), "changes", "today")).toEqual({ preset: "today" });
  });

  it("reads a preset", () => {
    expect(readDateRangeParams(params("range=7d"))).toEqual({ preset: "7d" });
  });

  it("reads custom days, either side open", () => {
    expect(readDateRangeParams(params("from=2026-11-01&to=2026-11-06"))).toEqual({ preset: "custom", from: "2026-11-01", to: "2026-11-06" });
    expect(readDateRangeParams(params("to=2026-11-06"))).toEqual({ preset: "custom", to: "2026-11-06" });
  });

  it("ignores a hand-edited, invalid URL", () => {
    expect(readDateRangeParams(params("range=forever"), "", "today")).toEqual({ preset: "today" });
    expect(readDateRangeParams(params("range=custom"))).toEqual({ preset: "all" });
    expect(readDateRangeParams(params("from=2026-02-30&to=yesterday"))).toEqual({ preset: "all" });
  });

  it("keeps two filters on one page apart by prefix", () => {
    const p = params("range=30d&changesRange=yesterday");
    expect(readDateRangeParams(p)).toEqual({ preset: "30d" });
    expect(readDateRangeParams(p, "changes", "today")).toEqual({ preset: "yesterday" });
  });
});

describe("writeDateRangeParams", () => {
  it("leaves a clean URL for the default and keeps unrelated keys", () => {
    expect(writeDateRangeParams(params("tab=status&range=7d"), { preset: "all" }).toString()).toBe("tab=status");
  });

  it("writes a preset, replacing old custom days", () => {
    expect(writeDateRangeParams(params("from=2026-11-01"), { preset: "today" }).toString()).toBe("range=today");
  });

  it("writes custom days", () => {
    expect(writeDateRangeParams(params(""), { preset: "custom", from: "2026-11-01", to: "2026-11-06" }).toString()).toBe("from=2026-11-01&to=2026-11-06");
  });

  it("writes All explicitly when the filter's default is something else", () => {
    expect(writeDateRangeParams(params(""), { preset: "all" }, "changes", "today").toString()).toBe("changesRange=all");
    expect(writeDateRangeParams(params(""), { preset: "custom" }, "changes", "today").toString()).toBe("changesRange=all");
  });

  it("round-trips through readDateRangeParams", () => {
    for (const selection of [{ preset: "yesterday" as const }, { preset: "custom" as const, from: "2026-10-01" }]) {
      expect(readDateRangeParams(writeDateRangeParams(params("x=1"), selection, "changes", "today"), "changes", "today")).toEqual(selection);
    }
  });
});

describe("selectionToRange", () => {
  it("custom covers whole local days", () => {
    const range = selectionToRange({ preset: "custom", from: "2026-11-01", to: "2026-11-06" }, NOW);
    expect(localDay(range.from)).toBe("2026-11-01 0:0");
    expect(localDay(range.to)).toBe("2026-11-06 23:59");
  });

  it("presets are counted from local midnight", () => {
    expect(localDay(presetToRange("today", NOW).from)).toBe("2026-11-06 0:0");
    expect(localDay(presetToRange("yesterday", NOW).to)).toBe("2026-11-05 23:59");
    expect(localDay(presetToRange("7d", NOW).from)).toBe("2026-10-31 0:0");
    expect(localDay(presetToRange("30d", NOW).from)).toBe("2026-10-08 0:0");
    expect(presetToRange("all", NOW)).toEqual({});
  });
});

describe("shiftSelection", () => {
  const now = new Date(2026, 10, 16, 10);
  it("steps presets back by their length", () => {
    expect(shiftSelection({ preset: "today" }, -1, now)).toEqual({ preset: "yesterday" });
    expect(shiftSelection({ preset: "yesterday" }, -1, now)).toEqual({ preset: "custom", from: "2026-11-14", to: "2026-11-14" });
    expect(shiftSelection({ preset: "7d" }, -1, now)).toEqual({ preset: "custom", from: "2026-11-03", to: "2026-11-09" });
  });
  it("steps forward back into a preset and never past today", () => {
    expect(shiftSelection({ preset: "custom", from: "2026-11-03", to: "2026-11-09" }, 1, now)).toEqual({ preset: "7d" });
    expect(shiftSelection({ preset: "today" }, 1, now)).toBeNull();
    expect(shiftSelection({ preset: "all" }, -1, now)).toBeNull();
    expect(shiftSelection({ preset: "custom", from: "2026-11-01" }, -1, now)).toBeNull();
  });
});

describe("selectionLabel", async () => {
  const { selectionLabel } = await import("./dateRangeParam");
  const now = new Date(2026, 10, 17, 10); // Tuesday 17 Nov 2026
  it("names the day for one-day windows and the span for longer ones", () => {
    expect(selectionLabel({ preset: "today" }, now)).toBe("Tuesday, 17 Nov");
    expect(selectionLabel({ preset: "yesterday" }, now)).toBe("Monday, 16 Nov");
    expect(selectionLabel({ preset: "7d" }, now)).toBe("Wed, 11 Nov – Tue, 17 Nov");
    expect(selectionLabel({ preset: "all" }, now)).toBeNull();
  });
});
