// Tally, other money in (Director): every bank line coming in that is not a salesman receipt,
// answered one by one. Pure rules, no I/O. Money in cents, positive.
// "Top up" and "refund" tie to a money-out answer that has an extra over its bills.
import type { OutAnswer } from './tallyOut';

export type InKind = 'customer_car' | 'passed_on' | 'loan_payout' | 'dealer_paid' | 'refund' | 'garage' | 'deposit_back' | 'director_in' | 'capital' | 'held' | 'investor' | 'other' | 'wait';
export type InAnswer = { id: string; lineId: string; kind: InKind; carId: string | null; tieId: string | null; cents: number; note: string | null; why: string | null; by: string | null; at: string; moneyId?: string | null; moneyMade?: boolean | null };
export type InLine = { id: string; date: string; cents: number; text: string; who?: string };
export type InProposal = { kind: InKind; carId?: string; tieId?: string; note?: string; from: 'draft' | 'tie' };
/** An open extra on a money-out answer: a top up (their money paid on with ours), or paid too much (to get back). */
export type Tie = { id: string; kind: 'customer' | 'back' | 'deposit'; openCents: number; outLineId: string };

export const IN_LABEL: Record<InKind, string> = {
  customer_car: 'Customer · car', passed_on: 'Top up', loan_payout: 'Loan payout', dealer_paid: 'Dealer paid us',
  refund: 'Refund', garage: 'Garage', deposit_back: 'Deposit back', director_in: 'Director put in', capital: 'Paid-up capital', held: 'Deposit held', investor: 'Investor / dealer', other: 'Other', wait: 'Not sure yet',
};
export const IN_SECTIONS: [string, [InKind, string?][]][] = [
  ['Customer & seller', [['customer_car', 'not sent by a salesman'], ['passed_on', 'their money, we paid it on']]],
  ['Bank & loans', [['loan_payout', 'bank pays the car loan'], ['dealer_paid']]],
  ['Back to us', [['refund', 'closes a “to get back”'], ['garage', 'card money, garage transfer'], ['deposit_back'], ['held', 'we give it back later']]],
  ['Owner & investors', [['capital', 'shareholder buys shares'], ['director_in', 'a loan, can take back'], ['investor']]],
  ['', [['other', 'say what it was']]],
];
export const IN_WAIT_WHY = ['Ask salesman', 'Ask garage', 'Ask accountant', 'Not sure'];
export const needsCar = (k: InKind) => k === 'customer_car' || k === 'loan_payout';
/** Kinds whose money goes on the car (Link money already there, or Add it). */
export const carMoney = (k: InKind | '') => k === 'customer_car' || k === 'loan_payout' || k === 'dealer_paid';
export const mayHaveCar = (k: InKind) => needsCar(k) || k === 'dealer_paid';
export const tieKind = (k: InKind): Tie['kind'] | null => (k === 'passed_on' ? 'customer' : k === 'refund' ? 'back' : k === 'deposit_back' ? 'deposit' : null);

/** Money-out extras still open after the money in already tied to them. */
export function openTies(outs: OutAnswer[], ins: InAnswer[], lineCents?: (lineId: string) => number | undefined): Tie[] {
  const took = new Map<string, number>();
  for (const a of ins) if (a.tieId) took.set(a.tieId, (took.get(a.tieId) ?? 0) + a.cents);
  const over = outs.filter((o) => o.kind === 'car' && o.overCents > 0 && o.overKind !== 'general')
    .map((o) => ({ id: o.id, kind: o.overKind ?? 'back', openCents: o.overCents - (took.get(o.id) ?? 0), outLineId: o.lineId } as Tie));
  // A money-out Deposit or Car deposit (General) waits for its Deposit back.
  const deps = lineCents ? outs.filter((o) => o.kind === 'general' && (o.group === 'Deposit' || o.group === 'Car deposit'))
    .map((o) => ({ id: o.id, kind: 'deposit', openCents: (lineCents(o.lineId) ?? 0) - (took.get(o.id) ?? 0), outLineId: o.lineId } as Tie)) : [];
  return [...over, ...deps].filter((t) => t.openCents > 0);
}

