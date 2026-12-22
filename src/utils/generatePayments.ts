import { deliveredDealPrice } from './deliveredDealPrice';
import { introAmount, introBillId, introducerOf, isIntroBill } from '../lib/introducer';
import { tradeInFigures } from './tradeIn';
import { salesCommission } from './salesCommission';
import { Car, Payment, RepairJob, MiscCost, User, ExternalSalesman, Workshop, Dealer, Merchant, Customer } from '../types';
import { generateId } from './format';
import { companyReceiptParts } from './companyReceiptParts';
import { settleIncomingConsignment, consignmentBasisPoints } from '../../shared/consignmentRules.mjs';

type AddPayment = (p: Payment) => Promise<void>;
type UpdatePayment = (id: string, u: Partial<Payment>) => Promise<void>;

function companyCashReceivable(car: Car, customer: Customer | undefined, payments: Payment[], createdAt: string): Payment | undefined {
  const wo = customer?.loanWorkOrder ?? customer?.cashWorkOrder;
  if (!customer || !wo || car.consignment || car.outgoingConsignment || car.investorFunded) return;
  const additional = (wo.additionalItems ?? []).reduce((sum, item) => sum + item.amount, 0);
  const total = deliveredDealPrice(car, wo).netPrice + (wo.insurance ?? 0) + (wo.bankProduct ?? 0) + additional;
  const trade = wo.hasTradeIn ? Math.max(0, (wo.tradeInPrice ?? 0) - (wo.settlementFigure ?? 0)) : 0;
  const expected = Math.round(companyReceiptParts({ dealPrice: total, isLoan: !!customer.loanWorkOrder, loanAmount: customer.loanWorkOrder?.loanAmount, bookingFee: wo.bookingFee, tradeInValue: trade }).customerAmount * 100);
  const existing = payments.filter((p) => p.carId === car.id && p.type === 'customer_collection').reduce((sum, p) => sum + Math.round(p.amount * 100), 0);
  if (expected <= existing) return;
  return { id: `company-cash:${car.id}:${expected}:${existing}`, type: 'customer_collection', carId: car.id, recipientType: 'customer', recipientId: customer.id, recipientName: customer.name,
    amount: (expected - existing) / 100, description: 'Customer payment — bank proof to be recorded', status: 'pending', createdAt };
}

// Single source of truth for "when did this car's sale actually complete" —
// used by the Delivered (History) page's own display/grouping/sort AND
// everywhere commission gets tallied (Commission page, sales dashboards,
// Payroll/Payslip, team member stats). deliveredAt (the real handover
// timestamp, set on the deal customer) wins — finalDeal.submittedAt is an
// earlier milestone (when the deal paperwork/price was finalized) that can
// predate actual delivery by weeks, which produced wrong months for cars
// with a gap between the two. dateAdded (inventory intake) is the last
// resort for cars with neither. commissionCreditedEarly +
// commissionCreditedMonth is the one carve-out — an explicit director choice
// ("count in month") — and takes priority when set. The Delivered page's Move
// and Payroll's "Count in" set it, so the real delivery date is kept while
// the car counts in the chosen month everywhere this function is used.
export function getDeliveryDate(car: Car, customers: Customer[]): string {
  if (car.commissionCreditedEarly && car.commissionCreditedMonth) return `${car.commissionCreditedMonth}-01`;
  const dealCustomer = customers.find(c => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));
  return dealCustomer?.deliveredAt ?? car.finalDeal?.submittedAt ?? car.dateAdded;
}
export function getCommissionMonth(car: Car, customers: Customer[]): string {
  return getDeliveryDate(car, customers).slice(0, 7);
}

export const isTradeInCar = (car: Car) => car.comingSoonType === 'trade_in' || !!car.tradeInSourceCarId;

// A Coming Soon car can be sold before anyone presses "Car In": the salesman
// links the deal and it goes straight to pending delivery. That day becomes its
// Car In date, so intake and sourcing commission still count. Returns the date
// to save, or undefined when nothing should change.
export function carInDateOnLeavingComingSoon(prev: Car | undefined, patch: Partial<Car>, today: string): string | undefined {
  if (!prev || prev.status !== 'coming_soon' || prev.carInDate || patch.carInDate) return undefined;
  return patch.status && patch.status !== 'coming_soon' ? today : undefined;
}

// The month a car's sourcing commission counts in: the month the Director
// chose (trade-ins, on Payroll), otherwise the month the car came in.
// No month yet means it is not counted anywhere.
export function getSourcingMonth(car: Car): string | undefined {
  if (car.sourceCreditedMonth) return car.sourceCreditedMonth;
  return car.status !== 'coming_soon' && car.carInDate ? car.carInDate.slice(0, 7) : undefined;
}

// What the deal actually closed at — the work order's price (net of discount)
// when there is one, falling back to the car's list price. Shared so every
// caller that needs "the real deal price" (commission, consignment payout)
// agrees on the same number.
export function calcDealPrice(car: Car, customers: Customer[]): number {
  const dealCustomer = customers.find(c => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));
  const wo = dealCustomer?.loanWorkOrder ?? dealCustomer?.cashWorkOrder;
  return ((wo?.sellingPrice ?? car.sellingPrice) - (wo?.discount ?? 0)) || car.sellingPrice;
}

// Net profit on a car — same formula as CarDetail's Deal Financials (and so
// the Consignment Settlement receipt). Deal price is the work order's price
// net of discount once a deal exists, otherwise the finalDeal price, else the
// asking price — so for unsold stock this is an estimate at asking price.
export function calcCarNetProfit(car: Car, customers: Customer[], repairs: RepairJob[]): number {
  return calcCarNetProfitBreakdown(car, customers, repairs).netProfit;
}

