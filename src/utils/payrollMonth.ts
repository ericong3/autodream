import type { Car, Customer, JournalEntry, Payment, Payslip, User } from '../types';
import { introAmount, introBillId, isIntroBill } from '../lib/introducer';
import { salesCommission } from './salesCommission';
import { basicPayLabel, collectMonthlyPayroll, effectiveMonthlyBasic, getCommissionMonth, getProrationFactor, getSourcingMonth, getsPayslip, isFullTimeIn, isTradeInCar, PAYROLL_ELIGIBLE_ROLES } from './generatePayments';
import { campaignBonusFor } from './campaignPayroll';
import { buildPayableRecognizedEntry, LEDGER_ACCOUNTS } from './generateJournalEntries';
import { computePayslipDraft, findExistingPayslip, generatePayslipNo } from './payslip';
import { generateId } from './format';

// A payroll month is a draft until the Director confirms it. Confirming makes
// the bills, the pay books entries and the payslips, then saves every person's
// numbers and locks the month. A locked month always shows what was saved and
// is never worked out again. Anything that turns up later for a locked month
// is paid in the next open month as "Late from <month>".

// Full Confirm starts here. Older months can only be saved as they are,
// so an old month never makes new bills.
export const FULL_CONFIRM_FROM = '2026-11';
// Cars delivered in the first days of the next month are offered for this month.
export const EARLY_DAYS = 7;

export type PayLineKind = 'deal' | 'intake' | 'sourcing' | 'introducer';
export interface PayLine {
  key: string;            // `${kind}:${carId}` — one pay line per car and kind, ever
  kind: PayLineKind;
  carId: string;
  userId: string;         // '' when the car has no salesperson yet
  month: string;          // 'YYYY-MM' the line belongs to
  amount: number;
  label: string;
  plate?: string;
  billId?: string;
  paid?: boolean;         // its bill is paid (fully or partly): the amount is fixed
  late?: boolean;         // belongs to an earlier, locked month
  counted?: boolean;      // the Director chose the month ("count in month")
  kept?: boolean;         // the Director chose to keep it in its delivery month
}
export interface PayrollPerson {
  userId: string;
  name: string;
  role: string;
  staffId?: string;
  fullTime: boolean;
  basic: number;
  allowance: number;
  bonus: number;
  commission: number;
  total: number;          // used car pay only
  garage?: number;        // director's garage part: payslip only, never in the used car books
  garageAllowance?: number; // director's garage allowance: payslip only
  confirmed?: boolean;    // director pay: confirmed on the Director card
  lines: PayLine[];
  paymentIds: string[];
  payslipId?: string;
}
// A director's pay for one month, typed on the Director card.
export interface DirectorFee { id: string; month: string; userId: string; usedCar: number; garage: number; usedCarAllowance: number; garageAllowance: number; confirmedAt?: string; paymentId?: string; allowancePaymentId?: string }
export interface DirectorAmounts { usedCar: number; garage: number; usedCarAllowance: number; garageAllowance: number }
export interface PayrollMonth {
  id: string;
  month: string;
  mode: 'confirmed' | 'as_is';
  total: number;
  people: PayrollPerson[];
  paymentIds: string[];
  lockedBy: string;
  lockedAt: string;
}
// A trade-in's sourcing commission with no month chosen yet, taken in by the
// end of this month, and not already counted in this month or an earlier one.
export interface TradeInChoice { carId: string; userId: string; amount: number; plate?: string; label: string; takenOn: string; carInDate?: string; currentMonth?: string }

export interface PayrollDraft {
  month: string;
  people: PayrollPerson[];
  total: number;
  commission: number;
  noSalesperson: PayLine[];
  early: PayLine[];
  tradeIns: TradeInChoice[];  // trade-in sourcing waiting for the Director to pick its month
}

const cents = (n: number) => Math.round(n * 100);
const sum = (ns: number[]) => ns.reduce((s, n) => s + cents(n), 0) / 100;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
// Early in a month, last month's payroll is the one to do.
export function defaultPayrollMonth(now = new Date()): string {
  const month = now.toISOString().slice(0, 7);
  return now.getDate() <= 15 ? shiftMonth(month, -1) : month;
}
// Same wording the salary bills use, so bills are found by their month.
export function payrollMonthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
export function lockedMessage(month: string): string {
  return `${payrollMonthLabel(month)} payroll is locked.`;
}