/** Money back on a money-out Deposit: cents back so far (Deposit back tied to it). */
export const depositBack = (outId: string, ins: InAnswer[]) => ins.filter((a) => a.tieId === outId && a.kind === 'deposit_back').reduce((s, a) => s + a.cents, 0);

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

/** The car whose plate is written on the bank line (longest plate wins; plates of 5+ letters only). */
export function plateInText(text: string, cars: { id: string; plate: string }[]): string | undefined {
  const t = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  let best: { id: string; n: number } | undefined;
  for (const c of cars) {
    const p = c.plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (p.length >= 5 && t.includes(p) && (!best || p.length > best.n)) best = { id: c.id, n: p.length };
  }
  return best?.id;
}

/** One payment on the car this bank line can link to. links = bank lines already on it; full = no room left (greyed). */
export type PayRow = { v: string; title: string; sub: string; cents: number | null; links: { on: string; cents: number }[]; full: boolean };
type Entry = { id: string; amountCents: number; receivedOn: string; bankName: string | null; note: string; state: string; loanPaymentId?: string | null };
/**
 * The car's payments for the Tally card: a loan ticked received with no money record (v 'flag'),
 * every money record on the car. A payment takes bank lines until they add up to it (a loan paid in parts).
 */
export function carPayRows(o: {
  carId: string; kind: InKind | ''; entries: Entry[]; answers: InAnswer[]; lineDate: (lineId: string) => string | undefined;
  loan: { bank: string; cents: number } | null; loanTicked: boolean;
}): PayRow[] {
  const linksOf = (xs: InAnswer[]) => xs.map((a) => ({ on: o.lineDate(a.lineId) ?? '', cents: a.cents })).sort((a, b) => a.on.localeCompare(b.on));
  const isLoan = (k: string) => k === 'loan_payout' || k === 'dealer_paid';
  const rows: PayRow[] = [];
  const loanHasRecord = o.entries.some((m) => m.loanPaymentId || (o.loan && m.amountCents === o.loan.cents) || o.answers.some((a) => a.moneyId === m.id && isLoan(a.kind)));
  if (isLoan(o.kind) && o.loan && o.loanTicked && !loanHasRecord) {
    const links = linksOf(o.answers.filter((a) => a.carId === o.carId && isLoan(a.kind) && !a.moneyId));
    rows.push({ v: 'flag', title: `Bank loan · ${o.loan.bank || 'loan'}`, sub: 'ticked received · no bank line yet', cents: o.loan.cents, links, full: links.reduce((s, x) => s + x.cents, 0) >= o.loan.cents });
  }
  for (const m of o.entries) {
    const mine = o.answers.filter((a) => a.moneyId === m.id);
    const links = linksOf(mine);
    rows.push({ v: m.id, title: m.note?.trim() || 'Money received', sub: [m.bankName, m.state === 'matched' ? 'matched in Bank check' : 'no bank line yet'].filter(Boolean).join(' · '),
      cents: m.amountCents, links, full: mine.some((a) => a.moneyMade) || (links.length > 0 && links.reduce((s, x) => s + x.cents, 0) >= m.amountCents) });
  }
  return rows;
}

/**
 * Car page money trail: which bank line date Tally linked to each received piece.
 * Loan: a Loan payout / Dealer paid answer on the car. Customer pieces: a Customer · car answer
 * with the same amount (each answer used once). No date = no bank line yet.
 */
export function pieceTrail(pieces: { id: string; cents: number; state: string }[], answers: InAnswer[], dates: Record<string, string>): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  const loan = answers.find((a) => a.kind === 'loan_payout' || a.kind === 'dealer_paid');
  for (const p of pieces) {
    if (p.state !== 'in') continue;
    const a = p.id === 'loan' ? loan : answers.find((x) => x.kind === 'customer_car' && !used.has(x.id) && x.cents === p.cents);
    if (!a) continue;
    used.add(a.id);
    out.set(p.id, dates[a.lineId] ?? '');
  }
  return out;
}
