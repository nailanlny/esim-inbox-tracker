import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { Device } from "../types";

type SlotType = "esim" | "physicalSim";

interface Props {
  value: { id: string; label: string } | null;
  onChange: (device: { id: string; label: string } | null) => void;
  placeholder?: string;
  availableOnly?: boolean;
  // Which slot the picked device must have free (eSIM or physical SIM tray).
  slotType?: SlotType;
  inputId?: string;
  describedBy?: string;
}

function slotInfo(device: Device, slotType: SlotType) {
  const [total, free] =
    slotType === "physicalSim"
      ? [device.physicalSimSlotCount, device.availablePhysicalSimSlots]
      : [device.esimSlotCount, device.availableEsimSlots];
  return { total: total === -1 ? "∞" : total, free: free === null ? "∞" : free, hasFree: free === null || free > 0 };
}

// SIM assignment needs a free slot; other pickers can use any device.
export function DeviceCombobox({
  value,
  onChange,
  placeholder,
  availableOnly = true,
  slotType = "esim",
  inputId,
  describedBy,
}: Props) {
  const [query, setQuery] = useState(value?.label ?? "");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => setQuery(value?.label ?? ""), [value?.label]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // While typing, full devices still come back (shown disabled as "Full") so a search for a
  // device that has no free slot says so instead of looking like the device doesn't exist.
  const hideFull = availableOnly && !query;
  const { data, isFetching, isError } = useQuery({
    queryKey: ["devices-search", query, { hideFull, slotType }],
    queryFn: async () =>
      (
        await api.get<{ items: Device[] }>("/devices", {
          params: {
            search: query || undefined,
            availableOnly: hideFull,
            slotType: availableOnly ? slotType : undefined,
            pageSize: 20,
          },
        })
      ).data,
    enabled: open,
  });

  return (
    <div className="relative" ref={containerRef}>
      <input
        id={inputId}
        aria-describedby={describedBy}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          if (value) onChange(null);
        }}
        placeholder={placeholder ?? "Search device..."}
        className="input input-bordered w-full"
        autoComplete="off"
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
      />

      {open && (
        <ul className="menu absolute z-10 mt-1 max-h-56 w-full flex-nowrap overflow-y-auto rounded-box border border-base-300 bg-base-100 p-1 shadow-lg">
          {isFetching && <li className="px-3 py-2 text-xs text-base-content/40">Searching...</li>}
          {isError && <li role="alert" className="px-3 py-2 text-xs text-error">Couldn't load devices. Close and try again.</li>}
          {!isFetching && data?.items.length === 0 && (
            <li className="px-3 py-2 text-xs text-base-content/40">
              {hideFull ? "No devices with a free slot." : "No devices found."}
            </li>
          )}
          {data?.items.map((device) => {
            const slots = slotInfo(device, slotType);
            const disabled = availableOnly && !slots.hasFree;
            return (
              <li key={device.id} className={disabled ? "disabled" : undefined}>
                <button
                  type="button"
                  disabled={disabled}
                  title={disabled ? `${device.label} has no free slot` : undefined}
                  onClick={() => {
                    onChange({ id: device.id, label: device.label });
                    setQuery(device.label);
                    setOpen(false);
                  }}
                  className="flex items-center justify-between"
                >
                  <span>{device.label}</span>
                  {availableOnly && (
                    <span className={`badge badge-sm ${disabled ? "badge-error badge-outline" : "badge-ghost"}`}>
                      {disabled ? "Full · " : ""}
                      {slots.free}/{slots.total} free
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
