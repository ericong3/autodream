import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type PayrollView = 'uc' | 'garage' | 'director';
const ORDER: PayrollView[] = ['uc', 'garage', 'director'];
const NAME: Record<PayrollView, string> = { uc: 'Used car', garage: 'Garage', director: 'Director' };

// Glass carousel that loops: Used car · Garage · Director. No amounts on the cards.
export default function PayrollCarousel({ view, onChange, subs }: { view: PayrollView; onChange: (v: PayrollView) => void; subs: Record<PayrollView, string> }) {
  const cur = ORDER.indexOf(view);
  const go = (i: number) => onChange(ORDER[(i + ORDER.length) % ORDER.length]);
  const x0 = useRef<number | null>(null);
  // A card going from one side to the other jumps (no slide across the middle).
  const prev = useRef(cur);
  useEffect(() => { prev.current = cur; }, [cur]);
  return (
    <div className="pr-carousel-wrap">
      <div
        className="pr-carousel"
        role="tablist"
        aria-label="Payroll"
        onPointerDown={(e) => { x0.current = e.clientX; }}
        onPointerUp={(e) => { if (x0.current === null) return; const dx = e.clientX - x0.current; x0.current = null; if (Math.abs(dx) > 40) go(cur + (dx < 0 ? 1 : -1)); }}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') go(cur + 1); if (e.key === 'ArrowLeft') go(cur - 1); }}
      >
        <button type="button" className="pr-car-arrow is-left" aria-label="Previous" onClick={() => go(cur - 1)}><ChevronLeft size={20} /></button>
        {ORDER.map((v, n) => {
          const pos = (n - cur + ORDER.length) % ORDER.length; // 0 middle, 1 right, 2 left
          const was = (n - prev.current + ORDER.length) % ORDER.length;
          const jump = pos !== 0 && was !== 0 && pos !== was;
          return (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={pos === 0}
              className={`pr-car-card ${pos === 0 ? 'is-mid' : pos === 1 ? 'is-right' : 'is-left'} ${v === 'garage' ? 'is-soon' : ''} ${jump ? 'is-jump' : ''}`}
              onClick={() => { if (pos !== 0) onChange(v); }}
            >
              <span className="pr-car-name">{NAME[v]}</span>
              <span className="pr-car-sub2">{subs[v]}</span>
            </button>
          );
        })}
        <button type="button" className="pr-car-arrow is-right" aria-label="Next" onClick={() => go(cur + 1)}><ChevronRight size={20} /></button>
      </div>
      <div className="pr-car-dots" aria-hidden="true">
        {ORDER.map((v, n) => <i key={v} className={n === cur ? 'is-on' : ''} onClick={() => go(n)} />)}
      </div>
    </div>
  );
}
