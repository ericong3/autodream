// An unpaid staff pay bill (commission, intake bonus, sourcing) always follows
// the car: when the car's amount changes, the bill and its books entry take the
// new amount. A bill that is paid (fully or partly), saved in a payroll month,
// for an outside salesman, or from an investor / dealer deal never changes here.
// Saving a car whose unpaid bill already differs also brings it in line.
// No I/O of its own, so it can be tested on its own.
import type { Car, Customer, JournalEntry, Payment, User } from '../types';
import type { PayLine } from '../utils/payrollMonth';
import { salesCommission } from '../utils/salesCommission';
import { introAmount, isIntroBill } from './introducer';
import { buildPayableRecognizedEntry, LEDGER_ACCOUNTS } from '../utils/generateJournalEntries';

export type StaffPayFix = { bill: Payment; from: number; to: number; account: string; word: string; person?: Partial<Payment> };

const cents = (v: number) => Math.round((Number(v) || 0) * 100);
const rm = (v: number) => `RM ${(cents(v) / 100).toFixed(2)}`;

// What the car says each kind of staff pay is, or undefined when the car has none.
function carAmount(type: Payment['type'], car: Car, customers: Customer[], bill?: Payment): number | undefined {
  if (bill && isIntroBill(bill)) return car.introducerType === 'internal' && introAmount(car) > 0 ? introAmount(car) : undefined;
  if (type === 'source_commission') return car.sourceType === 'internal' && (car.sourceCommission ?? 0) > 0 ? car.sourceCommission : undefined;
  if (type === 'intake_bonus') return (car.intakeCommission ?? 0) > 0 ? car.intakeCommission : undefined;
  if (type === 'salesman_commission') {
    if (car.isStaffSale || car.waiveCommission || car.commissionSettledOutside || car.outgoingConsignment) return undefined;
    const a = salesCommission(car, customers);
    return a > 0 ? a : undefined;
  }
  return undefined;
}

const KIND: Partial<Record<Payment['type'], [string, string]>> = {
  salesman_commission: [LEDGER_ACCOUNTS.expSalesmanComm, 'Commission'],
  intake_bonus: [LEDGER_ACCOUNTS.expIntakeBonus, 'Intake bonus'],
  source_commission: [LEDGER_ACCOUNTS.expSourceComm, 'Source commission'],
};

export function staffPayFixes(o: { car: Car; customers: Customer[]; payments: Payment[]; savedBillIds: Set<string> }): StaffPayFix[] {
  const { car, customers, payments, savedBillIds } = o;
  if (car.investorFunded || car.investorId || car.consignmentFinanceOpen) return [];
  const out: StaffPayFix[] = [];
  for (const bill of payments) {
    const kind = KIND[bill.type];
    if (!kind || bill.carId !== car.id || bill.recipientType !== 'user') continue;
    if (bill.status === 'transferred' || (bill.bankPaidCents ?? 0) > 0 || bill.obligationReplaced) continue;
    if (savedBillIds.has(bill.id) || bill.id.startsWith('uc_commission_') || bill.id.startsWith('consign-')) continue;
    const to = carAmount(bill.type, car, customers, bill);
    if (to === undefined || cents(to) === cents(bill.amount)) continue;
    out.push({ bill, from: bill.amount, to, account: kind[0], word: isIntroBill(bill) ? 'Introducer commission' : kind[1] });
  }
  return out;
}

