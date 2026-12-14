// Tally (Director): each receipt the Director approved, checked one by one against the bank
// statement. Pure rules, no I/O, so they can be tested alone. Money is in cents.
// The app only suggests a bank line when exactly one fits; the Director always presses.
import type { PaymentClaim } from './paymentClaims';

export type TallyKind = 'same' | 'wait' | 'reject';
/** `lines`: the bank lines that received a Same receipt and how much of each (one or several). */
export type TallyMark = { id: string; claimId: string; kind: TallyKind; lineId: string | null; lines?: { lineId: string; cents: number }[]; why: string | null; by: string | null; at: string };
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

/** The bank lines (and cents of each) a Same answer used. */
export function markLines(m: TallyMark, claims: PaymentClaim[]): { lineId: string; cents: number }[] {
  if (m.lines?.length) return m.lines;
  const c = claims.find((x) => x.id === m.claimId);
  return m.lineId && c ? [{ lineId: m.lineId, cents: c.amountCents }] : [];
}

/** Money still free on each bank line: the line minus the receipts already marked Same on it. */
export function lineRoom(lines: InLine[], marks: TallyMark[], claims: PaymentClaim[]): Map<string, number> {
  const room = new Map(lines.map((l) => [l.id, l.cents]));
  for (const m of marks) if (m.kind === 'same') for (const x of markLines(m, claims)) if (room.has(x.lineId)) room.set(x.lineId, room.get(x.lineId)! - x.cents);
  return room;
}

/** Can these ticked lines take the receipt? One line: enough room. Several: their free money adds up exactly. */
export function ticksFit(c: PaymentClaim, ids: string[], room: Map<string, number>): { sum: number; ok: boolean } {
  const sum = ids.reduce((s, id) => s + Math.max(room.get(id) ?? 0, 0), 0);
  const ok = ids.length === 1 ? sum >= c.amountCents : ids.length >= 2 && ids.length <= 6 && sum === c.amountCents && ids.every((id) => (room.get(id) ?? 0) > 0);
  return { sum, ok };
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

/**
 * Two untouched lines, 0–3 days after the payment, that add up exactly to the receipt
 * (e.g. cash 46,000.00 + transfer 47.58). Only when exactly ONE such pair exists and no single line fits.
 */
export function suggestPair(c: PaymentClaim, lines: InLine[], room: Map<string, number>): [InLine, InLine] | null {
  if (sameAmount(c, lines, room).length) return null;
  const near = lines.filter((l) => l.cents < c.amountCents && room.get(l.id) === l.cents && daysFrom(c.paidOn, l.date) >= 0 && daysFrom(c.paidOn, l.date) <= 3);
  let found: [InLine, InLine] | null = null;
  for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
    if (near[i].cents + near[j].cents !== c.amountCents) continue;
    if (found) return null;
    found = [near[i], near[j]];
  }
  return found;
}

/** Why there is no suggestion: several lines have this amount, or none. */
export function sameAmountCount(c: PaymentClaim, lines: InLine[], room: Map<string, number>): number {
  return lines.filter((l) => l.cents === c.amountCents && room.get(l.id) === l.cents && Math.abs(daysFrom(c.paidOn, l.date)) <= 14).length;
}

/**
 * Lines the Director can tick for this receipt: money-in lines with money left (a line smaller
 * than the receipt can be ticked together with others).
 * No search: from 7 days before to 14 days after the payment, same amount first, then nearest.
 * Search: amount ("9010", "9,010.00"), a word on the line, or a day ("6 Jul").
 */
export function pickList(c: PaymentClaim, lines: InLine[], room: Map<string, number>, query: string, dayLabel: (d: string) => string): InLine[] {
  const free = lines.filter((l) => (room.get(l.id) ?? 0) > 0);
  const q = query.trim().toLowerCase();
  if (q) {
    const digits = q.replace(/[,\s]/g, '');
    return free.filter((l) => (/^\d+(\.\d{0,2})?$/.test(digits) && (l.cents / 100).toFixed(2).includes(digits)) || l.text.toLowerCase().includes(q) || dayLabel(l.date).toLowerCase().includes(q))
      .sort((a, b) => Math.abs(daysFrom(c.paidOn, a.date)) - Math.abs(daysFrom(c.paidOn, b.date))).slice(0, 60);
  }
  return free.filter((l) => daysFrom(c.paidOn, l.date) >= -7 && daysFrom(c.paidOn, l.date) <= 14)
    .sort((a, b) => Number(b.cents === c.amountCents) - Number(a.cents === c.amountCents) || Math.abs(daysFrom(c.paidOn, a.date)) - Math.abs(daysFrom(c.paidOn, b.date)));
}
