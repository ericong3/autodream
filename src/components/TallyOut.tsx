// Accounting > To check > Tally > Money out (Director). Every payment out of the bank, one at a
// time. The card shows the bank line and, when there is one, what it paid: the Director's
// Bank check draft when it still adds up, else the one bill whose car plate is on the line.
// ✓ Same saves it. No / nothing found: Car (find the car, tick its bills, add a missing bill,
// paid too much = to get back) or General (a group). Not sure yet keeps it waiting.
// Car costs with no bill can be linked too. A cost the car never had is added right here: it goes
// on the car as paid from the bank that day. Saving pays every ticked bill on the bank date
// (books entry, bank, bill paid; staff pay and the car price are only linked). Undo takes it back.
import { shopList } from '../lib/shops';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { claimRequest } from '../lib/paymentClaims';
import { loadLines } from '../lib/bankCheckLines';
import type { InAnswer } from '../lib/tallyIn';
import { learnedMonth, nameKey, notebook, type SlipOf } from '../lib/tallyLearn';
import {
  ADD_WHAT, GROUP_SECTIONS, slipsToPay, slipTicks, slipGuess, rankSlips, type Slip, topUpSources, NOT_BILLS, WAIT_WHY, guessGroup, carFit, findCars, fromDraft, findShops, shopBills, matchOne, matchShop, outMonths, outQueue, roomOf, tickCents, usedCents,
  type OldDraft, type OutAdd, type OutAnswer, type OutItem, type OutLine, type Payable, type Proposal,
  staleAnswers, type Stale, noBillCosts,
} from '../lib/tallyOut';
import { addTallyCost, removeTallyCost } from '../lib/tallyCost';
import { generateId } from '../utils/format';
import type { MiscCost } from '../types';
import { TallySwitch, CarIcon, ReceiptIcon, ClockIcon } from './TallySwitch';

const PayIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></svg>;
import { useMoneyGaps } from './ShortOver';
import { defaultPayrollMonth, directorMonth, payrollMonthLabel } from '../utils/payrollMonth';
import './tally.css';

const rm = (c: number) => formatCents(Math.abs(c)).replace('RM ', '');
const day = (d: string) => new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Could not save. Try again.');
const TYPE_WORD: Record<string, string> = { repair: 'Repair', misc_cost: 'Cost', expense_claim: 'Staff claim', salesman_commission: 'Commission', source_commission: 'Source commission', intake_bonus: 'Intake bonus', purchase_settlement: 'Car purchase', customer_refund: 'Customer refund', consignment_payout: 'Consignment payout', salary: 'Salary', allowance: 'Allowance' };
const toCentsInput = (s: string) => { const v = Number(s.replace(/[,\s]/g, '')); return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0; };
type Sheet = null | 'no' | 'pay' | 'car' | 'bills' | 'shop' | 'split' | 'add' | 'addnow' | 'group' | 'wait' | 'l-car' | 'l-general' | 'l-wait';
type Pick = { lineId: string; p: Proposal };

