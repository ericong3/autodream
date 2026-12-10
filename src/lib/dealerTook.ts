import type { Car, Payment } from '../types';
import { paymentBalanceCents } from './companyBankPayments';
import type { ConsignmentSnapshot } from './consignmentFinance';

/** "Dealer took" goes in the loan form while the dealer deal is open, not approved,
 *  no dealer share is saved yet and nothing of the loan has come in. */
export function dealerTookFor(car: Car, snapshot: (ConsignmentSnapshot & { dealerLoan?: unknown }) | null | undefined, loan: Payment | undefined, onSaved: () => void) {
  const k = snapshot?.case as { approved_at?: string | null; loan_payment_id?: string | null } | null | undefined;
  if (!car.consignment || car.outgoingConsignment || !car.consignmentFinanceOpen || !k || k.approved_at || snapshot?.dealerLoan) return undefined;
  if (!loan || loan.status !== 'pending' || k.loan_payment_id !== loan.id || paymentBalanceCents(loan) !== Math.round(loan.amount * 100)) return undefined;
  return { name: car.consignment.dealer || 'Dealer', onSaved };
}
