import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type PayrollView = 'uc' | 'garage' | 'director';
const ORDER: PayrollView[] = ['uc', 'garage', 'director'];
const NAME: Record<PayrollView, string> = { uc: 'Used car', garage: 'Garage', director: 'Director' };
const STEP = 0.82; // a side card sits 82% of a card width from the middle

// Glass carousel that loops: Used car · Garage · Director. No amounts on the cards.
// The cards follow the finger or mouse while dragging, then snap to the nearest card.
export default function PayrollCarousel({ view, onChange, subs }: { view: PayrollView; onChange: (v: PayrollView) => void; subs: Record<PayrollView, string> }) {
  const cur = ORDER.indexOf(view);
  const go = (i: number) => onChange(ORDER[(i + ORDER.length) % ORDER.length]);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; t: number; w: number } | null>(null);
  const moved = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  // A card going from one side to the other jumps (no slide across the middle).
  const prev = useRef(cur);
  useEffect(() => { prev.current = cur; }, [cur]);

  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      if (!start.current) return;
      const d = e.clientX - start.current.x;
      if (Math.abs(d) > 6) moved.current = true;
      setDx(Math.max(-start.current.w, Math.min(start.current.w, d)));
    };
    const up = (e: PointerEvent) => {
      const s = start.current;
      start.current = null;
      setDragging(false);
      setDx(0);
      if (!s) return;
      const d = e.clientX - s.x, speed = Math.abs(d) / Math.max(1, performance.now() - s.t);
      // Past a fifth of a card, or a quick flick, moves one card.
      if (Math.abs(d) > s.w * 0.2 || (speed > 0.5 && Math.abs(d) > 20)) go(cur + (d < 0 ? 1 : -1));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  }, [dragging, cur]); // eslint-disable-line react-hooks/exhaustive-deps

  const cardWidth = () => (box.current?.querySelector('.pr-car-card') as HTMLElement | null)?.offsetWidth || 260;
  const progress = dragging ? dx / (cardWidth() * STEP) : 0; // + = dragged right

  return (
    <div className="pr-carousel-wrap">
      <div
        ref={box}
        className={`pr-carousel ${dragging ? 'is-dragging' : ''}`}
        role="tablist"
        aria-label="Payroll"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('.pr-car-arrow') || (e.pointerType === 'mouse' && e.button !== 0)) return;
          moved.current = false;
          start.current = { x: e.clientX, t: performance.now(), w: cardWidth() };
          setDragging(true);
        }}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') go(cur + 1); if (e.key === 'ArrowLeft') go(cur - 1); }}
      >
        <button type="button" className="pr-car-arrow is-left" aria-label="Previous" onClick={() => go(cur - 1)}><ChevronLeft size={20} /></button>
        {ORDER.map((v, n) => {
          const pos = (n - cur + ORDER.length) % ORDER.length; // 0 middle, 1 right, 2 left
          const was = (n - prev.current + ORDER.length) % ORDER.length;
          const jump = !dragging && pos !== 0 && was !== 0 && pos !== was;
          const place = pos === 0 ? 0 : pos === 1 ? 1 : -1;
          const at = place + progress, near = Math.min(1, Math.abs(at));
          const style = dragging ? { transform: `translateX(${at * STEP * 100}%) scale(${1 - 0.2 * near})`, opacity: 1 - 0.45 * near, zIndex: near < 0.5 ? 3 : 2 } : undefined;
          return (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={pos === 0}
              style={style}
              className={`pr-car-card ${pos === 0 ? 'is-mid' : pos === 1 ? 'is-right' : 'is-left'} ${v === 'garage' ? 'is-soon' : ''} ${jump ? 'is-jump' : ''}`}
              onClick={() => { if (moved.current) { moved.current = false; return; } if (pos !== 0) onChange(v); }}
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
