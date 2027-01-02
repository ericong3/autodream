// Accounting > To check > Tally (Director). One approved receipt at a time, next to the bank
// statement line that received it. The app suggests a line only when exactly one fits; the
// Director presses ✓ Same, or No: pick another line (or tick several lines that together add up), not in bank yet, or reject (the receipt
// is undone the normal way and goes back to the salesman). Same / Waiting only save the
// answer (no money, no books); Undo takes it off again. The slip is shown and zoomed in place.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { claimRequest, METHOD_LABEL, PIECE_LABEL, type PaymentClaim } from '../lib/paymentClaims';
import { loadLines } from '../lib/bankCheckLines';
import { lineTitle } from '../lib/bankTally';
import { dealCustomerOf } from '../lib/customerMoney';
import { answers, daysFrom, lineRoom, markLines, monthOf, pickList, queue, sameAmountCount, suggestLine, suggestPair, tallyMonths, ticksFit, type InLine, type TallyMark } from '../lib/tally';
import { TallySwitch } from './TallySwitch';
import { InSwitch } from './TallyOtherIn';
import './tally.css';

const rm = (c: number) => formatCents(Math.abs(c)).replace('RM ', '');
const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Could not save. Try again.');
const WAIT_WHY = ['Garage account', 'Ask salesman', 'Card money not in yet'];
const REJECT_WHY = ['Wrong amount', 'Wrong car', 'Sent twice', 'Slip not clear'];
type Sheet = null | 'no' | 'pick' | 'wait' | 'reject' | 'same' | 'waiting' | 'rejected';
type Slip = { claimId: string; url: string; pdf: boolean } | { claimId: string; error: true };

