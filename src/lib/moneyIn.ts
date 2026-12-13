// Accounting > To check > Money in: the salesmen's payments, one car at a time.
// Pure helpers (grouping, flags, the customer sum, the save plan) so they can be tested alone.
import type { PaymentClaim } from './paymentClaims';
import type { MoneyDeal } from './soldCarPage';

export type Answer =
  | { kind: 'in'; date: string }            // in the bank on this date
  | { kind: 'back'; reason: string };        // send back to the salesman

/** One payment to answer. The same amount twice can be real (monthly payments),
 *  so every slip is its own line; the customer sum shows if it adds up. */
export type Item = { key: string; claims: [PaymentClaim]; uploadDay: boolean };
export type CarToCheck = { carId: string; plate: string; name: string; who: string; items: Item[]; firstPaid: string; totalCents: number };

/** The day a payment was sent, in Malaysia. */
export function sentDay(c: PaymentClaim): string {
  return new Date(new Date(c.submittedAt).getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** Waiting payments grouped by car, oldest money first, one line per slip. */
export function carsToCheck(claims: PaymentClaim[]): CarToCheck[] {
  const byCar = new Map<string, PaymentClaim[]>();
  for (const c of claims) if (c.state === 'waiting') byCar.set(c.carId, [...(byCar.get(c.carId) ?? []), c]);
  const out: CarToCheck[] = [];
  for (const [carId, list] of byCar) {
    const sorted = [...list].sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.submittedAt.localeCompare(b.submittedAt));
    const items: Item[] = sorted.map((c) => ({ key: c.id, claims: [c], uploadDay: c.paidOn === sentDay(c) }));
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
      else back.push({ claimId: c.id, action: 'send_back', reason: a.reason });
    }
  }
  return [...back, ...money];
}

export const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** What the customer pays us themselves: the deal total less the bank loan and the trade-in. */
export function customerPartCents(deal: MoneyDeal): number {
  return deal.totalCents - (deal.loan?.cents ?? 0) - (deal.trade?.cents ?? 0);
}

export type CarSum = {
  /** null = no deal keyed in. */
  dueCents: number | null;
  /** null = still loading what is already in the bank. */
  inBankCents: number | null;
  /** The slips on screen, less the ones ticked "Send back". */
  slipsCents: number;
  /** due - in bank - slips: above 0 short, below 0 over. */
  leftCents: number | null;
  state: 'exact' | 'short' | 'over' | 'missing' | 'loading';
};
/** Does the customer's money add up: what they owe, what is in, what these slips bring. */
export function carSum(car: CarToCheck, answers: Record<string, Answer>, dueCents: number | null, inBankCents: number | null): CarSum {
  const slipsCents = car.items.reduce((s, it) => (answers[it.key]?.kind === 'back' ? s : s + it.claims[0].amountCents), 0);
  if (dueCents === null) return { dueCents, inBankCents, slipsCents, leftCents: null, state: 'missing' };
  if (inBankCents === null) return { dueCents, inBankCents, slipsCents, leftCents: null, state: 'loading' };
  const leftCents = dueCents - inBankCents - slipsCents;
  return { dueCents, inBankCents, slipsCents, leftCents, state: leftCents === 0 ? 'exact' : leftCents > 0 ? 'short' : 'over' };
}

// PDF or photo: the stored file's own type (its address ends .pdf/.png/.jpg), not the
// name the phone gave it — some phones call a photo "x.pdf".
export function isPdf(url: string, name: string): boolean {
  try { const ext = new URL(url).pathname.toLowerCase().match(/\.(pdf|png|jpe?g)$/)?.[1]; if (ext) return ext === 'pdf'; } catch { /* not a full address */ }
  return /\.pdf$/i.test(name);
}