// The line items behind calcCarNetProfit, for showing how it was derived.
export function calcCarNetProfitBreakdown(car: Car, customers: Customer[], repairs: RepairJob[]) {
  const dealCustomer = customers.find(c => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));
  const wo = dealCustomer?.loanWorkOrder ?? dealCustomer?.cashWorkOrder;
  const dealPrice = car.consignment ? deliveredDealPrice(car, wo).netPrice : wo && wo.sellingPrice > 0
    ? (wo.sellingPrice - (wo.discount ?? 0))
    : (car.finalDeal?.dealPrice || car.sellingPrice);
  // A hand-typed trade-in top-up line is the customer paying off the old loan, not income.
  const trade = tradeInFigures(wo);
  const addOnRevenue = (wo?.insurance ?? 0) + (wo?.bankProduct ?? 0) + (wo?.additionalItems ?? []).reduce((s, i) => s + i.amount, 0) - (trade.manualIndex >= 0 ? trade.topUp : 0);
  const repairCost = repairs
    .filter(r => r.carId === car.id && r.status === 'done')
    .reduce((s, r) => s + (r.actualCost ?? r.totalCost), 0);
  const miscCost = (car.miscCosts ?? []).reduce((s, m) => s + m.amount, 0);
  const disbursementCharges = (car.disbursementCharges ?? []).reduce((s, c) => s + c.amount, 0);
  const profitBeforeComm = dealPrice + addOnRevenue - car.purchasePrice - repairCost - miscCost - disbursementCharges;
  const commission = salesCommission(car, customers);
  const intakeCommission = car.intakeCommission ?? 0;
  const sourceCommission = car.sourceCommission ?? 0;
  const introducerCommission = introAmount(car);
  const panelCost = car.panelChargeAmount ?? 0;
  const otherCarCost = car.consignment && car.consignmentSettlement ? Math.max(0,car.consignmentSettlement.costCents/100-repairCost-miscCost-disbursementCharges-commission-intakeCommission-sourceCommission-introducerCommission-panelCost) : 0;
  const netProfit = car.consignment && car.consignmentSettlement ? car.consignmentSettlement.netProfitCents/100 : car.isStaffSale && !car.consignment ? 0 : profitBeforeComm - commission - intakeCommission - sourceCommission - panelCost;
  return {
    hasDeal: !!wo || !!car.finalDeal,
    dealPrice, addOnRevenue, repairCost, miscCost, disbursementCharges,
    commission, intakeCommission, sourceCommission, introducerCommission, panelCost, otherCarCost, netProfit,
  };
}

/** The Profit shown on the car page. The Delivered card uses this too, so both always show the same number. */
export function carPageProfit(car: Car, customers: Customer[], repairs: RepairJob[]): number {
  if (car.consignment) return calcCarNetProfitBreakdown(car, customers, repairs).netProfit;
  if (car.isStaffSale) return 0;
  const dealCustomer = customers.find(c => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));
  const wo = dealCustomer?.loanWorkOrder ?? dealCustomer?.cashWorkOrder;
  const dealPrice = wo && wo.sellingPrice > 0 ? (wo.sellingPrice - (wo.discount ?? 0)) : (car.finalDeal?.dealPrice || car.sellingPrice);
  const addOnRevenue = (wo?.insurance ?? 0) + (wo?.bankProduct ?? 0) + (wo?.additionalItems ?? []).reduce((s, i) => s + i.amount, 0);
  const repairCost = repairs.filter(r => r.carId === car.id && r.status === 'done').reduce((s, r) => s + (r.actualCost ?? r.totalCost), 0);
  const miscCost = (car.miscCosts ?? []).reduce((s, m) => s + m.amount, 0);
  const disbursementCharges = (car.disbursementCharges ?? []).reduce((s, c) => s + c.amount, 0);
  return dealPrice + addOnRevenue - car.purchasePrice - repairCost - miscCost - disbursementCharges
    - salesCommission(car, customers) - (car.intakeCommission ?? 0) - (car.sourceCommission ?? 0) - introAmount(car);
}

// What we owe the consignor for an incoming-consignment car — 0 when the
// terms can't be computed yet (e.g. "fixed_amount" but purchasePrice was
// never entered, so consignment.fixedAmount is still 0/unset).
export function calcConsignmentPayoutAmount(car: Car, customers: Customer[], repairs: RepairJob[]): number {
  return (calcConsignmentSettlement(car,customers,repairs)?.dealerPayableCents ?? 0)/100;
}

export function calcConsignmentSettlement(car: Car,customers: Customer[],repairs: RepairJob[]){
 const c=car.consignment;if(!c)return null;
 try{return settleIncomingConsignment({terms:c.terms,capitalCents:Math.round(car.purchasePrice*100),netProfitCents:Math.round(calcCarNetProfit(car,customers,repairs)*100),
  lenderCents:Math.round((car.settlementAmount??0)*100),fixedAmountCents:c.terms==='fixed_amount'?Math.round((c.fixedAmount??car.purchasePrice)*100):undefined,dealerBasisPoints:c.terms==='profit_split'?consignmentBasisPoints(c.splitPercent??50):undefined});
 }catch{return null;}
}

// Sundays are the standing off-day for everyone — the divisor for proration
// is working days in the month, not raw calendar days.
function isWorkingDay(year: number, monthNum: number, day: number): boolean {
  return new Date(year, monthNum - 1, day).getDay() !== 0; // 0 = Sunday
}
function countWorkingDays(year: number, monthNum: number, fromDay: number, toDay: number): number {
  let count = 0;
  for (let day = fromDay; day <= toDay; day++) {
    if (isWorkingDay(year, monthNum, day)) count++;
  }
  return count;
}

// Prorates a monthly rate for whichever calendar month someone joined in —
// e.g. July has 31 days minus 4 Sundays = 27 working days; joining on the
// 6th (a working day before it counts too) means working days worked / 27
// of the full rate for that one month. Only applies to the joining month
// itself; every month after (or before joining) gets the full rate (factor
// 1). No leaving-date equivalent exists yet — this only covers the start of
// employment.
export function getProrationFactor(u: User, month: string): number {
  // Before the joining month they were not staff yet (freelance): no salary.
  if (u.joiningDate && month < u.joiningDate.slice(0, 7)) return 0;
  if (!u.joiningDate || !u.joiningDate.startsWith(month)) return 1;
  const joinDay = Number(u.joiningDate.slice(8, 10));
  const [year, monthNum] = month.split('-').map(Number);
  const totalDaysInMonth = new Date(year, monthNum, 0).getDate();
  const totalWorkingDays = countWorkingDays(year, monthNum, 1, totalDaysInMonth);
  if (totalWorkingDays === 0) return 1;
  const workingDaysWorked = countWorkingDays(year, monthNum, joinDay, totalDaysInMonth);
  return Math.max(0, Math.min(1, workingDaysWorked / totalWorkingDays));
}

