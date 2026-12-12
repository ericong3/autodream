import { useEffect, useState } from 'react';
import { formatRM } from '../utils/format';
import { toast } from '../utils/toast';
import type { DirectorAmounts, PayrollPerson } from '../utils/payrollMonth';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const cents = (n: number) => Math.round(n * 100);

// One director: four typed amounts (used car and garage, each with an allowance). Saves when a box is left.
type Key = 'usedCar' | 'usedCarAllowance' | 'garage' | 'garageAllowance';
const KEYS: Key[] = ['usedCar', 'usedCarAllowance', 'garage', 'garageAllowance'];
const LABEL: Record<Key, string> = { usedCar: 'used car', usedCarAllowance: 'used car allowance', garage: 'garage', garageAllowance: 'garage allowance' };
const amountsOf = (p: PayrollPerson): DirectorAmounts => ({ usedCar: p.basic, usedCarAllowance: p.allowance, garage: p.garage ?? 0, garageAllowance: p.garageAllowance ?? 0 });
const textOf = (p: PayrollPerson) => Object.fromEntries(KEYS.map((k) => [k, String(amountsOf(p)[k] || '')])) as Record<Key, string>;

function DirectorRow({ p, editable, pill, staffId, showComm, onSave, onOpen }: {
  p: PayrollPerson; editable: boolean; pill: [string, string]; staffId?: string; showComm: boolean;
  onSave: (a: DirectorAmounts) => Promise<void>; onOpen: () => void;
}) {
  const [v, setV] = useState(() => textOf(p));
  const [busy, setBusy] = useState(false);
  const was = amountsOf(p);
  useEffect(() => { setV(textOf(p)); }, [p.basic, p.allowance, p.garage, p.garageAllowance]); // eslint-disable-line react-hooks/exhaustive-deps
  const num = (t: string) => { const n = Number(t.replace(/,/g, '').trim() || 0); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
  const save = async () => {
    const a = Object.fromEntries(KEYS.map((k) => [k, num(v[k])])) as Record<Key, number | null>;
    if (KEYS.some((k) => a[k] === null)) { toast.error('Enter a valid amount.'); return; }
    if (KEYS.every((k) => cents(a[k]!) === cents(was[k]))) return;
    setBusy(true);
    try { await onSave(a as DirectorAmounts); } catch (err) { toast.error(err instanceof Error ? err.message : 'Not saved. Try again.'); setV(textOf(p)); }
    finally { setBusy(false); }
  };
  const box = (k: Key, label: string) => (
    <span className="pr-dir-cell" data-label={label}>
      {editable
        ? <span className="pr-dir-box"><span>RM</span><input type="text" inputMode="decimal" aria-label={`${p.name} ${LABEL[k]} (RM)`} value={v[k]} disabled={busy} placeholder="0" onChange={(e) => setV({ ...v, [k]: e.target.value })} onBlur={() => void save()} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} /></span>
        : <b className="pr-right">{num(v[k]) ? formatRM(num(v[k])!) : '–'}</b>}
    </span>
  );
  const live = (KEYS.reduce((s, k) => s + cents(num(v[k]) ?? 0), 0) + cents(p.commission)) / 100;
  return (
    <div className="pr-dir-row">
      <button type="button" className="pr-who pr-dir-who" onClick={onOpen}>
        <span className="pr-ava is-dir">{initials(p.name)}</span>
        <span className="pr-who-text"><span className="pr-who-name">{p.name}</span><span className="pr-who-sub">{staffId || 'no staff ID'}</span></span>
      </button>
      {box('usedCar', 'Used car salary')}
      {box('usedCarAllowance', 'Used car allowance')}
      {showComm && (
        <span className="pr-dir-cell pr-dir-comm" data-label="Commission" title={p.lines.map((l) => `${l.plate ?? l.label} · RM ${l.amount}`).join('\n')}>
          <b className="pr-right">{p.commission > 0 ? formatRM(p.commission) : '–'}</b>
          {p.lines.length > 0 && <span className="pr-muted" style={{ fontSize: 11.5 }}>{p.lines.length} {p.lines.length === 1 ? 'car' : 'cars'}</span>}
        </span>
      )}
      {box('garage', 'Garage salary')}
      {box('garageAllowance', 'Garage allowance')}
      <span className="pr-dir-cell pr-dir-total"><b>{formatRM(live)}</b><span className={`pr-pill ${pill[0]}`}>{pill[1]}</span></span>
    </div>
  );
}

