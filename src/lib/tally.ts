// Tally (Director): each receipt the Director approved, checked one by one against the bank
// statement. Pure rules, no I/O, so they can be tested alone. Money is in cents.
// The app only suggests a bank line when exactly one fits; the Director always presses.
import type { PaymentClaim } from './paymentClaims';

export type TallyKind = 'same' | 'wait' | 'reject';
export type TallyMark = { id: string; claimId: string; kind: TallyKind; lineId: string | null; why: string | null; by: string | null; at: string };
/** A money-in line of the bank statement. */
export type InLine = { id: string; date: string; cents: number; text: string; who?: string };

const dayN = (d: string) => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
/** Days from a to b (b later = positive). */
export const daysFrom = (a: string, b: string) => dayN(b) - dayN(a);

export const monthOf = (c: PaymentClaim) => c.paidOn.slice(0, 7);

/** Months from Dec 2025 to `today`'s month, oldest first ("2025-12"). */
export function tallyMonths(today: string, first = '2025-12'): string[] {
  const out: string[] = [];
  let [y, m] = first.split('-').map(Number);
  const [ty, tm] = today.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1; } }
  return out;
}

/** The answer in force for each receipt (Same / Waiting), and the receipts rejected from here. */
export function answers(marks: TallyMark[]): { byClaim: Map<string, TallyMark>; rejected: Map<string, TallyMark> } {
  const byClaim = new Map<string, TallyMark>(), rejected = new Map<string, TallyMark>();
  for (const m of marks) (m.kind === 'reject' ? rejected : byClaim).set(m.claimId, m);
  return { byClaim, rejected };
}

/** Money still free on each bank line: the line minus the receipts already marked Same on it. */
export function lineRoom(lines: InLine[], marks: TallyMark[], claims: PaymentClaim[]): Map<string, number> {
  const amount = new Map(claims.map((c) => [c.id, c.amountCents]));
  const room = new Map(lines.map((l) => [l.id, l.cents]));
  for (const m of marks) if (m.kind === 'same' && m.lineId && room.has(m.lineId)) room.set(m.lineId, room.get(m.lineId)! - (amount.get(m.claimId) ?? 0));
  return room;
}

/** Receipts of this month still to check, oldest payment first. */
export function queue(claims: PaymentClaim[], byClaim: Map<string, TallyMark>, month: string): PaymentClaim[] {
  return claims.filter((c) => c.state === 'confirmed' && monthOf(c) === month && !byClaim.has(c.id))
    .sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.submittedAt.localeCompare(b.submittedAt));
}

/** Untouched lines with exactly this amount, reached 0–3 days after the customer paid. */
function sameAmount(c: PaymentClaim, lines: InLine[], room: Map<string, number>): InLine[] {
  return lines.filter((l) => l.cents === c.amountCents && room.get(l.id) === l.cents && daysFrom(c.paidOn, l.date) >= 0 && daysFrom(c.paidOn, l.date) <= 3);
}

/** The bank line the app suggests: only when exactly ONE fits, otherwise none (never a guess). */
export function suggestLine(c: PaymentClaim, lines: InLine[], room: Map<string, number>): InLine | null {
  const fits = sameAmount(c, lines, room);
  return fits.length === 1 ? fits[0] : null;
}

/** Why there is no suggestion: several lines have this amount, or none. */
export function sameAmountCount(c: PaymentClaim, lines: InLine[], room: Map<string, number>): number {
  return lines.filter((l) => l.cents === c.amountCents && room.get(l.id) === l.cents && Math.abs(daysFrom(c.paidOn, l.date)) <= 14).length;
}

/**
 * Lines the Director can pick for this receipt: money-in lines with enough room left.
 * No search: from 7 days before to 14 days after the payment, same amount first, then nearest.
 * Search: amount ("9010", "9,010.00"), a word on the line, or a day ("6 Jul").
 */
export function pickList(c: PaymentClaim, lines: InLine[], room: Map<string, number>, query: string, dayLabel: (d: string) => string): InLine[] {
  const free = lines.filter((l) => (room.get(l.id) ?? 0) >= c.amountCents);
  const q = query.trim().toLowerCase();
  if (q) {
    const digits = q.replace(/[,\s]/g, '');
    return free.filter((l) => (/^\d+(\.\d{0,2})?$/.test(digits) && (l.cents / 100).toFixed(2).includes(digits)) || l.text.toLowerCase().includes(q) || dayLabel(l.date).toLowerCase().includes(q))
      .sort((a, b) => Math.abs(daysFrom(c.paidOn, a.date)) - Math.abs(daysFrom(c.paidOn, b.date))).slice(0, 60);
  }
  return free.filter((l) => daysFrom(c.paidOn, l.date) >= -7 && daysFrom(c.paidOn, l.date) <= 14)
    .sort((a, b) => Number(b.cents === c.amountCents) - Number(a.cents === c.amountCents) || Math.abs(daysFrom(c.paidOn, a.date)) - Math.abs(daysFrom(c.paidOn, b.date)));
}
