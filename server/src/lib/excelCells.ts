import type { Row, Worksheet } from "exceljs";

// Shared .xlsx import helpers (used by the Device and physical SIM bulk imports
// migration import): a case-insensitive header-name -> column-index map, so uploaded files can
// have columns in any order, plus cell readers that unwrap ExcelJS's rich-text/hyperlink/formula/
// date cell objects into plain values.

export function buildColumnIndex(sheet: Worksheet): Record<string, number> {
  const columnIndex: Record<string, number> = {};
  sheet.getRow(1).eachCell((cell, colNumber) => {
    const key = String(cell.value ?? "").trim().toLowerCase();
    if (key) columnIndex[key] = colNumber;
  });
  return columnIndex;
}

// A cell's .value can be a primitive, a Date, or one of several ExcelJS object shapes depending
// on how the cell was authored in Excel: rich text (`{richText: [{text}, ...]}`), a hyperlink
// (`{text, hyperlink}`), or a formula (`{formula, result, ...}` - e.g. the legacy sheet's "Catatan
// Log"/"Status Saat Ini (AUTO)" columns, which are array formulas). This unwraps all of them down
// to the value a person would actually see in the cell.
function unwrapCellValue(value: unknown): string | Date | number | boolean | undefined {
  if (value === null || value === undefined) return undefined;
  if (value instanceof Date) return value;
  if (typeof value !== "object") return value as string | number | boolean;

  const obj = value as Record<string, unknown>;
  if (Array.isArray(obj.richText)) {
    return (obj.richText as { text?: unknown }[]).map((run) => String(run.text ?? "")).join("");
  }
  if ("result" in obj) {
    // Formula cell - `result` is itself sometimes a further-nested rich-text/error object.
    return unwrapCellValue(obj.result);
  }
  if ("text" in obj) {
    return String(obj.text ?? "");
  }
  if ("error" in obj) {
    return undefined; // #N/A, #REF!, etc. - nothing usable to import
  }
  return undefined;
}

export function excelCellText(row: Row, columnIndex: Record<string, number>, header: string): string | undefined {
  const col = columnIndex[header];
  if (!col) return undefined;
  const value = unwrapCellValue(row.getCell(col).value);
  if (value === undefined) return undefined;
  const text = String(value instanceof Date ? value.toISOString() : value).trim();
  return text || undefined;
}

// Date-formatted cells load as native JS Date objects in ExcelJS; a plain string fallback covers
// files where the column wasn't formatted as a date in Excel.
export function excelCellDate(row: Row, columnIndex: Record<string, number>, header: string): Date | undefined {
  const col = columnIndex[header];
  if (!col) return undefined;
  const value = unwrapCellValue(row.getCell(col).value);
  if (value === undefined) return undefined;
  if (value instanceof Date) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value.trim());
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }
  return undefined;
}

export function findSheetCaseInsensitive(worksheets: Worksheet[], name: string): Worksheet | undefined {
  const target = name.trim().toLowerCase();
  return worksheets.find((s) => s.name.trim().toLowerCase() === target);
}
