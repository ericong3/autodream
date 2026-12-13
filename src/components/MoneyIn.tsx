// Accounting > To check. Money in: the salesmen's payments, one car at a time.
// Taps are only ticks. Nothing is saved until "Save car" on the check screen;
// then each payment is confirmed (money in the bank + books) or sent back.
// Undo puts the whole car back (money undone the normal way, payments waiting).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { companyBankRequest } from '../lib/companyBankPayments';
import { formatCents, type Bank } from '../lib/investorFinance';
import { PIECE_LABEL, METHOD_LABEL, claimRequest, type PaymentClaim } from '../lib/paymentClaims';
import { carSum, carsToCheck, customerPartCents, isDay, savePlan, sentDay, type Answer, type CarSum, type CarToCheck, type Item } from '../lib/moneyIn';
import { bookingCustomerOf, bookingDealOf, dealCustomerOf, moneyDealOf } from '../lib/customerMoney';
import { companyCollectionBalance } from '../lib/companyBankReceipts';
import type { MoneyLine, OwedIn } from '../lib/soldCarPage';
import { customerInCents } from '../lib/moneyGaps';
import { useMoneyGaps } from './ShortOver';
import PdfView from './PdfView';
import { downloadSlip } from '../lib/slipFile';
import './moneyIn.css';

const BANK_KEY = 'claims-last-bank';

// The last waiting list, per person (this tab only), shown at once when you come back.
let lastWaiting: { owner: string; claims: PaymentClaim[] } | null = null;
const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDay = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const rm = (c: number) => formatCents(c);
const BACK_REASONS = ['Wrong amount', 'Wrong date', 'Not in the bank', 'Wrong car'];

type Saved = { carId: string; plate: string; done: { id: string; action: 'confirm' | 'send_back' }[]; what: string; undone?: boolean };
type Slip = { url: string; pdf: boolean } | 'error';

// Start screen box: cars whose customer money is short or over.
function GapsBox({ onOpen }: { onOpen: () => void }) {
  const { gaps, error } = useMoneyGaps();
  const left = gaps ? gaps.filter((g) => !g.answered).length : null;
  return <div className="mi-g mi-big">
    <span className="mi-mut">Short / Over</span>
    <b>{left ?? (error ? '?' : '…')}</b>
    <span className="mi-mut">{gaps ? `${gaps.length} cars · ${left} to answer` : error ? 'Could not load' : 'Loading…'}</span>
    <button type="button" className="mi-go" disabled={!gaps} onClick={onOpen}>Open</button>
  </div>;
}

