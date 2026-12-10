import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Car, Payment } from '../types';
import { useStore } from '../store';
import Modal from './Modal';
import { useInvestorQuery } from '../lib/investorFinance';
import { paymentBalanceCents } from '../lib/companyBankPayments';
import { moneyRequest, type MoneyEntry } from '../lib/moneyReceived';
import { consignmentRequest, type ConsignmentSnapshot } from '../lib/consignmentFinance';
import { coverMoneyOwed } from '../lib/soldCarPage';
import { dealerTookFor } from '../lib/dealerTook';
import { RecordMoney, loanBills } from './MoneyReceivedPanel';

const MY = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

/** Status of the loan on the Delivered tab, with Mark processing as its own button (never a silent change). */
export function LoanStatusBar({ car }: { car: Car }) {
  const updateCar = useStore((s) => s.updateCar);
  const processing = car.disbursementStatus === 'processing';
  return <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.04] px-3 py-2">
    <span className={`text-[13px] ${processing ? 'text-sky-300' : 'text-[#F3C969]'}`}>{processing ? 'Bank processing' : 'Awaiting disbursement'}</span>
    {!processing && <button type="button" className="h-9 rounded-full border border-white/15 px-3 text-[13px] text-white" onClick={() => void updateCar(car.id, { disbursementStatus: 'processing' })}>Mark processing</button>}
  </div>;
}

/** Bank loan money from the Delivered card or To pay: the same form as the car page's Mark received. */
export default function LoanMoneyStart({ car, loan, actorId, onClose, top }: { car: Car; loan: Payment; actorId: string; onClose: () => void; top?: ReactNode }) {
  const payments = useStore((s) => s.payments);
  const bank = useStore((s) => s.customers.find((c) => c.interestedCarId === car.id && c.loanWorkOrder)?.loanWorkOrder?.bank);
  const money = useInvestorQuery<{ entries: MoneyEntry[] }>(`money-received:${actorId}:${car.id}`, () => moneyRequest('list', { carId: car.id }));
  const dealerCar = !!car.consignment && !car.outgoingConsignment && !!car.consignmentFinanceOpen;
  const deal = useInvestorQuery<ConsignmentSnapshot & { dealerLoan?: unknown }>(dealerCar ? `consignment:${actorId}:director:${car.id}` : null, () => consignmentRequest('snapshot', { carId: car.id }));
  const marked = useRef(false);
  // Once the whole loan is in, the car shows Disbursed on the Delivered tab (as the car page does).
  const markIfDone = async () => {
    if (marked.current) return;
    try {
      const fresh = await moneyRequest<{ entries: MoneyEntry[] }>('list', { carId: car.id });
      const s = useStore.getState(), line = s.payments.find((p) => p.id === loan.id), c = s.cars.find((x) => x.id === car.id);
      if (!line || !c || c.moneyReceived || s.currentUser?.id !== actorId) return;
      if (!coverMoneyOwed([{ id: line.id, leftCents: paymentBalanceCents(line) }], fresh.entries).covered.has(line.id)) return;
      const on = fresh.entries.filter((e) => e.state === 'to_match').map((e) => e.receivedOn.slice(0, 10)).sort().pop() ?? MY();
      marked.current = true;
      await s.updateCar(car.id, { disbursementStatus: 'disbursed', moneyReceived: true, disbursementDate: c.disbursementDate ?? on });
    } catch { /* the car page syncs it next time it opens */ }
  };
  const title = 'Loan money received';
  if (money.error || deal.error) return <Modal isOpen title={title} onClose={onClose}><p role="alert" className="text-sm text-red-400">{(money.error ?? deal.error)?.message}</p></Modal>;
  if (!money.data || (dealerCar && !deal.data)) return <Modal isOpen title={title} onClose={onClose}><p className="text-sm text-gray-400">Loading…</p></Modal>;
  // Money already saved for this loan (not yet matched on Bank check) is not asked for again.
  const entries = money.data.entries;
  const balance = paymentBalanceCents(loan);
  if (coverMoneyOwed([{ id: loan.id, leftCents: balance }], entries).covered.has(loan.id))
    return <Modal isOpen title={title} onClose={onClose}><div className="space-y-3"><p className="text-sm text-gray-300">This loan is already recorded.</p><Link to={`/inventory/${car.id}`} className="text-sm text-gold-400" onClick={onClose}>Open the car →</Link></div></Modal>;
  const linked = entries.filter((e) => e.state === 'to_match' && e.loanPaymentId === loan.id).reduce((s, e) => s + e.amountCents + (e.deductionsCents ?? 0), 0);
  const left = Math.max(0, balance - linked);
  return <RecordMoney car={car} actorId={actorId} defaultAmountCents={left} defaultNote={`Bank loan${bank ? ' · ' + bank : ''}`} top={top}
    loan={{ paymentId: loan.id, leftCents: left, bills: loanBills(payments, car.id), addOns: [],
      dealer: linked === 0 ? dealerTookFor(car, deal.data, loan, () => { void deal.reload(); }) : undefined }}
    onClose={onClose} onSaved={() => { void money.reload(); void markIfDone(); }} />;
}