// ── Duplicate guard ───────────────────────────────────────────────────────────
// The database refuses a second bill for the same repair job or car cost
// (migration 20261122000300). That is not a failure: the bill is already there.
export function isBillAlreadyExists(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown } | null;
  return err?.code === 'BILL_ALREADY_EXISTS' || (typeof err?.message === 'string' && /BILL_ALREADY_EXISTS|already has a bill/.test(err.message));
}

function exists(
  payments: Payment[],
  type: Payment['type'],
  opts: { carId?: string; repairJobId?: string; miscCostId?: string },
) {
  return payments.some(p =>
    p.type === type && !(type === 'source_commission' && isIntroBill(p)) &&
    (!opts.carId       || p.carId       === opts.carId) &&
    (!opts.repairJobId || p.repairJobId === opts.repairJobId) &&
    (!opts.miscCostId  || p.miscCostId  === opts.miscCostId),
  );
}

// ── Delivery payments ─────────────────────────────────────────────────────────
// Our own staff's commission, intake bonus and sourcing are paid only through
// Payroll: Confirm makes their bills with the car's latest amounts. No bill is
// made earlier (it would keep an old amount after the car is edited).
// External salesmen still get their own sourcing bill.
export const STAFF_PAY_BILLS_EARLY = false;

export async function generateDeliveryPayments(opts: {
  bankReceiptMode?: boolean;
  car: Car;
  payments: Payment[];
  users: User[];
  externalSalesmen: ExternalSalesman[];
  dealers: Dealer[];
  customers: Customer[];
  repairs: RepairJob[];
  addPayment: AddPayment;
}) {
  const { car, payments, users, externalSalesmen, dealers, customers, repairs, addPayment } = opts;
  if (car.investorFunded || car.consignmentFinanceOpen) return; // Private source records own these payments.
  const now = new Date().toISOString();
  const label = `${car.make} ${car.model}${car.carPlate ? ` (${car.carPlate})` : ''}`;

  const dealCustomer = customers.find(c =>
    c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder),
  );
  const dealPrice = calcDealPrice(car, customers);

  // Salesman commission
  if (STAFF_PAY_BILLS_EARLY && car.assignedSalesperson && !car.outgoingConsignment && !car.isStaffSale && !car.waiveCommission) {
    const sp = users.find(u => u.id === car.assignedSalesperson);
    if (sp && !exists(payments, 'salesman_commission', { carId: car.id })) {
      const amount = salesCommission(car, customers);
      await addPayment({
        id: generateId(), type: 'salesman_commission', carId: car.id,
        recipientType: 'user', recipientId: sp.id, recipientName: sp.name,
        bankName: sp.bankName, accountNumber: sp.bankAccountNumber, accountHolder: sp.bankAccountHolder,
        amount, description: `Commission — ${label}`, status: 'pending', createdAt: now,
      });
    }
  }

  // Intake bonus
  if (STAFF_PAY_BILLS_EARLY && (car.intakeCommission ?? 0) > 0 && car.assignedSalesperson) {
    const sp = users.find(u => u.id === car.assignedSalesperson);
    if (sp && !exists(payments, 'intake_bonus', { carId: car.id })) {
      await addPayment({
        id: generateId(), type: 'intake_bonus', carId: car.id,
        recipientType: 'user', recipientId: sp.id, recipientName: sp.name,
        bankName: sp.bankName, accountNumber: sp.bankAccountNumber, accountHolder: sp.bankAccountHolder,
        amount: car.intakeCommission!, description: `Intake bonus — ${label}`, status: 'pending', createdAt: now,
      });
    }
  }

  // Introducer (who brought the buyer): an outside agent gets a bill now; staff through the payslip.
  {
    const who = car.introducerType === 'external' || STAFF_PAY_BILLS_EARLY ? introducerOf(car, users, externalSalesmen) : null;
    if (who && !payments.some(p => p.id === introBillId(car.id))) {
      await addPayment({
        id: introBillId(car.id), type: 'source_commission', carId: car.id, ...who,
        amount: introAmount(car), description: `Introducer comm. — ${label}`, status: 'pending', createdAt: now,
      });
    }
  }

  // Source commission
  if ((car.sourceCommission ?? 0) > 0) {
    if (car.sourceType === 'external' && car.externalSalesmanId) {
      const ext = externalSalesmen.find(e => e.id === car.externalSalesmanId);
      if (ext && !exists(payments, 'source_commission', { carId: car.id })) {
        await addPayment({
          id: generateId(), type: 'source_commission', carId: car.id,
          recipientType: 'external_salesman', recipientId: ext.id, recipientName: ext.name,
          bankName: ext.bank, accountNumber: ext.bankAccount,
          amount: car.sourceCommission!, description: `Source comm. — ${label}`, status: 'pending', createdAt: now,
        });
      }
    } else if (STAFF_PAY_BILLS_EARLY && car.sourceType === 'internal' && car.sourceSalesmanId) {
      const sp = users.find(u => u.id === car.sourceSalesmanId);
      if (sp && !exists(payments, 'source_commission', { carId: car.id })) {
        await addPayment({
          id: generateId(), type: 'source_commission', carId: car.id,
          recipientType: 'user', recipientId: sp.id, recipientName: sp.name,
          bankName: sp.bankName, accountNumber: sp.bankAccountNumber, accountHolder: sp.bankAccountHolder,
          amount: car.sourceCommission!, description: `Source comm. — ${label}`, status: 'pending', createdAt: now,
        });
      }
    }
  }

  // Consignment payout (incoming consignment — we owe consignor)
  if (car.consignment && !exists(payments, 'consignment_payout', { carId: car.id })) {
    const c = car.consignment;
    const amount = calcConsignmentPayoutAmount(car, customers, repairs);
    if (amount > 0) {
      const dealer = dealers.find(d => d.name.toLowerCase() === c.dealer.toLowerCase());
      await addPayment({
        id: generateId(), type: 'consignment_payout', carId: car.id,
        recipientType: 'dealer', recipientId: dealer?.id ?? c.dealer, recipientName: c.dealer,
        bankName: dealer?.bankName, accountNumber: dealer?.bankAccountNumber, accountHolder: dealer?.bankAccountHolder,
        amount, description: `Consignment payout — ${label}`, status: 'pending', createdAt: now,
      });
    }
  }

  // Consignment collection (outgoing consignment — dealer owes us)
  if (car.outgoingConsignment && !exists(payments, 'consignment_collection', { carId: car.id })) {
    const oc = car.outgoingConsignment;
    let amount = 0;
    if (oc.terms === 'fixed_amount' && oc.fixedAmount) {
      amount = oc.fixedAmount;
    } else if (oc.terms === 'profit_split' && oc.splitPercent) {
      amount = Math.max(0, dealPrice * (oc.splitPercent / 100));
    }
    if (amount > 0 && oc.dealer) {
      const dealer = dealers.find(d => d.name.toLowerCase() === oc.dealer.toLowerCase());
      await addPayment({
        id: generateId(), type: 'consignment_collection', carId: car.id,
        recipientType: 'dealer', recipientId: dealer?.id ?? oc.dealer, recipientName: oc.dealer,
        bankName: dealer?.bankName, accountNumber: dealer?.bankAccountNumber, accountHolder: dealer?.bankAccountHolder,
        amount, description: `Consignment collection — ${label}`, status: 'pending', createdAt: now,
      });
    }
  }

  // Investor payout (profit share)
  if (car.investorId && (car.investorSplit ?? 50) > 0) {
    const investor = users.find(u => u.id === car.investorId);
    if (investor && !exists(payments, 'investor_payout', { carId: car.id })) {
      const profit = dealPrice - car.purchasePrice;
      const amount = Math.max(0, profit * ((car.investorSplit ?? 50) / 100));
      if (amount > 0) {
        await addPayment({
          id: generateId(), type: 'investor_payout', carId: car.id,
          recipientType: 'user', recipientId: investor.id, recipientName: investor.name,
          bankName: investor.bankName, accountNumber: investor.bankAccountNumber, accountHolder: investor.bankAccountHolder,
          amount, description: `Investor payout ${car.investorSplit ?? 50}% — ${label}`, status: 'pending', createdAt: now,
        });
      }
    }
  }

  // Customer collection — cash deal (we need to collect from customer)
  if (!opts.bankReceiptMode && dealCustomer?.cashWorkOrder && !exists(payments, 'customer_collection', { carId: car.id })) {
    const cwo = dealCustomer.cashWorkOrder;
    const additionalTotal = cwo.additionalItems?.reduce((s, i) => s + i.amount, 0) ?? 0;
    const tradeInCredit = cwo.hasTradeIn ? Math.max(0, (cwo.tradeInPrice ?? 0) - (cwo.settlementFigure ?? 0)) : 0;
    const total = (cwo.sellingPrice - (cwo.discount ?? 0))
      + (cwo.insurance ?? 0)
      + (cwo.bankProduct ?? 0)
      + additionalTotal
      - (cwo.bookingFee ?? 0)
      - (cwo.downpayment ?? 0)
      - tradeInCredit;
    if (total > 0) {
      await addPayment({
        id: generateId(), type: 'customer_collection', carId: car.id,
        recipientType: 'customer', recipientId: dealCustomer.id, recipientName: dealCustomer.name,
        amount: total, description: `Cash collection — ${label}`, status: 'pending', createdAt: now,
      });
    }
  }
  if (opts.bankReceiptMode) { const pending = companyCashReceivable(car, dealCustomer, payments, now); if (pending) await addPayment(pending); }
}