export default function MoneyIn({ onGaps, onTally }: { onGaps?: () => void; onTally?: () => void } = {}) {
  const [phase, setPhase] = useState<'home' | 'car' | 'review' | 'end'>('home');
  const owner = useStore((s) => s.currentUser?.id ?? '');
  const [claims, setClaims] = useState<PaymentClaim[] | null>(() => (lastWaiting?.owner === owner ? lastWaiting.claims : null));
  const asked = useRef(new Set<string>()).current;
  const loadedAt = useRef(0);
  // Downloaded slips (kept in this tab), freed when Money in closes.
  const files = useRef<string[]>([]);
  const [again, setAgain] = useState(0);
  useEffect(() => () => { for (const u of files.current) URL.revokeObjectURL(u); }, []);
  // "Open": a fresh link at the moment of the click (the tab opens first so it is not blocked).
  const openSlip = (id: string) => {
    const tab = window.open('about:blank', '_blank');
    claimRequest<{ url: string }>('open_slip', { id })
      .then((r) => { if (tab) tab.location.href = r.url; else window.location.assign(r.url); })
      .catch(() => { tab?.close(); setError('Could not open the slip. Try again.'); });
  };
  const storeCars = useStore((s) => s.cars);
  const customers = useStore((s) => s.customers);
  // The car's money due and money recorded (same as the salesman's list), per car,
  // asked for this car and the next. 'old' = the database step is not run yet: bank balance instead.
  const [inBank, setInBank] = useState<Record<string, { owed: OwedIn[]; money: MoneyLine[] } | { coveredCents: number } | 'error'>>({});
  const [loadError, setLoadError] = useState('');
  const [banks, setBanks] = useState<Bank[]>([]);
  const [queue, setQueue] = useState<CarToCheck[]>([]);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [backFor, setBackFor] = useState<string | null>(null);
  const [backText, setBackText] = useState('');
  const [bankId, setBankId] = useState('');
  const [slips, setSlips] = useState<Record<string, Slip>>({});
  const [showSlip, setShowSlip] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [log, setLog] = useState<Saved[]>([]);
  const [toast, setToast] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoadError('');
    try { const r = await claimRequest<{ claims: PaymentClaim[] }>('waiting'); lastWaiting = { owner, claims: r.claims }; loadedAt.current = Date.now(); setClaims(r.claims); return r.claims; }
    catch (e) { setLoadError(e instanceof Error ? e.message : 'Could not load. Try again.'); return null; }
  }, [owner]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    companyBankRequest<{ banks: Bank[] }>('banks').then((r) => {
      setBanks(r.banks);
      let last = ''; try { last = localStorage.getItem(BANK_KEY) ?? ''; } catch { /* viewer only */ }
      setBankId(r.banks.some((b) => b.id === last) ? last : r.banks.length === 1 ? r.banks[0].id : '');
    }).catch(() => setBanks([]));
  }, []);
  useEffect(() => { if (toast === null) return; const t = setTimeout(() => setToast(null), 8000); return () => clearTimeout(t); }, [toast]);

  const allCars = useMemo(() => carsToCheck(claims ?? []), [claims]);
  const car = queue[idx] as CarToCheck | undefined;
  const open = car ? car.items.filter((it) => !answers[it.key]).length : 0;

  // The slips of the car on screen, and of the next car (ready before you get there).
  const nextCar = phase === 'home' ? allCars[0] : (queue[idx + 1] as CarToCheck | undefined);
  useEffect(() => {
    const wanted = [phase === 'car' || phase === 'review' ? car : undefined, nextCar].filter(Boolean) as CarToCheck[];
    for (const one of wanted) if (!asked.has('bal:' + one.carId)) {
      asked.add('bal:' + one.carId);
      claimRequest<{ owed: OwedIn[]; money: MoneyLine[] }>('car_money', { carId: one.carId })
        .then((r) => setInBank((m) => ({ ...m, [one.carId]: { owed: r.owed, money: r.money } })))
        .catch(() => companyCollectionBalance(one.carId)
          .then((b) => setInBank((m) => ({ ...m, [one.carId]: { coveredCents: b.customerCoveredCents } }))))
        .catch(() => { asked.delete('bal:' + one.carId); setInBank((m) => ({ ...m, [one.carId]: 'error' })); });
    }
    for (const one of wanted) for (const it of one.items) for (const c of it.claims) {
      if (asked.has(c.id)) continue;
      asked.add(c.id);
      claimRequest<{ url: string; name: string }>('open_slip', { id: c.id })
        .then((r) => downloadSlip(r.url))
        // One more try with a fresh link (the link lasts 60 seconds).
        .catch(() => claimRequest<{ url: string; name: string }>('open_slip', { id: c.id }).then((r) => downloadSlip(r.url)))
        .then((file) => { files.current.push(file.url); setSlips((s) => ({ ...s, [c.id]: file })); if (file.pdf) void import('pdfjs-dist').catch(() => undefined); })
        .catch(() => { asked.delete(c.id); setSlips((s) => ({ ...s, [c.id]: 'error' })); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [car?.carId, nextCar?.carId, phase, again]);

  const firstOpen = (c: CarToCheck, a: Record<string, Answer>) => c.items.find((it) => !a[it.key])?.key ?? null;
  // Open one payment and show its slip (the slip always follows the open payment).
  const openItem = (c: CarToCheck, key: string | null) => {
    setOpenKey(key);
    const it = key ? c.items.find((x) => x.key === key) : undefined;
    if (it) setShowSlip(it.claims[0].id);
  };
  const goCar = (q: CarToCheck[], i: number, a: Record<string, Answer> = answers) => {
    setError(''); setBackFor(null);
    if (i >= q.length) { setPhase('end'); return; }
    setIdx(i); setPhase('car'); setShowSlip(q[i].items[0].claims[0].id); openItem(q[i], firstOpen(q[i], a));
    document.querySelector('main')?.scrollTo({ top: 0 });
  };
  const start = async () => {
    const fresh = claims && Date.now() - loadedAt.current < 20_000 ? claims : await load();
    if (!fresh) return;
    const q = carsToCheck(fresh);
    setQueue(q); setAnswers({}); goCar(q, 0, {});
  };
  const tick = (it: Item, a: Answer) => {
    const next = { ...answers, [it.key]: a };
    setAnswers(next); setBackFor(null); setBackText('');
    if (car) openItem(car, firstOpen(car, next));
  };

  const saveCar = async () => {
    if (!car) return;
    if (!bankId) { setError('Choose the bank the money went into.'); return; }
    let steps; try { steps = savePlan(car, answers); } catch (e) { setError((e as Error).message); return; }
    setBusy(true); setError('');
    const done: Saved['done'] = [];
    try {
      for (const s of steps) {
        if (s.action === 'confirm') await claimRequest('confirm', { id: s.claimId, bankAccountId: bankId, receivedOn: s.receivedOn });
        else await claimRequest('send_back', { id: s.claimId, reason: s.reason });
        done.push({ id: s.claimId, action: s.action });
      }
      try { localStorage.setItem(BANK_KEY, bankId); } catch { /* viewer only */ }
      const kept = done.filter((d) => d.action === 'confirm').length, back = done.length - kept;
      const entry: Saved = { carId: car.carId, plate: car.plate, done, what: [kept ? `${kept} in the bank` : '', back ? `${back} sent back` : ''].filter(Boolean).join(' · ') };
      asked.delete('bal:' + car.carId); setInBank((m) => { const n = { ...m }; delete n[car.carId]; return n; });
      setToast(log.length); setLog([...log, entry]);
      goCar(queue, idx + 1);
      void load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not save.';
      setError(done.length ? `${done.length} of ${steps.length} saved, then: ${msg}` : msg);
      if (done.length) setLog((l) => [...l, { carId: car.carId, plate: car.plate, done, what: `${done.length} saved (stopped)` }]);
    } finally { setBusy(false); }
  };

  const undo = async (n: number, back: boolean) => {
    const entry = log[n];
    if (!entry || entry.undone) return;
    setBusy(true); setError(''); setToast(null);
    try {
      for (const d of [...entry.done].reverse()) await claimRequest('undo', { id: d.id, reason: 'Undo from Money in' });
      setLog((l) => l.map((x, i) => (i === n ? { ...x, undone: true } : x)));
      const fresh = await load();
      if (back && fresh) {
        const again = carsToCheck(fresh).find((c) => c.carId === entry.carId);
        if (again) { const q = [...queue]; const at = q.findIndex((c) => c.carId === entry.carId); if (at >= 0) q[at] = again; setQueue(q); setIdx(at >= 0 ? at : idx); setPhase('review'); }
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not undo.'); }
    finally { setBusy(false); }
  };

  const toastEl = toast !== null && log[toast] && !log[toast].undone && (
    <div className="mi-toast mi-g" role="status"><span>✓ Saved {log[toast].plate} · books and bank updated</span>
      <button type="button" disabled={busy} onClick={() => void undo(toast, true)}>Undo</button></div>
  );

  // ── Start ───────────────────────────────────────────────
  if (phase === 'home') {
    const count = allCars.length, pays = (claims ?? []).filter((c) => c.state === 'waiting').length;
    return <div className="mi">
      {toastEl}
      <p className="mi-cap">To check</p>
      <div className="mi-two">
        <div className="mi-g mi-big">
          <span className="mi-mut">Money in</span>
          <b className="mi-in">{claims ? count : '…'}</b>
          <span className="mi-mut">{claims ? `cars · ${pays} payments` : 'Loading…'}</span>
          <button type="button" className="mi-go" disabled={!claims || !count || busy} onClick={() => void start()}>Start</button>
        </div>
        {onGaps && <GapsBox onOpen={onGaps} />}
        {onTally ? <div className="mi-g mi-big">
          <span className="mi-mut">Bank tally</span>
          <b>⇄</b>
          <span className="mi-mut">Bank lines vs app</span>
          <button type="button" className="mi-go" onClick={onTally}>Open</button>
        </div> : <div className="mi-g mi-big mi-soon">
          <span className="mi-mut">Money out</span>
          <b>—</b>
          <span className="mi-mut">Soon</span>
        </div>}
      </div>
      {loadError && <p role="alert" className="mi-err">{loadError}</p>}
      {claims && !count && <p className="mi-mut mi-center">Nothing waiting ✓</p>}
    </div>;
  }

  // ── End / stop ──────────────────────────────────────────
  if (phase === 'end' || !car) {
    const saved = log.filter((l) => !l.undone).length;
    const more = idx < queue.length;
    return <div className="mi">
      {toastEl}
      <div className="mi-endhead"><b>{saved ? `${saved} car${saved > 1 ? 's' : ''} saved today` : 'Nothing saved'}</b></div>
      <div className="mi-g mi-list">
        {log.length ? log.map((l, n) => <div key={n} className={`mi-li ${l.undone ? 'is-undone' : ''}`}>
          <span className="mi-w">{l.plate}<small>{l.undone ? 'Undone' : l.what}</small></span>
          {!l.undone && <button type="button" disabled={busy} onClick={() => void undo(n, false)}>Undo</button>}
        </div>) : <div className="mi-li"><span className="mi-mut">No answers yet</span></div>}
      </div>
      {error && <p role="alert" className="mi-err">{error}</p>}
      <div className="mi-foot">
        <button type="button" className="mi-link" onClick={() => { setPhase('home'); void load(); }}>Close</button>
        {more && <button type="button" className="mi-go" onClick={() => goCar(queue, idx)}>Keep going</button>}
      </div>
    </div>;
  }

  const top = <div className="mi-top">
    <button type="button" className="mi-x" aria-label="Stop" onClick={() => setPhase('end')}>✕</button>
    <div className="mi-bar"><i style={{ width: `${Math.round((idx / queue.length) * 100)}%` }} /></div>
    <span className="mi-mut">{idx + 1} / {queue.length}</span>
  </div>;
  const bankPick = <label className="mi-bank"><span className="mi-mut">Bank</span>
    <select aria-label="Bank" value={bankId} onChange={(e) => setBankId(e.target.value)}>
      <option value="">Choose…</option>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select></label>;

  // ── Does the customer's money add up ───────────────────
  const dealOf = (carId: string) => {
    const c = storeCars.find((x) => x.id === carId);
    if (!c) return null;
    const buyer = dealCustomerOf(c, customers);
    const booked = buyer ? undefined : bookingCustomerOf(c, customers);
    const deal = buyer ? moneyDealOf(c, buyer, false) : booked ? bookingDealOf(booked) : null;
    return deal ? { c, deal } : null;
  };
  const bank = inBank[car.carId];
  const found = dealOf(car.carId);
  const dueCents = found ? customerPartCents(found.deal) : null;
  // Already in: the same sum as the salesman's list and Short and over (money beyond the deal counts too).
  const inBankCents = !found || !bank || bank === 'error' ? null : 'coveredCents' in bank ? bank.coveredCents
    : customerInCents(found.deal, bank.owed, bank.money, !!found.c.moneyReceived || found.c.disbursementStatus === 'disbursed').inCents;
  const sum: CarSum = carSum(car, answers, dueCents, inBankCents);
  const sumBox = <div className="mi-g mi-sumbox" aria-label="Customer money">
    <div><span className="mi-mut">Customer pays</span><b>{sum.dueCents === null ? '—' : rm(sum.dueCents)}</b></div>
    <div><span className="mi-mut">Already in bank</span><b>{bank === 'error' ? '?' : sum.inBankCents === null ? '…' : rm(sum.inBankCents)}</b></div>
    <div><span className="mi-mut">These slips ({car.items.filter((it) => answers[it.key]?.kind !== 'back').length})</span><b>{rm(sum.slipsCents)}</b></div>
    <div className={`mi-res-line is-${sum.state}`}><i className={`mi-dot ${sum.state === 'exact' ? 'g' : sum.state === 'over' ? 'r' : 'o'}`} />
      <span>{sum.state === 'exact' ? 'Exact' : sum.state === 'short' ? 'Short' : sum.state === 'over' ? 'Over' : sum.state === 'missing' ? 'Deal missing' : bank === 'error' ? 'Could not check bank' : 'Checking…'}</span>
      {sum.leftCents !== null && sum.leftCents !== 0 && <b>{rm(Math.abs(sum.leftCents))}</b>}
      {sum.state === 'exact' && <b>✓</b>}</div>
  </div>;

  // ── Check before saving ─────────────────────────────────
  if (phase === 'review') {
    const ans = (it: Item) => {
      const a = answers[it.key];
      if (!a) return 'Not answered';
      if (a.kind === 'in') return `In the bank · ${day(a.date)}`;
      return `Send back · ${a.reason}`;
    };
    const inCents = car.items.reduce((s, it) => (answers[it.key]?.kind === 'in' ? s + it.claims[0].amountCents : s), 0);
    return <div className="mi">
      {toastEl}{top}
      <div className="mi-g mi-solo">
        <p className="mi-mut">Check before saving</p>
        <h2 className="mi-h2">{car.plate} · {car.name}</h2>
        {car.items.map((it) => <div key={it.key} className="mi-li">
          <i className={`mi-dot ${answers[it.key]?.kind === 'back' ? 'r' : 'g'}`} />
          <span className="mi-w">{PIECE_LABEL[it.claims[0].piece]} · {rm(it.claims[0].amountCents)}<small>{ans(it)}</small></span>
        </div>)}
        <div className="mi-sum"><span className="mi-mut">Into the bank</span><b className="mi-in">{rm(inCents)}</b></div>
        {sumBox}
        {bankPick}
        <p className="mi-will">Save car: <b>writes to the books and the bank</b> · Undo stays possible</p>
        {error && <p role="alert" className="mi-err">{error}</p>}
        <div className="mi-foot">
          <button type="button" className="mi-btn" disabled={busy} onClick={() => setPhase('car')}>Change</button>
          <button type="button" className="mi-go" disabled={busy || !bankId} onClick={() => void saveCar()}>{busy ? 'Saving…' : 'Save car'}</button>
        </div>
      </div>
    </div>;
  }

  // ── One car ─────────────────────────────────────────────
  const slipBox = (id: string, small = false) => {
    const s = slips[id];
    if (!s) return <div className={`mi-slip ${small ? 'sm' : ''}`}><span className="mi-mut">Loading slip…</span></div>;
    if (s === 'error') return <div className={`mi-slip ${small ? 'sm' : ''}`}><span className="mi-mut">Slip not found</span>
      {!small && <button type="button" className="mi-link" onClick={() => { asked.delete(id); setSlips((m) => { const n = { ...m }; delete n[id]; return n; }); setAgain((n) => n + 1); }}>Try again</button>}</div>;
    return s.pdf
      ? <div className={`mi-slip is-pdf ${small ? 'sm' : ''}`}><PdfView url={s.url} small={small} />{!small && <button type="button" className="mi-open" onClick={() => openSlip(id)}>Open ↗</button>}</div>
      : <button type="button" className={`mi-slip ${small ? 'sm' : ''}`} onClick={() => openSlip(id)} aria-label="Open slip"><img src={s.url} alt="Slip" data-slip={id} /></button>;
  };
  const dateBox = (it: Item, onPick: (d: string) => void) => {
    const a = answers[it.key];
    const v = a && 'date' in a ? a.date : it.claims[0].paidOn;
    return <label className="mi-date"><span className="mi-mut">In bank on</span><input type="date" aria-label="In bank on" defaultValue={v} id={`d-${it.key}`} onChange={(e) => isDay(e.target.value) && a && 'date' in a && onPick(e.target.value)} /></label>;
  };
  const dateOf = (it: Item) => { const el = document.getElementById(`d-${it.key}`) as HTMLInputElement | null; return el && isDay(el.value) ? el.value : it.claims[0].paidOn; };

  return <div className="mi">
    {toastEl}{top}
    <div className="mi-g mi-carhead">
      <div><b>{car.plate}</b><span className="mi-mut">{car.name} · {car.who}</span></div>
      <span className={`mi-chip ${open ? '' : 'ok'}`}>{open ? `${open} to answer` : 'Ready to check'}</span>
    </div>
    <div className="mi-car">
      <div>
        <div className="mi-g mi-lines">
          {car.items.map((it) => {
            const c = it.claims[0], a = answers[it.key], isOpen = openKey === it.key;
            const red = it.uploadDay;
            const label = !a ? null : a.kind === 'in' ? `In the bank · ${shortDay(a.date)}` : 'Send back';
            const sub = `${METHOD_LABEL[c.method]} · ${shortDay(c.paidOn)} · ${c.submittedBy ?? ''}`;
            return <div key={it.key} className={`mi-ln ${isOpen ? 'is-open' : ''}`}>
              <button type="button" className="mi-lh" aria-expanded={isOpen} onClick={() => { setOpenKey(isOpen ? null : it.key); setShowSlip(c.id); setBackFor(null); }}>
                <i className={`mi-dot ${a ? 'g' : red ? 'r' : 'o'}`} />
                <span className="mi-w">{PIECE_LABEL[c.piece]}<small>{sub}{c.note ? ` · ${c.note}` : ''}</small></span>
                {a ? <span className="mi-res">✓ {label}</span> : <span className="mi-amt">{rm(c.amountCents)}</span>}
              </button>
              {isOpen && <div className="mi-body">
                {it.uploadDay && <p className="mi-why">● Date = the day it was sent ({shortDay(sentDay(c))}). Check the slip.</p>}
                {<>
                  <div className="mi-acts">{dateBox(it, (d) => a?.kind === 'in' && tick(it, { kind: 'in', date: d }))}</div>
                  <div className="mi-acts">
                    <button type="button" className={`mi-yes ${a?.kind === 'in' ? 'on' : ''}`} onClick={() => tick(it, { kind: 'in', date: dateOf(it) })}>In the bank</button>
                    <span className="mi-gap" />
                    <button type="button" className={`mi-btn ${a?.kind === 'back' ? 'on' : ''}`} onClick={() => { setBackFor(it.key); setBackText(''); }}>Send back</button>
                  </div>
                  {backFor === it.key && <div className="mi-back">
                    <div className="mi-chips">{BACK_REASONS.map((r) => <button key={r} type="button" onClick={() => tick(it, { kind: 'back', reason: r })}>{r}</button>)}</div>
                    <div className="mi-acts"><input aria-label="Why send back" placeholder="Or type why" maxLength={300} value={backText} onChange={(e) => setBackText(e.target.value)} />
                      <button type="button" className="mi-btn" disabled={!backText.trim()} onClick={() => tick(it, { kind: 'back', reason: backText.trim() })}>OK</button></div>
                  </div>}
                  <p className="mi-will">In the bank: <b>adds {rm(c.amountCents)} to {car.plate}</b> · bank line · books entry</p>
                </>}
              </div>}
            </div>;
          })}
        </div>
        <p className="mi-mut mi-center mi-note">Ticks only · nothing is saved until you check and save the car</p>
        <div className="mi-foot">
          <button type="button" className="mi-link" onClick={() => goCar(queue, idx + 1)}>Skip car</button>
          <button type="button" className="mi-go" disabled={open > 0} onClick={() => { setError(''); setPhase('review'); }}>Check &amp; save ›</button>
        </div>
      </div>
      <div className="mi-side">
        <div className="mi-g mi-slipbox">{showSlip ? slipBox(showSlip) : null}</div>
        {sumBox}
      </div>
    </div>
  </div>;
}
