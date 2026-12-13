// Salesman's "Prove payments" list: a car stays while the customer still owes anything
// (from the deal and the money already confirmed), even when every slip is sent.
import type { Car, Customer } from '../types';
import { customerMoneyLeft, moneyInCheck } from './soldCarPage';
import { bookingCustomerOf, bookingDealOf, dealCustomerOf, moneyDealOf } from './customerMoney';
import type { ClaimPiece, MyClaimCar, PaymentClaim } from './paymentClaims';

export type ProofCar = { car: Car; buyer: string; left: { id: ClaimPiece; label: string; cents: number }[]; leftCents: number; waitingCents: number; claims: PaymentClaim[] };

/** The salesman's cars with customer money still to prove, most urgent first. */
export function proofCars(mine: MyClaimCar[], cars: Car[], customers: Customer[]): ProofCar[] {
  const out: ProofCar[] = [];
  for (const m of mine) {
    const car = cars.find((c) => c.id === m.carId);
    if (!car) continue;
    const customer = dealCustomerOf(car, customers);
    const booked = customer ? undefined : bookingCustomerOf(car, customers);
    const deal = customer ? moneyDealOf(car, customer, false) : booked ? bookingDealOf(booked) : null;
    if (!deal) continue;
    const check = moneyInCheck(deal, m.owed, m.money, !!car.moneyReceived || car.disbursementStatus === 'disbursed');
    const left = customerMoneyLeft(check).map((p) => ({ id: p.id as ClaimPiece, label: p.label, cents: p.cents }));
    const leftCents = left.reduce((s, p) => s + p.cents, 0);
    if (leftCents <= 0) continue;
    const waitingCents = m.claims.filter((k) => k.state === 'waiting').reduce((s, k) => s + k.amountCents, 0);
    out.push({ car, buyer: (customer ?? booked)?.name ?? '', left, leftCents, waitingCents, claims: m.claims });
  }
  const rank = (p: ProofCar) => p.claims.some((k) => k.state === 'sent_back') && p.waitingCents < p.leftCents ? 0 : p.waitingCents < p.leftCents ? 1 : 2;
  return out.sort((a, b) => rank(a) - rank(b) || b.leftCents - a.leftCents);
}