// ── Repair payment ─────────────────────────────────────────────────────────────
// Returns the created payment's id (or undefined if skipped) so the caller
// can post a matching ledger entry against the same sourceId — needed since
// this cost bypasses the Expense Claim flow, which normally does that itself.
export async function generateRepairPayment(opts: {
  repair: RepairJob;
  payments: Payment[];
  workshops: Workshop[];
  addPayment: AddPayment;
  id?: string;
}): Promise<string | undefined> {
  const { repair, payments, workshops, addPayment } = opts;
  if (!repair.location) return;
  if (exists(payments, 'repair', { repairJobId: repair.id })) return;
  const amount = repair.actualCost ?? repair.totalCost;
  if (amount <= 0) return;
  const ws = workshops.find(w => w.name.toLowerCase() === repair.location!.toLowerCase());
  // One fixed id per repair job, so a second tap can never save a second bill.
  const id = opts.id ?? 'repair-bill-' + repair.id;
  try {
    await addPayment({
      id, type: 'repair', carId: repair.carId, repairJobId: repair.id,
      recipientType: 'workshop', recipientId: ws?.id ?? repair.location, recipientName: repair.location,
      bankName: ws?.bankName, accountNumber: ws?.bankAccountNumber, accountHolder: ws?.bankAccountHolder,
      amount, description: `${repair.typeOfRepair} repair`, status: 'pending', createdAt: new Date().toISOString(),
      receiptUrl: repair.receiptPhoto,
    });
  } catch (e) {
    if (isBillAlreadyExists(e)) return undefined;
    throw e;
  }
  return id;
}