const dealCustomerOf = (car: Car, customers: Customer[]) =>
  customers.find(c => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));

// When the car really changed hands, ignoring any "count in month" choice.
export function realDeliveryDate(car: Car, customers: Customer[]): string {
  return dealCustomerOf(car, customers)?.deliveredAt ?? car.finalDeal?.submittedAt ?? car.dateAdded;
}

// The bill that is paid for this car and kind. A paid bill wins, then one
// still owed; a replaced or duplicate bill is never the one counted.
function billFor(payments: Payment[], type: string, carId: string): Payment | undefined {
  const bills = payments.filter(p => p.type === type && p.carId === carId && !(type === 'source_commission' && isIntroBill(p)));
  return bills.find(p => p.status === 'transferred') ?? bills.find(p => !p.obligationReplaced) ?? bills[0];
}

// Staff pay (salary, allowance, bonus, and every car's commission, intake and
// sourcing for a staff member) is paid only through the month's payslip on
// Payroll, never one by one. Outside salesmen and agents are not staff.
export const PAYSLIP_TYPES: ReadonlySet<string> = new Set(['salary', 'allowance', 'campaign_bonus', 'salesman_commission', 'intake_bonus', 'source_commission']);
export const onPayslip = (p: Pick<Payment, 'type' | 'recipientType'>) => PAYSLIP_TYPES.has(p.type) && p.recipientType === 'user';

// Money already paid (fully or partly) on a bill fixes its amount and person.
export const billPaid = (b: Payment) => b.status === 'transferred' || (b.bankPaidCents ?? 0) > 0;

// Every pay line one car gives. The amount and person are what is keyed in on
// the car (or its deal) until the bill is paid; Confirm brings an older unpaid
// bill in line. A paid bill keeps its own amount and person.
export function carPayLines(car: Car, customers: Customer[], payments: Payment[] = []): PayLine[] {
  const lines: PayLine[] = [];
  const base = { carId: car.id, label: `${car.year ?? ''} ${car.make ?? ''} ${car.model ?? ''}`.trim(), plate: car.carPlate || undefined };
  if (car.status === 'delivered' || car.commissionCreditedEarly) {
    const bill = billFor(payments, 'salesman_commission', car.id);
    const month = getCommissionMonth(car, customers);
    lines.push({
      ...base, key: `deal:${car.id}`, kind: 'deal', month,
      userId: (bill && billPaid(bill) ? bill.recipientId : '') || car.assignedSalesperson || dealCustomerOf(car, customers)?.assignedSalesId || bill?.recipientId || '',
      amount: bill && billPaid(bill) ? bill.amount : salesCommission(car, customers), billId: bill?.id, paid: !!bill && billPaid(bill),
      counted: !!car.commissionCreditedEarly && !!car.commissionCreditedMonth,
      // "Keep in <month>": a choice only, saved with early off, so nothing else reads it.
      kept: !car.commissionCreditedEarly && car.commissionCreditedMonth === month,
    });
  }
  if ((car.intakeCommission ?? 0) > 0 && car.assignedSalesperson && car.status !== 'coming_soon' && car.carInDate) {
    const bill = billFor(payments, 'intake_bonus', car.id);
    lines.push({ ...base, key: `intake:${car.id}`, kind: 'intake', month: car.carInDate.slice(0, 7),
      userId: bill && billPaid(bill) ? bill.recipientId : car.assignedSalesperson, amount: bill && billPaid(bill) ? bill.amount : car.intakeCommission!, billId: bill?.id, paid: !!bill && billPaid(bill) });
  }
  // Introducer (who brought the buyer), our salesperson: paid in the sale's month, like commission.
  if ((car.status === 'delivered' || car.commissionCreditedEarly) && car.introducerType === 'internal' && car.introducerUserId && introAmount(car) > 0) {
    const bill = payments.find(p => p.id === introBillId(car.id));
    lines.push({ ...base, key: `introducer:${car.id}`, kind: 'introducer', month: getCommissionMonth(car, customers),
      userId: bill && billPaid(bill) ? bill.recipientId : car.introducerUserId, amount: bill && billPaid(bill) ? bill.amount : introAmount(car), billId: bill?.id, paid: !!bill && billPaid(bill) });
  }
  const sourceMonth = getSourcingMonth(car);
  if (car.sourceType === 'internal' && car.sourceSalesmanId && (car.sourceCommission ?? 0) > 0 && sourceMonth) {
    const bill = billFor(payments, 'source_commission', car.id);
    const carInMonth = car.status !== 'coming_soon' ? car.carInDate?.slice(0, 7) : undefined;
    lines.push({ ...base, key: `sourcing:${car.id}`, kind: 'sourcing', month: sourceMonth,
      userId: bill && billPaid(bill) ? bill.recipientId : car.sourceSalesmanId, amount: bill && billPaid(bill) ? bill.amount : car.sourceCommission!, billId: bill?.id, paid: !!bill && billPaid(bill),
      counted: !!car.sourceCreditedMonth && car.sourceCreditedMonth !== carInMonth,
      kept: !!car.sourceCreditedMonth && car.sourceCreditedMonth === carInMonth });
  }
  return lines.filter(l => l.amount > 0);
}

