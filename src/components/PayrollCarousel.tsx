export type PayrollView = 'uc' | 'garage' | 'director';
const ORDER: PayrollView[] = ['uc', 'garage', 'director'];
const NAME: Record<PayrollView, string> = { uc: 'Used car', garage: 'Garage', director: 'Director' };

// Three fixed glass buttons: Used car · Garage · Director. They never move; tap one to open it.
export default function PayrollCarousel({ view, onChange, subs }: { view: PayrollView; onChange: (v: PayrollView) => void; subs: Record<PayrollView, string> }) {
  const cur = ORDER.indexOf(view);
  return (
    <div className="pr-switch" role="tablist" aria-label="Payroll"
      onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) onChange(ORDER[(cur + d + ORDER.length) % ORDER.length]); }}>
      {ORDER.map((v) => (
        <button key={v} type="button" role="tab" draggable={false} aria-selected={v === view}
          className={`pr-switch-btn ${v === view ? 'is-on' : ''} ${v === 'garage' ? 'is-soon' : ''}`}
          onClick={() => onChange(v)}>
          <span className="pr-car-name">{NAME[v]}</span>
          <span className="pr-car-sub2">{subs[v]}</span>
        </button>
      ))}
    </div>
  );
}
