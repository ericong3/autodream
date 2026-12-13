// Accounting > To check > Money in: the salesmen's payments, one car at a time.
// Pure helpers (grouping, flags, the save plan) so they can be tested alone.
import type { PaymentClaim } from './paymentClaims';

export type Answer =
  | { kind: 'in'; date: string }            // in the bank on this date
  | { kind: 'back'; reason: string }         // send back to the salesman
  | { kind: 'keep'; keepId: string; date: string } // a double: keep this one (in the bank on date), send the rest back
  | { kind: 'both' };                         // a double: all are real, each in the bank on its own date

/** One thing to answer on a car: a single payment, or a group sent twice. */
export type Item = { key: string; claims: PaymentClaim[]; double: boolean; uploadDay: boolean };
export type CarToCheck = { carId: string; plate: string; name: string; who: string; items: Item[]; firstPaid: string; totalCents: number };

/** The day a payment was sent, in Malaysia. */
export function sentDay(c: PaymentClaim): string {
  return new Date(new Date(c.submittedAt).getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** Waiting payments grouped by car, oldest money first. Same car + same amount = a double. */
export function carsToCheck(claims: PaymentClaim[]): CarToCheck[] {
  const byCar = new Map<string, PaymentClaim[]>();
  for (const c of claims) if (c.state === 'waiting') byCar.set(c.carId, [...(byCar.get(c.carId) ?? []), c]);
  const out: CarToCheck[] = [];
  for (const [carId, list] of byCar) {
    const sorted = [...list].sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.submittedAt.localeCompare(b.submittedAt));
    const byAmount = new Map<number, PaymentClaim[]>();
    for (const c of sorted) byAmount.set(c.amountCents, [...(byAmount.get(c.amountCents) ?? []), c]);
    const items: Item[] = [];
    const seen = new Set<number>();
    for (const c of sorted) {
      if (seen.has(c.amountCents)) continue;
      seen.add(c.amountCents);
      const group = byAmount.get(c.amountCents)!;
      items.push({ key: group.map((g) => g.id).join('+'), claims: group, double: group.length > 1, uploadDay: group.some((g) => g.paidOn === sentDay(g)) });
    }
    const names = [...new Set(sorted.map((c) => c.submittedBy ?? 'Salesman'))];
    out.push({ carId, plate: sorted[0].carPlate || 'No plate', name: sorted[0].carName ?? '', who: names.join(', '), items, firstPaid: sorted[0].paidOn,
      totalCents: sorted.reduce((s, c) => s + c.amountCents, 0) });
  }
  return out.sort((a, b) => a.firstPaid.localeCompare(b.firstPaid) || a.plate.localeCompare(b.plate));
}

export type Step = { claimId: string; action: 'confirm'; receivedOn: string } | { claimId: string; action: 'send_back'; reason: string };

/** What "Save car" will do, in order: send-backs first, then the money. */
export function savePlan(car: CarToCheck, answers: Record<string, Answer>): Step[] {
  const back: Step[] = [], money: Step[] = [];
  for (const it of car.items) {
    const a = answers[it.key];
    if (!a) throw new Error('Answer every payment first.');
    for (const c of it.claims) {
      if (a.kind === 'in') money.push({ claimId: c.id, action: 'confirm', receivedOn: a.date });
      else if (a.kind === 'both') money.push({ claimId: c.id, action: 'confirm', receivedOn: c.paidOn });
      else if (a.kind === 'back') back.push({ claimId: c.id, action: 'send_back', reason: a.reason });
      else if (c.id === a.keepId) money.push({ claimId: c.id, action: 'confirm', receivedOn: a.date });
      else back.push({ claimId: c.id, action: 'send_back', reason: 'Sent twice' });
    }
  }
  return [...back, ...money];
}

export const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