export function savedLineMonths(locked: PayrollMonth[]): Map<string, string> {
  const saved = new Map<string, string>();
  for (const m of locked) for (const p of m.people) for (const l of p.lines) if (!saved.has(l.key)) saved.set(l.key, m.month);
  return saved;
}

function firstOpenAfter(month: string, lockedMonths: Set<string>): string {
  let next = shiftMonth(month, 1);
  for (let i = 0; i < 240 && lockedMonths.has(next); i++) next = shiftMonth(next, 1);
  return next;
}

// The month's typed amounts, else the latest earlier month's, else the profile rate.
export function directorFeeFor(fees: DirectorFee[], u: User, month: string): DirectorAmounts & { typed: boolean } {
  const own = fees.filter(f => f.userId === u.id && f.month <= month).sort((a, b) => b.month.localeCompare(a.month));
  if (own[0]) return { usedCar: own[0].usedCar, garage: own[0].garage, usedCarAllowance: own[0].usedCarAllowance ?? 0, garageAllowance: own[0].garageAllowance ?? 0, typed: own[0].month === month };
  return { usedCar: isFullTimeIn(u, month) ? effectiveMonthlyBasic(u, month) : 0, garage: 0, usedCarAllowance: 0, garageAllowance: 0, typed: false };
}

function personPay(u: User, month: string, lines: PayLine[], payments: Payment[], payslips: Payslip[], fees: DirectorFee[] = []): PayrollPerson {
  const fullTime = isFullTimeIn(u, month);
  const label = payrollMonthLabel(month);
  const salaryBills = payments.filter(p => p.recipientId === u.id && (p.type === 'salary' || p.type === 'allowance') && !!p.description?.endsWith(label));
  const bonusBills = payments.filter(p => p.type === 'campaign_bonus' && p.recipientId === u.id && p.bonusMonth === month);
  const salary = salaryBills.find(p => p.type === 'salary');
  const allowanceBill = salaryBills.find(p => p.type === 'allowance');
  // Once a bill exists, the bill is the number. Before that, the current rate.
  const fee = u.role === 'director' ? directorFeeFor(fees, u, month) : null;
  const basic = salary || allowanceBill ? salary?.amount ?? 0 : fee ? fee.usedCar : fullTime ? effectiveMonthlyBasic(u, month) : 0;
  const allowance = salary || allowanceBill ? allowanceBill?.amount ?? 0 : fullTime ? round2((u.allowance ?? 0) * getProrationFactor(u, month)) : 0;
  const mine = u.role === 'salesperson' ? lines.filter(l => l.userId === u.id) : [];
  const commission = sum(mine.map(l => l.amount));
  const bonus = campaignBonusFor(payments, u.id, month);
  const paymentIds = [...new Set([...salaryBills, ...bonusBills].map(p => p.id).concat(mine.flatMap(l => (l.billId ? [l.billId] : []))))];
  return {
    userId: u.id, name: u.name, role: u.role, staffId: u.employeeId || undefined, fullTime,
    basic, allowance, bonus, commission, total: sum([basic, allowance, commission, bonus]), ...(fee ? { garage: round2(fee.garage) } : {}),
    lines: mine, paymentIds, payslipId: findExistingPayslip(payslips, u.id, month)?.id,
  };
}

