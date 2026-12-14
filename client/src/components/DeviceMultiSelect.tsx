import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { Device } from "../types";

interface Props {
  value: string[]; // selected device ids
  onChange: (value: string[]) => void;
}

// Searchable multi-select filter for devices - same dropdown-button shell as StatusMultiSelect
// (button shows a count, checkboxes inside), but the option list comes from a debounced
// server-side search against /devices instead of a small fixed set, since the device list can
// run into the tens/hundreds (same data source as DeviceCombobox's assignment search).
export function DeviceMultiSelect({ value, onChange }: Props) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const { data, isFetching } = useQuery({
    queryKey: ["devices-search", debouncedQuery],
    queryFn: async () =>
      (
        await api.get<{ items: Device[] }>("/devices", {
          params: { search: debouncedQuery || undefined, pageSize: 20 },
        })
      ).data,
  });

  function toggle(deviceId: string) {
    onChange(value.includes(deviceId) ? value.filter((id) => id !== deviceId) : [...value, deviceId]);
  }

  function close() {
    (document.activeElement as HTMLElement | null)?.blur();
  }

  const buttonLabel = value.length === 0 ? "All Devices" : `${value.length} device${value.length === 1 ? "" : "s"} selected`;

  return (
    <div className="dropdown" ref={containerRef}>
      <button tabIndex={0} className="btn btn-sm btn-outline border-base-300 font-normal">
        {buttonLabel}
        <ChevronIcon />
      </button>
      <div
        tabIndex={0}
        className="menu dropdown-content z-20 mt-1 w-64 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg"
      >
        <div className="flex items-center justify-between px-2 pb-1">
          <span className="field-label">Devices</span>
          {value.length > 0 && (
            <button
              onClick={() => {
                onChange([]);
                close();
              }}
              className="link text-xs text-primary"
            >
              Clear
            </button>
          )}
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search device (e.g. Device-01)..."
          className="input input-bordered input-sm mb-1 w-full"
          autoComplete="off"
        />
        <ul className="max-h-56 flex-nowrap overflow-y-auto">
          {isFetching && <li className="px-2 py-1.5 text-xs text-base-content/40">Searching...</li>}
          {!isFetching && data?.items.length === 0 && (
            <li className="px-2 py-1.5 text-xs text-base-content/40">No devices found.</li>
          )}
          {data?.items.map((device) => (
            <label key={device.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-base-200">
              <input
                type="checkbox"
                checked={value.includes(device.id)}
                onChange={() => toggle(device.id)}
                className="checkbox checkbox-sm"
              />
              <span className="text-sm">{device.label}</span>
            </label>
          ))}
        </ul>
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