export default function TallyOut({ onClose, onSide, onGeneral }: { onClose: () => void; onSide: (s: 'in' | 'out') => void; onGeneral: () => void }) {
  const me = useStore((s) => s.currentUser);
  const cars = useStore((s) => s.cars), payments = useStore((s) => s.payments), repairs = useStore((s) => s.repairs);
  const merchants = useStore((s) => s.merchants);
  const workshops = useStore((s) => s.workshops);
  const payrollMonths = useStore((s) => s.payrollMonths), directorFees = useStore((s) => s.directorFees), users = useStore((s) => s.users), payslipsAll = useStore((s) => s.payslips), customers = useStore((s) => s.customers);
  const [slipTick, setSlipTick] = useState<string[] | null>(null);
  const [slipSel, setSlipSel] = useState<string | null>(null), [slipMonth, setSlipMonth] = useState('');
  const allLoaded = useStore((s) => s.phase2Loaded && s.financeLoaded);
  const director = me?.role === 'director';
  const ansQ = useInvestorQuery(me ? `tally-out:${me.id}` : null, () => claimRequest<{ answers: OutAnswer[]; heldTies?: { outId: string; inId: string; cents: number }[] }>('out_list'));
  const inQ = useInvestorQuery(me ? `tally-in-other:${me.id}` : null, () => claimRequest<{ answers: InAnswer[]; receiptLines: string[] }>('oin_list'));
  const linesQ = useInvestorQuery(me ? `tally-lines:${me.id}` : null, async () => { const r = await loadLines(); return [...r.history, ...r.lines]; });
  const [month, setMonth] = useState(''), [pos, setPos] = useState(0);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [carSel, setCarSel] = useState<string | null>(null), [shopSel, setShopSel] = useState<string | null>(null), [splitBack, setSplitBack] = useState<'bills' | 'shop'>('bills');
  const [ticks, setTicks] = useState<OutItem[]>([]), [adds, setAdds] = useState<OutAdd[]>([]);
  const [q, setQ] = useState(''), [why, setWhy] = useState(''), [note, setNote] = useState(''), [addWhat, setAddWhat] = useState(''), [addAmt, setAddAmt] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [tieIn, setTieIn] = useState('');
  const [toast, setToast] = useState<{ text: string; id?: string } | null>(null);
  const [newCosts, setNewCosts] = useState<OutAdd[]>([]), [shopFor, setShopFor] = useState<number | null>(null);
  const [shopForm, setShopForm] = useState({ name: '', phone: '', category: 'Supplier', bank: '', account: '' });

  const answers = useMemo(() => ansQ.data?.answers ?? [], [ansQ.data]);
  const byLine = useMemo(() => new Map(answers.map((a) => [a.lineId, a])), [answers]);
  const used = useMemo(() => usedCents(answers), [answers]);
  const paidTimes = useMemo(() => { const m = new Map<string, number>(); for (const a of answers) for (const b of a.bills) m.set(b.id, (m.get(b.id) ?? 0) + 1); return m; }, [answers]);
  // Money in held for someone (Deposit held) and what is still to give back.
  const helds = useMemo(() => {
    const ties = ansQ.data?.heldTies ?? [], byId = new Map((linesQ.data ?? []).map((l) => [l.id, l]));
    return (inQ.data?.answers ?? []).filter((a) => a.kind === 'held').map((a) => {
      const l = byId.get(a.lineId), d = (l?.details ?? {}) as { who?: string };
      const given = ties.filter((x) => x.inId === a.id).reduce((s, x) => s + Number(x.cents), 0);
      return { id: a.id, cents: a.cents, open: a.cents - given, date: l?.date ?? '', who: (typeof d.who === 'string' && d.who.trim()) || l?.text.slice(0, 30) || '', note: a.note ?? '' };
    });
  }, [ansQ.data, inQ.data, linesQ.data]);
  const { lines, drafts } = useMemo(() => {
    const lines: OutLine[] = [], drafts = new Map<string, OldDraft>();
    for (const l of linesQ.data ?? []) {
      if (l.cents >= 0) continue;
      const d = l.details as { who?: string; memo?: string; ref?: string; seq?: number };
      const text = [l.text, d.memo, d.ref].filter((x) => typeof x === 'string' && x.trim()).join(' ');
      lines.push({ id: l.id, date: l.date, cents: -l.cents, text, who: typeof d.who === 'string' && d.who.trim() ? d.who.trim() : undefined });
      drafts.set(l.id, l.details as OldDraft);
    }
    const seq = new Map((linesQ.data ?? []).map((l) => [l.id, l.details.seq ?? 0]));
    lines.sort((a, b) => a.date.localeCompare(b.date) || (seq.get(a.id) ?? 0) - (seq.get(b.id) ?? 0));
    return { lines, drafts };
  }, [linesQ.data]);
  const lineById = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  // Money in lines, only to show where a top up came from.
  const insLines = useMemo(() => (linesQ.data ?? []).filter((x) => x.cents > 0).map((x) => { const d = x.details as { who?: string; memo?: string }; return { id: x.id, date: x.date, cents: x.cents, text: [x.text, d.memo].filter((t) => typeof t === 'string' && t.trim()).join(' '), who: typeof d.who === 'string' && d.who.trim() ? d.who.trim() : undefined }; }), [linesQ.data]);

  // What a payment can pay: bills in the app, and each car's purchase price.
  const carRows = useMemo(() => cars.map((c) => ({ id: c.id, plate: (c.carPlate ?? '').toUpperCase(), name: [c.make, c.model, c.year].filter(Boolean).join(' '), price: Math.round((c.purchasePrice || 0) * 100) })), [cars]);
  const carById = useMemo(() => new Map(carRows.map((c) => [c.id, c])), [carRows]);
  // Cars that owe the customer money back with no refund bill yet: "Refund to customer" (made and paid on save).
  const { gaps } = useMoneyGaps();
  const payables = useMemo<Payable[]>(() => {
    const out: Payable[] = [];
    const hasRefund = new Set(payments.filter((p) => p.type === 'customer_refund' && p.carId).map((p) => p.carId));
    for (const g of gaps ?? []) if (g.leftCents < 0 && !hasRefund.has(g.car.id)) {
      const c = carById.get(g.car.id);
      out.push({ id: 'refund:' + g.car.id, carId: g.car.id, plate: c?.plate ?? '', car: c?.name ?? '', what: 'Refund to customer', to: g.buyer, cents: -g.leftCents, date: '' });
    }
    for (const c of carRows) if (c.price > 0) out.push({ id: 'buy:' + c.id, carId: c.id, plate: c.plate, car: c.name, what: 'Buy car', to: '', cents: c.price, date: '', buy: true });
    for (const p of payments) {
      if (NOT_BILLS.has(p.type) || p.obligationReplaced) continue;
      const c = p.carId ? carById.get(p.carId) : undefined;
      out.push({ id: p.id, carId: p.carId, plate: c?.plate ?? '', car: c?.name ?? '', what: p.description || TYPE_WORD[p.type] || p.type, to: p.recipientName || '', cents: Math.round(Math.abs(p.amount) * 100), date: p.createdAt?.slice(0, 10) ?? '' });
    }
    // Costs on the car with no bill ("No one to pay", old repairs).
    for (const x of noBillCosts(cars, repairs, payments.filter((p) => !p.obligationReplaced))) {
      const c = carById.get(x.carId);
      out.push({ ...x, plate: c?.plate ?? '', car: c?.name ?? '', noBill: true });
    }
    return out;
  }, [payments, carRows, carById, cars, repairs, gaps]);
  const payById = useMemo(() => new Map(payables.map((p) => [p.id, p])), [payables]);
  const carIdOfPlate = useMemo(() => { const m = new Map(carRows.filter((c) => c.plate).map((c) => [c.plate.replace(/[^A-Z0-9]/g, ''), c.id])); return (plate: string) => m.get(plate.toUpperCase().replace(/[^A-Z0-9]/g, '')); }, [carRows]);
  // Which bank line used each bill (for "✓ bank 9 Jun").
  // Saved answers that no longer match the bill or car price (only once every car and bill is loaded).
  const stale = useMemo(() => allLoaded ? staleAnswers(answers, payById) : new Map<string, Stale[]>(), [allLoaded, answers, payById]);
  const staleText = (x: Stale) => x.why === 'dup' ? 'already in the app · would count twice' : x.why === 'gone' ? (x.buy ? 'Car or its price is gone' : 'Bill removed')
    : `${x.buy ? 'Car price' : 'Bill'} now ${rm(x.now)} · paid ${rm(x.paid)}`;
  const usedOn = useMemo(() => { const m = new Map<string, string>(); for (const a of answers) for (const b of a.bills) { const l = lineById.get(a.lineId); if (l) m.set(b.id, l.date); } return m; }, [answers, lineById]);

  const months = useMemo(() => outMonths(new Date().toISOString().slice(0, 10)), []);
  // Payslips still to pay: staff (Payroll, confirmed months) and directors (Director card, confirmed).
  const payPeople = useMemo(() => {
    const people: { month: string; userId: string; name: string; paymentIds: string[] }[] = [];
    for (const m of payrollMonths) for (const p of m.people) if (p.role !== 'director') people.push({ month: m.month, userId: p.userId, name: p.name, paymentIds: p.paymentIds });
    for (const m of months) for (const p of directorMonth({ month: m, users, fees: directorFees, payslips: payslipsAll, cars, customers, payments })) if (p.confirmed) people.push({ month: m, userId: p.userId, name: p.name, paymentIds: p.paymentIds });
    return people;
  }, [payrollMonths, months, users, directorFees, payslipsAll, cars, customers, payments]);
  const slips = useMemo<Slip[]>(() => slipsToPay(payPeople, new Map(payments.map((p) => [p.id, p])), used), [payPeople, payments, used]);
  // The notebook: what earlier answers teach for each name on a bank line.
  const slipOfPay = useMemo<SlipOf>(() => { const m: SlipOf = new Map(); for (const p of payPeople) for (const id of p.paymentIds) m.set(id, { userId: p.userId, month: p.month }); return m; }, [payPeople]);
  const book = useMemo(() => notebook(answers, lineById, slipOfPay), [answers, lineById, slipOfPay]);
  const slipOf = (bills: { id: string }[]) => bills.length ? slips.find((x) => bills.every((b) => x.items.some((i) => i.id === b.id))) : undefined;
  const answered = useMemo(() => new Set(byLine.keys()), [byLine]);
  useEffect(() => {
    if (month || !ansQ.data || !linesQ.data) return;
    setMonth(months.find((m) => outQueue(lines, answered, m).length) ?? months[months.length - 1]);
  }, [month, ansQ.data, linesQ.data, months, lines, answered]);

  const left = month ? outQueue(lines, answered, month) : [];
  const inMonth = lines.filter((l) => l.date.startsWith(month));
  const at = left.length ? ((pos % left.length) + left.length) % left.length : 0;
  const l = left[at] ?? null;
  // The payslip this line clearly pays (name, month and amount on the line), if any.
  const slipBest = useMemo(() => {
    if (!l) return null;
    const same = slips.filter((x) => x.leftCents === l.cents);
    return same.length === 1 ? same[0] : rankSlips(slips, l).best;
  }, [l, slips]);
  const slipProp = slipBest ? { kind: 'car' as const, bills: slipBest.items.map((i) => ({ ...i })), adds: [], overCents: 0, from: 'match' as const } : null;
  const draftProp = l ? fromDraft(l, drafts.get(l.id), payById, used, carIdOfPlate) : null;
  // What the notebook suggests for this name: a General group, or the person's payslip of the learned month.
  const learned = l ? book.get(nameKey(l) ?? '') : undefined;
  const learnedGen: Proposal | null = learned?.kind === 'general' ? { kind: 'general', group: learned.group, from: 'learned', times: learned.times } : null;
  const learnedPay: Proposal | null = (() => {
    if (!l || learned?.kind !== 'pay') return null;
    const s = slips.find((x) => x.userId === learned.userId && x.month === learnedMonth(l.date, learned.gap));
    if (!s || l.cents > s.leftCents) return null;
    return { kind: 'car', bills: slipTicks(s, l.cents).bills, adds: [], overCents: 0, from: 'learned', times: learned.times, gap: learned.gap };
  })();
  // An old Bank check answer "Salary" / "Director" gives way to the payslip itself.
  const proposal: Proposal | null = !l ? null : pick?.lineId === l.id ? pick.p
    : (draftProp?.kind === 'general' && ['Salary', 'Director'].includes(draftProp.group) && (learnedPay || slipProp)) || draftProp || matchOne(l, payables, used) || matchShop(l, payables, used) || learnedPay || learnedGen || slipProp;
  const oldDraft = l ? drafts.get(l.id) : undefined;
  const hadDraft = !!oldDraft && !!(oldDraft.billIds?.length || oldDraft.toAdd?.length || oldDraft.answer);
  const countOf = (k: 'car' | 'general' | 'wait') => inMonth.filter((x) => byLine.get(x.id)?.kind === k).length;

  const say = (text: string, id?: string) => {
    setToast({ text, id });
    window.clearTimeout((say as unknown as { t?: number }).t);
    (say as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), 5000);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); await ansQ.reload(); setSheet(null); setPick(null); setWhy(''); setNote(''); }
    catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };
  const who = (x: OutLine) => x.who ?? x.text.slice(0, 40);
  const deps = () => { const st = useStore.getState(); return { addMiscCost: st.addMiscCost, deleteMiscCost: st.deleteMiscCost }; };
  // The server pays the ticked bills on the bank date (books, bank, bill paid); show it at once.
  type Paid = { payments?: Record<string, unknown>[]; journals?: Record<string, unknown>[]; cars?: { id: string; misc_costs: unknown }[] };
  const showPaid = (r: Paid) => { if (me) useStore.getState().applyTallyPay(me.id, r); };
  const paidCount = (r: Paid) => (r.journals ?? []).filter((j) => !j.voided).length;
  const save = (x: OutLine, p: Proposal) => run(async () => {
    // Costs the car never had go on the car first (paid from the bank that day), then are linked.
    const made: { car: (typeof cars)[number]; misc: MiscCost }[] = [];
    let bills = p.kind === 'car' ? p.bills : [];
    try {
      if (p.kind === 'car') for (const a of p.adds) {
        const car = useStore.getState().cars.find((c) => c.id === a.carId);
        if (!car || !me) throw new Error('Car not found. Reload and try again.');
        const misc = await addTallyCost({ car, cents: a.cents, name: a.name ?? a.what, type: a.what, shop: a.shop, date: x.date, lineId: x.id, actorId: me.id, id: generateId() }, deps());
        made.push({ car, misc });
        bills = [...bills, { id: 'cost:' + misc.id, cents: a.cents }];
      }
      const body = p.kind === 'car'
        ? { lineId: x.id, kind: 'car', bills, ...(p.overCents > 0 ? { overCents: p.overCents, overKind: p.overKind ?? 'back' } : {}), ...(p.overCents > 0 && p.overKind === 'general' ? { group: p.group, ...(p.note?.trim() ? { note: p.note.trim().slice(0, 300) } : {}) } : {}) }
        : { lineId: x.id, kind: 'general', group: p.group, ...(p.note?.trim() ? { note: p.note.trim().slice(0, 300) } : {}), ...(p.group === 'Deposit given back' && p.tieInId ? { tieInId: p.tieInId } : {}) };
      const r = await claimRequest<{ answer: OutAnswer } & Paid>('out_mark', body);
      showPaid(r);
      say(p.kind === 'car' ? `✓ ${who(x)} · ${made.length ? `added to ${made.map((m) => m.car.carPlate).join(', ')} · paid` : paidCount(r) ? 'paid' : 'linked'}` : `✓ ${who(x)} · ${p.group}`, r.answer.id);
    } catch (e) {
      // Nothing left half done: costs added a moment ago come back off.
      for (const m of made) { try { await removeTallyCost(m.car, m.misc, deps()); } catch { /* shown below */ } }
      throw e;
    }
  });
  const wait = (x: OutLine) => run(async () => { const r = await claimRequest<{ answer: OutAnswer }>('out_mark', { lineId: x.id, kind: 'wait', why }); say(`${who(x)} · waiting`, r.answer.id); });
  // Undo: costs this answer added to cars come off first; then the server takes the payments
  // back (books entries cancelled, bills not paid again). If that fails, the costs are put back.
  const undo = (id: string) => run(async () => {
    const a = answers.find((y) => y.id === id), st = useStore.getState();
    const mine = (a?.bills ?? []).filter((b) => b.id.startsWith('cost:')).flatMap((b) => {
      const miscId = b.id.slice(5);
      for (const c of st.cars) { const m = (c.miscCosts ?? []).find((z) => z.id === miscId && z.tallyLineId === a!.lineId); if (m) return [{ car: c, misc: m }]; }
      return [];
    });
    const putBack: (() => Promise<void>)[] = [];
    try {
      for (const m of mine) putBack.push(await removeTallyCost(m.car, m.misc, deps()));
      showPaid(await claimRequest<Paid>('out_undo', { id }));
    } catch (e) { for (const f of putBack) { try { await f(); } catch { /* */ } } throw e; }
    setToast(null);
  });
  const openAddNow = (p: Proposal) => { if (p.kind !== 'car') return; setNewCosts(p.adds.map((a) => ({ ...a, name: a.name ?? a.what, shop: a.shop ?? '' }))); setShopFor(null); setError(''); setSheet('addnow'); };
  const saveShop = async (i: number) => {
    const name = shopForm.name.trim();
    if (!name) return;
    const have = merchants.find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (!have) {
      setBusy(true); setError('');
      const ok = await useStore.getState().addMerchant({ id: generateId(), name: name.slice(0, 120), phone: shopForm.phone.trim() || undefined, category: shopForm.category, bankName: shopForm.bank.trim() || undefined, bankAccountNumber: shopForm.account.trim() || undefined });
      setBusy(false);
      if (!ok) { setError('Could not save the shop. Try again.'); return; }
    }
    setNewCosts((xs) => xs.map((x, j) => j === i ? { ...x, shop: have?.name ?? name } : x));
    setShopFor(null); setShopForm({ name: '', phone: '', category: 'Supplier', bank: '', account: '' });
  };
  const open = (s: Sheet) => {
    setError(''); setQ(''); setWhy(''); setNote('');
    if (s === 'pay' && l) {
      // Start on the payslip month this bank line most likely pays: same amount, else the pay month of its date.
      setSlipSel(null);
      const have = [...new Set(slips.map((x) => x.month))].sort();
      const rk = rankSlips(slips, l), same = rk.topScore > 0 ? rk.ranked[0].month : undefined;
      const guess = defaultPayrollMonth(new Date(l.date.slice(0, 10) + 'T12:00:00'));
      setSlipMonth(same ?? (have.includes(guess) ? guess : have.filter((m) => m <= guess).pop() ?? have[0] ?? ''));
    }
    if (s === 'car' && sheet !== 'bills' && sheet !== 'add') { setTicks(proposal?.kind === 'car' ? proposal.bills : []); setAdds(proposal?.kind === 'car' ? proposal.adds : []); }
    setTieIn('');
    if (s === 'group' && proposal?.kind === 'general') { setWhy(proposal.group); setNote(proposal.note ?? ''); }
    setSheet(s);
  };
  const moveMonth = (d: number) => { const i = months.indexOf(month) + d; if (i >= 0 && i < months.length) { setMonth(months[i]); setPos(0); setPick(null); } };

  if (ansQ.error) return <div className="tl"><p className="tl-err" role="alert">{ansQ.error.message}</p><button type="button" className="tl-back" onClick={onClose}>‹ To check</button></div>;
  const loading = !ansQ.data || !linesQ.data || !month;
  const checked = inMonth.length - left.length;
  const label = (b: OutItem) => { const p = payById.get(b.id); return p ? `${p.plate || p.to || '—'} · ${p.what}` : b.id.startsWith('buy:') ? `${carById.get(b.id.slice(4))?.plate || 'Car'} · Buy car` : 'Bill'; };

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
    <TallySwitch side="out" onSide={onSide} />
    {toast && !sheet && <div className="tl-toast" role="status"><span>{toast.text}</span>{toast.id && director && <button type="button" disabled={busy} onClick={() => void undo(toast.id!)}>Undo</button>}</div>}

    {loading ? <p className="tl-mut tl-center">Loading…</p> : <>
      <div className="tl-left"><b>{left.length}</b><span>payments left · {checked} of {inMonth.length} checked</span><div className="tl-prog"><i style={{ width: `${inMonth.length ? Math.round(checked / inMonth.length * 100) : 0}%` }} /></div></div>

      {stale.size > 0 && <div className="tl-glass tl-stale" role="alert">
        <div className="tl-lbl"><i className="tl-dot r" />{stale.size} {stale.size === 1 ? 'answer no longer matches' : 'answers no longer match'}</div>
        {[...stale].map(([id, xs]) => { const a = answers.find((y) => y.id === id)!, x = lineById.get(a.lineId); return <div key={id} className="tl-row">
          <span><b>{x ? `${who(x)} · ${day(x.date)}` : 'Bank line'}</b><small>{xs.map((s) => `${label({ id: s.billId, cents: 0 })} · ${staleText(s)}`).join(' · ')} · Undo and answer again</small></span>
          <span className="tl-rowr">{x && <span className="tl-a">{rm(x.cents)}</span>}{x && <button type="button" className="tl-small" onClick={() => { setMonth(x.date.slice(0, 7)); setPos(0); setPick(null); setError(''); setSheet('l-car'); }}>Show</button>}</span>
        </div>; })}
      </div>}

      {!l ? <div className="tl-glass tl-card tl-done tl-one">
        <b>{inMonth.length ? '✓' : '—'}</b>
        <div className="tl-big">{inMonth.length ? `${monthName(month)} money out is done` : `No money out in ${monthName(month)}`}</div>
        {inMonth.length > 0 && <div className="tl-sub">{countOf('car')} car · {countOf('general')} general · {countOf('wait')} waiting</div>}
      </div> : <div className="tl-glass tl-card tl-one" key={l.id}>
        <div className="tl-lbl"><i className="tl-dot y" />Paid out · bank statement</div>
        <div className="tl-who">{who(l)}</div>
        <div className="tl-amt">{rm(l.cents)}</div>
        <dl><dt>Paid on</dt><dd>{day(l.date)}</dd><dt>Line</dt><dd className="tl-raw">{l.text}</dd></dl>

        {proposal?.kind === 'car' ? <>
          <div className="tl-h g">In the app</div>
          {proposal.bills.length + proposal.adds.length === 1 && !proposal.overCents && proposal.bills.length === 1 ? (() => {
            const p = payById.get(proposal.bills[0].id);
            return <>
              <div className="tl-amt">{rm(proposal.bills[0].cents)}</div>
              <dl>
                <dt>Car</dt><dd>{p?.plate ? `${p.plate} · ${p.car}` : '—'}</dd>
                <dt>For</dt><dd>{p?.what}</dd>
                {p?.to && <><dt>{p.noBill ? 'Shop' : 'To'}</dt><dd>{p.to}</dd></>}
                {p?.date && <><dt>Keyed</dt><dd>{day(p.date)}</dd></>}
              </dl>
              {p && proposal.bills[0].cents < p.cents && (() => {
                const before = used.get(p.id) ?? 0, n = paidTimes.get(p.id) ?? 0, left = p.cents - before - proposal.bills[0].cents;
                return <div className="tl-rest">
                  <div><span>Price</span><span>{rm(p.cents)}</span></div>
                  <div><span>Paid before{n ? ` · ${n}×` : ''}</span><span>{before ? '− ' + rm(before) : '0.00'}</span></div>
                  <div><span>This payment</span><span>− {rm(proposal.bills[0].cents)}</span></div>
                  <div className="t"><span>Left</span><span className={left === 0 ? 'tl-ok' : ''}>{left === 0 ? '✓ 0.00' : rm(left)}</span></div>
                </div>;
              })()}
            </>;
          })() : <>
            <div className="tl-amt">{rm(proposal.bills.reduce((s, b) => s + b.cents, 0) + proposal.adds.reduce((s, a) => s + a.cents, 0) + proposal.overCents)}</div>
            <div className="tl-parts">
              {proposal.bills.map((b) => { const p = payById.get(b.id); return <div key={b.id}><span><b>{label(b)}</b><small>{[p?.to, p?.date && day(p.date), p && b.cents < p.cents ? `${rm(p.cents)} · left ${rm(p.cents - (used.get(p.id) ?? 0) - b.cents)}` : ''].filter(Boolean).join(' · ')}</small></span><span className="tl-a">{rm(b.cents)}</span></div>; })}
              {proposal.adds.map((a, i) => <div key={'a' + i}><span><b>{carById.get(a.carId)?.plate ?? '—'} · {a.name ?? a.what}</b><small><i className="tl-dot o" /> Not on the car yet · add it{a.shop ? ' · ' + a.shop : ''}</small></span><span className="tl-a">{rm(a.cents)}</span></div>)}
              {proposal.overCents > 0 && (proposal.overKind === 'customer'
                ? (() => {
                  const plates = [...proposal.bills.map((b) => payById.get(b.id)?.plate ?? ''), ...proposal.adds.map((a) => carById.get(a.carId)?.plate ?? '')];
                  const src = topUpSources(insLines, l, proposal.overCents, plates);
                  return <div className="tl-topup">
                    <div className="tl-tuh"><span><b>Top up</b><small>Their money, paid to {who(l)} with ours</small></span><span className="tl-a">{rm(proposal.overCents)}</span></div>
                    {src.lines.map((x) => <div key={x.id} className="tl-tusrc"><span><small><i className="tl-dot g" /> Money in · {day(x.date)} · {x.who ?? x.text.slice(0, 50)}</small>{x.who && <small className="tl-tutxt">{x.text.slice(0, 70)}</small>}</span><span className="tl-a">{rm(x.cents)}</span></div>)}
                    {src.left > 0 && <div className="tl-tusrc"><span><small><i className="tl-dot o" /> {src.lines.length ? 'Rest not found' : 'Money in not found'} · tie it in Money in › Other</small></span><span className="tl-a">{rm(src.left)}</span></div>}
                  </div>;
                })()
                : proposal.overKind === 'general' ? <div><span><b>General · {proposal.group}</b><small>{proposal.note || 'Company cost'}</small></span><span className="tl-a">{rm(proposal.overCents)}</span></div>
                : <div><span><b>To get back</b><small>Paid too much · {who(l)}</small></span><span className="tl-a">{rm(proposal.overCents)}</span></div>)}
            </div>
          </>}
          <div className="tl-tags">
            {!!proposal.known?.length && <span>Already in the app</span>}
            {slipOf(proposal.bills) && <span>Payslip · {payrollMonthLabel(slipOf(proposal.bills)!.month)}</span>}
            <span>{proposal.overCents > 0 ? 'Adds up' : proposal.bills.length + proposal.adds.length > 1 ? `${proposal.bills.length + proposal.adds.length} bills add up` : 'Same amount'}</span>
            {proposal.shop && <span>Same shop</span>}
            {proposal.more && <span className="w">Check · other bills fit too</span>}
            {proposal.from === 'draft' && <span className="w">From Bank check</span>}
            {proposal.from === 'you' && <span className="w">You picked</span>}
            {proposal.from === 'learned' && <span>Learned · {proposal.times}×</span>}
            {proposal.from === 'learned' && proposal.gap !== undefined && <span>{proposal.gap === 0 ? 'Same month' : proposal.gap === 1 ? 'Month before' : `${proposal.gap} months before`}</span>}
          </div>
        </> : proposal?.kind === 'general' ? <>
          <div className="tl-h g">General</div>
          <div className="tl-amt tl-grp">{proposal.group}</div>
          {proposal.note && <div className="tl-sub">“{proposal.note}”</div>}
          <div className="tl-tags">{proposal.from === 'draft' ? <span className="w">From Bank check</span> : proposal.from === 'learned' ? <span>Learned · {proposal.times}×</span> : <span className="w">You picked</span>}</div>
        </> : <>
          <div className="tl-h g">What was it?</div>
          {hadDraft && <div className="tl-sub">Your Bank check draft does not add up any more</div>}
        </>}

        {director ? (proposal ? <div className="tl-acts">
          <button type="button" className="tl-no" disabled={busy} onClick={() => open('no')}>No</button>
          {proposal.kind === 'car' && proposal.adds.length
            ? <button type="button" className="tl-yes" disabled={busy} onClick={() => openAddNow(proposal)}>Add {rm(proposal.adds.reduce((t, a) => t + a.cents, 0))}</button>
            : <button type="button" className="tl-yes" disabled={busy} onClick={() => void save(l, proposal)}>{busy ? 'Saving…' : proposal.kind === 'car' && proposal.known?.length ? 'Link' : '✓ Same'}</button>}
        </div> : <div className="tl-two">
          <button type="button" className="tl-big2" disabled={busy} onClick={() => open('car')}><span className="tl-bi"><CarIcon /></span><b>Car</b><small>Find the car · its bills</small></button>
          <button type="button" className="tl-big2" disabled={busy} onClick={() => open('group')}><span className="tl-bi"><ReceiptIcon /></span><b>General</b><small>Rent, bank charges…</small></button>
          <button type="button" className="tl-big2 tl-wide" disabled={busy} onClick={() => open('pay')}><span className="tl-bi"><PayIcon /></span><b>Pay</b><small>Salary · the payslip</small></button>
        </div>) : <p className="tl-mut">Only the Director answers.</p>}
        {director && !proposal && <button type="button" className="tl-later" onClick={() => open('wait')}>Not sure yet</button>}
        {left.length > 1 && <div className="tl-step">
          <button type="button" onClick={() => { setPos(at - 1); setPick(null); }}>‹ Prev</button>
          <span>{at + 1} of {left.length}</span>
          <button type="button" onClick={() => { setPos(at + 1); setPick(null); }}>Next ›</button>
        </div>}
        {error && !sheet && <p className="tl-err" role="alert">{error}</p>}
      </div>}

      <div className="tl-counts">
        <button type="button" className="tl-glass" onClick={() => open('l-car')}><i className="tl-dot g" />Car {countOf('car')}</button>
        <button type="button" className="tl-glass" onClick={() => open('l-general')}><i className="tl-dot y" />General {countOf('general')}</button>
        <button type="button" className="tl-glass" onClick={() => open('l-wait')}><i className="tl-dot o" />Waiting {countOf('wait')}</button>
        <button type="button" className="tl-glass" onClick={onGeneral}>General expenses ›</button>
      </div>
    </>}

    {sheet && <div className="tl-veil" onClick={(e) => { if (e.target === e.currentTarget && !busy) setSheet(null); }}>
      <div className="tl-glass tl-sheet" role="dialog" aria-label="Money out">
        {sheet === 'no' && l && <>
          <h2>Not this?</h2><p className="tl-m">{who(l)} · {rm(l.cents)} · {day(l.date)}</p>
          <button type="button" className="tl-opt" onClick={() => open('car')}><span className="tl-ic"><CarIcon /></span><span><b>Car</b><small>Find the car · tick its bills or add one</small></span></button>
          <button type="button" className="tl-opt" onClick={() => open('pay')}><span className="tl-ic"><PayIcon /></span><span><b>Pay</b><small>Salary · the payslip</small></span></button>
          <button type="button" className="tl-opt" onClick={() => open('group')}><span className="tl-ic"><ReceiptIcon /></span><span><b>General</b><small>Rent, bank charges, utilities…</small></span></button>
          <button type="button" className="tl-opt" onClick={() => open('wait')}><span className="tl-ic"><ClockIcon /></span><span><b>Not sure yet</b><small>Keep it waiting</small></span></button>
        </>}

        {sheet === 'pay' && l && (() => {
          const sel = slips.find((x) => x.key === slipSel);
          if (!sel) {
            const qq = q.trim().toLowerCase();
            const slipMonths = [...new Set(slips.map((x) => x.month))].sort().reverse();
            const list = rankSlips(slips, l).ranked.filter((x) => qq ? x.name.toLowerCase().includes(qq) : x.month === slipMonth);
            return <>
              <button type="button" className="tl-backs" onClick={() => open('no')}>‹ Back</button>
              <h2>Whose pay?</h2><p className="tl-m">{who(l)} · {rm(l.cents)} · {day(l.date)}</p>
              <div className="tl-mchips" role="group" aria-label="Payslip month">{slipMonths.map((m) => <button type="button" key={m} aria-pressed={!q.trim() && m === slipMonth} className={!q.trim() && m === slipMonth ? 'on' : ''} onClick={() => { setSlipMonth(m); setQ(''); }}>{new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })}</button>)}</div>
              <input className="tl-field" placeholder="Search name (all months)" value={q} onChange={(e) => setQ(e.target.value)} />
              {list.map((x) => <button type="button" key={x.key} className="tl-row" onClick={() => { setSlipSel(x.key); setSlipTick(slipGuess(x, l.cents)); }}>
                <span><b>{x.name}</b><small>{payrollMonthLabel(x.month)}{x.leftCents === l.cents ? ' · same amount' : ''}</small></span><span className="tl-rowr"><span className="tl-a">{rm(x.leftCents)}</span>›</span></button>)}
              {!list.length && <p className="tl-m">{slips.length ? 'No one found' : 'No payslip to pay. Confirm the month in Payroll first.'}</p>}
            </>;
          }
          const ticked = slipTick ?? slipGuess(sel, l.cents);
          const tk = slipTicks(sel, l.cents, ticked);
          const tickedCents = sel.items.filter((i) => ticked.includes(i.id)).reduce((x, i) => x + i.cents, 0);
          const short = tickedCents - l.cents;
          return <>
            <button type="button" className="tl-backs" onClick={() => setSlipSel(null)}>‹ Back</button>
            <h2>{sel.name}</h2><p className="tl-m">Payslip · {payrollMonthLabel(sel.month)} · tick what this transfer paid</p>
            {sel.items.map((i) => { const p = payById.get(i.id); const on = ticked.includes(i.id);
              return <button type="button" key={i.id} className={`tl-row tl-tick${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setSlipTick(on ? ticked.filter((x) => x !== i.id) : [...ticked, i.id])}>
                <i className="tl-box">{on ? '✓' : ''}</i><span><b>{p?.what ?? 'Pay'}</b><small>{p?.plate ?? ''}</small></span><span className="tl-a">{rm(i.cents)}</span></button>; })}
            <div className="tl-rest">
              <div><span>Ticked</span><span>{rm(tickedCents)}</span></div>
              <div className="t"><span>Bank · {day(l.date)}</span><span className={short === 0 ? 'tl-ok' : ''}>{rm(l.cents)}{short === 0 ? ' ✓' : ''}</span></div>
            </div>
            {short > 0 && <p className="tl-m"><i className="tl-dot o" /> {rm(short)} left · paid on another transfer</p>}
            {short < 0 && <p className="tl-m"><i className="tl-dot o" /> {rm(-short)} too much · to get back</p>}
            {sel.bonusCents > 0 && <p className="tl-m"><i className="tl-dot o" /> Bonus {rm(sel.bonusCents)} · pay it in Payroll</p>}
            {error && <p className="tl-err" role="alert">{error}</p>}
            <div className="tl-foot"><button type="button" className="tl-go" disabled={busy || !ticked.length} onClick={() => void save(l, { kind: 'car', bills: tk.bills, adds: [], overCents: tk.overCents, ...(tk.overCents ? { overKind: 'back' as const } : {}), from: 'you' })}>{busy ? 'Saving…' : short > 0 ? `Pay part · ${rm(l.cents)}` : 'Link · paid'}</button></div>
          </>;
        })()}

        {sheet === 'car' && l && (() => {
          const found = findCars(carRows.filter((c) => c.plate), q), shops = findShops(payables, used, q);
          return <>
            {proposal && <button type="button" className="tl-backs" onClick={() => open('no')}>‹ Back</button>}
            <h2>Which car?</h2><p className="tl-m">{who(l)} · {rm(l.cents)} · {day(l.date)}</p>
            <input className="tl-field" placeholder="Search plate, car or shop" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            {shops.map((s) => <button type="button" key={'s' + s.name} className="tl-row" onClick={() => { setShopSel(s.name); setSheet('shop'); }}>
              <span><b>{s.name}</b><small>Shop · {s.open ? `${s.open} open ${s.open === 1 ? 'bill' : 'bills'} · ${rm(s.cents)}` : 'all tallied'}</small></span><span className="tl-rowr">›</span></button>)}
            {found.map((c) => {
              const open_ = payables.filter((p) => p.carId === c.id && roomOf(p, used) > 0).length;
              return <button type="button" key={c.id} className="tl-row" onClick={() => { setCarSel(c.id); setSheet('bills'); }}>
                <span><b>{c.plate}</b><small>{c.name}</small></span><span className="tl-rowr"><small className="tl-mut">{open_ ? `${open_} not tallied` : 'all tallied'}</small>›</span></button>;
            })}
            {!found.length && !shops.length && <p className="tl-m">No car or shop found</p>}
            {(ticks.length > 0 || adds.length > 0) && <p className="tl-m">{ticks.length + adds.length} ticked so far · {rm(carFit(l.cents, ticks, adds).sum)}</p>}
          </>;
        })()}

        {((sheet === 'bills' && carSel) || (sheet === 'shop' && shopSel)) && l && (() => {
          // One car's bills, or one shop's bills not yet linked (any car).
          const shop = sheet === 'shop' ? shopSel! : null, c = shop ? null : carById.get(carSel!)!;
          const mine = shop ? shopBills(payables, shop) : payables.filter((p) => p.carId === carSel);
          const free = mine.filter((p) => roomOf(p, used) > 0), done = mine.filter((p) => roomOf(p, used) === 0);
          const fit = carFit(l.cents, ticks, adds);
          const myAdds = adds.map((a, i) => ({ a, i })).filter((x) => shop ? false : x.a.carId === carSel);
          const toggle = (p: Payable) => setTicks((t) => t.some((x) => x.id === p.id) ? t.filter((x) => x.id !== p.id) : [...t, { id: p.id, cents: tickCents(p, used, l.cents, carFit(l.cents, t, adds).sum) }]);
          const use = (over: number, overKind: 'back' | 'customer' = 'back') => { setPick({ lineId: l.id, p: { kind: 'car', bills: ticks, adds, overCents: over, overKind, from: 'you' } }); setSheet(null); };
          return <>
            <button type="button" className="tl-backs" onClick={() => setSheet('car')}>‹ Search</button>
            {c ? <div className="tl-carhead"><b>{c.plate} · {c.name}</b><small>All costs · {rm(mine.filter((p) => !p.id.startsWith('refund:')).reduce((s, p) => s + p.cents, 0))}</small></div>
              : <div className="tl-carhead"><b>{shop}</b><small>{free.length} open {free.length === 1 ? 'bill' : 'bills'} · {rm(free.reduce((s, p) => s + roomOf(p, used), 0))}</small></div>}
            <p className="tl-m">{who(l)} · {rm(l.cents)} · {day(l.date)}</p>
            {free.map((p) => {
              const t = ticks.find((x) => x.id === p.id), on = !!t;
              return <button type="button" key={p.id} className={`tl-row tl-tick${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(p)}>
                <i className="tl-box">{on ? '✓' : ''}</i>
                <span><b>{shop ? `${p.plate || '—'} · ${p.what}` : p.what}</b><small>{[shop ? p.car : p.to, p.date && day(p.date), p.noBill ? 'no bill' : '', roomOf(p, used) < p.cents ? `${rm(roomOf(p, used))} left of ${rm(p.cents)}` : '', t && t.cents < roomOf(p, used) ? `part ${rm(t.cents)}` : ''].filter(Boolean).join(' · ')}</small></span>
                <span className="tl-a">{rm(t ? t.cents : roomOf(p, used))}</span></button>;
            })}
            {myAdds.map(({ a, i }) => <div key={'a' + i} className="tl-row tl-tick on"><i className="tl-box">✓</i><span><b>{a.what}</b><small>Not on the car yet · add it</small></span><span className="tl-rowr"><span className="tl-a">{rm(a.cents)}</span><button type="button" className="tl-small" onClick={() => setAdds((x) => x.filter((_, j) => j !== i))}>Remove</button></span></div>)}
            {c ? <button type="button" className="tl-add" onClick={() => { setAddWhat(''); setAddAmt(fit.gap > 0 ? (fit.gap / 100).toFixed(2) : ''); setSheet('add'); }}>＋ Add cost to {c.plate}</button>
              : <button type="button" className="tl-add" onClick={() => { setQ(''); setSheet('car'); }}>＋ Add cost to a car</button>}
            {adds.length > 0 && shop && <p className="tl-m">{adds.length} cost{adds.length === 1 ? '' : 's'} added on cars · {rm(adds.reduce((s, a) => s + a.cents, 0))}</p>}
            {!shop && done.map((p) => <div key={p.id} className="tl-row tl-used"><span><b>{p.what}</b><small>{[p.to, p.date && day(p.date)].filter(Boolean).join(' · ')} · <em className="tl-ok">✓ bank {usedOn.has(p.id) ? day(usedOn.get(p.id)!) : ''}</em></small></span><span className="tl-a">{rm(p.cents)}</span></div>)}
            <div className="tl-sum">
              <span>{ticks.length + adds.length ? <>Ticked <b>{rm(fit.sum)}</b> of {rm(l.cents)}{fit.gap > 0 ? <em> · {rm(fit.gap)} short</em> : fit.gap < 0 ? <em> · {rm(-fit.gap)} too much</em> : null}</> : <>Tick bills that add up to {rm(l.cents)}</>}</span>
              <button type="button" className="tl-go" disabled={!fit.ok} onClick={() => use(0)}>{ticks.length + adds.length > 1 ? `Use ${ticks.length + adds.length} bills` : 'Use this bill'}</button>
              {fit.gap > 0 && ticks.length + adds.length > 0 && <>
                <p className="tl-lab">Extra {rm(fit.gap)} is</p>
                <div className="tl-extra">
                  <button type="button" onClick={() => use(fit.gap, 'customer')}><b>Top up</b><small>their money, paid on with ours</small></button>
                  <button type="button" onClick={() => use(fit.gap, 'back')}><b>Paid too much</b><small>to get back</small></button>
                  <button type="button" onClick={() => { setWhy(''); setNote(''); setSplitBack(shop ? 'shop' : 'bills'); setSheet('split'); }}><b>General</b><small>a company cost</small></button>
                </div>
              </>}
            </div>
          </>;
        })()}

        {sheet === 'split' && l && (() => {
          // The part of this payment that is not for a car (e.g. a cancellation charge): a General group.
          const gap = carFit(l.cents, ticks, adds).gap;
          return <>
            <button type="button" className="tl-backs" onClick={() => setSheet(splitBack)}>‹ Bills</button>
            <h2>General part</h2><p className="tl-m">{rm(gap)} of {who(l)} · {rm(l.cents)} · {day(l.date)}</p>
            {GROUP_SECTIONS.map(([name, rows]) => { const rs = rows.filter(([g]) => g !== 'Deposit given back'); return rs.length ? <div key={name || 'last'}>
              <p className="tl-sec">{name || '\u00a0'}</p>
              <PickList rows={rs} value={why} onPick={setWhy} />
            </div> : null; })}
            <input className="tl-field tl-gap" placeholder={why === 'Other' ? 'What was it?' : 'Note (optional)'} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="tl-foot"><button type="button" className="tl-go" disabled={!why || gap <= 0 || (why === 'Other' && !note.trim())} onClick={() => { setPick({ lineId: l.id, p: { kind: 'car', bills: ticks, adds, overCents: gap, overKind: 'general', group: why, note: note.trim() || undefined, from: 'you' } }); setSheet(null); }}>{why ? `Use · ${why} ${rm(gap)}` : 'Pick a group'}</button></div>
          </>;
        })()}

        {sheet === 'add' && l && carSel && (() => {
          const c = carById.get(carSel)!, cents = toCentsInput(addAmt);
          return <>
            <button type="button" className="tl-backs" onClick={() => setSheet('bills')}>‹ {c.plate}</button>
            <h2>Add cost to {c.plate}</h2><p className="tl-m">{c.name} · paid {day(l.date)}</p>
            <p className="tl-lab">For</p>
            <PickList rows={ADD_WHAT.map((x) => [x])} value={addWhat} onPick={setAddWhat} />
            <p className="tl-lab">Amount</p>
            <input className="tl-field" inputMode="decimal" value={addAmt} onChange={(e) => setAddAmt(e.target.value)} placeholder="0.00" />
            <div className="tl-foot"><button type="button" className="tl-go" disabled={!addWhat || !cents} onClick={() => { setAdds((a) => [...a, { carId: c.id, what: addWhat, cents }]); setSheet('bills'); }}>{addWhat ? `Add cost · ${addWhat}` : 'Add cost'}</button></div>
          </>;
        })()}

        {sheet === 'addnow' && l && proposal?.kind === 'car' && (() => {
          const total = newCosts.reduce((t, a) => t + a.cents, 0);
          const shops = shopList(merchants, workshops);
          return <>
            <h2>Add to the car</h2><p className="tl-m">{who(l)} · {rm(l.cents)} · paid {day(l.date)}</p>
            {newCosts.map((a, i) => {
              const c = carById.get(a.carId), set = (patch: Partial<OutAdd>) => setNewCosts((xs) => xs.map((x, j) => j === i ? { ...x, ...patch } : x));
              return <div key={i} className="tl-newcost">
                <div className="tl-carhead"><b>{c?.plate ?? '—'} · {c?.name}</b><small className="tl-a">{rm(a.cents)}</small></div>
                <p className="tl-lab">Type</p>
                <div className="tl-chips">{ADD_WHAT.map((w) => <button type="button" key={w} className={a.what === w ? 'on' : ''} aria-pressed={a.what === w} onClick={() => set({ what: w, name: !a.name || a.name === a.what ? w : a.name })}>{w}</button>)}</div>
                <p className="tl-lab">Name</p>
                <input className="tl-field" aria-label="Name" maxLength={200} value={a.name ?? ''} onChange={(e) => set({ name: e.target.value })} />
                <p className="tl-lab">Shop</p>
                <select className="tl-field" aria-label="Shop" value={a.shop ?? ''} onChange={(e) => set({ shop: e.target.value })}>
                  <option value="">Empty · add later</option>
                  {a.shop && !shops.some((m) => m.name === a.shop) && <option value={a.shop}>{a.shop}</option>}
                  {shops.map((m) => <option key={m.id} value={m.name}>{m.name}</option>)}
                </select>
                {!a.shop && shopFor !== i && <button type="button" className="tl-add" onClick={() => { setShopFor(i); setShopForm({ name: '', phone: '', category: 'Supplier', bank: '', account: '' }); }}>＋ New shop</button>}
                {shopFor === i && <div className="tl-newshop" role="group" aria-label="New shop">
                  <div className="tl-nshead"><b>New shop</b><button type="button" className="tl-small" aria-label="Close new shop" onClick={() => setShopFor(null)}>✕</button></div>
                  <input className="tl-field" aria-label="Shop name" placeholder="Name" maxLength={120} value={shopForm.name} onChange={(e) => setShopForm({ ...shopForm, name: e.target.value })} autoFocus />
                  <div className="tl-two2">
                    <input className="tl-field" aria-label="Phone" placeholder="Phone (optional)" maxLength={40} value={shopForm.phone} onChange={(e) => setShopForm({ ...shopForm, phone: e.target.value })} />
                    <select className="tl-field" aria-label="Shop type" value={shopForm.category} onChange={(e) => setShopForm({ ...shopForm, category: e.target.value })}>{['Supplier', 'Workshop', 'Transport', 'Other'].map((x) => <option key={x}>{x}</option>)}</select>
                    <input className="tl-field" aria-label="Bank" placeholder="Bank (optional)" maxLength={80} value={shopForm.bank} onChange={(e) => setShopForm({ ...shopForm, bank: e.target.value })} />
                    <input className="tl-field" aria-label="Account no." placeholder="Account no. (optional)" maxLength={40} value={shopForm.account} onChange={(e) => setShopForm({ ...shopForm, account: e.target.value })} />
                  </div>
                  <button type="button" className="tl-go" disabled={!shopForm.name.trim() || busy} onClick={() => void saveShop(i)}>Save shop</button>
                </div>}
              </div>;
            })}
            {error && <p className="tl-err" role="alert">{error}</p>}
            <div className="tl-foot"><button type="button" className="tl-go" disabled={busy || newCosts.some((a) => !(a.name ?? '').trim())} onClick={() => void save(l, { ...proposal, adds: newCosts })}>{busy ? 'Adding…' : `Add ${rm(total)}`}</button></div>
          </>;
        })()}

        {sheet === 'group' && l && <>
          {proposal && <button type="button" className="tl-backs" onClick={() => open('no')}>‹ Back</button>}
          <h2>General</h2><p className="tl-m">{who(l)} · {rm(l.cents)} · {day(l.date)}</p>
          {(() => {
            const likely = proposal?.kind === 'general' && proposal.group !== 'Other' ? proposal.group : guessGroup(`${l.who ?? ''} ${l.text}`);
            return likely && <button type="button" className={`tl-likely${why === likely ? ' on' : ''}`} aria-pressed={why === likely} onClick={() => setWhy(likely)}>
              <span><small>Likely</small><b>{likely}</b></span><i className="tl-rad">{why === likely ? '✓' : ''}</i></button>;
          })()}
          {GROUP_SECTIONS.map(([name, rows]) => <div key={name || 'last'}>
            <p className="tl-sec">{name || '\u00a0'}</p>
            <PickList rows={rows} value={why} onPick={(v) => { setWhy(v); const same = v === 'Deposit given back' ? helds.filter((h) => h.open === l.cents) : []; setTieIn(same.length === 1 ? same[0].id : ''); }} />
          </div>)}
          {why === 'Deposit given back' && (() => {
            const open = helds.filter((h) => h.open >= l.cents);
            return <>
              <p className="tl-lab">Which deposit?</p>
              {open.length ? <PickList rows={open.map((h) => [h.id, `${rm(h.open)} still held`])} value={tieIn} onPick={(v) => setTieIn(v === tieIn ? '' : v)} label={(v) => { const h = helds.find((x) => x.id === v); return h ? ['Deposit held', rm(h.cents), h.date ? day(h.date) : '', h.who, h.note].filter(Boolean).join(' · ') : v; }} />
                : <p className="tl-m">No deposit held that big. Save without one.</p>}
            </>;
          })()}
          <input className="tl-field tl-gap" placeholder={why === 'Other' ? 'What was it?' : why === 'Consignment costs' ? 'Which car? (plate)' : why === 'Car deposit' ? 'Which car? Seller?' : 'Note (optional)'} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          {!proposal && <button type="button" className="tl-opt" onClick={() => open('no')}><span className="tl-ic">⋯</span><span><b>Other ways</b><small>Car · not sure yet</small></span></button>}
          {error && <p className="tl-err" role="alert">{error}</p>}
          <div className="tl-foot"><button type="button" className="tl-go" disabled={!why || (why === 'Other' && !note.trim()) || busy} onClick={() => void save(l, { kind: 'general', group: why, note, ...(why === 'Deposit given back' && tieIn ? { tieInId: tieIn } : {}), from: 'you' })}>{busy ? 'Saving…' : `Save${why ? ' · ' + why : ''}`}</button></div>
        </>}

        {sheet === 'wait' && l && <>
          <button type="button" className="tl-backs" onClick={() => open('no')}>‹ Back</button>
          <h2>Not sure yet</h2><p className="tl-m">Why?</p>
          <PickList rows={WAIT_WHY.map((x) => [x])} value={why} onPick={setWhy} />
          {error && <p className="tl-err" role="alert">{error}</p>}
          <div className="tl-foot"><button type="button" className="tl-go" disabled={!why || busy} onClick={() => void wait(l)}>{busy ? 'Saving…' : 'Keep waiting'}</button></div>
        </>}

        {(sheet === 'l-car' || sheet === 'l-general' || sheet === 'l-wait') && (() => {
          const k = sheet === 'l-car' ? 'car' : sheet === 'l-general' ? 'general' : 'wait';
          const list = inMonth.filter((x) => byLine.get(x.id)?.kind === k);
          return <>
            <h2>{k === 'car' ? 'Car' : k === 'general' ? 'General' : 'Waiting'} · {list.length}</h2>
            <p className="tl-m">{monthName(month)} · Undo puts it back in the pile</p>
            {error && <p className="tl-err" role="alert">{error}</p>}
            {list.map((x) => {
              const a = byLine.get(x.id)!;
              const said = a.kind === 'car' ? '= ' + [...a.bills.map(label), ...a.adds.map((d) => `${carById.get(d.carId)?.plate ?? ''} · ${d.what} (to add)`), ...(a.overCents ? [a.overKind === 'customer' ? `${rm(a.overCents)} top up` : `${rm(a.overCents)} to get back`] : [])].join(' + ')
                : a.kind === 'general' ? [a.group, a.note].filter(Boolean).join(' · ') : a.why;
              const bad = stale.get(a.id);
              const backs = a.kind === 'general' && (a.group === 'Deposit' || a.group === 'Car deposit') ? (inQ.data?.answers ?? []).filter((i) => i.tieId === a.id && i.kind === 'deposit_back') : null;
              const backC = backs ? backs.reduce((s, i) => s + i.cents, 0) : 0;
              const backDay = backs?.length ? (linesQ.data ?? []).filter((y) => backs.some((i) => i.lineId === y.id)).map((y) => y.date).sort().pop() : undefined;
              return <div key={x.id} className={`tl-row${bad ? ' tl-bad' : ''}`}>
                <span><b>{bad && <i className="tl-dot r" />}{who(x)} · {day(x.date)}</b><small>{said}</small>{a.group === 'Deposit given back' && (() => { const h = helds.find((y) => (ansQ.data?.heldTies ?? []).some((z) => z.outId === a.id && z.inId === y.id)); return <small className="tl-depst">{h ? <><i className="tl-dot g" /> gives back · Deposit held {rm(h.cents)} · {h.who}{h.open <= 0 ? ' · owes 0' : ''}</> : <><i className="tl-dot o" /> not tied to a deposit held</>}</small>; })()}{backs && <small className="tl-depst">{backC >= x.cents ? <><i className="tl-dot g" /> back ✓{backDay ? ' ' + day(backDay) : ''} · owes 0</> : backC > 0 ? <><i className="tl-dot o" /> {rm(x.cents - backC)} still to come back</> : <><i className="tl-dot o" /> waiting to come back</>}</small>}{bad && <small className="tl-badtxt">{bad.map(staleText).join(' · ')} · Undo and answer again</small>}</span>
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

/** One choice per row; the picked row turns light with a white ✓. */
export function PickList({ rows, value, onPick, label = (v) => v }: { rows: [string, string?][]; value: string; onPick: (v: string) => void; label?: (v: string) => string }) {
  return <div className="tl-plist" role="radiogroup">
    {rows.map(([x, hint]) => <button type="button" key={x} role="radio" aria-checked={value === x} className={value === x ? 'on' : ''} onClick={() => onPick(x)}>
      <span>{label(x)}{hint && <small>{hint}</small>}</span><i className="tl-rad">{value === x ? '✓' : ''}</i>
    </button>)}
  </div>;
}