// The live numbers for an open month.
export function draftPayroll(o: {
  month: string; users: User[]; cars: Car[]; customers: Customer[];
  payments: Payment[]; payslips: Payslip[]; locked: PayrollMonth[]; directorFees?: DirectorFee[];
}): PayrollDraft {
  const lockedMonths = new Set(o.locked.map(m => m.month));
  const saved = savedLineMonths(o.locked);
  const all = o.cars.flatMap(c => carPayLines(c, o.customers, o.payments));
  const lines = all
    .filter(l => !saved.has(l.key) && (l.month === o.month || (l.month < o.month && lockedMonths.has(l.month) && firstOpenAfter(l.month, lockedMonths) === o.month)))
    .map(l => (l.month === o.month ? l : { ...l, late: true }));
  // Directors are paid on the Director card, with their own Confirm.
  const staff = o.users.filter(u => PAYROLL_ELIGIBLE_ROLES.includes(u.role) && u.role !== 'director').sort((a, b) => a.name.localeCompare(b.name));
  const people = staff.map(u => personPay(u, o.month, lines, o.payments, o.payslips, o.directorFees));
  const next = shiftMonth(o.month, 1);
  const early = lockedMonths.has(next) ? [] : all.filter(l => {
    if (l.kind !== 'deal' || l.counted || l.kept || saved.has(l.key) || l.month !== next) return false;
    const car = o.cars.find(c => c.id === l.carId);
    if (!car || car.status !== 'delivered') return false;
    const day = Number(realDeliveryDate(car, o.customers).slice(8, 10));
    return day >= 1 && day <= EARLY_DAYS;
  });
  const tradeIns: TradeInChoice[] = o.cars.flatMap(c => {
    if (!isTradeInCar(c) || c.sourceType !== 'internal' || !c.sourceSalesmanId || !((c.sourceCommission ?? 0) > 0)) return [];
    if (c.sourceCreditedMonth || saved.has(`sourcing:${c.id}`) || !c.dateAdded || c.dateAdded.slice(0, 7) > o.month) return [];
    const current = getSourcingMonth(c);
    if (current && current <= o.month) return [];
    const bill = billFor(o.payments, 'source_commission', c.id);
    return [{ carId: c.id, userId: bill?.recipientId || c.sourceSalesmanId, amount: bill ? bill.amount : c.sourceCommission!, plate: c.carPlate || undefined,
      label: `${c.make ?? ''} ${c.model ?? ''}`.replace(/\s+/g, ' ').trim(), takenOn: c.dateAdded, carInDate: current ? c.carInDate : undefined, currentMonth: current }];
  });
  return {
    month: o.month, people,
    total: sum(people.map(p => p.total)),
    commission: sum(people.map(p => p.commission)),
    noSalesperson: lines.filter(l => l.kind === 'deal' && !l.userId),
    early,
    tradeIns,
  };
}

// What is saved when a month is locked: everyone who is paid something.
export function payrollSnapshot(draft: PayrollDraft, mode: PayrollMonth['mode'], lockedBy: string, lockedAt = new Date().toISOString()): PayrollMonth {
  const people = draft.people.filter(p => p.total > 0 || (p.garage ?? 0) > 0 || (p.garageAllowance ?? 0) > 0);
  return {
    id: draft.month, month: draft.month, mode, total: sum(people.map(p => p.total)), people,
    paymentIds: [...new Set(people.flatMap(p => p.paymentIds))], lockedBy, lockedAt,
  };
}

