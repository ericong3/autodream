// Accounting > To check > Tally > Money in > Other (Director). Every bank line coming in that no
// salesman receipt took, one at a time: customer (for a car), top up (their money we paid on), loan payout,
// dealer paid us, refund, garage, deposit back, director put in, investor / dealer, other, or not
// sure yet. "Top up" ties to the money out it was paid on with.
// With a car (customer, loan payout, dealer paid us) the money goes on the car in the same save:
// Link money already on the car (same amount, not tied yet), or Add it as money received on the bank
// date (books too). Undo takes it back. Other answers only save the answer.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { claimRequest } from '../lib/paymentClaims';
import { moneyRequest, type MoneyEntry } from '../lib/moneyReceived';
import { dealFor } from '../lib/moneyGaps';
import { loadLines } from '../lib/bankCheckLines';
import { findCars, outMonths, type OutAnswer } from '../lib/tallyOut';
import {
  IN_LABEL, IN_SECTIONS, carMoney, carPayRows, plateInText, IN_WAIT_WHY, inFromDraft, inQueue, mayHaveCar, needsCar, openTies, tieKind, tieMatch,
  type InAnswer, type InKind, type InLine, type InProposal, type PayRow, type Tie,
} from '../lib/tallyIn';
import { TallySwitch } from './TallySwitch';
import { PickList } from './TallyOut';
import './tally.css';

const rm = (c: number) => formatCents(Math.abs(c)).replace('RM ', '');
const day = (d: string) => new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Could not save. Try again.');
type Sheet = null | 'pick' | 'car' | 'wait' | 'l-done' | 'l-wait';
type Pick = { lineId: string; p: InProposal };

export function InSwitch({ part, onPart }: { part: 'receipts' | 'other'; onPart: (p: 'receipts' | 'other') => void }) {
  return <div className="tl-sub2"><div>
    <button type="button" aria-pressed={part === 'receipts'} className={part === 'receipts' ? 'on' : ''} onClick={() => onPart('receipts')}>Receipts</button>
    <button type="button" aria-pressed={part === 'other'} className={part === 'other' ? 'on' : ''} onClick={() => onPart('other')}>Other</button>
  </div></div>;
}

