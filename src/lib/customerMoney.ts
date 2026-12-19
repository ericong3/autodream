// The customer's deal piece by piece (deposit, down payment, bank loan, trade-in,
// balance), worked out the same way for the Director's car page and the
// salesman's "Prove payment" list.
import type { Car, Customer } from '../types';
import { deliveredDealPrice } from '../utils/deliveredDealPrice';
import { tradeInFigures } from '../utils/tradeIn';
import type { MoneyDeal } from './soldCarPage';

/** The customer who bought this car (the one with a work order on it). */
export function dealCustomerOf(car: Car, customers: Customer[]): Customer | undefined {
  return customers.find((c) => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));
}

/** Bought a car (has a Final deal or is delivered): never goes in the bin. */
export function boughtCar(c: Pick<Customer, 'delivered' | 'cashWorkOrder' | 'loanWorkOrder'>): boolean {
  return !!(c.delivered || c.cashWorkOrder || c.loanWorkOrder);
}

/** A customer who paid a booking fee on this car and has no Final deal yet. */
export function bookingCustomerOf(car: Car, customers: Customer[]): Customer | undefined {
  return customers.find((c) => c.interestedCarId === car.id && (c.bookingFee ?? 0) > 0 && !c.isDead && !c.isTrashed && !c.cashWorkOrder && !c.loanWorkOrder);
}

/** Before the Final deal: the only customer money is the booking fee. */
export function bookingDealOf(customer: Customer): MoneyDeal {
  const cents = Math.round((customer.bookingFee ?? 0) * 100);
  return { priceCents: cents, addOns: [], totalCents: cents, depositCents: cents, depositProof: !!customer.bookingFeeReceiptUrl && !customer.bookingFeeClaimed,
    downCents: 0, loan: null, trade: null, receiptUploaded: false, refundSent: false };
}

export function moneyDealOf(car: Car, customer: Customer | undefined, refundSent: boolean): MoneyDeal | null {
  const wo = customer?.loanWorkOrder ?? customer?.cashWorkOrder;
  if (!customer || !wo || car.outgoingConsignment) return null;
  const isLoan = !!customer.loanWorkOrder;
  const toCents = (n: number) => Math.round((n || 0) * 100);
  const { sellingPrice, discount } = deliveredDealPrice(car, wo);
  const insurance = wo.insurance ?? 0;
  const bankProduct = wo.bankProduct ?? 0;
  const additionalItems = wo.additionalItems ?? [];
  const additionalTotal = additionalItems.reduce((s, i) => s + i.amount, 0);
  const loanAmount = isLoan ? (car.disbursementExpectedAmount ?? car.disbursementAmount ?? customer.loanWorkOrder?.loanAmount ?? 0) : 0;
  const trade = tradeInFigures(wo);
  const tradeName = [wo.tradeInMake, wo.tradeInModel].filter(Boolean).join(' ') || 'Trade-in';
  const plusLines = [
    ...(insurance > 0 ? [{ label: 'Insurance', amount: insurance }] : []),
    ...(bankProduct > 0 ? [{ label: 'Bank Product', amount: bankProduct }] : []),
    ...additionalItems.map((i, k) => ({ label: k === trade.manualIndex ? `${tradeName} settlement top-up` : i.label, amount: i.amount })).filter((l) => l.amount > 0 && l.label.trim()),
    ...(trade.autoTopUp > 0 ? [{ label: `${tradeName} settlement top-up`, amount: trade.autoTopUp }] : []),
  ];
  const priceCents = toCents(sellingPrice - discount);
  return {
    priceCents,
    addOns: plusLines.map((l) => ({ label: l.label, cents: toCents(l.amount) })),
    totalCents: priceCents + toCents(insurance) + toCents(bankProduct) + toCents(additionalTotal) + toCents(trade.autoTopUp),
    depositCents: toCents(wo.bookingFee ?? 0), depositProof: !!customer.bookingFeeReceiptUrl && !customer.bookingFeeClaimed,
    downCents: 'downpayment' in wo ? toCents(wo.downpayment) : 0,
    loan: isLoan ? { bank: car.finalDeal?.bank || customer.loanWorkOrder?.bank || 'Bank', cents: toCents(loanAmount) } : null,
    trade: trade.credit > 0 ? { label: [wo.tradeInMake, wo.tradeInModel, wo.tradeInPlate].filter(Boolean).join(' ') || 'Trade-in car', cents: toCents(trade.credit) } : null,
    receiptUploaded: !!car.collectionReceiptUrl,
    refundSent,
  };
}