// Bills Confirm makes: salary and allowance for full-time staff, plus a bill
// for each car line in this month's pay that has none yet (commission, intake
// bonus, sourcing), so a person's whole month can be paid at once.
const LINE_BILL: Record<PayLine['kind'], { type: Payment['type']; word: string }> = {
  deal: { type: 'salesman_commission', word: 'Commission' },
  intake: { type: 'intake_bonus', word: 'Intake bonus' },
  sourcing: { type: 'source_commission', word: 'Source comm.' },
  introducer: { type: 'source_commission', word: 'Introducer comm.' },
};
// The bill a pay line already has on its car (the introducer's is its own `intro-` bill).
const lineBill = (kind: PayLine['kind'], type: Payment['type'], carId: string) => (p: Payment) =>
  kind === 'introducer' ? p.id === introBillId(carId) : p.type === type && p.carId === carId && !(type === 'source_commission' && isIntroBill(p));
export function collectConfirmBills(o: { month: string; draft: PayrollDraft; users: User[]; cars: Car[]; customers: Customer[]; payments: Payment[] }): Payment[] {
  const users = new Map(o.users.map(u => [u.id, u]));
  const out = collectMonthlyPayroll({ month: o.month, users: o.users, payments: o.payments, cars: o.cars, customers: o.customers })
    .filter(p => p.type === 'salary' || p.type === 'allowance')
    // Directors are paid from the Director card.
    .filter(p => !((p.type === 'salary' || p.type === 'allowance') && users.get(p.recipientId)?.role === 'director'))
    .map(p => {
      // The allowance follows the joining month like the payslip does.
      const u = p.type === 'allowance' ? users.get(p.recipientId) : undefined;
      return u ? { ...p, amount: round2((u.allowance ?? 0) * getProrationFactor(u, o.month)) } : p;
    })
    .filter(p => p.amount > 0);
  const now = new Date().toISOString();
  for (const person of o.draft.people) for (const l of person.lines) {
    if (l.billId) continue;
    const { type, word } = LINE_BILL[l.kind];
    const car = o.cars.find(c => c.id === l.carId);
    const sp = users.get(person.userId);
    if (!car || !sp) continue;
    // Investor and consignment cars get their bills through their own approval.
    // Every car on Payroll is paid through the payslip, including old cars once
    // marked "commission paid outside app".
    if (car.investorFunded || car.investorId || car.consignmentFinanceOpen || car.outgoingConsignment) continue;
    if (l.kind === 'deal' && (car.isStaffSale || car.waiveCommission)) continue;
    if ([...o.payments, ...out].some(lineBill(l.kind, type, car.id))) continue;
    out.push({
      id: l.kind === 'introducer' ? introBillId(car.id) : generateId(), type, carId: car.id,
      recipientType: 'user', recipientId: sp.id, recipientName: sp.name,
      bankName: sp.bankName, accountNumber: sp.bankAccountNumber, accountHolder: sp.bankAccountHolder,
      amount: l.amount, description: `${word} — ${car.year} ${car.make} ${car.model}${car.carPlate ? ` (${car.carPlate})` : ''}`,
      status: 'pending', createdAt: now,
    });
  }
  return out;
}

// Books entries for pay bills only, so each bill can be paid. Car sales,
// purchases and repairs are never posted from Payroll.
export function collectPayrollJournal(o: { month: string; bills: Payment[]; users: User[]; cars: Car[]; journalEntries: JournalEntry[]; createdBy: string; today?: string }): JournalEntry[] {
  const out: JournalEntry[] = [];
  const has = (type: string, id: string) =>
    o.journalEntries.some(j => !j.voided && j.sourceType === type && j.sourceId === id) || out.some(j => j.sourceType === type && j.sourceId === id);
  const [y, m] = o.month.split('-').map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const today = o.today ?? new Date().toISOString().slice(0, 10);
  const date = monthEnd < today ? monthEnd : today;
  const carKinds: Record<string, [string, string]> = {
    salesman_commission: [LEDGER_ACCOUNTS.expSalesmanComm, 'Commission'],
    intake_bonus: [LEDGER_ACCOUNTS.expIntakeBonus, 'Intake bonus'],
    source_commission: [LEDGER_ACCOUNTS.expSourceComm, 'Source commission'],
  };
  for (const p of o.bills) {
    if (p.id.startsWith('uc_commission_')) continue; // investor car bills post their own entries
    if (p.type === 'salary' || p.type === 'allowance') {
      const director = p.type === 'salary' && o.users.find(u => u.id === p.recipientId)?.role === 'director';
      const account = p.type === 'allowance' ? LEDGER_ACCOUNTS.expAllowance : director ? LEDGER_ACCOUNTS.expDirectorFee : LEDGER_ACCOUNTS.expSalary;
      if (!has(p.type, p.id)) out.push(buildPayableRecognizedEntry({ expenseAccountId: account, amount: p.amount, description: p.description || `Pay — ${p.recipientName}`, sourceType: p.type, sourceId: p.id, createdBy: o.createdBy, date }));
      continue;
    }
    const kind = carKinds[p.type];
    const car = p.carId ? o.cars.find(c => c.id === p.carId) : undefined;
    if (!kind || !car || car.investorFunded || car.investorId || car.consignmentFinanceOpen) continue;
    const key = isIntroBill(p) ? p.id : car.id;
    if (!has(p.type, key)) out.push(buildPayableRecognizedEntry({ expenseAccountId: kind[0], amount: p.amount, description: `${isIntroBill(p) ? 'Introducer commission' : kind[1]} recognized — ${p.recipientName}`, car, sourceType: p.type, sourceId: key, createdBy: o.createdBy, date }));
  }
  return out;
}