// ── Misc cost payment ─────────────────────────────────────────────────────────
// Same id-return reasoning as generateRepairPayment above.
export async function generateMiscCostPayment(opts: {
  carId: string;
  misc: MiscCost;
  payments: Payment[];
  merchants: Merchant[];
  addPayment: AddPayment;
  id?: string;
}): Promise<string | undefined> {
  const { carId, misc, payments, merchants, addPayment } = opts;
  // Paid from the bank already (added from Tally): no bill, or it would be paid twice.
  if (!misc.merchant || misc.paidOn) return;
  if (exists(payments, 'misc_cost', { miscCostId: misc.id })) return;
  const merchant = merchants.find(m => m.name.toLowerCase() === misc.merchant!.toLowerCase());
  const id = opts.id ?? generateId();
  try {
    await addPayment({
      id, type: 'misc_cost', carId, miscCostId: misc.id,
      recipientType: 'merchant', recipientId: merchant?.id ?? misc.merchant, recipientName: misc.merchant,
      bankName: merchant?.bankName, accountNumber: merchant?.bankAccountNumber, accountHolder: merchant?.bankAccountHolder,
      amount: misc.amount, description: misc.description || 'Misc cost', status: 'pending', createdAt: new Date().toISOString(),
    });
  } catch (e) {
    if (isBillAlreadyExists(e)) return undefined;
    throw e;
  }
  return id;
}

// ── Panel charge payment ──────────────────────────────────────────────────────
export async function generatePanelChargePayment(opts: {
  carId: string;
  dealerId: string;
  chargeAmount: number;
  payments: Payment[];
  dealers: Dealer[];
  addPayment: AddPayment;
  updatePayment: UpdatePayment;
}) {
  const { carId, dealerId, chargeAmount, payments, dealers, addPayment, updatePayment } = opts;
  if (chargeAmount <= 0) return;
  const dealer = dealers.find(d => d.id === dealerId);
  if (!dealer) return;
  const existing = payments.find(p => p.type === 'panel_charge' && p.carId === carId && p.status === 'pending');
  if (existing) {
    await updatePayment(existing.id, {
      recipientId: dealer.id, recipientName: dealer.name,
      bankName: dealer.bankName, accountNumber: dealer.bankAccountNumber, accountHolder: dealer.bankAccountHolder,
      amount: chargeAmount,
    });
  } else {
    await addPayment({
      id: generateId(), type: 'panel_charge', carId,
      recipientType: 'dealer', recipientId: dealer.id, recipientName: dealer.name,
      bankName: dealer.bankName, accountNumber: dealer.bankAccountNumber, accountHolder: dealer.bankAccountHolder,
      amount: chargeAmount, description: `Panel charge — ${dealer.name}`, status: 'pending', createdAt: new Date().toISOString(),
    });
  }
}

// ── Loan disbursement (bank pays us) ─────────────────────────────────────────
export async function generateLoanDisbursement(opts: {
  car: Car;
  disbursementAmount: number;
  payments: Payment[];
  addPayment: AddPayment;
  updatePayment: UpdatePayment;
  transferredBy?: string;
}) {
  const { car, disbursementAmount, payments, addPayment, updatePayment, transferredBy } = opts;
  if(car.consignmentFinanceOpen)return;
  if (disbursementAmount <= 0) return;
  const label = `${car.make} ${car.model}${car.carPlate ? ` (${car.carPlate})` : ''}`;
  const existing = payments.find(p => p.type === 'loan_disbursement' && p.carId === car.id);
  // This only runs once the director has actually confirmed the bank paid out
  // (see the Record Bank Disbursement modal in History.tsx), so the payment
  // should read as collected immediately — leaving it "pending" here is what
  // silently desynced the Receivable tab from reality until someone noticed
  // and fixed it separately.
  const transferredAt = car.disbursementDate ? new Date(car.disbursementDate).toISOString() : new Date().toISOString();
  if (existing) {
    await updatePayment(existing.id, { amount: disbursementAmount, status: 'transferred', transferredAt, transferredBy });
  } else {
    await addPayment({
      id: generateId(), type: 'loan_disbursement', carId: car.id,
      recipientType: 'customer', recipientId: car.id, recipientName: `Bank — ${label}`,
      amount: disbursementAmount, description: `Loan disbursement — ${label}`,
      status: 'transferred', transferredAt, transferredBy, createdAt: new Date().toISOString(),
    });
  }
}

