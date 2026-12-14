import { useEffect, useMemo, useRef, useState } from "react";
import { DEVICE_BRANDS } from "../constants/deviceBrands";

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

// Searchable brand picker backed by a hardcoded list (DEVICE_BRANDS). Typing filters the list;
// picking an option fills the field, but free text is also accepted for a brand not on the list.
export function BrandCombobox({ value, onChange, placeholder }: Props) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filtered = useMemo(() => {
    const query = value.trim().toLowerCase();
    if (!query) return DEVICE_BRANDS;
    return DEVICE_BRANDS.filter((brand) => brand.toLowerCase().includes(query));
  }, [value]);

  return (
    <div className="relative" ref={containerRef}>
      <input
        value={value}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        placeholder={placeholder ?? "Search or type a brand..."}
        className="input input-bordered w-full"
        autoComplete="off"
      />

      {open && filtered.length > 0 && (
        <ul className="menu absolute z-10 mt-1 max-h-56 w-full flex-nowrap overflow-y-auto rounded-box border border-base-300 bg-base-100 p-1 shadow-lg">
          {filtered.map((brand) => (
            <li key={brand}>
              <button
                type="button"
                onClick={() => {
                  onChange(brand);
                  setOpen(false);
                }}
              >
                {brand}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
