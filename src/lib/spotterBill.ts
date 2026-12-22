// A spotter added, changed or removed on a car that is ALREADY delivered.
// At delivery the app makes the spotter's commission bill and its books entry; a
// spotter saved later would otherwise get neither. This keeps them in step:
//   add    → bill (to pay) + books entry (source commission / owed), on the sale date
//   change → unpaid bill takes the new amount / person; old books entry cancelled, new one added
//   remove → unpaid bill removed; books entry cancelled
// A bill that is paid (fully or partly), saved in a payroll month, or from an investor /
// dealer deal is never touched: the car save is stopped instead (see spotterLockProblem).
// No I/O of its own, so it can be tested on its own.
import type { Car, ExternalSalesman, JournalEntry, Payment, User } from '../types';
import { buildPayableRecognizedEntry, LEDGER_ACCOUNTS } from '../utils/generateJournalEntries';
import { generateId } from '../utils/format';
import { introAmount, introBillId, introducerOf, isIntroBill } from './introducer';

const cents = (v: number | undefined) => Math.round((Number(v) || 0) * 100);
const rm = (v: number) => `RM ${(cents(v) / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ownBooks = (car: Car) => !car.investorFunded && !car.investorId && !car.consignment && !car.outgoingConsignment && !car.consignmentFinanceOpen;
const delivered = (car: Car) => car.status === 'delivered';
const spotterBills = (car: Car, payments: Payment[]) => payments.filter((p) => p.type === 'source_commission' && p.carId === car.id && !p.obligationReplaced && !isIntroBill(p));
const locked = (p: Payment, savedBillIds: Set<string>) =>
  p.status === 'transferred' || (p.bankPaidCents ?? 0) > 0 || savedBillIds.has(p.id) || p.id.startsWith('uc_commission_') || p.id.startsWith('consign-');
const SPOT_KEYS: (keyof Car)[] = ['sourceType', 'sourceSalesmanId', 'externalSalesmanId', 'sourceCommission'];
export const spotChanged = (a: Car, b: Car) => SPOT_KEYS.some((k) => (k === 'sourceCommission' ? cents(a[k] as number) !== cents(b[k] as number) : (a[k] ?? null) !== (b[k] ?? null)));

/** Who the car says should get the spotter's commission, or null. */
export function spotterOf(car: Car, users: User[], agents: ExternalSalesman[]): Pick<Payment, 'recipientType' | 'recipientId' | 'recipientName' | 'bankName' | 'accountNumber' | 'accountHolder'> | null {
  if (!(cents(car.sourceCommission) > 0)) return null;
  if (car.sourceType === 'external' && car.externalSalesmanId) {
    const a = agents.find((x) => x.id === car.externalSalesmanId);
    return a ? { recipientType: 'external_salesman', recipientId: a.id, recipientName: a.name, bankName: a.bank, accountNumber: a.bankAccount, accountHolder: undefined } : null;
  }
  if (car.sourceType === 'internal' && car.sourceSalesmanId) {
    const u = users.find((x) => x.id === car.sourceSalesmanId);
    return u ? { recipientType: 'user', recipientId: u.id, recipientName: u.name, bankName: u.bankName, accountNumber: u.bankAccountNumber, accountHolder: u.bankAccountHolder } : null;
  }
  return null;
}

/** Stop the car save when it would change a spotter whose bill is already paid. */
export function spotterLockProblem(before: Car, after: Car, payments: Payment[], savedBillIds: Set<string>): string | null {
  if (!delivered(before) || !ownBooks(before) || !spotChanged(before, after)) return null;
  const paid = spotterBills(before, payments).find((p) => locked(p, savedBillIds));
  return paid ? `The spotter's commission (${rm(paid.amount)} to ${paid.recipientName}) is paid or saved in payroll, so the spotter can't change. A mistake needs a reviewed correction.` : null;
}

export type SpotterStep =
  | { kind: 'add'; bill: Payment; entry: JournalEntry | null }
  | { kind: 'change'; bill: Payment; patch: Partial<Payment>; before: Partial<Payment>; voidIds: string[]; entry: JournalEntry | null; why: string }
  | { kind: 'remove'; bill: Payment; voidIds: string[]; why: string };

/** What to do with the spotter's bill and books entry after a delivered car was saved. */
export function spotterBillPlan(o: {
  before: Car; after: Car; payments: Payment[]; journalEntries: JournalEntry[]; users: User[]; agents: ExternalSalesman[]; savedBillIds: Set<string>; actorId: string; today: string;
}): SpotterStep | null {
  const { before, after, payments, journalEntries, savedBillIds, actorId } = o;
  if (!delivered(after) || !ownBooks(after)) return null;
  const bills = spotterBills(after, payments);
  if (bills.length > 1 || bills.some((p) => locked(p, savedBillIds))) return null;   // never guess; paid bills never change here
  const bill = bills[0], who = spotterOf(after, o.users, o.agents);
  // Only when this save changed the spotter: old delivered cars whose commission was settled
  // outside the app must never get a surprise bill just by being saved.
  if (!spotChanged(before, after)) return null;
  const label = `${after.make} ${after.model}${after.carPlate ? ` (${after.carPlate})` : ''}`;
  const active = journalEntries.filter((e) => !e.voided && e.sourceType === 'source_commission' && (e.sourceId === after.id || (bill && e.sourceId === bill.id)) && (!e.carId || e.carId === after.id));
  const saleDate = journalEntries.find((e) => !e.voided && e.sourceType === 'car_sold' && e.sourceId === after.id)?.date;
  const date = active[0]?.date ?? saleDate ?? o.today;
  const amount = cents(after.sourceCommission) / 100;
  const entry = (n: number, note = '') => buildPayableRecognizedEntry({ expenseAccountId: LEDGER_ACCOUNTS.expSourceComm, amount: n, description: `Source commission recognized — ${who?.recipientName ?? ''} · ${label}${note}`, car: after, sourceType: 'source_commission', sourceId: after.id, createdBy: actorId, date });

  if (who && !bill) {
    return {
      kind: 'add',
      bill: { id: generateId(), type: 'source_commission', carId: after.id, ...who, amount, description: `Source comm. — ${label}`, status: 'pending', createdAt: new Date().toISOString() } as Payment,
      entry: active.length ? null : entry(amount),
    };
  }
  if (!who && bill) return { kind: 'remove', bill, voidIds: active.map((e) => e.id), why: `Spotter removed from the car (was ${rm(bill.amount)} to ${bill.recipientName})` };
  if (who && bill) {
    const samePerson = bill.recipientType === who.recipientType && bill.recipientId === who.recipientId;
    if (samePerson && cents(bill.amount) === cents(amount)) return null;
    const patch: Partial<Payment> = { amount, ...(samePerson ? {} : who) };
    const before: Partial<Payment> = { amount: bill.amount, ...(samePerson ? {} : { recipientType: bill.recipientType, recipientId: bill.recipientId, recipientName: bill.recipientName, bankName: bill.bankName, accountNumber: bill.accountNumber, accountHolder: bill.accountHolder }) };
    const why = `Spotter changed on the car from ${rm(bill.amount)} to ${bill.recipientName} to ${rm(amount)} to ${who.recipientName}; replaced by a new entry`;
    return { kind: 'change', bill, patch, before, voidIds: active.map((e) => e.id), entry: entry(amount, ` (changed from ${rm(bill.amount)})`), why };
  }
  return null;
}

export type SpotterDeps = {
  addPayment: (p: Payment) => Promise<void>;
  updatePayment: (id: string, patch: Partial<Payment>) => Promise<void>;
  deletePayment: (id: string) => Promise<void>;
  addJournalEntry: (e: JournalEntry) => Promise<void>;
  voidJournalEntry: (id: string, by: string, reason: string) => Promise<void>;
  restoreJournalEntry: (id: string) => Promise<void>;
};

/** Do the step; if any part fails, put back what was done and say so. */
export async function applySpotterStep(step: SpotterStep, actorId: string, d: SpotterDeps, who = 'spotter'): Promise<void> {
  const undo: (() => Promise<void>)[] = [];
  try {
    if (step.kind === 'add') {
      await d.addPayment(step.bill); undo.push(() => d.deletePayment(step.bill.id));
      if (step.entry) { await d.addJournalEntry(step.entry); undo.push(() => d.voidJournalEntry(step.entry!.id, actorId, `${who[0].toUpperCase()}${who.slice(1)} bill not saved; entry cancelled`)); }
      return;
    }
    for (const id of step.voidIds) { await d.voidJournalEntry(id, actorId, step.why); undo.push(() => d.restoreJournalEntry(id)); }
    if (step.kind === 'remove') { await d.deletePayment(step.bill.id); return; }
    await d.updatePayment(step.bill.id, step.patch); undo.push(() => d.updatePayment(step.bill.id, step.before));
    if (step.entry) await d.addJournalEntry(step.entry);
  } catch (err) {
    let ok = true;
    for (const f of undo.reverse()) { try { await f(); } catch { ok = false; } }
    const why = err instanceof Error && err.message ? ` ${err.message}` : '';
    throw new Error(ok ? `Car saved, but the ${who}'s commission bill could not be updated, so it was left as before.${why}` : `Car saved, but the ${who}'s commission bill could not be updated or put back. Tell Claude.${why}`);
  }
}

/** A delivered car with a spotter but no spotter bill at all (e.g. the spotter was saved before
 *  this check existed). Shown on the car page as "Spotter bill missing · Make bill" — the
 *  Director decides with one click, so no old car ever gets a bill by surprise. ("Commission paid
 *  outside the app" is about the salesman's commission, so it does not hide this.) */
export function missingSpotterBill(o: { car: Car; payments: Payment[]; journalEntries: JournalEntry[]; users: User[]; agents: ExternalSalesman[]; actorId: string; today: string }): (SpotterStep & { kind: 'add' }) | null {
  const { car } = o;
  if (o.payments.some((p) => p.type === 'source_commission' && p.carId === car.id && !isIntroBill(p))) return null;
  const st = spotterBillPlan({ ...o, before: { ...car, sourceType: undefined, sourceSalesmanId: undefined, externalSalesmanId: undefined, sourceCommission: undefined }, after: car, savedBillIds: new Set() });
  return st?.kind === 'add' ? st : null;
}

// ── Introducer (who brought the buyer) ─────────────────────────────────────
// Same rules as the spotter, on its own bill `intro-<carId>` and its own books entry (keyed to that bill).
const INTRO_KEYS: (keyof Car)[] = ['introducerType', 'introducerUserId', 'introducerAgentId', 'introducerCommission'];
export const introChanged = (a: Car, b: Car) => INTRO_KEYS.some((k) => (k === 'introducerCommission' ? cents(a[k] as number) !== cents(b[k] as number) : (a[k] ?? null) !== (b[k] ?? null)));

/** Stop the save when it would change an introducer whose bill is already paid or saved in payroll. */
export function introLockProblem(before: Car, after: Car, payments: Payment[], savedBillIds: Set<string>): string | null {
  if (!introChanged(before, after)) return null;
  const bill = payments.find((p) => p.id === introBillId(before.id));
  return bill && locked(bill, savedBillIds) ? `The introducer's commission (${rm(bill.amount)} to ${bill.recipientName}) is paid or saved in payroll, so the introducer can't change. A mistake needs a reviewed correction.` : null;
}

/** What to do with the introducer's bill and books entry after a delivered car's deal was saved. */
export function introducerBillPlan(o: {
  before: Car; after: Car; payments: Payment[]; journalEntries: JournalEntry[]; users: User[]; agents: ExternalSalesman[]; savedBillIds: Set<string>; actorId: string; today: string;
}): SpotterStep | null {
  const { before, after, journalEntries, savedBillIds, actorId } = o;
  if (!delivered(after) || !ownBooks(after) || !introChanged(before, after)) return null;
  const id = introBillId(after.id);
  const bill = o.payments.find((p) => p.id === id && !p.obligationReplaced);
  if (bill && locked(bill, savedBillIds)) return null;
  const who = introducerOf(after, o.users, o.agents);
  const label = `${after.make} ${after.model}${after.carPlate ? ` (${after.carPlate})` : ''}`;
  const active = journalEntries.filter((e) => !e.voided && e.sourceType === 'source_commission' && e.sourceId === id);
  const saleDate = journalEntries.find((e) => !e.voided && e.sourceType === 'car_sold' && e.sourceId === after.id)?.date;
  const date = active[0]?.date ?? saleDate ?? o.today;
  const amount = introAmount(after);
  const entry = (n: number, note = '') => buildPayableRecognizedEntry({ expenseAccountId: LEDGER_ACCOUNTS.expSourceComm, amount: n, description: `Introducer commission recognized — ${who?.recipientName ?? ''} · ${label}${note}`, car: after, sourceType: 'source_commission', sourceId: id, createdBy: actorId, date });
  if (who && !bill) return { kind: 'add', bill: { id, type: 'source_commission', carId: after.id, ...who, amount, description: `Introducer comm. — ${label}`, status: 'pending', createdAt: new Date().toISOString() } as Payment, entry: active.length ? null : entry(amount) };
  if (!who && bill) return { kind: 'remove', bill, voidIds: active.map((e) => e.id), why: `Introducer removed from the deal (was ${rm(bill.amount)} to ${bill.recipientName})` };
  if (who && bill) {
    const samePerson = bill.recipientType === who.recipientType && bill.recipientId === who.recipientId;
    if (samePerson && cents(bill.amount) === cents(amount)) return null;
    const patch: Partial<Payment> = { amount, ...(samePerson ? {} : who) };
    const prev: Partial<Payment> = { amount: bill.amount, ...(samePerson ? {} : { recipientType: bill.recipientType, recipientId: bill.recipientId, recipientName: bill.recipientName, bankName: bill.bankName, accountNumber: bill.accountNumber, accountHolder: bill.accountHolder }) };
    const why = `Introducer changed on the deal from ${rm(bill.amount)} to ${bill.recipientName} to ${rm(amount)} to ${who.recipientName}; replaced by a new entry`;
    return { kind: 'change', bill, patch, before: prev, voidIds: active.map((e) => e.id), entry: entry(amount, ` (changed from ${rm(bill.amount)})`), why };
  }
  return null;
}