// One-off catch-up for cars whose disbursement was recorded before the fix
// above existed — the car itself already says moneyReceived, but its
// loan_disbursement payment is still stuck "pending" because nothing ever
// flipped it. Surfaced as a "Sync" action on the Receivable tab.
export function findStaleDisbursements(cars: Car[], payments: Payment[]): { payment: Payment; car: Car }[] {
  const result: { payment: Payment; car: Car }[] = [];
  for (const p of payments) {
    if (p.type !== 'loan_disbursement' || p.status !== 'pending' || !p.carId) continue;
    const car = cars.find(c => c.id === p.carId);
    if (car?.moneyReceived) result.push({ payment: p, car });
  }
  return result;
}
// ── Backfill: collect all missing payment entries ─────────────────────────────
export function collectMissingPayments(data: {
  bankReceiptMode?: boolean;
  cars: Car[];
  customers: Customer[];
  repairs: RepairJob[];
  users: User[];
  externalSalesmen: ExternalSalesman[];
  dealers: Dealer[];
  workshops: Workshop[];
  merchants: Merchant[];
  payments: Payment[];
}): Payment[] {
  const { cars, customers, repairs, users, externalSalesmen, dealers, workshops, merchants, payments } = data;
  const result: Payment[] = [];

  const alreadyExists = (type: Payment['type'], opts: { carId?: string; repairJobId?: string; miscCostId?: string }) =>
    exists([...payments, ...result], type, opts);

  for (const car of cars) {
    if (car.investorFunded || car.consignmentFinanceOpen) continue;
    if (car.status !== 'delivered') continue;
    const label = `${car.make} ${car.model}${car.carPlate ? ` (${car.carPlate})` : ''}`;
    const dealCustomer = customers.find(c =>
      c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder),
    );
    const dealPrice = calcDealPrice(car, customers);

    // Salesman commission
    if (STAFF_PAY_BILLS_EARLY && car.assignedSalesperson && !car.commissionSettledOutside && !car.outgoingConsignment && !car.isStaffSale && !car.waiveCommission && !alreadyExists('salesman_commission', { carId: car.id })) {
      const sp = users.find(u => u.id === car.assignedSalesperson);
      if (sp) {
        const amount = salesCommission(car, customers);
        result.push({
          id: generateId(), type: 'salesman_commission', carId: car.id,
          recipientType: 'user', recipientId: sp.id, recipientName: sp.name,
          bankName: sp.bankName, accountNumber: sp.bankAccountNumber, accountHolder: sp.bankAccountHolder,
          amount, description: `Commission — ${label}`, status: 'pending', createdAt: car.dateAdded,
        });
      }
    }

    // Intake bonus
    if (STAFF_PAY_BILLS_EARLY && (car.intakeCommission ?? 0) > 0 && car.assignedSalesperson && !car.commissionSettledOutside && !alreadyExists('intake_bonus', { carId: car.id })) {
      const sp = users.find(u => u.id === car.assignedSalesperson);
      if (sp) result.push({
        id: generateId(), type: 'intake_bonus', carId: car.id,
        recipientType: 'user', recipientId: sp.id, recipientName: sp.name,
        bankName: sp.bankName, accountNumber: sp.bankAccountNumber, accountHolder: sp.bankAccountHolder,
        amount: car.intakeCommission!, description: `Intake bonus — ${label}`, status: 'pending', createdAt: car.dateAdded,
      });
    }

    // Introducer: an outside agent's bill (staff through the payslip)
    {
      const who = car.introducerType === 'external' || STAFF_PAY_BILLS_EARLY ? introducerOf(car, users, externalSalesmen) : null;
      if (who && ![...payments, ...result].some(p => p.id === introBillId(car.id))) result.push({
        id: introBillId(car.id), type: 'source_commission', carId: car.id, ...who,
        amount: introAmount(car), description: `Introducer comm. — ${label}`, status: 'pending', createdAt: car.dateAdded,
      });
    }

    // Source commission
    if ((car.sourceCommission ?? 0) > 0 && !alreadyExists('source_commission', { carId: car.id })) {
      if (car.sourceType === 'external' && car.externalSalesmanId) {
        const ext = externalSalesmen.find(e => e.id === car.externalSalesmanId);
        if (ext) result.push({
          id: generateId(), type: 'source_commission', carId: car.id,
          recipientType: 'external_salesman', recipientId: ext.id, recipientName: ext.name,
          bankName: ext.bank, accountNumber: ext.bankAccount,
          amount: car.sourceCommission!, description: `Source comm. — ${label}`, status: 'pending', createdAt: car.dateAdded,
        });
      } else if (STAFF_PAY_BILLS_EARLY && car.sourceType === 'internal' && car.sourceSalesmanId) {
        const sp = users.find(u => u.id === car.sourceSalesmanId);
        if (sp) result.push({
          id: generateId(), type: 'source_commission', carId: car.id,
          recipientType: 'user', recipientId: sp.id, recipientName: sp.name,
          bankName: sp.bankName, accountNumber: sp.bankAccountNumber, accountHolder: sp.bankAccountHolder,
          amount: car.sourceCommission!, description: `Source comm. — ${label}`, status: 'pending', createdAt: car.dateAdded,
        });
      }
    }

    // Consignment payout (incoming — we owe dealer)
    if (car.consignment && !alreadyExists('consignment_payout', { carId: car.id })) {
      const c = car.consignment;
      const amount = calcConsignmentPayoutAmount(car, customers, repairs);
      if (amount > 0) {
        const dealer = dealers.find(d => d.name.toLowerCase() === c.dealer.toLowerCase());
        result.push({
          id: generateId(), type: 'consignment_payout', carId: car.id,
          recipientType: 'dealer', recipientId: dealer?.id ?? c.dealer, recipientName: c.dealer,
          bankName: dealer?.bankName, accountNumber: dealer?.bankAccountNumber, accountHolder: dealer?.bankAccountHolder,
          amount, description: `Consignment payout — ${label}`, status: 'pending', createdAt: car.dateAdded,
        });
      }
    }

    // Consignment collection (outgoing — dealer owes us)
    if (car.outgoingConsignment && !alreadyExists('consignment_collection', { carId: car.id })) {
      const oc = car.outgoingConsignment;
      let amount = 0;
      if (oc.terms === 'fixed_amount' && oc.fixedAmount) amount = oc.fixedAmount;
      else if (oc.terms === 'profit_split' && oc.splitPercent) amount = Math.max(0, dealPrice * (oc.splitPercent / 100));
      if (amount > 0 && oc.dealer) {
        const dealer = dealers.find(d => d.name.toLowerCase() === oc.dealer.toLowerCase());
        result.push({
          id: generateId(), type: 'consignment_collection', carId: car.id,
          recipientType: 'dealer', recipientId: dealer?.id ?? oc.dealer, recipientName: oc.dealer,
          bankName: dealer?.bankName, accountNumber: dealer?.bankAccountNumber, accountHolder: dealer?.bankAccountHolder,
          amount, description: `Consignment collection — ${label}`, status: 'pending', createdAt: car.dateAdded,
        });
      }
    }

    // Investor payout
    if (car.investorId && (car.investorSplit ?? 50) > 0 && !alreadyExists('investor_payout', { carId: car.id })) {
      const investor = users.find(u => u.id === car.investorId);
      if (investor) {
        const amount = Math.max(0, (dealPrice - car.purchasePrice) * ((car.investorSplit ?? 50) / 100));
        if (amount > 0) result.push({
          id: generateId(), type: 'investor_payout', carId: car.id,
          recipientType: 'user', recipientId: investor.id, recipientName: investor.name,
          bankName: investor.bankName, accountNumber: investor.bankAccountNumber, accountHolder: investor.bankAccountHolder,
          amount, description: `Investor payout ${car.investorSplit ?? 50}% — ${label}`, status: 'pending', createdAt: car.dateAdded,
        });
      }
    }

    // Customer collection (cash deal)
    if (!data.bankReceiptMode && dealCustomer?.cashWorkOrder && !alreadyExists('customer_collection', { carId: car.id })) {
      const cwo = dealCustomer.cashWorkOrder;
      const additionalTotal = cwo.additionalItems?.reduce((s, i) => s + i.amount, 0) ?? 0;
      const tradeInCredit = cwo.hasTradeIn ? Math.max(0, (cwo.tradeInPrice ?? 0) - (cwo.settlementFigure ?? 0)) : 0;
      const total = (cwo.sellingPrice - (cwo.discount ?? 0)) + (cwo.insurance ?? 0) + (cwo.bankProduct ?? 0) + additionalTotal - (cwo.bookingFee ?? 0) - (cwo.downpayment ?? 0) - tradeInCredit;
      if (total > 0) result.push({
        id: generateId(), type: 'customer_collection', carId: car.id,
        recipientType: 'customer', recipientId: dealCustomer.id, recipientName: dealCustomer.name,
        amount: total, description: `Cash collection — ${label}`, status: 'pending', createdAt: car.dateAdded,
      });
    }

    if (data.bankReceiptMode) { const pending = companyCashReceivable(car, dealCustomer, payments, car.dateAdded); if (pending) result.push(pending); }

    // Loan disbursement — recorded amount, or pending from work order / final deal
    if (!car.outgoingConsignment && !alreadyExists('loan_disbursement', { carId: car.id })) {
      const lwo = dealCustomer?.loanWorkOrder;
      const finalBank = lwo?.bank ?? car.finalDeal?.bank;
      if (car.disbursementAmount && car.disbursementAmount > 0 && !data.bankReceiptMode) {
        // Already recorded
        result.push({
          id: generateId(), type: 'loan_disbursement', carId: car.id,
          recipientType: 'customer', recipientId: car.id, recipientName: `${finalBank ?? 'Bank'} — ${label}`,
          amount: car.disbursementAmount, description: `Loan disbursement — ${label}`,
          status: car.disbursementDate ? 'transferred' : 'pending',
          transferredAt: car.disbursementDate,
          createdAt: car.disbursementDate ?? car.dateAdded,
        });
      } else if ((!data.bankReceiptMode || !car.moneyReceived) && lwo && (lwo.loanAmount ?? 0) > 0) {
        // Loan deal with work order but disbursement not yet recorded
        result.push({
          id: generateId(), type: 'loan_disbursement', carId: car.id,
          recipientType: 'customer', recipientId: car.id, recipientName: `${lwo.bank} — ${label}`,
          amount: lwo.loanAmount, description: `Loan disbursement (pending) — ${label}`,
          status: 'pending', createdAt: car.dateAdded,
        });
      } else if ((!data.bankReceiptMode || !car.moneyReceived) && finalBank && (dealCustomer?.dealType === 'loan' || car.finalDeal?.bank)) {
        // Loan deal detected via finalDeal but no work order — amount unknown, create placeholder
        const estAmount = car.finalDeal?.dealPrice ?? 0;
        if (estAmount > 0) result.push({
          id: generateId(), type: 'loan_disbursement', carId: car.id,
          recipientType: 'customer', recipientId: car.id, recipientName: `${finalBank} — ${label}`,
          amount: estAmount, description: `Loan disbursement (pending) — ${label}`,
          status: 'pending', createdAt: car.dateAdded,
        });
      }
    }

    // Misc costs — skip ones a claim already paid for (linked via miscCostId, any payment type)
    for (const misc of car.miscCosts ?? []) {
      if (misc.merchant && !misc.paidOn && !alreadyExists('misc_cost', { miscCostId: misc.id }) && !payments.some(p => p.miscCostId === misc.id)) {
        const merchant = merchants.find(m => m.name.toLowerCase() === misc.merchant!.toLowerCase());
        result.push({
          id: generateId(), type: 'misc_cost', carId: car.id, miscCostId: misc.id,
          recipientType: 'merchant', recipientId: merchant?.id ?? misc.merchant, recipientName: misc.merchant,
          bankName: merchant?.bankName, accountNumber: merchant?.bankAccountNumber, accountHolder: merchant?.bankAccountHolder,
          amount: misc.amount, description: misc.description || 'Misc cost', status: 'pending', createdAt: misc.createdAt,
        });
      }
    }
  }

  // Done repairs — skip ones a claim already paid for (linked via repairJobId, any payment type)
  for (const repair of repairs) {
    if (cars.some(c => c.id === repair.carId && c.investorFunded)) continue;
    if (repair.status !== 'done' || !repair.location) continue;
    if (alreadyExists('repair', { repairJobId: repair.id })) continue;
    if (payments.some(p => p.repairJobId === repair.id)) continue;
    const amount = repair.actualCost ?? repair.totalCost;
    if (amount <= 0) continue;
    const ws = workshops.find(w => w.name.toLowerCase() === repair.location!.toLowerCase());
    result.push({
      id: generateId(), type: 'repair', carId: repair.carId, repairJobId: repair.id,
      recipientType: 'workshop', recipientId: ws?.id ?? repair.location, recipientName: repair.location,
      bankName: ws?.bankName, accountNumber: ws?.bankAccountNumber, accountHolder: ws?.bankAccountHolder,
      amount, description: `${repair.typeOfRepair} repair`, status: 'pending', createdAt: repair.createdAt,
    });
  }

  return result;
}

