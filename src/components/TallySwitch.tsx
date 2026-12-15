// Tally: the Money in / Money out switch, and the thin line icons the money-out screen uses.
export function TallySwitch({ side, onSide }: { side: 'in' | 'out'; onSide: (s: 'in' | 'out') => void }) {
  return <div className="tl-sw"><div className="tl-glass">
    <button type="button" aria-pressed={side === 'in'} className={side === 'in' ? 'on' : ''} onClick={() => onSide('in')}>Money in</button>
    <button type="button" aria-pressed={side === 'out'} className={side === 'out' ? 'on' : ''} onClick={() => onSide('out')}>Money out</button>
  </div></div>;
}

const Svg = ({ children }: { children: React.ReactNode }) => <svg className="tl-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
export const CarIcon = () => <Svg><path d="M3.5 15.5v-3l2-5a2 2 0 0 1 1.9-1.3h9.2a2 2 0 0 1 1.9 1.3l2 5v3" /><path d="M2.5 15.5h19v2.5h-19z" /><path d="M5 12.5h14" /><circle cx="7" cy="18" r="1.6" /><circle cx="17" cy="18" r="1.6" /></Svg>;
export const ReceiptIcon = () => <Svg><path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" /><path d="M9 8h6M9 12h6M9 16h3" /></Svg>;
export const ClockIcon = () => <Svg><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Svg>;