export default function TallyOtherIn({ onClose, onSide, onPart }: { onClose: () => void; onSide: (s: 'in' | 'out') => void; onPart: (p: 'receipts' | 'other') => void }) {
  const me = useStore((s) => s.currentUser);
  const cars = useStore((s) => s.cars), payments = useStore((s) => s.payments), customers = useStore((s) => s.customers);
  const director = me?.role === 'director';
  const inQ = useInvestorQuery(me ? `tally-in-other:${me.id}` : null, () => claimRequest<{ answers: InAnswer[]; receiptLines: string[] }>('oin_list'));
  const outQ = useInvestorQuery(me ? `tally-out:${me.id}` : null, () => claimRequest<{ answers: OutAnswer[]; heldTies?: { outId: string; inId: string; cents: number }[] }>('out_list'));
  const linesQ = useInvestorQuery(me ? `tally-lines:${me.id}` : null, async () => { const r = await loadLines(); return [...r.history, ...r.lines]; });
  const [month, setMonth] = useState(''), [pos, setPos] = useState(0);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [kind, setKind] = useState<InKind | ''>(''), [carId, setCarId] = useState(''), [tieId, setTieId] = useState(''), [note, setNote] = useState(''), [q, setQ] = useState(''), [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [chose, setChose] = useState<{ key: string; v: string } | null>(null); // which of the car's money this line is: entry id, 'flag' or 'add'
  const [toast, setToast] = useState<{ text: string; id?: string } | null>(null);

  const answers = useMemo(() => inQ.data?.answers ?? [], [inQ.data]);
  const byLine = useMemo(() => new Map(answers.map((a) => [a.lineId, a])), [answers]);
  const receipt = useMemo(() => new Set(inQ.data?.receiptLines ?? []), [inQ.data]);

  const carRows = useMemo(() => cars.map((c) => ({ id: c.id, plate: (c.carPlate ?? '').toUpperCase(), name: [c.make, c.model, c.year].filter(Boolean).join(' ') })), [cars]);
  const carById = useMemo(() => new Map(carRows.map((c) => [c.id, c])), [carRows]);
  const carIdOfPlate = useMemo(() => { const m = new Map(carRows.filter((c) => c.plate).map((c) => [c.plate.replace(/[^A-Z0-9]/g, ''), c.id])); return (p: string) => m.get(p.toUpperCase().replace(/[^A-Z0-9]/g, '')); }, [carRows]);
  const buyerOf = (id: string) => { const c = cars.find((x) => x.id === id); return c ? dealFor(c, customers)?.buyer ?? '' : ''; };
  const payCar = useMemo(() => new Map(payments.map((p) => [p.id, p.carId])), [payments]);

  const { lines, all, drafts } = useMemo(() => {
    const lines: InLine[] = [], all = new Map<string, InLine>(), drafts = new Map<string, { kind?: string; car?: string; type?: string; note?: string }>();
    for (const l of linesQ.data ?? []) {
      const d = l.details as { who?: string; memo?: string; ref?: string; answer?: { kind?: string; car?: string; type?: string; note?: string } };
      const text = [l.text, d.memo, d.ref].filter((x) => typeof x === 'string' && x.trim()).join(' ');
      const row = { id: l.id, date: l.date, cents: Math.abs(l.cents), text, who: typeof d.who === 'string' && d.who.trim() ? d.who.trim() : undefined };
      all.set(l.id, row);
      if (l.cents > 0) { lines.push(row); if (d.answer) drafts.set(l.id, d.answer); }
    }
    const seq = new Map((linesQ.data ?? []).map((l) => [l.id, l.details.seq ?? 0]));
    lines.sort((a, b) => a.date.localeCompare(b.date) || (seq.get(a.id) ?? 0) - (seq.get(b.id) ?? 0));
    return { lines, all, drafts };
  }, [linesQ.data]);
  const ties = useMemo(() => openTies(outQ.data?.answers ?? [], answers, (id) => all.get(id)?.cents), [outQ.data, answers, all]);
  const others = useMemo(() => lines.filter((l) => !receipt.has(l.id)), [lines, receipt]);

  const months = useMemo(() => outMonths(new Date().toISOString().slice(0, 10)), []);
  const answered = useMemo(() => new Set(byLine.keys()), [byLine]);
  const ready = !!inQ.data && !!outQ.data && !!linesQ.data;
  useEffect(() => {
    if (month || !ready) return;
    setMonth(months.find((m) => inQueue(others, answered, m).length) ?? months[months.length - 1]);
  }, [month, ready, months, others, answered]);

  const left = month ? inQueue(others, answered, month) : [];
  const inMonth = others.filter((l) => l.date.startsWith(month));
  const at = left.length ? ((pos % left.length) + left.length) % left.length : 0;
  const l = left[at] ?? null;
  const base: InProposal | null = !l ? null : pick?.lineId === l.id ? pick.p : tieMatch(l, ties) ?? inFromDraft(drafts.get(l.id), carIdOfPlate);
  // The car: what you picked, else the plate written on the bank line, else the old Bank check answer.
  const plateCar = l ? plateInText(l.text, carRows) : undefined;
  const oldCar = l ? inFromDraft(drafts.get(l.id), carIdOfPlate)?.carId : undefined;
  const proposal: InProposal | null = base && mayHaveCar(base.kind) && pick?.lineId !== l?.id && plateCar && base.carId !== plateCar ? { ...base, carId: plateCar } : base;
  const carWhy = !l || !proposal?.carId ? '' : pick?.lineId === l.id ? 'you picked' : proposal.carId === plateCar ? 'plate is on the bank line' : proposal.from === 'draft' ? 'old Bank check answer' : '';
  // The car's payments: what this bank line can link to.
  const moneyCar = sheet === 'pick' ? (carMoney(kind) && carId ? carId : '') : proposal && carMoney(proposal.kind) && proposal.carId ? proposal.carId : '';
  const carMoneyQ = useInvestorQuery(moneyCar ? `tally-car-money:${moneyCar}` : null, () => moneyRequest<{ entries: MoneyEntry[] }>('list', { carId: moneyCar }));
  const mCar = moneyCar ? cars.find((c) => c.id === moneyCar) : undefined;
  const mDeal = useMemo(() => (mCar ? dealFor(mCar, customers) : null), [mCar, customers]);
  const mKind = sheet === 'pick' ? kind : proposal?.kind ?? '';
  const payRows = l && mCar && carMoneyQ.data ? carPayRows({ carId: mCar.id, kind: mKind, entries: carMoneyQ.data.entries, answers, lineDate: (id) => all.get(id)?.date,
    loan: mDeal?.deal.loan ?? null, loanTicked: mCar.disbursementStatus === 'disbursed' || !!mCar.moneyReceived }) : [];
  const openPays = payRows.filter((p) => !p.full);
  const mKey = l ? `${l.id}:${moneyCar}:${mKind}` : '';
  const auto = !l ? 'add' : openPays.find((p) => p.cents !== null && p.cents - p.links.reduce((s, x) => s + x.cents, 0) === l.cents)?.v ?? openPays.find((p) => p.v === 'flag')?.v ?? openPays[0]?.v ?? 'add';
  const choice = chose?.key === mKey && (chose.v === 'add' || openPays.some((p) => p.v === chose.v)) ? chose.v : auto;
  const chosen = openPays.find((p) => p.v === choice);
  const onCar = chosen && chosen.v !== 'flag' ? { id: chosen.v } : null;
  const linkText = !l ? '' : choice === 'add' ? `Add ${rm(l.cents)} to ${mCar?.carPlate ?? 'the car'}` : `Link to ${mCar?.carPlate ?? 'the car'} · ${chosen?.title ?? ''}`;
  const moneyWait = !!moneyCar && !carMoneyQ.data;

  const who = (x: InLine) => x.who ?? x.text.slice(0, 40);
  const tieOf = (id?: string | null) => (outQ.data?.answers ?? []).find((o) => o.id === id);
  const tieText = (t: Tie | OutAnswer | undefined) => {
    if (!t) return '';
    const o = 'bills' in t ? t : tieOf(t.id);
    const ol = o ? all.get(o.lineId) : undefined;
    if (o?.kind === 'general') return [o.group ?? 'Deposit', ol ? rm(ol.cents) : '', ol ? day(ol.date) : '', ol ? who(ol) : '', o.note ?? ''].filter(Boolean).join(' · ');
    const b = o?.bills[0]?.id ?? '';
    const cid = b.startsWith('buy:') ? b.slice(4) : payCar.get(b);
    const plate = (cid && carById.get(cid)?.plate) || o?.adds[0] && carById.get(o.adds[0].carId)?.plate || '';
    return [plate, ol ? who(ol) : '', ol ? day(ol.date) : ''].filter(Boolean).join(' · ');
  };
  const said = (p: { kind: InKind; carId?: string | null; note?: string | null }) =>
    [IN_LABEL[p.kind], p.carId ? carById.get(p.carId)?.plate : '', p.note].filter(Boolean).join(' · ');

  const say = (text: string, id?: string) => {
    setToast({ text, id });
    window.clearTimeout((say as unknown as { t?: number }).t);
    (say as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), 5000);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); await inQ.reload(); setSheet(null); setPick(null); setWhy(''); setNote(''); }
    catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };
  const save = (x: InLine, p: InProposal) => run(async () => {
    const withMoney = !!p.carId && carMoney(p.kind);
    const body = { lineId: x.id, kind: p.kind, ...(p.carId && mayHaveCar(p.kind) ? { carId: p.carId } : {}), ...(p.tieId && tieKind(p.kind) ? { tieId: p.tieId } : {}), ...(p.note?.trim() ? { note: p.note.trim().slice(0, 300) } : {}),
      ...(withMoney && choice !== 'flag' ? { money: onCar ? { link: onCar.id } : { add: true } } : {}) };
    const r = await claimRequest<{ answer: InAnswer }>('oin_mark', body);
    const plate = p.carId ? carById.get(p.carId)?.plate : '';
    say(`✓ ${who(x)} · ${IN_LABEL[p.kind]}${withMoney ? ` · ${r.answer.moneyMade ? 'added to' : 'linked to'} ${plate}${choice === 'flag' ? ' loan' : ''}` : ''}`, r.answer.id);
    void carMoneyQ.reload();
  });
  const wait = (x: InLine) => run(async () => { const r = await claimRequest<{ answer: InAnswer }>('oin_mark', { lineId: x.id, kind: 'wait', why }); say(`${who(x)} · waiting`, r.answer.id); });
  const undo = (id: string) => run(async () => { await claimRequest('oin_undo', { id }); setToast(null); void carMoneyQ.reload(); });
  const open = (s: Sheet) => {
    setError(''); setQ(''); setWhy('');
    if (s === 'pick') { setKind(proposal?.kind ?? ''); setCarId(proposal?.carId ?? ''); setTieId(proposal?.tieId ?? ''); setNote(proposal?.note ?? ''); }
    setSheet(s);
  };
  const moveMonth = (d: number) => { const i = months.indexOf(month) + d; if (i >= 0 && i < months.length) { setMonth(months[i]); setPos(0); setPick(null); } };

  const err = inQ.error ?? outQ.error;
  if (err) return <div className="tl"><p className="tl-err" role="alert">{err.message}</p><button type="button" className="tl-back" onClick={onClose}>‹ To check</button></div>;
  const loading = !ready || !month;
  const checked = inMonth.length - left.length;
  const doneN = inMonth.filter((x) => { const a = byLine.get(x.id); return a && a.kind !== 'wait'; }).length;
  const waitN = inMonth.filter((x) => byLine.get(x.id)?.kind === 'wait').length;

  // The pick sheet: what is still needed before Save.
  const myTies = l && kind && tieKind(kind) ? ties.filter((t) => t.kind === tieKind(kind) && t.openCents >= l.cents) : [];
  const canSave = !!l && !!kind && kind !== 'wait' && (!needsCar(kind) || !!carId) && (kind !== 'passed_on' || !!tieId) && (kind !== 'other' || !!note.trim());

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
    <TallySwitch side="in" onSide={onSide} />
    <InSwitch part="other" onPart={onPart} />
    {toast && !sheet && <div className="tl-toast" role="status"><span>{toast.text}</span>{toast.id && director && <button type="button" disabled={busy} onClick={() => void undo(toast.id!)}>Undo</button>}</div>}

    {loading ? <p className="tl-mut tl-center">Loading…</p> : <>
      <div className="tl-left"><b>{left.length}</b><span>left · {checked} of {inMonth.length} checked</span><div className="tl-prog"><i style={{ width: `${inMonth.length ? Math.round(checked / inMonth.length * 100) : 0}%` }} /></div></div>

      {!l ? <div className="tl-glass tl-card tl-done tl-one">
        <b>{inMonth.length ? '✓' : '—'}</b>
        <div className="tl-big">{inMonth.length ? `${monthName(month)} other money in is done` : `No other money in for ${monthName(month)}`}</div>
        {inMonth.length > 0 && <div className="tl-sub">{doneN} answered · {waitN} waiting</div>}
      </div> : <div className="tl-glass tl-card tl-one" key={l.id}>
        <div className="tl-lbl"><i className="tl-dot g" />Paid in · bank statement</div>
        <div className="tl-who">{who(l)}</div>
        <div className="tl-amt">{rm(l.cents)}</div>
        <dl><dt>Paid on</dt><dd>{day(l.date)}</dd><dt>Line</dt><dd className="tl-raw">{l.text}</dd></dl>

        {proposal ? <>
          <div className="tl-h g">{proposal.from === 'tie' ? 'Ties to money out' : 'You said before'}</div>
          <div className="tl-amt tl-grp">{IN_LABEL[proposal.kind]}</div>
          {proposal.note && <div className="tl-sub">“{proposal.note}”</div>}
          {mayHaveCar(proposal.kind) && <CarBox car={proposal.carId ? carById.get(proposal.carId) : undefined} buyer={proposal.carId ? buyerOf(proposal.carId) : ''} why={carWhy}
            old={oldCar && oldCar !== proposal.carId ? carById.get(oldCar)?.plate ?? '' : ''} onChange={director ? () => { setQ(''); setSheet('car'); } : undefined} />}
          {moneyCar && <MoneyBox wait={moneyWait} rows={payRows} choice={choice} onPick={(v) => setChose({ key: mKey, v })} cents={l.cents} date={l.date} />}
          {proposal.tieId && <TieBox text={tieText(tieOf(proposal.tieId))} open={ties.find((t) => t.id === proposal.tieId)?.openCents ?? 0} cents={l.cents} />}
          <div className="tl-tags">{proposal.from === 'draft' ? <span className="w">From Bank check</span> : proposal.from === 'tie' ? <span>Same amount</span> : null}</div>
        </> : <div className="tl-h g">What was it?</div>}

        {director ? (proposal ? <div className="tl-acts">
          <button type="button" className="tl-no" disabled={busy} onClick={() => open('pick')}>No</button>
          <button type="button" className="tl-yes" disabled={busy || moneyWait} onClick={() => void save(l, proposal)}>{busy ? 'Saving…' : moneyCar ? linkText : '✓ Same'}</button>
        </div> : <button type="button" className="tl-go" disabled={busy} onClick={() => open('pick')}>Choose</button>) : <p className="tl-mut">Only the Director answers.</p>}
        {director && <button type="button" className="tl-later" onClick={() => open('wait')}>Not sure yet</button>}
        {left.length > 1 && <div className="tl-step">
          <button type="button" onClick={() => { setPos(at - 1); setPick(null); }}>‹ Prev</button>
          <span>{at + 1} of {left.length}</span>
          <button type="button" onClick={() => { setPos(at + 1); setPick(null); }}>Next ›</button>
        </div>}
        {error && !sheet && <p className="tl-err" role="alert">{error}</p>}
      </div>}

      <div className="tl-counts">
        <button type="button" className="tl-glass" onClick={() => open('l-done')}><i className="tl-dot g" />Answered {doneN}</button>
        <button type="button" className="tl-glass" onClick={() => open('l-wait')}><i className="tl-dot o" />Waiting {waitN}</button>
      </div>
    </>}

    {sheet && <div className="tl-veil" onClick={(e) => { if (e.target === e.currentTarget && !busy) setSheet(null); }}>
      <div className="tl-glass tl-sheet" role="dialog" aria-label="Other money in">
        {sheet === 'pick' && l && <>
          <h2>What was it?</h2><p className="tl-m">{who(l)} · {rm(l.cents)} · {day(l.date)}</p>
          {IN_SECTIONS.map(([name, rows]) => <div key={name || 'last'}>
            <p className="tl-sec">{name || ' '}</p>
            <PickList rows={rows} value={kind} onPick={(v) => { setKind(v as InKind); const same = v === 'deposit_back' && l ? ties.filter((x) => x.kind === 'deposit' && x.openCents === l.cents) : []; setTieId(same.length === 1 ? same[0].id : ''); }} label={(v) => IN_LABEL[v as InKind]} />
          </div>)}

          {kind && mayHaveCar(kind) && <>
            <p className="tl-lab">Car{needsCar(kind) ? '' : ' (if any)'}</p>
            {carId ? <div className="tl-row tl-tick on"><i className="tl-box">✓</i><span><b>{carById.get(carId)?.plate}</b><small>{carById.get(carId)?.name}</small></span><button type="button" className="tl-small" onClick={() => setCarId('')}>Change</button></div> : <>
              <input className="tl-field" placeholder="Search plate or car" value={q} onChange={(e) => setQ(e.target.value)} />
              {q.trim() && findCars(carRows.filter((c) => c.plate), q).slice(0, 6).map((c) => <button type="button" key={c.id} className="tl-row" onClick={() => { setCarId(c.id); setQ(''); }}><span><b>{c.plate}</b><small>{c.name}</small></span>›</button>)}
            </>}
          </>}

          {moneyCar && <MoneyBox wait={moneyWait} rows={payRows} choice={choice} onPick={(v) => setChose({ key: mKey, v })} cents={l.cents} date={l.date} />}

          {kind && tieKind(kind) && <>
            <p className="tl-lab">{kind === 'passed_on' ? 'Top up paid in' : kind === 'deposit_back' ? 'Which deposit came back?' : 'Closes (if any)'}</p>
            {myTies.length ? <PickList rows={myTies.map((t) => [t.id, `${rm(t.openCents)} open`])} value={tieId} onPick={(v) => setTieId(v === tieId && kind !== 'passed_on' ? '' : v)} label={(v) => tieText(ties.find((t) => t.id === v))} />
              : <p className="tl-m">{kind === 'passed_on' ? 'None open. In Money out, tick the car’s bills and pick Top up for the extra first.' : kind === 'deposit_back' ? 'No deposit waiting to come back. Save without one.' : 'No “to get back” open. Save without one.'}</p>}
          </>}

          <input className="tl-field tl-gap" placeholder={kind === 'other' ? 'What was it?' : 'Note (optional)'} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          {error && <p className="tl-err" role="alert">{error}</p>}
          <div className="tl-foot"><button type="button" className="tl-go" disabled={!canSave || busy || moneyWait} onClick={() => { if (kind && kind !== 'wait') void save(l, { kind, ...(carId ? { carId } : {}), ...(tieId ? { tieId } : {}), ...(note.trim() ? { note } : {}), from: 'draft' }); }}>{busy ? 'Saving…' : moneyCar ? linkText : kind ? `Save · ${IN_LABEL[kind]}` : 'Save'}</button></div>
        </>}

        {sheet === 'car' && l && <>
          <h2>Change car</h2><p className="tl-m">{who(l)} · {rm(l.cents)} · {day(l.date)}</p>
          <input className="tl-field" placeholder="Search plate or car" aria-label="Search plate or car" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          {q.trim() && findCars(carRows.filter((c) => c.plate), q).slice(0, 8).map((c) => <button type="button" key={c.id} className={'tl-row' + (c.id === proposal?.carId ? ' tl-tick on' : '')} onClick={() => {
            if (proposal) setPick({ lineId: l.id, p: { ...proposal, carId: c.id } }); setQ(''); setSheet(null); }}><span><b>{c.plate}</b><small>{[c.name, buyerOf(c.id)].filter(Boolean).join(' · ')}</small></span>›</button>)}
          {oldCar && <p className="tl-m">Old Bank check answer: {carById.get(oldCar)?.plate}</p>}
        </>}

        {sheet === 'wait' && l && <>
          <h2>Not sure yet</h2><p className="tl-m">Why?</p>
          <PickList rows={IN_WAIT_WHY.map((x) => [x])} value={why} onPick={setWhy} />
          {error && <p className="tl-err" role="alert">{error}</p>}
          <div className="tl-foot"><button type="button" className="tl-go" disabled={!why || busy} onClick={() => void wait(l)}>{busy ? 'Saving…' : 'Keep waiting'}</button></div>
        </>}

        {(sheet === 'l-done' || sheet === 'l-wait') && (() => {
          const list = inMonth.filter((x) => { const a = byLine.get(x.id); return a && (sheet === 'l-wait') === (a.kind === 'wait'); });
          return <>
            <h2>{sheet === 'l-wait' ? 'Waiting' : 'Answered'} · {list.length}</h2>
            <p className="tl-m">{monthName(month)} · Undo puts it back in the pile</p>
            {error && <p className="tl-err" role="alert">{error}</p>}
            {list.map((x) => {
              const a = byLine.get(x.id)!;
              return <div key={x.id} className="tl-row">
                <span><b>{who(x)} · {day(x.date)}</b><small>{a.kind === 'wait' ? a.why : said(a) + (a.tieId ? ` · ${tieText(tieOf(a.tieId))}` : '')}</small>{a.kind === 'held' && (() => { const given = (outQ.data?.heldTies ?? []).filter((h) => h.inId === a.id).reduce((s, h) => s + Number(h.cents), 0); return <small className="tl-depst">{given >= a.cents ? <><i className="tl-dot g" /> given back ✓ · owes 0</> : given > 0 ? <><i className="tl-dot o" /> {rm(a.cents - given)} still to give back</> : <><i className="tl-dot o" /> to give back</>}</small>; })()}</span>
                <span className="tl-rowr"><span className="tl-a">{rm(x.cents)}</span>{director && <button type="button" className="tl-small" disabled={busy} onClick={() => void undo(a.id)}>Undo</button>}</span>
              </div>;
            })}
            {!list.length && <p className="tl-m">None yet</p>}
          </>;
        })()}
      </div>
    </div>}
  </div>;
}