export default function DirectorPayCard({ directors, editable, busy, loading, pillOf, staffIdOf, unpaid, onSave, onOpen, onPay, onConfirm, onUndo }: {
  // loading: delivered cars (and so commission) are not in yet
  directors: PayrollPerson[]; editable: boolean; busy: boolean; loading: boolean; onConfirm: () => void; onUndo: () => void;
  pillOf: (p: PayrollPerson) => [string, string]; staffIdOf: (p: PayrollPerson) => string | undefined;
  unpaid: number; onSave: (userId: string, a: DirectorAmounts) => Promise<void>; onOpen: (userId: string) => void; onPay: () => void;
}) {
  const col = (k: Key) => directors.reduce((s, p) => s + cents(amountsOf(p)[k]), 0) / 100;
  const comm = directors.reduce((s, p) => s + cents(p.commission), 0) / 100;
  const showComm = comm > 0; // only in months a director sold a car
  const all = (KEYS.reduce((s, k) => s + cents(col(k)), 0) + cents(comm)) / 100;
  const confirmed = directors.filter((p) => p.confirmed);
  const toConfirm = directors.some((p) => !p.confirmed && (KEYS.some((k) => amountsOf(p)[k] > 0) || p.commission > 0));
  // Undo only while nothing confirmed has been paid.
  const canUndo = confirmed.length > 0 && confirmed.every((p) => pillOf(p)[0] !== 'is-paid' && pillOf(p)[1] !== 'Part paid');
  return (
    <section className={`pr-card pr-list pr-dir ${showComm ? 'has-comm' : ''}`} aria-label="Director pay">
      <div className="pr-dir-row pr-dir-head pr-dir-groups" aria-hidden="true"><span /><span className="pr-dir-grp">Used car</span><span className="pr-dir-grp">Garage</span><span /></div>
      <div className="pr-dir-row pr-dir-head" aria-hidden="true"><span>Director</span><span className="pr-right">Salary</span><span className="pr-right">Allowance</span>{showComm && <span className="pr-right">Commission</span>}<span className="pr-right">Salary</span><span className="pr-right">Allowance</span><span className="pr-right">Total</span></div>
      {directors.length === 0 && <p className="pr-muted" style={{ padding: 14 }}>No director pay this month.</p>}
      {directors.map((p) => (
        <DirectorRow key={p.userId} p={p} editable={editable && !p.confirmed} pill={pillOf(p)} staffId={staffIdOf(p)} showComm={showComm}
          onSave={(a) => onSave(p.userId, a)} onOpen={() => onOpen(p.userId)} />
      ))}
      {directors.length > 0 && (
        <div className="pr-dir-row pr-dir-foot" aria-hidden="true"><span>Total</span>{KEYS.slice(0, 2).map((k) => <span key={k} className="pr-right">{formatRM(col(k))}</span>)}{showComm && <span className="pr-right">{formatRM(comm)}</span>}{KEYS.slice(2).map((k) => <span key={k} className="pr-right">{formatRM(col(k))}</span>)}<span className="pr-right" style={{ color: 'var(--pr-gold)' }}>{formatRM(all)}</span></div>
      )}
      <div className="pr-dir-actions">
        <span className="pr-muted">{loading ? 'Loading cars…' : 'Used car → used car books · Garage → garage books'}</span>
        <span className="pr-dir-btns">
          {editable && canUndo && <button type="button" className="pr-btn-glass" disabled={busy} onClick={onUndo}>Undo</button>}
          {editable && toConfirm && <button type="button" className="pr-btn-gold" disabled={busy || loading} onClick={onConfirm}>Confirm</button>}
          {editable && confirmed.length > 0 && unpaid > 0 && <button type="button" className="pr-btn-gold" disabled={busy} onClick={onPay}>Pay used car · {formatRM(unpaid)}</button>}
          {confirmed.length > 0 && !toConfirm && unpaid === 0 && confirmed.some((p) => p.paymentIds.length) && <span className="pr-pill is-paid">All paid</span>}
        </span>
      </div>
    </section>
  );
}