// Payslips Confirm makes: full-time staff (and freelance months with pay) with a staff ID and no payslip yet.
export function collectConfirmPayslips(o: { month: string; draft: PayrollDraft; users: User[]; payslips: Payslip[]; createdBy: string }): Payslip[] {
  const [year, mm] = o.month.split('-');
  const now = new Date().toISOString();
  const out: Payslip[] = [];
  for (const person of o.draft.people) {
    const u = o.users.find(x => x.id === person.userId);
    const director = u?.role === 'director' && (person.total > 0 || (person.garage ?? 0) > 0 || (person.garageAllowance ?? 0) > 0);
    if (!u?.employeeId || !(director || person.fullTime || getsPayslip(u, o.month, person.total)) || findExistingPayslip(o.payslips, u.id, o.month)) continue;
    out.push(payslipFor(u, person, o.month, o.createdBy, now, year, mm));
  }
  return out;
}

// Payslips already made for this month take the locked numbers (pay and the
// statutory amounts worked out from them), so a worker's payslip always matches
// Payroll. Its number, pay date and any "other" deduction are kept.
const SLIP_FIELDS = ['basicSalary', 'salesCommission', 'performanceBonus', 'allowance', 'garageFee', 'garageAllowance', 'epfEmployee', 'socsoEmployee', 'eisEmployee', 'pcbTax', 'epfEmployer', 'socsoEmployer', 'eisEmployer'] as const;
export function collectPayslipRefresh(o: { month: string; draft: PayrollDraft; users: User[]; payslips: Payslip[] }): Payslip[] {
  const out: Payslip[] = [];
  for (const person of o.draft.people) {
    const u = o.users.find(x => x.id === person.userId);
    const old = u && findExistingPayslip(o.payslips, u.id, o.month);
    if (!u || !old) continue;
    const next = computePayslipDraft({ user: u, month: o.month, salesCommission: person.commission, campaignBonus: person.bonus, directorFee: directorFeeOf(u, person) });
    if (SLIP_FIELDS.every(k => Math.round(((old as any)[k] ?? 0) * 100) === Math.round(((next as any)[k] ?? 0) * 100))) continue;
    const fresh: Payslip = { ...old };
    for (const k of SLIP_FIELDS) (fresh as any)[k] = (next as any)[k] ?? 0;
    out.push(fresh);
  }
  return out;
}

