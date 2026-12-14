import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type PayrollView = 'uc' | 'garage' | 'director';
const ORDER: PayrollView[] = ['uc', 'garage', 'director'];
const NAME: Record<PayrollView, string> = { uc: 'Used car', garage: 'Garage', director: 'Director' };

// Glass carousel that loops: Used car · Garage · Director. No amounts on the cards.
// Pull it: the cards follow; past halfway the next card rolls in, less springs back.
// Tap a side card, or the ‹ › buttons under the cards.
export default function PayrollCarousel({ view, onChange, subs }: { view: PayrollView; onChange: (v: PayrollView) => void; subs: Record<PayrollView, string> }) {
  const cur = ORDER.indexOf(view);
  const go = (i: number) => onChange(ORDER[(i + ORDER.length) % ORDER.length]);
  // A card going from one side to the other jumps (no slide across the middle).
  const prev = useRef(cur);
  useEffect(() => { prev.current = cur; }, [cur]);
  const stage = useRef<HTMLDivElement>(null);
  const pull = useRef<{ x0: number; id: number; moved: boolean } | null>(null);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const step = () => (stage.current?.querySelector<HTMLElement>('.pr-car-card')?.offsetWidth ?? 260) * 0.82;

  const down = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pull.current = { x0: e.clientX, id: e.pointerId, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const p = pull.current;
    if (!p) return;
    const d = e.clientX - p.x0;
    if (!p.moved && Math.abs(d) > 6) { p.moved = true; setDragging(true); stage.current?.setPointerCapture(p.id); }
    if (p.moved) setDx(d);
  };
  const up = (e: React.PointerEvent) => {
    const p = pull.current;
    pull.current = null;
    if (!p) return;
    if (p.moved) {
      const d = e.clientX - p.x0;
      setDragging(false); setDx(0);
      if (Math.abs(d) > step() / 2) go(cur + (d < 0 ? 1 : -1));
      return;
    }
    // A tap: open the card under the finger.
    const hit = (e.target as HTMLElement).closest<HTMLElement>('.pr-car-card');
    const v = hit?.dataset.view as PayrollView | undefined;
    if (v && v !== view) onChange(v);
  };
  const cancel = () => { pull.current = null; setDragging(false); setDx(0); };

  return (
    <div className="pr-carousel-wrap">
      <div ref={stage} className={`pr-carousel ${dragging ? 'is-drag' : ''}`} role="tablist" aria-label="Payroll"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') go(cur + 1); if (e.key === 'ArrowLeft') go(cur - 1); }}>
        {ORDER.map((v, n) => {
          const pos = (n - cur + ORDER.length) % ORDER.length; // 0 middle, 1 right, 2 left
          const was = (n - prev.current + ORDER.length) % ORDER.length;
          const jump = !dragging && pos !== 0 && was !== 0 && pos !== was;
          // While pulling, place each card by hand; the one leaving one side comes in on the other.
          let style: React.CSSProperties | undefined;
          if (dragging) {
            let r = (pos === 2 ? -1 : pos) + dx / step();
            if (r < -1.5) r += 3;
            if (r > 1.5) r -= 3;
            const k = Math.min(Math.abs(r), 1);
            style = { transform: `translateX(${r * 82}%) scale(${1 - 0.2 * k})`, opacity: 1 - 0.45 * k, zIndex: 3 - Math.round(k * 2) };
          }
          return (
            <button
              key={v}
              type="button"
              role="tab"
              data-view={v}
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              aria-selected={pos === 0}
              className={`pr-car-card ${pos === 0 ? 'is-mid' : pos === 1 ? 'is-right' : 'is-left'} ${v === 'garage' ? 'is-soon' : ''} ${jump ? 'is-jump' : ''}`}
              style={style}
              onClick={(e) => { if (e.detail === 0 && pos !== 0) onChange(v); }}
            >
              <span className="pr-car-name">{NAME[v]}</span>
              <span className="pr-car-sub2">{subs[v]}</span>
            </button>
          );
        })}
      </div>
      <div className="pr-car-nav">
        <button type="button" className="pr-car-arrow" aria-label="Previous" onClick={() => go(cur - 1)}><ChevronLeft size={20} /></button>
        <div className="pr-car-dots" aria-hidden="true">
          {ORDER.map((v, n) => <i key={v} className={n === cur ? 'is-on' : ''} onClick={() => go(n)} />)}
        </div>
        <button type="button" className="pr-car-arrow" aria-label="Next" onClick={() => go(cur + 1)}><ChevronRight size={20} /></button>
      </div>
    </div>
  );
}
