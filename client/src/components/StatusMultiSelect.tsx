import { statusLabel } from "../lib/statusLabel";
import { ESIM_STATUSES, EsimStatus } from "../types";

interface Props<T extends string> {
  value: T[];
  onChange: (value: T[]) => void;
  options?: readonly T[]; // defaults to ESIM_STATUSES for the original Inventory use case
  label?: string; // dropdown section heading, e.g. "Lifecycle", "Health" - defaults to "Status"
  labels?: Partial<Record<T, string>>; // display text per option, when the raw value isn't readable
}

// Multi-select filter (checkboxes in a dropdown), generalized beyond eSIM status so it's reused
// as-is for any status-like multi-select filter (eSIM status, SIM status, ...)
// instead of copy-pasting a near-identical component per module. Generic over the option type so
// callers keep their precise string-literal union (EsimStatus, WaLifecycleStatus, ...) rather than
// widening to a plain string[].
export function StatusMultiSelect<T extends string = EsimStatus>({
  value,
  onChange,
  options = ESIM_STATUSES as unknown as readonly T[],
  label = "Status",
  labels,
}: Props<T>) {
  function toggle(status: T) {
    onChange(value.includes(status) ? value.filter((s) => s !== status) : [...value, status]);
  }

  const buttonLabel = value.length === 0 ? `All ${label}` : `${value.length} ${label.toLowerCase()} selected`;

  return (
    <div className="dropdown">
      <button tabIndex={0} className="btn btn-sm btn-outline border-base-300 font-normal">
        {buttonLabel}
        <ChevronIcon />
      </button>
      <div
        tabIndex={0}
        className="menu dropdown-content z-20 mt-1 w-56 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg"
      >
        <div className="flex items-center justify-between px-2 pb-1">
          <span className="field-label">{label}</span>
          {value.length > 0 && (
            <button onClick={() => onChange([])} className="link text-xs text-primary">
              Clear
            </button>
          )}
        </div>
        {options.map((status) => (
          <label key={status} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-base-200">
            <input
              type="checkbox"
              checked={value.includes(status)}
              onChange={() => toggle(status)}
              className="checkbox checkbox-sm"
            />
            <span className="text-sm">{labels?.[status] ?? statusLabel(status)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function ChevronIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 opacity-60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}