// The Director card for one month: typed (or carried) amounts, or the confirmed ones,
// plus commission on cars a director sold, in the car's commission month.
export function directorMonth(o: { month: string; users: User[]; fees: DirectorFee[]; payslips: Payslip[]; cars?: Car[]; customers?: Customer[]; payments?: Payment[] }): PayrollPerson[] {
  const all = (o.cars ?? []).flatMap(c => carPayLines(c, o.customers ?? [], o.payments ?? [])).filter(l => l.month === o.month);
  return o.users.filter(u => u.role === 'director').sort((a, b) => a.name.localeCompare(b.name)).map(u => {
    const mine = all.filter(l => l.userId === u.id);
    const commission = sum(mine.map(l => l.amount));
    const row = o.fees.find(f => f.id === `${o.month}:${u.id}`);
    const done = !!row?.confirmedAt;
    const fee = done ? { usedCar: row!.usedCar, garage: row!.garage, usedCarAllowance: row!.usedCarAllowance ?? 0, garageAllowance: row!.garageAllowance ?? 0 } : directorFeeFor(o.fees, u, o.month);
    return {
      userId: u.id, name: u.name, role: u.role, staffId: u.employeeId || undefined, fullTime: false,
      basic: round2(fee.usedCar), allowance: round2(fee.usedCarAllowance), bonus: 0, commission, total: sum([fee.usedCar, fee.usedCarAllowance, commission]),
      garage: round2(fee.garage), garageAllowance: round2(fee.garageAllowance),
      confirmed: done, lines: mine,
      paymentIds: done ? [...new Set([row!.paymentId, row!.allowancePaymentId, ...mine.map(l => l.billId)].filter((x): x is string => !!x))] : [],
      payslipId: findExistingPayslip(o.payslips, u.id, o.month)?.id,
    };
  });
}

// What Confirm director pay makes: a Director Fee pay line for each used car part
// and an Allowance pay line for each used car allowance (an old unpaid one for the
// month is reused), their books entries, and the payslip.
export function collectDirectorConfirm(o: { month: string; directors: PayrollPerson[]; users: User[]; payments: Payment[]; journalEntries: JournalEntry[]; payslips: Payslip[]; createdBy: string; today?: string; cars?: Car[] }) {
  const label = payrollMonthLabel(o.month), now = new Date().toISOString();
  const bills: Payment[] = [], links: { userId: string; paymentId: string | null; allowancePaymentId: string | null; usedCar: number; garage: number }[] = [], slips: Payslip[] = [];
  const all: Payment[] = [];
  for (const p of o.directors) {
    const u = o.users.find(x => x.id === p.userId);
    if (!u || p.confirmed || !(p.basic > 0 || p.allowance > 0 || p.commission > 0 || (p.garage ?? 0) > 0 || (p.garageAllowance ?? 0) > 0)) continue;
    const line = (type: 'salary' | 'allowance', amount: number, description: string, what: string, box: string): string | null => {
      if (!(amount > 0)) return null;
      const old = o.payments.find(b => b.type === type && b.recipientId === u.id && b.description === description);
      if (old && cents(old.amount) !== cents(amount)) throw new Error(`${u.name} already has a ${label} ${what} of RM ${old.amount}. Change the ${box} box to match, or remove that old one first.`);
      const bill: Payment = old ?? {
        id: generateId(), type, recipientType: 'user', recipientId: u.id, recipientName: u.name,
        bankName: u.bankName, accountNumber: u.bankAccountNumber, accountHolder: u.bankAccountHolder,
        amount: round2(amount), description, notes: type === 'salary' ? 'Used car part' : 'Used car allowance', status: 'pending', createdAt: now,
      };
      if (!old) bills.push(bill);
      all.push(bill);
      return bill.id;
    };
    const paymentId = line('salary', p.basic, `${basicPayLabel('director')} — ${label}`, 'Director Fee', 'Used car salary');
    const allowancePaymentId = line('allowance', p.allowance, `Allowance — ${label}`, 'Allowance', 'Used car allowance');
    // Commission on cars the director sold: one bill per car, like staff commission.
    for (const l of p.lines) {
      const car = (o.cars ?? []).find(c => c.id === l.carId);
      if (!car || car.investorFunded || car.investorId || car.consignmentFinanceOpen || car.outgoingConsignment) continue;
      if (l.kind === 'deal' && (car.isStaffSale || car.waiveCommission)) continue;
      const { type, word } = LINE_BILL[l.kind];
      const old = o.payments.find(lineBill(l.kind, type, car.id)) ?? bills.find(lineBill(l.kind, type, car.id));
      const what = `${car.year} ${car.make} ${car.model}${car.carPlate ? ` (${car.carPlate})` : ''}`;
      if (old && (old.recipientId !== u.id || cents(old.amount) !== cents(l.amount))) throw new Error(`${what} already has a ${word.toLowerCase()} record of RM ${old.amount} for ${old.recipientName}. Fix it on the car first.`);
      const bill: Payment = old ?? {
        id: l.kind === 'introducer' ? introBillId(car.id) : generateId(), type, carId: car.id, recipientType: 'user', recipientId: u.id, recipientName: u.name,
        bankName: u.bankName, accountNumber: u.bankAccountNumber, accountHolder: u.bankAccountHolder,
        amount: round2(l.amount), description: `${word} — ${what}`, status: 'pending', createdAt: now,
      };
      if (!old) bills.push(bill);
      if (!all.includes(bill)) all.push(bill);
    }
    links.push({ userId: u.id, paymentId, allowancePaymentId, usedCar: round2(p.basic), garage: round2(p.garage ?? 0) });
    if (u.employeeId && !findExistingPayslip([...o.payslips, ...slips], u.id, o.month)) slips.push(payslipFor(u, p, o.month, o.createdBy, now));
  }
  const entries = collectPayrollJournal({ month: o.month, bills: all, users: o.users, cars: o.cars ?? [], journalEntries: o.journalEntries, createdBy: o.createdBy, today: o.today });
  return { bills, entries, slips, links };
}