function TieBox({ text, open, cents }: { text: string; open: number; cents: number }) {
  const rest = open - cents;
  return <div className="tl-tie">
    <b>{text}</b>
    <div><span>Top up</span><span>{rm(open)}</span></div>
    <div><span>This money in</span><span>− {rm(cents)}</span></div>
    <div><span>Left</span><span className={rest === 0 ? 'tl-ok' : ''}>{rest === 0 ? '✓ 0.00' : rm(rest)}</span></div>
  </div>;
}

/** The car's payments for this bank line: link to one, or add new. Full ones (bank lines add up) are greyed. */
function MoneyBox({ wait, rows, choice, onPick, cents, date }: { wait: boolean; rows: PayRow[]; choice: string; onPick: (v: string) => void; cents: number; date: string }) {
  if (wait) return <p className="tl-m">Checking the car…</p>;
  const one = (p: PayRow) => {
    const on = !p.full && choice === p.v;
    const linked = p.links.reduce((s, x) => s + x.cents, 0);
    const left = p.cents !== null ? p.cents - linked : null;
    const gap = !p.full && left !== null && left !== cents ? (left > cents ? ` · ${rm(left - cents)} more to come` : ` · ${rm(cents - left)} more than left`) : '';
    const trail = p.links.map((x) => `✓ bank ${x.on ? day(x.on) : ''} ${rm(x.cents)}`).join(' · ');
    return <button type="button" key={p.v} disabled={p.full} className={'tl-row tl-tick' + (on ? ' on' : '') + (p.full ? ' tl-off' : '')} aria-pressed={on} onClick={() => onPick(p.v)}>
      <i className="tl-box">{on ? '✓' : ''}</i><span><b>{p.title}</b>
        {p.links.length > 0 && <small className="tl-okt">{trail}{p.full ? ' · full' : left !== null ? ` · ${rm(left)} left` : ''}</small>}
        {!p.full && <small><i className="tl-dot o" /> {p.links.length ? 'can take this line too' : p.sub}{gap}</small>}</span>
      <span className="tl-a">{p.cents !== null ? rm(p.cents) : ''}</span></button>;
  };
  return <div className="tl-money">
    <p className="tl-lab">Which payment is this?</p>
    {rows.map(one)}
    {one({ v: 'add', title: 'None of these · add new', sub: `${day(date)} · from the bank line`, cents, links: [], full: false })}
  </div>;
}

/** The car this bank line goes to: big, with its buyer, why it was picked, and Change car. */
function CarBox({ car, buyer, why, old, onChange }: { car?: { plate: string; name: string }; buyer: string; why: string; old: string; onChange?: () => void }) {
  return <div className="tl-carbox">
    <div><b>{car?.plate ?? 'No car yet'}</b><small>{car ? [car.name, buyer && `buyer ${buyer}`].filter(Boolean).join(' · ') : 'Pick the car'}</small>
      {why && <small className={why === 'old Bank check answer' ? 'tl-warnt' : 'tl-okt'}>{why === 'old Bank check answer' ? '' : '✓ '}{why}</small>}{old && <small className="tl-warnt">Old Bank check answer: {old}</small>}</div>
    {onChange && <button type="button" className="tl-small" onClick={onChange}>{car ? 'Change car' : 'Pick car'}</button>}
  </div>;
}
