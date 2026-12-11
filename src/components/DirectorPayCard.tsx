import { useEffect, useState } from 'react';
import { formatRM } from '../utils/format';
import { toast } from '../utils/toast';
import type { PayrollPerson } from '../utils/payrollMonth';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const cents = (n: number) => Math.round(n * 100);

// One director: two typed amounts (used car part, garage part). Saves when the box is left.
function DirectorRow({ p, editable, usedCarLocked, pill, staffId, onSave, onOpen }: {
  p: PayrollPerson; editable: boolean; usedCarLocked: boolean; pill: [string, string]; staffId?: string;
  onSave: (usedCar: number, garage: number) => Promise<void>; onOpen: () => void;
}) {
  const [uc, setUc] = useState(String(p.basic || ''));
  const [gar, setGar] = useState(String(p.garage || ''));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setUc(String(p.basic || '')); setGar(String(p.garage || '')); }, [p.basic, p.garage]);
  const num = (v: string) => { const n = Number(v.replace(/,/g, '').trim() || 0); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
  const save = async () => {
    const a = num(uc), b = num(gar);
    if (a === null || b === null) { toast.error('Enter a valid amount.'); return; }
    if (cents(a) === cents(p.basic) && cents(b) === cents(p.garage ?? 0)) return;
    setBusy(true);
    try { await onSave(a, b); } catch (err) { toast.error(err instanceof Error ? err.message : 'Not saved. Try again.'); setUc(String(p.basic || '')); setGar(String(p.garage || '')); }
    finally { setBusy(false); }
  };
  const box = (label: string, v: string, set: (v: string) => void, locked: boolean) => editable && !locked
    ? <span className="pr-dir-box"><span>RM</span><input type="text" inputMode="decimal" aria-label={`${p.name} ${label} (RM)`} value={v} disabled={busy} placeholder="0" onChange={(e) => set(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} /></span>
    : <b className="pr-right">{num(v) ? formatRM(num(v)!) : '–'}</b>;
  const live = (num(uc) ?? 0) + (num(gar) ?? 0);
  return (
    <div className="pr-dir-row">
      <button type="button" className="pr-who pr-dir-who" onClick={onOpen}>
        <span className="pr-ava is-dir">{initials(p.name)}</span>
        <span className="pr-who-text"><span className="pr-who-name">{p.name}</span><span className="pr-who-sub">{staffId || 'no staff ID'}</span></span>
      </button>
      <span className="pr-dir-cell" data-label="Used car">{box('used car', uc, setUc, usedCarLocked)}<span className={`pr-pill ${pill[0]}`}>{pill[1]}</span></span>
      <span className="pr-dir-cell" data-label="Garage">{box('garage', gar, setGar, false)}</span>
      <b className="pr-right pr-dir-total">{formatRM(live)}</b>
    </div>
  );
}

export default function DirectorPayCard({ directors, editable, locked, pillOf, staffIdOf, unpaid, onSave, onOpen, onPay }: {
  directors: PayrollPerson[]; editable: boolean; locked: boolean;
  pillOf: (p: PayrollPerson) => [string, string]; staffIdOf: (p: PayrollPerson) => string | undefined;
  unpaid: number; onSave: (userId: string, usedCar: number, garage: number) => Promise<void>; onOpen: (userId: string) => void; onPay: () => void;
}) {
  const uc = directors.reduce((s, p) => s + cents(p.basic), 0) / 100;
  const gar = directors.reduce((s, p) => s + cents(p.garage ?? 0), 0) / 100;
  return (
    <section className="pr-card pr-list pr-dir" aria-label="Director pay">
      <div className="pr-dir-row pr-dir-head" aria-hidden="true"><span>Director</span><span className="pr-right">Used car</span><span className="pr-right">Garage</span><span className="pr-right">Total</span></div>
      {directors.length === 0 && <p className="pr-muted" style={{ padding: 14 }}>No director pay this month.</p>}
      {directors.map((p) => (
        <DirectorRow key={p.userId} p={p} editable={editable} usedCarLocked={p.paymentIds.length > 0} pill={pillOf(p)} staffId={staffIdOf(p)}
          onSave={(a, b) => onSave(p.userId, a, b)} onOpen={() => onOpen(p.userId)} />
      ))}
      {directors.length > 0 && (
        <div className="pr-dir-row pr-dir-foot" aria-hidden="true"><span>Total</span><span className="pr-right">{formatRM(uc)}</span><span className="pr-right">{formatRM(gar)}</span><span className="pr-right" style={{ color: 'var(--pr-gold)' }}>{formatRM(uc + gar)}</span></div>
      )}
      <div className="pr-dir-actions">
        <span className="pr-muted">Used car → used car books · Garage → garage books</span>
        {locked && unpaid > 0 && <button type="button" className="pr-btn-gold" onClick={onPay}>Pay used car part · {formatRM(unpaid)}</button>}
      </div>
    </section>
  );
}
