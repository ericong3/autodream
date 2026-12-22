// Change a car bill's amount (Director): new amount + reason, no new invoice.
// The bill, the car cost and the books change together; every change is logged on the car.
import { useState } from 'react';
import Modal from './Modal';
import { useStore } from '../store';
import type { Payment } from '../types';
import { claimRequest } from '../lib/paymentClaims';
import { formatCents, parseRinggit, useInvestorQuery } from '../lib/investorFinance';

export type BillChange = { id: string; paymentId: string; beforeCents: number; afterCents: number; reason: string; madePaid: boolean; by: string | null; at: string };
type Saved = { payment: Record<string, unknown>; car: Record<string, unknown>; repairs: Record<string, unknown>[]; journal: Record<string, unknown> };

/** May this bill's amount be changed here? Repair / car cost on a company car, still to pay. */
export const canChangeAmount = (p: Payment, investorOrDealer: boolean) => (p.type === 'repair' || p.type === 'misc_cost') && p.status === 'pending' && !investorOrDealer;

export function ChangeAmountDialog({ bill, actorId, paidCents, onClose }: { bill: Payment; actorId: string; paidCents: number; onClose: (changed: boolean) => void }) {
  const [amount, setAmount] = useState(String(bill.amount));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cents = parseRinggit(amount);
  const now = Math.round(Number(bill.amount) * 100);
  const ok = cents !== null && cents >= paidCents && cents !== now && reason.trim().length >= 3;
  const save = async () => {
    if (!ok || cents === null) return;
    setBusy(true); setError('');
    try {
      const r = await claimRequest<Saved>('bill_amount', { paymentId: bill.id, amountCents: cents, reason: reason.trim() });
      useStore.getState().applyCompanyBankPayment(actorId, { payments: [r.payment] as never, journals: [r.journal] as never, car: r.car, repairs: r.repairs });
      onClose(true);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return <Modal isOpen onClose={() => onClose(false)} title="Change amount" maxWidth="max-w-sm">
    <div className="space-y-3 text-sm">
      <p className="text-gray-300">{bill.recipientName ?? ''} · now <b className="text-white">{formatCents(now)}</b>{paidCents > 0 ? <> · bank paid {formatCents(paidCents)}</> : null}</p>
      <label className="block text-gray-300">New amount (RM)
        <input inputMode="decimal" className="input block w-full p-3 mt-1 text-lg" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
      </label>
      <label className="block text-gray-300">Why
        <input className="input block w-full p-3 mt-1" maxLength={300} placeholder="e.g. Discount RM 80" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {cents !== null && cents < paidCents && <p className="text-xs text-red-400">The bank already paid {formatCents(paidCents)}.</p>}
      {cents !== null && cents >= paidCents && paidCents > 0 && cents === paidCents && <p className="text-xs text-green-400">Bill becomes paid ✓</p>}
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
      <button type="button" className="cs-btn-gold w-full !min-h-[44px]" disabled={!ok || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
    </div>
  </Modal>;
}

/** The change log of the car's bills (newest first). */
export function BillChangesLog({ carId, tick, nameOf }: { carId: string; tick: number; nameOf: (paymentId: string) => string }) {
  const q = useInvestorQuery(`bill-changes:${carId}:${tick}`, () => claimRequest<{ changes: BillChange[] }>('bill_changes', { carId }));
  const xs = q.data?.changes ?? [];
  if (!xs.length) return null;
  return <div className="cs-row space-y-1">
    <p className="text-sm font-semibold text-gray-200">Changes · {xs.length}</p>
    {xs.map((x) => <p key={x.id} className="text-xs text-gray-300">
      {nameOf(x.paymentId)} · {formatCents(x.beforeCents)} → <b className="text-white">{formatCents(x.afterCents)}</b> · {x.by ?? ''} · {new Date(x.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · {x.reason}{x.madePaid ? ' · paid ✓' : ''}
    </p>)}
  </div>;
}
