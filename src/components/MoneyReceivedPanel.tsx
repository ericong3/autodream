import { useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronRight, Paperclip } from 'lucide-react';
import type { Car, Payment } from '../types';
import Modal from './Modal';
import { useStore } from '../store';
import { companyBankRequest, paymentBalanceCents } from '../lib/companyBankPayments';
import { formatCents, parseRinggit, useInvestorQuery, type Bank } from '../lib/investorFinance';
import { consignmentRequest } from '../lib/consignmentFinance';
import { DEDUCTION_GROUPS, moneyRequest, uploadMoneySlip, type DeductionGroup, type MoneyEntry } from '../lib/moneyReceived';

/** A bank loan being marked received: what is still owed, and what a deduction can pay or match. */
export type LoanContext = {
  paymentId: string; leftCents: number;
  bills: { id: string; label: string; leftCents: number }[];
  addOns: { label: string; amountCents: number }[];
  /** Dealer deal still open and the loan untouched: the dealer may have taken some or all of it. */
  dealer?: { name: string; onSaved: () => void };
};
type DedLine = { key: string; label: string; group: DeductionGroup; amount: string; billId: string; dealer?: boolean };
let lineKey = 0;

const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

/** Money received for any car: amount, date, bank and an optional slip. Nothing else blocks it. */
export default function MoneyReceivedPanel({ car, actorId, role }: { car: Car; actorId: string; role: string }) {
  const director = role === 'director';
  const query = useInvestorQuery<{ entries: MoneyEntry[] }>(`money-received:${actorId}:${car.id}`, () => moneyRequest('list', { carId: car.id }));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const entries = query.data?.entries ?? [];
  const total = entries.reduce((s, e) => s + e.amountCents, 0);
  const same = () => useStore.getState().currentUser?.id === actorId;
  const slip = async (id: string, file?: File) => {
    if (!file) return;
    setBusy(id); setError('');
    try { await uploadMoneySlip(id, file); if (same()) await query.reload(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not upload the slip.'); }
    finally { setBusy(null); }
  };
  const view = async (id: string) => {
    setBusy(id); setError('');
    try { const r = await moneyRequest<{ url: string }>('open_slip', { id }); if (same()) setLink({ id, url: r.url }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not open the slip.'); }
    finally { setBusy(null); }
  };
  return (
    <section className="rounded-xl border border-emerald-400/25 bg-emerald-500/5 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-white font-semibold text-sm flex items-center gap-2">{entries.length > 0 && <CheckCircle2 size={15} className="text-emerald-400" />}Money received{entries.length > 0 ? ` · ${formatCents(total)}` : ''}</h3>
        {director && <button type="button" className="btn-gold rounded-lg px-3 py-1.5 text-xs" onClick={() => setOpen(true)}>+ Money received</button>}
      </div>
      {(error || query.error) && <p role="alert" className="text-xs text-red-400">{error || query.error?.message}</p>}
      {query.data && entries.length === 0 && <p className="text-xs text-gray-400">Nothing recorded yet. When the bank or customer pays, record it here. Only the amount, date and bank are needed.</p>}
      {entries.map((e) => (
        <div key={e.id} className="rounded-lg bg-black/20 p-3 space-y-1">
          <div className="flex justify-between gap-3 text-sm"><span className="text-white">{formatCents(e.amountCents)}</span><span className="text-gray-400 text-xs">{new Date(e.receivedOn).toLocaleDateString('en-MY')} · {e.bankName}</span></div>
          <p className="text-[11px] text-gray-500">{e.bankReference}{e.note ? ` · ${e.note}` : ''} · by {e.recordedBy || 'Director'}</p>
          <div className="flex flex-wrap gap-1.5 items-center">
            {e.beforeOpening
              ? <span className="text-[10px] px-2 py-0.5 rounded-full border border-sky-500/40 text-sky-300">Before the bank opened · not on the statement</span>
              : <span className="text-[10px] px-2 py-0.5 rounded-full border border-emerald-500/40 text-emerald-300">{e.bankName ?? 'Bank'} · on the statement</span>}
            {e.state === 'to_match' && <span className="text-[10px] px-2 py-0.5 rounded-full border border-amber-500/40 text-amber-300">To match</span>}
            {e.hasSlip
              ? (link?.id === e.id ? <a className="text-xs text-emerald-300 underline" href={link.url} target="_blank" rel="noopener noreferrer">Open slip</a> : <button type="button" className="text-xs text-emerald-300" disabled={busy !== null} onClick={() => void view(e.id)}>Slip ✓ view</button>)
              : <label className={`text-[10px] px-2 py-0.5 rounded-full border border-amber-500/40 text-amber-300 ${busy ? 'opacity-40 pointer-events-none' : 'cursor-pointer'}`}>{busy === e.id ? 'Uploading…' : 'No slip · upload'}<input type="file" className="hidden" accept="image/png,image/jpeg,application/pdf" onChange={(ev) => { void slip(e.id, ev.target.files?.[0]); ev.target.value = ''; }} /></label>}
          </div>
        </div>
      ))}
      {open && <RecordMoney car={car} actorId={actorId} onClose={() => setOpen(false)} onSaved={() => void query.reload()} />}
    </section>
  );
}

/** Unpaid repair / misc / panel bills on a car: a loan deduction can pay one of them. */
export const loanBills = (payments: Payment[], carId: string): LoanContext['bills'] =>
  payments.filter((b) => b.carId === carId && !b.obligationReplaced && ['repair', 'misc_cost', 'panel_charge'].includes(b.type) && b.status === 'pending' && paymentBalanceCents(b) > 0)
    .map((b) => ({ id: b.id, label: [b.recipientName, b.description].filter(Boolean).join(' · ') || b.type.split('_').join(' '), leftCents: paymentBalanceCents(b) }));

const field = 'input w-full rounded-xl px-3 text-[15px] h-12';

/** One form for money received, from the car page, the Sales card and To pay. */
export function RecordMoney({ car, actorId, onClose, onSaved, defaultAmountCents, defaultNote, loan, top }: { car: Car; actorId: string; onClose: () => void; onSaved: () => void; defaultAmountCents?: number; defaultNote?: string; loan?: LoanContext; top?: ReactNode }) {
  const banks = useInvestorQuery<{ banks: Bank[] }>(`company-banks:${actorId}`, () => companyBankRequest('banks'));
  const [amount, setAmount] = useState(defaultAmountCents ? (defaultAmountCents / 100).toFixed(2) : ''), [day, setDay] = useState(today()), [bankId, setBankId] = useState(''), [reference, setReference] = useState(''), [note, setNote] = useState(defaultNote ?? '');
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [savedId, setSavedId] = useState<string | null>(null);
  const [later, setLater] = useState(false), [more, setMore] = useState(false);
  // One reference per form: a retry after a network error never records the money twice.
  const requestId = useRef('money_' + crypto.randomUUID().replace(/-/g, ''));
  const list = banks.data?.banks ?? [];
  const bank = bankId || (list.length === 1 ? list[0].id : '');
  const chosen = list.find((b) => b.id === bank);
  // Bank loan: what was taken out before the money reached us.
  const [lines, setLines] = useState<DedLine[]>([]);
  const setLine = (key: string, patch: Partial<DedLine>) => setLines((ls) => ls.map((l) => l.key === key ? { ...l, ...patch } : l));
  const dealerLine = loan?.dealer ? lines.find((l) => l.dealer) : undefined;
  // The dealer may have taken all of it: then nothing came to us and the amount is RM 0.
  const cents = /^\s*0*(\.0*)?\s*$/.test(amount) ? (loan ? 0 : null) : parseRinggit(amount);
  const lineCents = lines.map((l) => parseRinggit(l.amount) ?? 0);
  const dedTotal = lineCents.reduce((s, n) => s + n, 0);
  const toExplain = loan && cents !== null ? loan.leftCents - cents : 0;
  const less = !!loan && cents !== null && toExplain > 0;
  const over = !!loan && cents !== null && toExplain < 0;
  const [dealerDone, setDealerDone] = useState(false);
  const dealerRequest = useRef('dealer_took_' + crypto.randomUUID().replace(/-/g, ''));
  // A blank name takes the group's name ("Bank fee"); only "Other" needs one typed.
  const nameOf = (l: DedLine) => l.label.trim() || (l.group !== 'other' ? DEDUCTION_GROUPS.find((g) => g.id === l.group)?.label ?? '' : '');
  const linesOk = lines.every((l, i) => nameOf(l) && lineCents[i] > 0 && (!l.billId || lineCents[i] <= (loan?.bills.find((b) => b.id === l.billId)?.leftCents ?? 0)));
  // With the dealer, the bank may have lent a little more than the deal: that part is the customer's refund.
  const explained = less && !later && lines.length > 0 && linesOk && (dedTotal === toExplain || (!!dealerLine && dedTotal > toExplain));
  const sendLines = less && !later && lines.length > 0;
  // Deductions bigger than the gap: the amount keyed is likely the whole loan, not what reached the bank.
  const sentCents = less && !later && !dealerLine && lines.length && dedTotal > toExplain && loan!.leftCents - dedTotal > 0 ? loan!.leftCents - dedTotal : 0;
  const usedBills = new Set(lines.map((l) => l.billId).filter(Boolean));
  // With the dealer's share in the lines, charges are one cost on the car (no bill to pay from them).
  const matchBill = (c: number | null, skip: Set<string>) => c && loan && !dealerLine ? loan.bills.find((b) => b.leftCents === c && !skip.has(b.id))?.id ?? '' : '';
  const addLine = (group: DeductionGroup, dealer?: boolean) => setLines((ls) => {
    const used = ls.reduce((s, l) => s + (parseRinggit(l.amount) ?? 0), 0);
    const rest = toExplain - used;
    const fresh = { key: 'l' + (++lineKey), label: dealer ? `${loan?.dealer?.name ?? 'Dealer'} took` : '', group, amount: rest > 0 ? (rest / 100).toFixed(2) : '', billId: dealer ? '' : matchBill(rest > 0 ? rest : null, new Set(ls.map((l) => l.billId).filter(Boolean))), dealer };
    return dealer ? [fresh, ...ls.map((l) => ({ ...l, billId: '' }))] : [...ls, fresh];
  });
  const why = cents === null || (cents <= 0 && !less) ? 'Type the amount received'
    : over ? 'More than the loan still to receive. Check the amount.'
    : less && !later && !explained ? (cents === 0 && !dealerLine ? (loan?.dealer ? `Tap “${loan.dealer.name} took”, or type the amount received` : 'Type the amount received') : `Explain the ${formatCents(toExplain)}, or tap “rest comes later”`)
    : cents === 0 && !dealerLine ? 'Type the amount received'
    : !day || day > today() ? 'The date can’t be after today'
    : cents > 0 && !bank ? 'Choose the bank' : '';
  const ready = !why && !busy;
  let pill: { text: string; cls: string } | null = null;
  if (less && !later) {
    const left = toExplain - dedTotal;
    pill = !lines.length ? { text: 'Not explained yet', cls: 'bg-[#2A2210] text-[#F3C969]' }
      : left > 0 ? { text: `${formatCents(left)} still to explain`, cls: 'bg-[#2A2210] text-[#F3C969]' }
      : left < 0 && dealerLine && linesOk ? { text: `${formatCents(-left)} above the deal · customer refund`, cls: 'bg-sky-950 text-sky-300' }
      : left < 0 ? { text: `${formatCents(-left)} too much`, cls: 'bg-red-950 text-red-300' }
      : !linesOk ? { text: 'Check each line', cls: 'bg-[#2A2210] text-[#F3C969]' }
      : { text: 'All explained ✓', cls: 'bg-emerald-950 text-emerald-300' };
  }
  const same = () => useStore.getState().currentUser?.id === actorId;
  const save = async () => {
    setBusy(true); setError('');
    try {
      // The dealer's share first (with the charges); then only what came to us is money in.
      if (loan?.dealer && dealerLine && sendLines && !dealerDone) {
        const charges = lines.filter((l) => !l.dealer);
        const chargeCents = charges.reduce((s, l) => s + (parseRinggit(l.amount) ?? 0), 0);
        const label = charges.map(nameOf).join(' + ').slice(0, 120);
        const saved = await consignmentRequest<{ payments?: unknown[]; journals?: unknown[]; car?: Record<string, unknown> }>('dealer_took_loan', {
          carId: car.id, loanCents: (cents ?? 0) + lineCents.reduce((s, n) => s + n, 0), chargeCents, ...(chargeCents > 0 ? { chargeLabel: label || 'Loan charge' } : {}),
          usCents: cents ?? 0, takenOn: day, requestId: dealerRequest.current,
        });
        if (!same()) return;
        useStore.getState().applyCompanyBankPayment(actorId, { payments: (saved.payments ?? []) as never, journals: (saved.journals ?? []) as never, ...(saved.car ? { car: saved.car } : {}) });
        setDealerDone(true); loan.dealer.onSaved();
        if (!cents) { onSaved(); onClose(); return; }
      }
      let id = savedId;
      if (!id) {
        const deductions = loan && sendLines && !dealerLine ? { loanPaymentId: loan.paymentId, deductions: lines.map((l, i) => ({ label: nameOf(l), group: l.group, amountCents: lineCents[i], ...(l.billId ? { paymentId: l.billId } : {}) })) } : {};
        const r = await moneyRequest<{ entry: MoneyEntry }>('record', { carId: car.id, amountCents: cents, receivedOn: day, bankAccountId: bank, ...(reference.trim() ? { bankReference: reference.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...deductions, requestId: requestId.current });
        id = r.entry.id; setSavedId(id); onSaved();
        // Deductions add or pay bills on the car: refresh them for the profit and bills.
        if ('deductions' in deductions && same()) void useStore.getState().loadAll(true);
      }
      if (file) {
        try { await uploadMoneySlip(id, file); }
        catch (e) { if (same()) setError('Money saved. The slip did not upload: ' + (e instanceof Error ? e.message : 'try again') + '. You can upload it later.'); onSaved(); return; }
      }
      onSaved(); if (same()) onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Try again.'); }
    finally { setBusy(false); }
  };
  const locked = !!savedId || dealerDone;
  const retryMoney = dealerDone && !savedId;
  return (
    <Modal isOpen onClose={onClose} title={loan ? 'Loan money received' : 'Money received'}>
      <div className="space-y-[18px]">
        <p className="text-sm text-gray-400 -mt-1">{car.make} {car.model}{car.carPlate ? ` · ${car.carPlate}` : ''}</p>
        {top}
        {(error || banks.error) && <p role="alert" className="text-sm text-red-400">{error || banks.error?.message}</p>}
        {loan && <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#EAB820]/35 bg-[#1C1A12] px-4 py-3.5">
          <span className="text-[13px] text-[#D6CFB8]">Loan still to receive</span>
          <span className="text-xl font-bold text-[#EAB820] whitespace-nowrap">{formatCents(loan.leftCents)}</span>
        </div>}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 min-h-[32px]">
            <label htmlFor="money-amount" className="text-[13px] text-gray-400">Amount received</label>
            {loan && cents !== loan.leftCents && !locked && <button type="button" className="h-8 rounded-full border border-[#EAB820]/45 px-3 text-[13px] text-[#EAB820]" onClick={() => { setAmount((loan.leftCents / 100).toFixed(2)); setLater(false); }}>Use full {formatCents(loan.leftCents)}</button>}
          </div>
          <div className={`flex items-center gap-2.5 h-[62px] px-4 rounded-2xl bg-black/40 border ${less ? 'border-[#F3C969]/60' : over ? 'border-red-400/60' : 'border-white/10'}`}>
            <span className="text-lg font-semibold text-gray-400">RM</span>
            <input id="money-amount" inputMode="decimal" className="flex-1 min-w-0 bg-transparent border-0 outline-none text-right text-[26px] font-semibold text-white" value={amount} disabled={locked} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-2 text-[13px] text-gray-400">Date<input type="date" max={today()} className={field} style={{ colorScheme: 'dark' }} value={day} disabled={locked} onChange={(e) => setDay(e.target.value)} /></label>
          <label className="flex flex-col gap-2 text-[13px] text-gray-400">Bank<select className={field} value={bank} disabled={locked} onChange={(e) => setBankId(e.target.value)}><option value="">Choose bank</option>{list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        </div>
        {chosen && day && day < chosen.openingDate && <p className="text-xs text-sky-300 -mt-2">Before {new Date(chosen.openingDate + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })} · already in the starting balance. Only the car is marked received.</p>}

        {less && loan && <div className="space-y-3 rounded-2xl border border-[#F3C969]/35 bg-[#17140B] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-base font-semibold text-white">{formatCents(toExplain)} less than the loan</p>
            {pill && <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${pill.cls}`}>{pill.text}</span>}
          </div>
          {later ? <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-[#D6CFB8]">{formatCents(toExplain)} stays to receive later.</p>
            {!locked && <button type="button" className="h-9 rounded-full border border-white/15 px-3 text-[13px] text-white" onClick={() => setLater(false)}>Undo</button>}
          </div> : <>
            <p className="text-[13px] text-[#D6CFB8]">{loan.dealer && !dealerLine ? 'Where did the rest go? Tap one.' : 'What did the bank take off? Tap one.'}</p>
            {!locked && <div className="flex flex-wrap gap-2">
              {loan.dealer && !dealerLine && <button type="button" className="h-10 rounded-full border border-[#EAB820]/50 bg-[#EAB820]/10 px-3.5 text-sm font-semibold text-[#EAB820]" onClick={() => addLine('other', true)}>+ {loan.dealer.name} took</button>}
              {DEDUCTION_GROUPS.map((g) => <button key={g.id} type="button" className="h-10 rounded-full border border-white/15 bg-white/[0.04] px-3.5 text-sm text-white hover:border-[#EAB820]/60" onClick={() => addLine(g.id)}>+ {g.label}</button>)}
            </div>}
            {lines.map((l, i) => {
              const bill = loan.bills.find((b) => b.id === l.billId);
              const addOn = loan.addOns.find((a) => a.amountCents === lineCents[i]);
              return <div key={l.key} className="space-y-1.5">
                <div className="flex items-center gap-2">
                  {l.group === 'other' && !l.dealer
                    ? <input aria-label="What was it" className="input flex-1 min-w-0 rounded-xl px-3 h-11 text-[15px]" placeholder="What was it?" maxLength={120} value={l.label} disabled={locked} onChange={(e) => setLine(l.key, { label: e.target.value })} />
                    : <span className="flex-1 min-w-0 text-[15px] text-white truncate">{nameOf(l)}</span>}
                  <input aria-label={`Amount for ${nameOf(l) || 'deduction'}`} inputMode="decimal" className="input shrink-0 rounded-xl px-3 h-11 text-[15px] font-semibold text-right" style={{ width: '7.25rem' }} placeholder="0.00" value={l.amount} disabled={locked}
                    onChange={(e) => { const v = e.target.value; const c = parseRinggit(v); setLine(l.key, { amount: v, ...(!l.billId && c ? { billId: matchBill(c, usedBills) } : {}) }); }} />
                  {!locked && <button type="button" aria-label="Remove" className="w-11 h-11 shrink-0 rounded-xl text-gray-400 hover:text-white" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</button>}
                </div>
                {loan.bills.length > 0 && !dealerLine && <select aria-label="Pays a bill" className="input w-full rounded-lg px-2 py-1.5 text-xs" value={l.billId} disabled={locked} onChange={(e) => setLine(l.key, { billId: e.target.value })}>
                  <option value="">New cost on this car</option>
                  {loan.bills.filter((b) => b.id === l.billId || !usedBills.has(b.id)).map((b) => <option key={b.id} value={b.id}>Pays: {b.label} · {formatCents(b.leftCents)}</option>)}
                </select>}
                {bill && lineCents[i] > bill.leftCents && <p className="text-xs text-red-400">More than the bill still to pay.</p>}
                {!bill && addOn && <p className="text-xs text-emerald-300">Matches the deal: + {addOn.label}. Profit is not lower.</p>}
              </div>;
            })}
            {!locked && sentCents > 0 && <div role="alert" className="rounded-xl border border-[#F3C969]/40 bg-[#2A2210] p-3 space-y-2">
              <p className="text-xs text-[#F3C969]">{formatCents(dedTotal)} taken off, so the bank sent {formatCents(sentCents)}.</p>
              <button type="button" className="btn-gold w-full rounded-lg px-3 py-2 text-xs" onClick={() => setAmount((sentCents / 100).toFixed(2))}>Use {formatCents(sentCents)}</button>
            </div>}
            {!locked && <button type="button" className="min-h-[40px] text-sm text-[#D6CFB8] underline underline-offset-4" onClick={() => { setLater(true); setLines([]); }}>Not taken off · rest comes later</button>}
          </>}
        </div>}

        {cents === 0 && loan ? null : file
          ? <div className="flex items-center gap-3 h-14 pl-4 pr-2 rounded-2xl border border-emerald-400/40 bg-emerald-950/60">
              <CheckCircle2 size={20} className="text-emerald-400 shrink-0" />
              <span className="flex-1 min-w-0 truncate text-[15px] text-emerald-100">{file.name}</span>
              {!busy && <button type="button" className="h-10 px-3 rounded-lg text-[13px] text-emerald-200" onClick={() => setFile(null)}>Remove</button>}
            </div>
          : <div className="space-y-1.5">
              <label className={`flex items-center justify-center gap-2.5 h-14 rounded-2xl border-[1.5px] border-dashed border-[#EAB820]/55 bg-[#EAB820]/[0.06] text-[15px] font-semibold text-[#EAB820] ${busy ? 'opacity-40 pointer-events-none' : 'cursor-pointer'}`}>
                <Paperclip size={20} aria-hidden="true" />Add slip · photo or PDF
                <input type="file" accept="image/png,image/jpeg,application/pdf" className="hidden" disabled={busy} onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
              </label>
              <p className="text-xs text-gray-400 text-center">Optional · you can add it later</p>
            </div>}

        <div className="space-y-3">
          <button type="button" className="flex items-center gap-1.5 min-h-[40px] text-sm text-gray-400" onClick={() => setMore((m) => !m)} aria-expanded={more}>
            <ChevronRight size={16} className={more ? 'rotate-90 transition-transform' : 'transition-transform'} aria-hidden="true" />More · reference, note
          </button>
          {more && <div className="space-y-3">
            <label className="flex flex-col gap-2 text-[13px] text-gray-400">Bank reference<input className={field} maxLength={200} value={reference} disabled={locked} onChange={(e) => setReference(e.target.value)} /></label>
            <label className="flex flex-col gap-2 text-[13px] text-gray-400">Note<input className={field} maxLength={500} value={note} disabled={locked} onChange={(e) => setNote(e.target.value)} /></label>
          </div>}
        </div>

        <div className="space-y-2">
          <button type="button" className="btn-gold w-full h-[54px] rounded-2xl text-[17px] font-bold disabled:opacity-40" disabled={retryMoney ? busy : locked ? busy || !file : !ready} onClick={() => void save()}>
            {busy ? 'Saving…' : locked && !retryMoney ? 'Retry slip upload' : cents && cents > 0 ? `Save · ${formatCents(cents)}` : 'Save'}
          </button>
          {!locked && why && <p className="text-[13px] text-[#F3C969] text-center">{why}</p>}
        </div>
      </div>
    </Modal>
  );
}