// A director's payslip uses the month's numbers (used car part = their pay line).
export const directorFeeOf = (u: User, person: PayrollPerson): DirectorAmounts | undefined => (u.role === 'director' ? { usedCar: person.basic, garage: person.garage ?? 0, usedCarAllowance: person.allowance, garageAllowance: person.garageAllowance ?? 0 } : undefined);

// One payslip from saved numbers, also used after a locked month gets a staff ID.
export function payslipFor(u: User, person: PayrollPerson, month: string, createdBy: string, now = new Date().toISOString(), year = month.slice(0, 4), mm = month.slice(5, 7)): Payslip {
  const draft = computePayslipDraft({ user: u, month, salesCommission: person.commission, campaignBonus: person.bonus, directorFee: directorFeeOf(u, person) });
  return {
    ...draft, id: generateId(), payslipNo: generatePayslipNo(u.employeeId!, year, mm),
    payDate: now.slice(0, 10), paymentMethod: 'Bank Transfer', onProbation: false, createdAt: now, createdBy,
  };
}

// Fields that change commission directly (not through the price).
const COMMISSION_FIELDS: (keyof Car)[] = ['salesCommission', 'waiveCommission', 'isStaffSale', 'commissionSettledOutside', 'outgoingConsignment', 'intakeCommission', 'sourceCommission', 'introducerCommission'];

// A change that would move or change pay already saved in a locked month, or
// move a car into a locked month. Price fixes are allowed: the saved pay stays.
// A car first delivered into a locked month is allowed: it is paid late.
export function payrollLockProblem(o: { locked: PayrollMonth[]; carBefore: Car; carAfter: Car; customersBefore: Customer[]; customersAfter: Customer[] }): string | null {
  if (!o.locked.length) return null;
  const lockedMonths = new Set(o.locked.map(m => m.month));
  const saved = savedLineMonths(o.locked);
  const before = carPayLines(o.carBefore, o.customersBefore);
  const after = carPayLines(o.carAfter, o.customersAfter);
  const commissionEdited = COMMISSION_FIELDS.some(k => o.carBefore[k] !== o.carAfter[k])
    || dealCustomerOf(o.carBefore, o.customersBefore)?.commission !== dealCustomerOf(o.carAfter, o.customersAfter)?.commission;
  for (const key of new Set([...before, ...after].map(l => l.key))) {
    const b = before.find(l => l.key === key);
    const a = after.find(l => l.key === key);
    const savedMonth = saved.get(key);
    if (savedMonth && b && (!a || a.month !== b.month || a.userId !== b.userId || (commissionEdited && cents(a.amount) !== cents(b.amount)))) return lockedMessage(savedMonth);
    if (a && lockedMonths.has(a.month) && (b ? a.month !== b.month : a.counted)) return lockedMessage(a.month);
  }
  return null;
}

// A saved month can be unlocked only while nobody in it is paid.
export function paidInMonth(month: PayrollMonth, payments: Payment[]): Payment[] {
  const ids = new Set(month.paymentIds);
  return payments.filter(p => ids.has(p.id) && p.status === 'transferred');
}
