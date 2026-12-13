// Accounting > To check > Short and over: every delivered car where the customer's
// money does not add up. Same sum as Money in and the salesman's list:
// customer pays (deal less loan and trade-in) − money already in − slips still waiting.
// Above 0 = short (customer owes us), below 0 = over (paid too much).
import type { Car, Customer, User } from '../types';
import { coverMoneyOwed, customerMoneyLeft, moneyInCheck, type MoneyCheck, type MoneyDeal, type MoneyLine, type OwedIn } from './soldCarPage';
import { bookingCustomerOf, bookingDealOf, dealCustomerOf, moneyDealOf } from './customerMoney';
import { customerPartCents } from './moneyIn';

export type GapKind = 'remind' | 'monthly' | 'deal' | 'slip' | 'refund' | 'keep';
export const SHORT_KINDS: GapKind[] = ['remind', 'monthly', 'deal'];
export const OVER_KINDS: GapKind[] = ['slip', 'deal', 'refund', 'keep'];
export const GAP_LABEL: Record<GapKind, string> = {
  remind: 'Remind salesman', monthly: 'Paying monthly', deal: 'Fix the deal',
  slip: 'Wrong slip', refund: 'Refund', keep: 'Keep it',
};
export const GAP_WILL: Record<GapKind, string> = {
  remind: 'Stays on the salesman’s list until paid.',
  monthly: 'Stays here, marked monthly.',
  deal: 'Fix the deal on the car page. This answer stays until it adds up.',
  slip: 'Send the wrong slip back in Money in.',
  refund: 'Marked as a refund to pay. Pay it under Money out.',
  keep: 'Kept by the company. Say why.',
};

export type GapAnswer = { kind: GapKind; note: string | null; leftCents: number; by: string; at: string };
export type GapRow = { carId: string; owed: OwedIn[]; money: (MoneyLine & { receivedOn?: string })[]; waitingCents: number; answer: GapAnswer | null };

export type Gap = {
  car: Car; plate: string; name: string; buyer: string; who: string;
  deal: MoneyDeal; check: MoneyCheck;
  dueCents: number; inCents: number; waitingCents: number;
  /** due − in − waiting: above 0 short, below 0 over. */
  leftCents: number;
  answer: GapAnswer | null;
  /** The answer still fits: it was given for this same amount. */
  answered: boolean;
};

/**
 * Customer money already in. Up to what the customer owes it is the same as the
 * salesman's list (proof uploaded counts); money beyond that is counted too, so a
 * customer who paid too much shows. Loan money without a loan line is not customer money.
 */
export function customerInCents(deal: MoneyDeal, owed: OwedIn[], money: MoneyLine[], loanInWithoutLine: boolean): { inCents: number; check: MoneyCheck } {
  const check = moneyInCheck(deal, owed, money, loanInWithoutLine);
  const pieces = check.pieces.filter((p) => p.id === 'deposit' || p.id === 'down' || p.id === 'balance');
  const piecesCents = pieces.reduce((s, p) => s + p.cents, 0);
  const leftCents = customerMoneyLeft(check).reduce((s, p) => s + p.cents, 0);
  const cover = coverMoneyOwed(owed.map((o) => ({ id: o.id, leftCents: o.leftCents })), money);
  const paidCents = owed.filter((o) => o.type === 'customer_collection')
    .reduce((s, o) => s + (cover.covered.has(o.id) ? o.amountCents : o.amountCents - o.leftCents), 0);
  let spare = cover.spareCents;
  const loanLine = owed.some((o) => o.type === 'loan_disbursement');
  if (!loanLine && deal.loan && loanInWithoutLine) spare = Math.max(0, spare - deal.loan.cents);
  const extra = Math.max(0, paidCents + spare - piecesCents);
  return { inCents: piecesCents - leftCents + extra, check };
}

export function dealFor(car: Car, customers: Customer[]): { deal: MoneyDeal; buyer: string } | null {
  const buyer = dealCustomerOf(car, customers);
  const booked = buyer ? undefined : bookingCustomerOf(car, customers);
  const deal = buyer ? moneyDealOf(car, buyer, false) : booked ? bookingDealOf(booked) : null;
  return deal ? { deal, buyer: (buyer ?? booked)?.name ?? '' } : null;
}

/** Every delivered car whose customer money is short or over, biggest first. */
export function moneyGaps(rows: GapRow[], cars: Car[], customers: Customer[], users: User[]): Gap[] {
  const out: Gap[] = [];
  for (const r of rows) {
    const car = cars.find((c) => c.id === r.carId);
    if (!car) continue;
    const found = dealFor(car, customers);
    if (!found) continue;
    const dueCents = customerPartCents(found.deal);
    const loanIn = !!car.moneyReceived || car.disbursementStatus === 'disbursed';
    const { inCents, check } = customerInCents(found.deal, r.owed, r.money, loanIn);
    const leftCents = dueCents - inCents - r.waitingCents;
    if (leftCents === 0) continue;
    const sp = car.assignedSalesperson;
    const who = users.find((u) => u.id === sp)?.name ?? sp ?? '';
    out.push({
      car, plate: car.carPlate || 'No plate', name: `${car.make} ${car.model}`.trim(), buyer: found.buyer, who,
      deal: found.deal, check, dueCents, inCents, waitingCents: r.waitingCents, leftCents,
      answer: r.answer, answered: !!r.answer && r.answer.leftCents === leftCents,
    });
  }
  return out.sort((a, b) => Number(a.answered) - Number(b.answered) || Math.abs(b.leftCents) - Math.abs(a.leftCents));
}