// Confirm: each line that already has an unpaid bill takes the amount and
// person shown on Payroll, so the bill paid is exactly what was keyed in.
const LINE_TYPE: Record<PayLine['kind'], Payment['type']> = { deal: 'salesman_commission', intake: 'intake_bonus', sourcing: 'source_commission', introducer: 'source_commission' };
export function confirmBillFixes(lines: PayLine[], payments: Payment[], users: User[]): StaffPayFix[] {
  const out: StaffPayFix[] = [];
  for (const l of lines) {
    const bill = l.billId ? payments.find(p => p.id === l.billId) : undefined;
    const kind = bill && KIND[bill.type];
    if (!bill || !kind || bill.type !== LINE_TYPE[l.kind] || bill.recipientType !== 'user') continue;
    if (bill.status === 'transferred' || (bill.bankPaidCents ?? 0) > 0) continue;
    if (bill.id.startsWith('uc_commission_') || bill.id.startsWith('consign-')) continue;
    const u = l.userId && l.userId !== bill.recipientId ? users.find(x => x.id === l.userId) : undefined;
    if (cents(l.amount) === cents(bill.amount) && !u) continue;
    out.push({ bill, from: bill.amount, to: l.amount, account: kind[0], word: kind[1],
      person: u ? { recipientId: u.id, recipientName: u.name, bankName: u.bankName, accountNumber: u.bankAccountNumber, accountHolder: u.bankAccountHolder } : undefined });
  }
  return out;
}

export type StaffPayDeps = {
  journalEntries: JournalEntry[];
  updatePayment: (id: string, patch: Partial<Payment>) => Promise<void>;
  voidJournalEntry: (id: string, by: string, reason: string) => Promise<void>;
  restoreJournalEntry: (id: string) => Promise<void>;
  addJournalEntry: (entry: JournalEntry) => Promise<void>;
};

// Each fix: the bill takes the new amount; its books entry is cancelled (kept as
// history) and a new one is added on the same date. A bill with no books entry
// yet gets none here (Payroll Confirm adds it). Any failed step is put back.
export async function applyStaffPayFixes(o: { car: Car; fixes: StaffPayFix[]; actorId: string }, d: StaffPayDeps): Promise<number> {
  let done = 0;
  for (const f of o.fixes) {
    const old = d.journalEntries.filter(e => !e.voided && e.sourceType === f.bill.type && ((!isIntroBill(f.bill) && e.sourceId === o.car.id) || e.sourceId === f.bill.id) && (!e.carId || e.carId === o.car.id));
    const before: Partial<Payment> = { amount: f.from, ...(f.person ? { recipientId: f.bill.recipientId, recipientName: f.bill.recipientName, bankName: f.bill.bankName, accountNumber: f.bill.accountNumber, accountHolder: f.bill.accountHolder } : {}) };
    await d.updatePayment(f.bill.id, { amount: f.to, ...(f.person ?? {}) });
    const cancelled: string[] = [];
    try {
      for (const e of cents(f.to) !== cents(f.from) ? old : []) {
        await d.voidJournalEntry(e.id, o.actorId, `${f.word} changed on the car from ${rm(f.from)} to ${rm(f.to)}; replaced by a new entry`);
        cancelled.push(e.id);
      }
      if (old.length && cents(f.to) !== cents(f.from)) {
        const entry = buildPayableRecognizedEntry({ expenseAccountId: f.account, amount: cents(f.to) / 100, description: `${f.word} recognized — ${f.bill.recipientName} (changed from ${rm(f.from)})`, car: o.car, sourceType: old[0].sourceType ?? f.bill.type, sourceId: old[0].sourceId ?? o.car.id, createdBy: o.actorId, date: old[0].date });
        await d.addJournalEntry(entry);
      }
    } catch (err) {
      let ok = true;
      for (const id of cancelled) { try { await d.restoreJournalEntry(id); } catch { ok = false; } }
      try { await d.updatePayment(f.bill.id, before); } catch { ok = false; }
      const why = err instanceof Error && err.message ? ` ${err.message}` : '';
      throw new Error(ok ? `Car saved, but its ${f.word.toLowerCase()} bill could not be changed, so it was left at ${rm(f.from)}.${why}` : `Car saved, but its ${f.word.toLowerCase()} bill could not be changed or put back. Tell Claude.${why}`);
    }
    done++;
  }
  return done;
}
