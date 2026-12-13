// Accounting > To check > Short and over (Director; admin can look).
// Every delivered car where the customer's money does not add up, as a scale:
// left of the gold line the customer still owes, right of it they paid too much.
// Tap a car: the sum, the deal and payments, and one answer (why short / why over).
// An answer only records the reason: no money moves and nothing goes to the books.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { claimRequest } from '../lib/paymentClaims';
import { GAP_LABEL, GAP_WILL, OVER_KINDS, SHORT_KINDS, moneyGaps, type Gap, type GapKind, type GapRow } from '../lib/moneyGaps';
import './shortOver.css';

const rm = (c: number) => formatCents(Math.abs(c)).replace('RM ', '');
const day = (d: string) => new Date(d.length > 10 ? d : d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The list, shared by the To check start screen and this page (one read, kept 20 s). */
export function useMoneyGaps() {
  const owner = useStore((s) => s.currentUser?.id ?? '');
  const role = useStore((s) => s.currentUser?.role);
  const cars = useStore((s) => s.cars);
  const customers = useStore((s) => s.customers);
  const users = useStore((s) => s.users);
  const q = useInvestorQuery(owner && (role === 'director' || role === 'admin') ? `money-gaps:${owner}` : null,
    () => claimRequest<{ cars: GapRow[] }>('gaps'));
  const gaps = useMemo(() => (q.data ? moneyGaps(q.data.cars, cars, customers, users) : null), [q.data, cars, customers, users]);
  return { gaps, rows: q.data?.cars ?? null, error: q.error?.message ?? '', reload: q.reload };
}

export default function ShortOver({ onClose }: { onClose: () => void }) {
  const director = useStore((s) => s.currentUser?.role === 'director');
  const { gaps, rows, error, reload } = useMoneyGaps();
  const navigate = useNavigate();
  const [openId, setOpenId] = useState<string | null>(null);
  const [pick, setPick] = useState<GapKind | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');

  const open = gaps?.find((g) => g.car.id === openId) ?? null;
  const openCar = (g: Gap | null) => {
    setOpenId(g?.car.id ?? null); setSaveError('');
    setPick(g?.answered ? g.answer!.kind : null); setNote(g?.answered ? g.answer!.note ?? '' : '');
  };
  useEffect(() => {
    if (!openId) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') openCar(null); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [openId]);

  const short = (gaps ?? []).filter((g) => g.leftCents > 0), over = (gaps ?? []).filter((g) => g.leftCents < 0);
  const oweCents = short.reduce((s, g) => s + g.leftCents, 0), muchCents = over.reduce((s, g) => s - g.leftCents, 0);
  const toAnswer = (gaps ?? []).filter((g) => !g.answered).length;
  const max = Math.max(1, ...(gaps ?? []).map((g) => Math.abs(g.leftCents)));
  // Square root keeps RM 0.59 visible next to RM 51,957.
  const width = (g: Gap) => `${Math.max(6, Math.round(Math.sqrt(Math.abs(g.leftCents) / max) * 100))}%`;

  const save = async () => {
    if (!open || !pick) return;
    if (pick === 'keep' && !note.trim()) { setSaveError('Say why the money is kept.'); return; }
    setBusy(true); setSaveError('');
    try {
      await claimRequest('gap_answer', { carId: open.car.id, kind: pick, leftCents: open.leftCents, ...(note.trim() ? { note: note.trim() } : {}) });
      const at = gaps!.indexOf(open);
      const next = [...gaps!.slice(at + 1), ...gaps!.slice(0, at)].find((g) => !g.answered && g.car.id !== open.car.id) ?? null;
      await reload();
      openCar(next);
    } catch (e) { setSaveError(e instanceof Error ? e.message : 'Could not save. Try again.'); }
    finally { setBusy(false); }
  };
  const undo = async () => {
    if (!open) return;
    setBusy(true); setSaveError('');
    try { await claimRequest('gap_undo', { carId: open.car.id }); await reload(); setPick(null); setNote(''); }
    catch (e) { setSaveError(e instanceof Error ? e.message : 'Could not undo. Try again.'); }
    finally { setBusy(false); }
  };

  const cell = (g: Gap | undefined, side: 'l' | 'r') => {
    if (!g) return <span className="so-empty" />;
    const who = <span className="so-who"><b>{g.plate}</b><small>{g.name}{g.who ? ` · ${g.who}` : ''}</small></span>;
    const bar = <i className="so-barline" style={{ width: width(g) }} />;
    const num = <span className="so-num">{rm(g.leftCents)}</span>;
    return <button type="button" className={`so-car ${side} ${g.answered ? 'is-done' : ''}`} onClick={() => openCar(g)}
      aria-label={`${g.plate} ${side === 'l' ? 'owes' : 'paid too much'} RM ${rm(g.leftCents)}${g.answered ? ', answered' : ''}`}>
      <span className="so-stack">{who}<span className="so-nb">{side === 'l' ? <>{num}{bar}</> : <>{bar}{num}</>}</span></span>
    </button>;
  };

  const sheet = open && (() => {
    const isShort = open.leftCents > 0;
    const kinds = isShort ? SHORT_KINDS : OVER_KINDS;
    const row = rows?.find((r) => r.carId === open.car.id);
    const deal = open.deal;
    const stale = open.answer && !open.answered;
    return <aside className="so-sheet so-g is-on" role="dialog" aria-label={`${open.plate} customer money`}>
      <button type="button" className="so-x" aria-label="Close" onClick={() => openCar(null)}>×</button>
      <p className="so-plate">{open.plate}</p>
      <p className="so-sub">{open.name}{open.buyer ? ` · ${open.buyer}` : ''}{open.who ? ` · ${open.who}` : ''}</p>
      <div className="so-sum">
        {open.dueCents >= 0
          ? <div className="so-ln"><span>Customer pays</span><span>{rm(open.dueCents)}</span></div>
          : <div className="so-ln"><span>Loan is more · customer gets back</span><span>− {rm(open.dueCents)}</span></div>}
        <div className="so-ln"><span>In the bank</span><span>− {rm(open.inCents)}</span></div>
        {open.waitingCents > 0 && <div className="so-ln"><span>Slips waiting</span><span>− {rm(open.waitingCents)}</span></div>}
        <div className={`so-res ${isShort ? 'o' : 'r'}`}><span>{isShort ? 'Short' : 'Over'}</span><b>{rm(open.leftCents)}</b></div>
      </div>
      <details className="so-more">
        <summary>Deal and payments</summary>
        <div className="so-ln"><span>Car</span><span>{rm(deal.priceCents)}</span></div>
        {deal.addOns.map((a, i) => <div key={i} className="so-ln"><span>{a.label}</span><span>{rm(a.cents)}</span></div>)}
        {deal.loan && <div className="so-ln"><span>Loan · {deal.loan.bank}</span><span>− {rm(deal.loan.cents)}</span></div>}
        {deal.trade && <div className="so-ln"><span>Trade-in</span><span>− {rm(deal.trade.cents)}</span></div>}
        <div className="so-gap" />
        {(row?.money ?? []).map((m, i) => <div key={i} className="so-ln"><span>Money in{m.receivedOn ? ` · ${day(m.receivedOn)}` : ''}</span><span>{rm(m.amountCents + (m.deductionsCents ?? 0))}</span></div>)}
        {!row?.money.length && <div className="so-ln"><span>No money recorded</span><span /></div>}
        <button type="button" className="so-link" onClick={() => navigate(`/history/${open.car.id}`)}>Open car</button>
      </details>
      {open.answered && <p className="so-was"><i className="so-dot g" />{GAP_LABEL[open.answer!.kind]}{open.answer!.note ? ` · ${open.answer!.note}` : ''} · {open.answer!.by} · {day(open.answer!.at)}</p>}
      {stale && <p className="so-was"><i className="so-dot o" />Was {GAP_LABEL[open.answer!.kind]} for {rm(open.answer!.leftCents)}. The amount changed.</p>}
      {director ? <>
        <p className="so-q">{isShort ? 'Why short?' : 'Why over?'}</p>
        <div className="so-opts">{kinds.map((k) => <button key={k} type="button" className={`so-opt ${pick === k ? 'on' : ''}`} aria-pressed={pick === k} onClick={() => setPick(k)}>{GAP_LABEL[k]}</button>)}</div>
        {(pick === 'keep' || pick === 'monthly' || pick === 'refund') && <input className="so-why" aria-label="Note" maxLength={300}
          placeholder={pick === 'keep' ? 'Why kept (e.g. rounding, for service)' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} />}
        <p className="so-will">{pick ? GAP_WILL[pick] : ''}</p>
        {saveError && <p role="alert" className="so-err">{saveError}</p>}
        <button type="button" className="so-go" disabled={!pick || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
        {open.answered && <button type="button" className="so-undo" disabled={busy} onClick={() => void undo()}>Undo answer</button>}
      </> : <p className="so-will">Only the Director answers.</p>}
    </aside>;
  })();

  return <div className="so">
    <header className="so-head">
      <button type="button" className="so-back" onClick={onClose}>‹ To check</button>
      <h2>Short and over</h2>
      <span className="so-left">{gaps ? <><i className={`so-dot ${toAnswer ? 'o' : 'g'}`} />{toAnswer ? `${toAnswer} to answer` : 'All answered'}</> : ''}</span>
    </header>
    {error && !gaps && <p role="alert" className="so-err">{error} <button type="button" className="so-link" onClick={() => void reload()}>Try again</button></p>}
    {!gaps && !error && <p className="so-mut so-center">Loading…</p>}
    {gaps && <section className="so-scale so-g">
      <div className="so-totals">
        <div className="so-tot o"><span>Owe us</span><b>{rm(oweCents)}</b></div>
        <div className="so-tot r"><span>Too much</span><b>{rm(muchCents)}</b></div>
      </div>
      {gaps.length ? <div className="so-rows">
        {Array.from({ length: Math.max(short.length, over.length) }, (_, i) => <div key={i} className="so-pair">{cell(short[i], 'l')}{cell(over[i], 'r')}</div>)}
      </div> : <p className="so-mut so-center">Every car adds up ✓</p>}
    </section>}
    {gaps && <p className="so-foot">Left: customer still owes · Right: paid too much</p>}
    <div className={`so-veil ${open ? 'is-on' : ''}`} onClick={() => openCar(null)} />
    {sheet}
  </div>;
}
