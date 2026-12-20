// Tally, other money in (Director): every bank line coming in that is not a salesman receipt,
// answered one by one. Pure rules, no I/O. Money in cents, positive.
// "Top up" and "refund" tie to a money-out answer that has an extra over its bills.
import type { OutAnswer } from './tallyOut';

export type InKind = 'customer_car' | 'passed_on' | 'loan_payout' | 'dealer_paid' | 'refund' | 'garage' | 'deposit_back' | 'director_in' | 'capital' | 'investor' | 'other' | 'wait';
export type InAnswer = { id: string; lineId: string; kind: InKind; carId: string | null; tieId: string | null; cents: number; note: string | null; why: string | null; by: string | null; at: string; moneyId?: string | null; moneyMade?: boolean | null };
export type InLine = { id: string; date: string; cents: number; text: string; who?: string };
export type InProposal = { kind: InKind; carId?: string; tieId?: string; note?: string; from: 'draft' | 'tie' };
/** An open extra on a money-out answer: a top up (their money paid on with ours), or paid too much (to get back). */
export type Tie = { id: string; kind: 'customer' | 'back'; openCents: number; outLineId: string };

export const IN_LABEL: Record<InKind, string> = {
  customer_car: 'Customer · car', passed_on: 'Top up', loan_payout: 'Loan payout', dealer_paid: 'Dealer paid us',
  refund: 'Refund', garage: 'Garage', deposit_back: 'Deposit back', director_in: 'Director put in', capital: 'Paid-up capital', investor: 'Investor / dealer', other: 'Other', wait: 'Not sure yet',
};
export const IN_SECTIONS: [string, [InKind, string?][]][] = [
  ['Customer & seller', [['customer_car', 'not sent by a salesman'], ['passed_on', 'their money, we paid it on']]],
  ['Bank & loans', [['loan_payout', 'bank pays the car loan'], ['dealer_paid']]],
  ['Back to us', [['refund', 'closes a “to get back”'], ['garage', 'card money, garage transfer'], ['deposit_back']]],
  ['Owner & investors', [['capital', 'shareholder buys shares'], ['director_in', 'a loan, can take back'], ['investor']]],
  ['', [['other', 'say what it was']]],
];
export const IN_WAIT_WHY = ['Ask salesman', 'Ask garage', 'Ask accountant', 'Not sure'];
export const needsCar = (k: InKind) => k === 'customer_car' || k === 'loan_payout';
/** Kinds whose money goes on the car (Link money already there, or Add it). */
export const carMoney = (k: InKind | '') => k === 'customer_car' || k === 'loan_payout' || k === 'dealer_paid';
export const mayHaveCar = (k: InKind) => needsCar(k) || k === 'dealer_paid';
export const tieKind = (k: InKind): 'customer' | 'back' | null => (k === 'passed_on' ? 'customer' : k === 'refund' ? 'back' : null);

/** Money-out extras still open after the money in already tied to them. */
export function openTies(outs: OutAnswer[], ins: InAnswer[]): Tie[] {
  const took = new Map<string, number>();
  for (const a of ins) if (a.tieId) took.set(a.tieId, (took.get(a.tieId) ?? 0) + a.cents);
  return outs.filter((o) => o.kind === 'car' && o.overCents > 0)
    .map((o) => ({ id: o.id, kind: o.overKind ?? 'back', openCents: o.overCents - (took.get(o.id) ?? 0), outLineId: o.lineId } as Tie))
    .filter((t) => t.openCents > 0);
}

/** Bank lines of this month still to answer: money in, not a salesman receipt, not answered here. */
export function inQueue(lines: InLine[], skip: Set<string>, month: string): InLine[] {
  return lines.filter((l) => l.date.startsWith(month) && !skip.has(l.id));
}

/** The one open tie of the right kind whose open amount is exactly this money in. */
export function tieMatch(line: InLine, ties: Tie[]): InProposal | null {
  const c = ties.filter((t) => t.kind === 'customer' && t.openCents === line.cents);
  if (c.length === 1) return { kind: 'passed_on', tieId: c[0].id, from: 'tie' };
  return null;
}

const DRAFT: Record<string, InKind> = { car_sale: 'customer_car', booking: 'customer_car', garage: 'garage', garage_money: 'garage', own_transfer: 'garage', director_in: 'director_in', loan_in: 'loan_payout', investor_in: 'investor', other: 'other' };
/** The old Bank check answer on a money-in line, when it still makes a full answer. */
export function inFromDraft(answer: { kind?: string; car?: string; type?: string; note?: string } | undefined, carIdOfPlate: (p: string) => string | undefined): InProposal | null {
  const k = answer?.kind ? DRAFT[answer.kind] : undefined;
  if (!k) return null;
  const note = [answer?.type, answer?.note].filter(Boolean).join(' · ').slice(0, 300) || undefined;
  const carId = answer?.car ? carIdOfPlate(answer.car) : undefined;
  if (needsCar(k) && !carId) return null;
  if (k === 'other' && !note) return null;
  return { kind: k, ...(carId && mayHaveCar(k) ? { carId } : {}), ...(note ? { note } : {}), from: 'draft' };
}