export default function Tally({ onClose, onSide, onPart }: { onClose: () => void; onSide?: (s: 'in' | 'out') => void; onPart?: (p: 'receipts' | 'other') => void }) {
  const me = useStore((s) => s.currentUser);
  const cars = useStore((s) => s.cars), customers = useStore((s) => s.customers);
  const director = me?.role === 'director';
  const tallyQ = useInvestorQuery(me ? `tally:${me.id}` : null, () => claimRequest<{ claims: PaymentClaim[]; marks: TallyMark[] }>('tally')
    // A booking fee can come before the car: then it goes by the customer's name.
    .then((t) => ({ ...t, claims: t.claims.map((c) => (c.carId ? c : { ...c, carPlate: c.customerName ?? 'Booking fee', carName: 'No car yet' })) })));
  const linesQ = useInvestorQuery(me ? `tally-lines:${me.id}` : null, async () => { const r = await loadLines(); return [...r.history, ...r.lines]; });
  const [month, setMonth] = useState('');
  const [sheet, setSheet] = useState<Sheet>(null);
  const [chosen, setChosen] = useState<{ claimId: string; lineIds: string[] } | null>(null);
  const [ticks, setTicks] = useState<string[]>([]);
  const [pickQ, setPickQ] = useState(''), [why, setWhy] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [toast, setToast] = useState<{ text: string; markId?: string } | null>(null);
  const [slip, setSlip] = useState<Slip | null>(null);

  const claims = useMemo(() => tallyQ.data?.claims ?? [], [tallyQ.data]);
  const marks = useMemo(() => tallyQ.data?.marks ?? [], [tallyQ.data]);
  const inLines = useMemo<InLine[]>(() => (linesQ.data ?? []).filter((l) => l.cents > 0).map((l) => {
    // Older statements keep the sender and their words apart from the line type.
    const d = l.details as { who?: string; memo?: string; ref?: string };
    const text = [l.text, d.who, d.memo, d.ref].filter((x) => typeof x === 'string' && x.trim()).join(' ');
    return { id: l.id, date: l.date, cents: l.cents, text, who: typeof d.who === 'string' && d.who.trim() ? d.who.trim() : undefined };
  })
    .sort((a, b) => a.date.localeCompare(b.date)), [linesQ.data]);
  const lineById = useMemo(() => new Map(inLines.map((l) => [l.id, l])), [inLines]);
  const { byClaim, rejected } = useMemo(() => answers(marks), [marks]);
  const room = useMemo(() => lineRoom(inLines, marks, claims), [inLines, marks, claims]);
  const months = useMemo(() => tallyMonths(new Date().toISOString().slice(0, 10)), []);
  const lastBankDay = inLines[inLines.length - 1]?.date;

  // Start on the oldest month with receipts left.
  useEffect(() => {
    if (month || !tallyQ.data) return;
    const first = months.find((m) => queue(claims, byClaim, m).length);
    setMonth(first ?? months[months.length - 1]);
  }, [month, tallyQ.data, months, claims, byClaim]);

  const left = month ? queue(claims, byClaim, month) : [];
  const inMonth = claims.filter((c) => monthOf(c) === month);
  const r = left[0] ?? null;
  const checked = inMonth.filter((c) => byClaim.has(c.id) || rejected.has(c.id)).length;
  const total = inMonth.filter((c) => c.state === 'confirmed' || rejected.has(c.id)).length;
  const listOf = (kind: 'same' | 'wait') => inMonth.filter((c) => byClaim.get(c.id)?.kind === kind);
  const rejectedHere = inMonth.filter((c) => rejected.has(c.id));

  // The bank line(s) shown: the Director's pick, else the app's suggestion (one line, or one pair that adds up).
  const shown: InLine[] = !r ? [] : chosen?.claimId === r.id ? chosen.lineIds.map((id) => lineById.get(id)).filter((l): l is InLine => !!l)
    : (() => { const one = suggestLine(r, inLines, room); if (one) return [one]; const two = suggestPair(r, inLines, room); return two ? [...two] : []; })();
  const line = shown.length === 1 ? shown[0] : null;
  const several = shown.length > 1;
  const sameCount = r ? sameAmountCount(r, inLines, room) : 0;
  const car = r ? cars.find((c) => c.id === r.carId) : undefined;
  const buyer = car ? dealCustomerOf(car, customers) : undefined;
  const customerName = (buyer?.loanWorkOrder?.customerName || buyer?.cashWorkOrder?.customerName || buyer?.name || '').trim();

  // The slip of the receipt on screen, shown in place.
  useEffect(() => {
    if (!r) return;
    let live = true;
    setSlip(null);
    claimRequest<{ url: string; name?: string }>('open_slip', { id: r.id })
      .then((x) => { if (live) setSlip({ claimId: r.id, url: x.url, pdf: /\.pdf$/i.test(x.name ?? r.slipName) }); })
      .catch(() => { if (live) setSlip({ claimId: r.id, error: true }); });
    return () => { live = false; };
  }, [r?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const say = (text: string, markId?: string) => {
    setToast({ text, markId });
    window.clearTimeout((say as unknown as { t?: number }).t);
    (say as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), 5000);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); await tallyQ.reload(); setSheet(null); setChosen(null); setWhy(''); setPickQ(''); }
    catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };
  const same = (c: PaymentClaim, ls: InLine[]) => run(async () => {
    const x = await claimRequest<{ mark: TallyMark }>('tally_mark', ls.length === 1 ? { claimId: c.id, kind: 'same', lineId: ls[0].id } : { claimId: c.id, kind: 'same', lineIds: ls.map((l) => l.id) });
    say(`✓ ${c.carPlate ?? ''} · ${rm(c.amountCents)} same`, x.mark.id);
  });
  const wait = (c: PaymentClaim) => run(async () => {
    const x = await claimRequest<{ mark: TallyMark }>('tally_mark', { claimId: c.id, kind: 'wait', why });
    say(`${c.carPlate ?? ''} · waiting`, x.mark.id);
  });
  const reject = (c: PaymentClaim) => run(async () => {
    await claimRequest('tally_reject', { claimId: c.id, reason: why });
    say(`${c.carPlate ?? ''} · back to ${c.submittedBy ?? 'the salesman'}`);
  });
  const undo = (markId: string) => run(async () => { await claimRequest('tally_undo', { id: markId }); setToast(null); });
  const openSheet = (s: Sheet) => { setError(''); setWhy(''); setPickQ(''); if (s === 'pick') setTicks(chosen && r && chosen.claimId === r.id ? chosen.lineIds : []); setSheet(s); };
  const ago = (paid: string, d: string) => { const n = daysFrom(paid, d); return n === 0 ? 'Same day' : `${Math.abs(n)} day${Math.abs(n) > 1 ? 's' : ''} ${n > 0 ? 'later' : 'before'}`; };
  const moveMonth = (d: number) => { const i = months.indexOf(month) + d; if (i >= 0 && i < months.length) { setMonth(months[i]); setChosen(null); } };

  if (tallyQ.error) return <div className="tl"><p className="tl-err" role="alert">{tallyQ.error.message}</p><button type="button" className="tl-back" onClick={onClose}>‹ To check</button></div>;
  const loading = !tallyQ.data || !linesQ.data || !month;

  return <div className="tl">
    <div className="tl-top">
      <button type="button" className="tl-back" onClick={onClose}>‹ To check</button>
      <h1>Tally</h1>
      <div className="tl-mnav">
        <button type="button" className="tl-glass tl-arr" aria-label="Previous month" disabled={!month || months.indexOf(month) <= 0} onClick={() => moveMonth(-1)}>‹</button>
        <span className="tl-mname">{month ? monthName(month) : '…'}</span>
        <button type="button" className="tl-glass tl-arr" aria-label="Next month" disabled={!month || months.indexOf(month) >= months.length - 1} onClick={() => moveMonth(1)}>›</button>
      </div>
    </div>
    {onSide && <TallySwitch side="in" onSide={onSide} />}
    {onPart && <InSwitch part="receipts" onPart={onPart} />}
    {toast && !sheet && <div className="tl-toast" role="status"><span>{toast.text}</span>{toast.markId && director && <button type="button" disabled={busy} onClick={() => void undo(toast.markId!)}>Undo</button>}</div>}

    {loading ? <p className="tl-mut tl-center">Loading…</p> : <>
      <div className="tl-left"><b>{left.length}</b><span>receipts left · {checked} of {total} checked</span><div className="tl-prog"><i style={{ width: `${total ? Math.round(checked / total * 100) : 0}%` }} /></div></div>

      {!r ? <div className="tl-glass tl-card tl-done">
        <b>{total ? '✓' : '—'}</b>
        <div className="tl-big">{total ? `${monthName(month)} is done` : `No receipts in ${monthName(month)}`}</div>
        {total > 0 && <div className="tl-sub">{listOf('same').length} same · {listOf('wait').length} waiting · {rejectedHere.length} rejected</div>}
      </div> : <div className="tl-glass tl-card tl-split" key={r.id}>
        <div className="tl-info">
          <div className="tl-lbl"><i className="tl-dot y" />Receipt you approved</div>
          <div className="tl-who">{r.carPlate ?? 'Car'} · {r.carName}</div>
          <div className="tl-amt">{rm(r.amountCents)}</div>
          <div className="tl-cust"><span>Customer · on the car</span>{customerName || '—'}</div>
          <div className="tl-h">{r.submittedBy ?? 'Salesman'} picked</div>
          <dl>
            <dt>For</dt><dd>{PIECE_LABEL[r.piece]}</dd>
            <dt>How</dt><dd>{METHOD_LABEL[r.method]}</dd>
            <dt>Paid on</dt><dd>{day(r.paidOn)}</dd>
            {r.note && <><dt>Note</dt><dd>“{r.note}”</dd></>}
            <dt>Car</dt><dd>{r.carPlate ?? '—'}</dd>
            <dt>Sent on</dt><dd>{day(r.submittedAt.slice(0, 10))}</dd>
          </dl>
        </div>
        <div className="tl-view"><SlipView slip={slip && slip.claimId === r.id ? slip : null} /></div>
        <div className="tl-bank">
          <div className="tl-h g">Bank statement received</div>
          {line ? <>
            <div className="tl-amt">{rm(line.cents)}</div>
            <dl>
              <dt>Received</dt><dd>{day(line.date)}</dd>
              <dt>From</dt><dd>{line.who ?? lineTitle(line.text)}</dd>
              <dt>Line</dt><dd className="tl-raw">{line.text}</dd>
            </dl>
            <div className="tl-tags">
              {line.cents === r.amountCents ? <span>Same amount</span> : <span className="w">Part of {rm(line.cents)} · {rm((room.get(line.id) ?? 0) - r.amountCents)} left after this</span>}
              {daysFrom(r.paidOn, line.date) === 0 ? <span>Same day</span> : <span className="w">{Math.abs(daysFrom(r.paidOn, line.date))} day{Math.abs(daysFrom(r.paidOn, line.date)) > 1 ? 's' : ''} {daysFrom(r.paidOn, line.date) > 0 ? 'later' : 'before'}</span>}
              {chosen?.claimId === r.id && <span className="w">You picked</span>}
            </div>
          </> : several ? <>
            <div className="tl-amt">{rm(shown.reduce((s, l) => s + l.cents, 0))}</div>
            <div className="tl-parts">{shown.map((l) => <div key={l.id}><span><b>{l.who ?? lineTitle(l.text)}</b><small>{day(l.date)} · {ago(r.paidOn, l.date)}</small></span><span className="tl-a">{rm(l.cents)}</span></div>)}</div>
            <div className="tl-tags">
              {shown.reduce((s, l) => s + l.cents, 0) === r.amountCents ? <span>{shown.length} lines add up</span> : <span className="w">Parts of bigger lines</span>}
              {chosen?.claimId === r.id && <span className="w">You picked</span>}
            </div>
          </> : sameCount > 1
            ? <><div className="tl-none o">{sameCount} bank lines have {rm(r.amountCents)}</div><div className="tl-sub">Pick the right one</div></>
            : <><div className="tl-none">Not found in the bank</div><div className="tl-sub">{lastBankDay && r.paidOn > lastBankDay ? `Bank lines in the app go to ${day(lastBankDay)}` : 'No bank line with this amount'}</div></>}
        </div>
        {director ? <div className="tl-acts">
          {shown.length ? <><button type="button" className="tl-no" disabled={busy} onClick={() => openSheet('no')}>No</button><button type="button" className="tl-yes" disabled={busy} onClick={() => void same(r, shown)}>{busy ? 'Saving…' : '✓ Same'}</button></>
            : <><button type="button" className="tl-no" disabled={busy} onClick={() => openSheet('no')}>Other</button><button type="button" className="tl-yes" disabled={busy} onClick={() => openSheet('pick')}>Pick bank line</button></>}
        </div> : <p className="tl-mut">Only the Director answers.</p>}
        {error && !sheet && <p className="tl-err" role="alert">{error}</p>}
      </div>}

      <div className="tl-counts">
        <button type="button" className="tl-glass" onClick={() => openSheet('same')}><i className="tl-dot g" />Same {listOf('same').length}</button>
        <button type="button" className="tl-glass" onClick={() => openSheet('waiting')}><i className="tl-dot o" />Waiting {listOf('wait').length}</button>
        <button type="button" className="tl-glass" onClick={() => openSheet('rejected')}><i className="tl-dot r" />Rejected {rejectedHere.length}</button>
      </div>
    </>}

    {sheet && <div className="tl-veil" onClick={(e) => { if (e.target === e.currentTarget && !busy) setSheet(null); }}>
      <div className="tl-glass tl-sheet" role="dialog" aria-label="Tally">
        {sheet === 'no' && r && <>
          <h2>{shown.length ? 'Not this bank line?' : 'What now?'}</h2><p className="tl-m">{r.carPlate} · {rm(r.amountCents)}</p>
          <button type="button" className="tl-opt" onClick={() => openSheet('pick')}><span className="tl-ic">⇄</span><span><b>Pick another bank line</b><small>One line, or tick several that add up</small></span></button>
          <button type="button" className="tl-opt" onClick={() => openSheet('wait')}><span className="tl-ic">⏳</span><span><b>Not in bank yet</b><small>Keep it waiting</small></span></button>
          <button type="button" className="tl-opt red" onClick={() => openSheet('reject')}><span className="tl-ic">↩</span><span><b>Reject this payment</b><small>Back to {r.submittedBy ?? 'the salesman'} to send a correct one</small></span></button>
        </>}
        {sheet === 'pick' && r && (() => {
          // Ticked lines stay on the list while searching.
          const found = pickList(r, inLines, room, pickQ, day);
          const list = [...ticks.map((id) => lineById.get(id)).filter((l): l is InLine => !!l && !found.some((f) => f.id === l.id)), ...found];
          const fit = ticksFit(r, ticks, room);
          const gap = r.amountCents - fit.sum;
          const toggle = (id: string) => setTicks((t) => t.includes(id) ? t.filter((x) => x !== id) : t.length >= 6 ? t : [...t, id]);
          return <>
            <button type="button" className="tl-backs" onClick={() => openSheet('no')}>‹ Back</button>
            <h2>Pick the bank line</h2><p className="tl-m">{pickQ ? 'Search' : 'Near the date'} · {r.carPlate} {rm(r.amountCents)} · {day(r.paidOn)}</p>
            <input className="tl-field" placeholder="Search amount, name or date" value={pickQ} onChange={(e) => setPickQ(e.target.value)} autoFocus />
            {list.map((l) => {
              const free = room.get(l.id) ?? 0, on = ticks.includes(l.id);
              return <button type="button" key={l.id} className={`tl-row tl-tick${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(l.id)}>
                <i className="tl-box">{on ? '✓' : ''}</i>
                <span><b>{l.who ?? lineTitle(l.text)}</b><small>{day(l.date)}{free < l.cents ? <> · <em>{rm(free)} left of {rm(l.cents)}</em></> : l.cents > r.amountCents ? <> · <em>bigger line</em></> : null}</small></span>
                <span className="tl-a">{rm(free < l.cents ? free : l.cents)}</span></button>;
            })}
            {!list.length && <p className="tl-m">Nothing found · try another amount</p>}
            <div className="tl-sum">
              <span>{ticks.length ? <>Ticked <b>{rm(fit.sum)}</b> of {rm(r.amountCents)}{!fit.ok && ticks.length > 1 ? <em>{gap > 0 ? ` · ${rm(gap)} short` : ` · ${rm(-gap)} too much`}</em> : !fit.ok ? <em> · too small</em> : null}</> : <>Tick one line, or several that add up to {rm(r.amountCents)}</>}</span>
              <button type="button" className="tl-go" disabled={!fit.ok} onClick={() => { setChosen({ claimId: r.id, lineIds: ticks }); setSheet(null); }}>{ticks.length > 1 ? `Use ${ticks.length} lines` : 'Use this line'}</button>
            </div>
          </>;
        })()}
        {sheet === 'wait' && r && <>
          <button type="button" className="tl-backs" onClick={() => openSheet('no')}>‹ Back</button>
          <h2>Not in bank yet</h2><p className="tl-m">Why?</p>
          <div className="tl-chips">{WAIT_WHY.map((x) => <button type="button" key={x} className={why === x ? 'on' : ''} onClick={() => setWhy(x)}>{x}</button>)}</div>
          {error && <p className="tl-err" role="alert">{error}</p>}
          <button type="button" className="tl-go" disabled={!why || busy} onClick={() => void wait(r)}>{busy ? 'Saving…' : 'Keep waiting'}</button>
        </>}
        {sheet === 'reject' && r && <>
          <button type="button" className="tl-backs" onClick={() => openSheet('no')}>‹ Back</button>
          <h2>Reject · back to {r.submittedBy ?? 'the salesman'}</h2>
          <p className="tl-m">{r.carPlate} · {rm(r.amountCents)} comes off the car and its books entry is undone, until a correct one is sent and approved.</p>
          <div className="tl-chips">{REJECT_WHY.map((x) => <button type="button" key={x} className={why === x ? 'on' : ''} onClick={() => setWhy(x)}>{x}</button>)}</div>
          {error && <p className="tl-err" role="alert">{error}</p>}
          <button type="button" className="tl-go red" disabled={!why || busy} onClick={() => void reject(r)}>{busy ? 'Saving…' : 'Reject · send back'}</button>
        </>}
        {(sheet === 'same' || sheet === 'waiting' || sheet === 'rejected') && (() => {
          const list = sheet === 'rejected' ? rejectedHere : listOf(sheet === 'same' ? 'same' : 'wait');
          return <>
            <h2>{sheet === 'same' ? 'Same' : sheet === 'waiting' ? 'Waiting' : 'Rejected'} · {list.length}</h2>
            <p className="tl-m">{monthName(month)}{sheet === 'rejected' ? ' · sent back to the salesman' : ' · Undo puts it back in the pile'}</p>
            {error && <p className="tl-err" role="alert">{error}</p>}
            {list.map((c) => {
              const m = sheet === 'rejected' ? rejected.get(c.id)! : byClaim.get(c.id)!;
              const ls = m.kind === 'same' ? markLines(m, claims).map((x) => lineById.get(x.lineId)).filter((l): l is InLine => !!l) : [];
              return <div key={c.id} className="tl-row">
                <span><b>{c.carPlate} · {c.submittedBy}</b><small>{ls.length ? '= ' + ls.map((l) => `${l.who ?? lineTitle(l.text)} · ${day(l.date)}`).join(' + ') : m.why}</small></span>
                <span className="tl-rowr"><span className="tl-a">{rm(c.amountCents)}</span>{sheet !== 'rejected' && director && <button type="button" className="tl-small" disabled={busy} onClick={() => void undo(m.id)}>Undo</button>}</span>
              </div>;
            })}
            {!list.length && <p className="tl-m">None yet</p>}
          </>;
        })()}
      </div>
    </div>}
  </div>;
}

/** The salesman's slip, in place: picture or PDF, with zoom (buttons, wheel, pinch, double-tap) and drag. */
function SlipView({ slip }: { slip: Slip | null }) {
  const [z, setZ] = useState(1), [pos, setPos] = useState({ x: 0, y: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const url = slip && 'url' in slip ? slip.url : '';
  useEffect(() => { setZ(1); setPos({ x: 0, y: 0 }); }, [url]);
  const zoom = (next: number) => { const v = Math.min(4, Math.max(1, Math.round(next * 100) / 100)); setZ(v); if (v === 1) setPos({ x: 0, y: 0 }); };
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); setZ((v) => { const n = Math.min(4, Math.max(1, v + (e.deltaY < 0 ? 0.25 : -0.25))); if (n === 1) setPos({ x: 0, y: 0 }); return n; }); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [url]);
  const down = (e: React.PointerEvent) => {
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) { const [a, b] = [...pts.current.values()]; pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), z }; drag.current = null; }
    else if (z > 1) { drag.current = { x: e.clientX - pos.x, y: e.clientY - pos.y }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }
  };
  const move = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2 && pinch.current) { const [a, b] = [...pts.current.values()]; zoom(pinch.current.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.d); return; }
    if (drag.current) setPos({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y });
  };
  const up = (e: React.PointerEvent) => { pts.current.delete(e.pointerId); if (pts.current.size < 2) pinch.current = null; drag.current = null; };

  return <>
    <div ref={stage} className={`tl-stage${z > 1 ? ' zoomed' : ''}`} style={{ touchAction: z > 1 ? 'none' : 'pan-y' }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => zoom(z > 1 ? 1 : 2.5)}>
      {!slip ? <p className="tl-mut">Loading slip…</p>
        : 'error' in slip ? <p className="tl-err">Could not load the slip.</p>
        : <div className="tl-paper" style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${z})` }}>
          {slip.pdf ? <iframe title="Slip" src={slip.url + '#toolbar=0&view=FitH'} /> : <img src={slip.url} alt="Payment slip" draggable={false} />}
          {slip.pdf && <div className="tl-cover" />}
        </div>}
    </div>
    <div className="tl-vbar">
      <button type="button" aria-label="Zoom out" onClick={() => zoom(z - 0.5)}>−</button>
      <span>{Math.round(z * 100)}%</span>
      <button type="button" aria-label="Zoom in" onClick={() => zoom(z + 0.5)}>+</button>
      <i />
      <button type="button" className="tl-fit" onClick={() => zoom(1)}>Fit</button>
    </div>
  </>;
}
