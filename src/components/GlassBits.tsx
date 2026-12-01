import { useMemo } from 'react';

// Small pieces shared by the black-and-gold glass list pages (Inventory, Delivered).
// Their styles live in src/pages/inventory.css.

// True on weak phones, so pages keep the look but skip the live blur on every card.
export function useLiteGlass() {
  return useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    const n = navigator as Navigator & { deviceMemory?: number };
    return (n.deviceMemory !== undefined && n.deviceMemory <= 4) || (n.hardwareConcurrency !== undefined && n.hardwareConcurrency <= 4);
  }, []);
}

// One group of choices in a Filter sheet.
export function FilterGroup({ label, value, options, onChange }: { label: string; value: string; options: readonly (readonly [string, string])[]; onChange: (v: string) => void }) {
  return (
    <div className="inv-fgroup" role="group" aria-label={label}>
      <span className="inv-flabel">{label}</span>
      <div className="inv-opts">
        {options.map(([v, l]) => (
          <button key={v} type="button" className="inv-opt" aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>
        ))}
      </div>
    </div>
  );
}