// Basic salary for a given month = the fixed base, plus a permanent increment
// (a raise — stays as its own line rather than being folded into basicSalary,
// so there's a record of "base vs raise"), plus a temporary boost that only
// counts for months up to and including temporaryBoostUntil — once that month
// passes, it stops applying on its own without anyone having to remember to
// remove it. This is what makes a past month safe to backfill even after a
// raise: as long as temporaryBoostUntil/salaryIncrement reflect what was
// actually true for that month, this returns the right number for it.
// Full-time only from the joining month. Earlier months were freelance:
// commission only, no salary and no EPF, SOCSO, EIS or PCB.
export function isFullTimeIn(u: Pick<User, 'employmentType' | 'joiningDate'>, month: string): boolean {
  return u.employmentType === 'full_time' && (!u.joiningDate || u.joiningDate.slice(0, 7) <= month);
}
export function isFreelanceIn(u: Pick<User, 'employmentType' | 'joiningDate'>, month: string): boolean {
  return u.employmentType === 'full_time' && !!u.joiningDate && month < u.joiningDate.slice(0, 7);
}
// Payslip for the month: full-time staff, and freelance months that have pay.
export function getsPayslip(u: Pick<User, 'employmentType' | 'joiningDate'>, month: string, total: number): boolean {
  return isFullTimeIn(u, month) || (isFreelanceIn(u, month) && total > 0);
}

