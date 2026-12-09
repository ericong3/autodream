import { Link } from 'react-router-dom';
import type { Car, Payment } from '../types';
import { useStore } from '../store';
import Modal from './Modal';
import { useInvestorQuery } from '../lib/investorFinance';
import { paymentBalanceCents } from '../lib/companyBankPayments';
import { moneyRequest, type MoneyEntry } from '../lib/moneyReceived';
import { coverMoneyOwed } from '../lib/soldCarPage';
import { RecordMoney, loanBills } from './MoneyReceivedPanel';

/** Bank loan money from the Sales card or To pay: the same form as the car page's Mark received. */
export default function LoanMoneyStart({ car, loan, actorId, onClose }: { car: Car; loan: Payment; actorId: string; onClose: () => void }) {
  const payments = useStore((s) => s.payments);
  const bank = useStore((s) => s.customers.find((c) => c.interestedCarId === car.id && c.loanWorkOrder)?.loanWorkOrder?.bank);
  const money = useInvestorQuery<{ entries: MoneyEntry[] }>(`money-received:${actorId}:${car.id}`, () => moneyRequest('list', { carId: car.id }));
  if (money.error) return <Modal isOpen title="Loan money received" onClose={onClose}><p role="alert" className="text-sm text-red-400">{money.error.message}</p></Modal>;
  if (!money.data) return <Modal isOpen title="Loan money received" onClose={onClose}><p className="text-sm text-gray-400">Loading…</p></Modal>;
  // Money already saved for this loan (not yet matched on Bank check) is not asked for again.
  const entries = money.data.entries;
  const balance = paymentBalanceCents(loan);
  if (coverMoneyOwed([{ id: loan.id, leftCents: balance }], entries).covered.has(loan.id))
    return <Modal isOpen title="Loan money received" onClose={onClose}><div className="space-y-3"><p className="text-sm text-gray-300">This loan is already recorded.</p><Link to={`/inventory/${car.id}`} className="text-sm text-gold-400" onClick={onClose}>Open the car →</Link></div></Modal>;
  const linked = entries.filter((e) => e.state === 'to_match' && e.loanPaymentId === loan.id).reduce((s, e) => s + e.amountCents + (e.deductionsCents ?? 0), 0);
  const left = Math.max(0, balance - linked);
  return <RecordMoney car={car} actorId={actorId} defaultAmountCents={left} defaultNote={`Bank loan${bank ? ' · ' + bank : ''}`}
    loan={{ paymentId: loan.id, leftCents: left, bills: loanBills(payments, car.id), addOns: [] }}
    onClose={onClose} onSaved={() => { void money.reload(); void useStore.getState().loadAll(true); }} />;
}
