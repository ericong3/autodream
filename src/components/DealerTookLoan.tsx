// Dealer deal: the customer's bank paid the loan straight to the dealer.
// The Director keys the loan, what the bank took off and the date; the dealer's
// payout later is only the rest of what it is due.
import { useState } from 'react';
import type { Car } from '../types';
import { useStore } from '../store';
import { formatCents, malaysiaToday, parseRinggit, useInvestorAction } from '../lib/investorFinance';
import type { ConsignmentSnapshot } from '../lib/consignmentFinance';

export type DealerLoan = { loanCents: number; lineCents: number; chargeCents: number; dealerCents: number; refundCents: number; chargeLabel: string | null; takenOn: string };

const money = (v: string) => (v.trim() === '' || /^0+(\.0{0,2})?$/.test(v.trim()) ? 0 : parseRinggit(v));

export default function DealerTookLoan({ car, actorId, bank, loanCents, onDone, onCancel, onOpenDeal }: {
  car: Car; actorId: string; bank: string; loanCents: number;
  onDone: () => void; onCancel: () => void; onOpenDeal: () => void;
}) {
  const dealer = car.consignment?.dealer || 'The dealer';
  const [loan, setLoan] = useState(loanCents > 0 ? (loanCents / 100).toFixed(2) : '');
  const [charge, setCharge] = useState('');
  const [day, setDay] = useState(car.disbursementDate?.slice(0, 10) || malaysiaToday());
  const act = useInvestorAction(actorId);
  const loanC = parseRinggit(loan), chargeC = money(charge);
  const got = loanC !== null && chargeC !== null ? loanC - chargeC : null;
  const ok = got !== null && got > 0 && !!day && day <= malaysiaToday();
  const slot = `consignment:${car.id}:dealer_took_loan`;

  if (!car.consignmentFinanceOpen) return <div className="rounded-xl border border-[#5A4614] bg-black/20 p-3 space-y-2">
    <p className="text-sm text-white">Open the deal with {dealer} first.</p>
    <div className="flex gap-2"><button type="button" className="cs-btn" onClick={onCancel}>Cancel</button>
      <button type="button" className="cs-btn-gold" onClick={onOpenDeal}>Go to Dealer deal</button></div>
  </div>;

  const save = async () => {
    if (!ok || loanC === null || chargeC === null) return;
    const saved = await act.run<ConsignmentSnapshot & { payments?: unknown[]; journals?: unknown[]; car?: Record<string, unknown> }>(slot, 'dealer_took_loan', {
      scope: 'consignment_finance', carId: car.id, loanCents: loanC, chargeCents: chargeC, takenOn: day,
      ...(chargeC > 0 ? { chargeLabel: `Loan charge · ${bank}`.slice(0, 120) } : {}),
    }, 'Dealer took the loan');
    if (!saved || useStore.getState().currentUser?.id !== actorId) return;
    useStore.getState().applyCompanyBankPayment(actorId, { payments: (saved.payments ?? []) as never, journals: (saved.journals ?? []) as never, ...(saved.car ? { car: saved.car } : {}) });
    onDone();
  };
  const busy = act.busy === slot;
  return <div className="rounded-xl border border-[#5A4614] bg-black/20 p-3 space-y-2" role="group" aria-label="Dealer took the loan">
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="block text-xs text-gray-400">Loan from {bank} (RM)<input autoFocus className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" inputMode="decimal" value={loan} onChange={(e) => setLoan(e.target.value)} /></label>
      <label className="block text-xs text-gray-400">{bank} took off (RM)<input className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" inputMode="decimal" placeholder="0.00" value={charge} onChange={(e) => setCharge(e.target.value)} /></label>
      <label className="block text-xs text-gray-400">Paid to {dealer} on<input type="date" className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" max={malaysiaToday()} value={day} onChange={(e) => setDay(e.target.value)} /></label>
    </div>
    <p className="text-sm text-white">{dealer} got <span className="cs-num font-semibold">{got !== null && got > 0 ? formatCents(got) : '—'}</span></p>
    {act.error?.slot === slot && <p role="alert" className="text-xs text-red-400">{act.error.message}</p>}
    <div className="flex gap-2"><button type="button" className="cs-btn" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="button" className="cs-btn-gold disabled:opacity-40" disabled={busy || !ok} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button></div>
  </div>;
}
