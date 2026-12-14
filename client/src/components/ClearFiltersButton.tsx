// "Clear filters" at the end of a page's filter bar, shown only once a filter is set - resets every
// filter on that page or tab (search included) in one click. Sorting and page size aren't filters
// and stay as they are. First used on Overview > Status Changes.
export function ClearFiltersButton({ active, onClear }: { active: boolean; onClear: () => void }) {
  if (!active) return null;
  return (
    <button type="button" onClick={onClear} className="link link-hover self-center whitespace-nowrap text-xs">
      Clear filters
    </button>
  );
}