export function effectiveMonthlyBasic(u: User, month: string): number {
  const boostActive = !!u.temporaryBoost && !!u.temporaryBoostUntil && month <= u.temporaryBoostUntil;
  const full = (u.basicSalary ?? 0) + (u.salaryIncrement ?? 0) + (boostActive ? u.temporaryBoost! : 0);
  return Math.round(full * getProrationFactor(u, month) * 100) / 100;
}

// Payroll applies to actual staff, not external parties who happen to have a
// User row (investors, shareholders, bankers) — those aren't paid by this
// dealership. Directors get the same mechanism as everyone else, just under
// "Director Fee" wording/ledger account instead of "Basic Salary", since
// director's fees are a distinct statutory category from employee salary.
export const PAYROLL_ELIGIBLE_ROLES: User['role'][] = ['director', 'salesperson', 'mechanic', 'admin'];

export function basicPayLabel(role: User['role']): string {
  return role === 'director' ? 'Director Fee' : 'Basic Salary';
}

function describeBasicBreakdown(u: User, month: string): string | undefined {
  const parts: string[] = [];
  if ((u.basicSalary ?? 0) > 0) parts.push(`Base RM${u.basicSalary}`);
  if ((u.salaryIncrement ?? 0) > 0) parts.push(`Increment RM${u.salaryIncrement}`);
  const boostActive = !!u.temporaryBoost && !!u.temporaryBoostUntil && month <= u.temporaryBoostUntil;
  if (boostActive) parts.push(`Temp Boost RM${u.temporaryBoost} (until ${u.temporaryBoostUntil})`);
  return parts.length > 1 ? parts.join(' + ') : undefined;
}

// Payroll is a deliberate, month-scoped action (a director picks a month and
// runs it), not a passive backfill like collectMissingPayments above — so it's
// kept separate and only ever looks at the one month it's asked for. Dedup is
// by description (which encodes the month) rather than createdAt, since a
// backfilled run for a past month would otherwise collide with itself.
export function collectMonthlyPayroll(opts: {
  month: string; // 'YYYY-MM'
  users: User[];
  payments: Payment[];
  cars: Car[];
  customers: Customer[];
}): Payment[] {
  const { month, users, payments, cars, customers } = opts;
  const now = new Date().toISOString();
  const monthLabel = new Date(`${month}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const result: Payment[] = [];

  const already = (type: 'salary' | 'allowance', recipientId: string, description: string) =>
    payments.some(p => p.type === type && p.recipientId === recipientId && p.description === description) ||
    result.some(p => p.type === type && p.recipientId === recipientId && p.description === description);

  for (const u of users) {
    if (!PAYROLL_ELIGIBLE_ROLES.includes(u.role) || u.employmentType !== 'full_time') continue;

    const basicAmount = effectiveMonthlyBasic(u, month);
    if (basicAmount > 0) {
      const description = `${basicPayLabel(u.role)} — ${monthLabel}`;
      if (!already('salary', u.id, description)) {
        result.push({
          id: generateId(), type: 'salary',
          recipientType: 'user', recipientId: u.id, recipientName: u.name,
          bankName: u.bankName, accountNumber: u.bankAccountNumber, accountHolder: u.bankAccountHolder,
          amount: basicAmount, description, notes: describeBasicBreakdown(u, month), status: 'pending', createdAt: now,
        });
      }
    }

    if ((u.allowance ?? 0) > 0) {
      const description = `Allowance — ${monthLabel}`;
      if (!already('allowance', u.id, description)) {
        result.push({
          id: generateId(), type: 'allowance',
          recipientType: 'user', recipientId: u.id, recipientName: u.name,
          bankName: u.bankName, accountNumber: u.bankAccountNumber, accountHolder: u.bankAccountHolder,
          amount: u.allowance!, description, status: 'pending', createdAt: now,
        });
      }
    }
  }

  // Commission — merged into the same run, covering both cars actually
  // delivered this month and cars a director explicitly credited early.
  // Previously commission relied entirely on a separate automatic-at-
  // delivery trigger (plus a manual Backfill on Payments as a catch-up),
  // completely disconnected from Run Payroll — so basic/allowance and
  // commission could drift out of sync with each other for the same month.
  // Now one click covers everything owed for the month, from either source.
  const hasCommissionPayment = (carId: string) =>
    payments.some(p => p.type === 'salesman_commission' && p.carId === carId) ||
    result.some(p => p.type === 'salesman_commission' && p.carId === carId);
  const monthCars = cars.filter(c =>
    (c.status === 'delivered' || c.commissionCreditedEarly) && getCommissionMonth(c, customers) === month
  );
  for (const car of monthCars) {
    if (car.investorFunded || car.consignmentFinanceOpen) continue; // Commission must be an approved car bill before payout.
    if (car.outgoingConsignment || car.isStaffSale || car.waiveCommission || car.commissionSettledOutside || hasCommissionPayment(car.id)) continue;
    const dealCustomer = customers.find(c => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));
    const spId = car.assignedSalesperson || dealCustomer?.assignedSalesId;
    const sp = spId ? users.find(u => u.id === spId) : undefined;
    if (!sp) continue;
    const amount = salesCommission(car, customers);
    const carLabel = `${car.year} ${car.make} ${car.model}${car.carPlate ? ` (${car.carPlate})` : ''}`;
    result.push({
      id: generateId(), type: 'salesman_commission', carId: car.id,
      recipientType: 'user', recipientId: sp.id, recipientName: sp.name,
      bankName: sp.bankName, accountNumber: sp.bankAccountNumber, accountHolder: sp.bankAccountHolder,
      amount, description: `Commission — ${carLabel}`, status: 'pending', createdAt: now,
    });
  }

  return result;
}
