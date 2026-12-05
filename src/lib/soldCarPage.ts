// Plain facts for the sold-car page (the new page for sold and delivered cars),
// kept apart from the screen so they can be tested on their own.
import type { Car, RepairJob } from '../types';

export type InfoRow = [label: string, value: string];

const rm = (amount: number) => 'RM ' + amount.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type InfoCar = Pick<Car, 'carPlate' | 'year' | 'make' | 'model' | 'variant' | 'colour' | 'mileage' | 'transmission' | 'currentLocation'
  | 'status' | 'dateAdded' | 'sellingPrice' | 'sourceSalesman' | 'sourceType' | 'isStaffSale'>;

/** The car's own details. A car is only "at" a workshop while a repair is still running there. */
export function carInfoRows(car: InfoCar, repairRunning: boolean): InfoRow[] {
  const rows: InfoRow[] = [
    ['Plate', car.carPlate || '—'],
    ['Car', [car.year, car.make, car.model, car.variant].filter(Boolean).join(' ') || '—'],
    ['Colour', car.colour || '—'],
    ['Mileage', car.mileage ? `${car.mileage.toLocaleString('en-MY')} km` : '—'],
    ['Gearbox', car.transmission === 'manual' ? 'Manual' : 'Auto'],
    ['Where it is', car.status === 'delivered' ? 'Delivered' : repairRunning && car.currentLocation ? car.currentLocation : 'Showroom'],
    ['Date added', car.dateAdded || '—'],
    ['Asking price', car.sellingPrice > 0 ? rm(car.sellingPrice) : 'Not set'],
  ];
  if (car.sourceSalesman?.trim()) rows.push([car.sourceType === 'external' ? 'External salesman' : 'Brought in by', car.sourceSalesman.trim()]);
  if (car.isStaffSale) rows.push(['Staff sale', 'Yes · no commission']);
  return rows;
}

export type DealerSale = { dealer: string; amount: number; finished: boolean; paid: boolean; status: string };

/** A car sent to another dealer, who pays us an agreed amount. null for every other car. */
export function dealerSaleOf(car: Pick<Car, 'outgoingConsignment' | 'status' | 'moneyReceived'>): DealerSale | null {
  const oc = car.outgoingConsignment;
  if (!oc) return null;
  const finished = car.status === 'delivered', paid = finished && !!car.moneyReceived;
  return {
    dealer: oc.dealer?.trim() || 'Dealer', amount: oc.fixedAmount ?? 0, finished, paid,
    status: !finished ? 'Not finished' : paid ? 'Dealer has paid' : 'Waiting for the dealer to pay',
  };
}

export type RepairDetail = { parts: { name: string; cost: number | null }[]; labour: number | null; notes: string };

/** What was done on a repair. Costs only for people who may see them. */
export function repairDetail(r: Pick<RepairJob, 'parts' | 'labourCost' | 'notes'>, showCost: boolean): RepairDetail | null {
  const parts = (r.parts ?? []).filter((p) => p.name?.trim()).map((p) => ({ name: p.name.trim(), cost: showCost ? p.cost : null }));
  const labour = showCost && r.labourCost > 0 ? r.labourCost : null;
  const notes = (r.notes ?? '').trim();
  return parts.length || labour !== null || notes ? { parts, labour, notes } : null;
}

export type Buyer = { name: string; ic: string; phone: string; email: string; address: string };
type BuyerSource = { customerName?: string; customerIc?: string; customerPhone?: string; customerEmail?: string; customerAddress?: string };

/** The buyer's details from their work order. */
export function buyerOf(wo: BuyerSource | null | undefined): Buyer | null {
  const t = (v?: string) => (v ?? '').trim();
  if (!wo || !t(wo.customerName)) return null;
  return { name: t(wo.customerName), ic: t(wo.customerIc), phone: t(wo.customerPhone), email: t(wo.customerEmail), address: t(wo.customerAddress) };
}

/** A phone number as a link the phone can dial; null when there are too few digits. */
export function phoneLink(phone: string): string | null {
  const n = phone.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  return n.replace(/\D/g, '').length >= 7 ? 'tel:' + n : null;
}

// ── Money in: every ringgit of the customer's deal, and whether it has come in ──

export type MoneyPieceId = 'deposit' | 'down' | 'loan' | 'trade' | 'balance' | 'refund';
export type MoneyPieceState = 'in' | 'part' | 'waiting' | 'not_money' | 'pay_back' | 'paid_back';
export type MoneyPiece = { id: MoneyPieceId; label: string; cents: number; inCents: number; state: MoneyPieceState; how: string };
export type MoneyDeal = {
  /** Car price after any discount. */
  priceCents: number;
  /** Insurance, bank product, add-on items, settlement top-up. */
  addOns: { label: string; cents: number }[];
  /** What the customer pays in all: price plus every add-on. */
  totalCents: number;
  depositCents: number; depositProof: boolean;
  downCents: number;
  loan: { bank: string; cents: number } | null;
  trade: { label: string; cents: number } | null;
  /** The collection receipt is uploaded (the old way of proving the balance was paid). */
  receiptUploaded: boolean;
  /** The pay-back to the customer is already sent (only when the loan is more than the deal). */
  refundSent: boolean;
};
/**
 * Which money owed to us is covered by the money recorded in the bank for this car.
 * Money saved against the bank loan pays the loan first; money whose amount is
 * exactly what one line still owes pays that line; the rest covers the lines in order.
 * A line is covered only when it is paid in full. What is not used is spare.
 */
export function coverMoneyOwed(
  owed: { id: string; leftCents: number }[],
  entries: { amountCents: number; deductionsCents?: number; loanPaymentId?: string | null; state: string }[],
): { covered: Set<string>; spareCents: number } {
  const need = new Map(owed.map((o) => [o.id, Math.max(0, o.leftCents)]));
  const covered = new Set(owed.filter((o) => o.leftCents <= 0).map((o) => o.id));
  let pool = 0;
  // Pays one line; returns what is left over. Loan money short of the loan stays with the loan.
  const pay = (id: string, cents: number, keepPart: boolean) => {
    if (covered.has(id)) return cents;
    const n = need.get(id) ?? 0;
    if (cents >= n) { covered.add(id); need.set(id, 0); return cents - n; }
    if (keepPart) { need.set(id, n - cents); return 0; }
    return cents;
  };
  const open = entries.filter((e) => e.state === 'to_match').map((e) => ({ ...e, cents: e.amountCents + (e.deductionsCents ?? 0) }));
  const linked = (e: { loanPaymentId?: string | null }) => !!e.loanPaymentId && need.has(e.loanPaymentId);
  for (const e of open.filter(linked)) pool += pay(e.loanPaymentId!, e.cents, true);
  for (const e of open.filter((x) => !linked(x))) {
    const exact = owed.find((o) => !covered.has(o.id) && need.get(o.id) === e.cents);
    pool += exact ? pay(exact.id, e.cents, false) : e.cents;
  }
  for (const o of owed) {
    const n = need.get(o.id) ?? 0;
    if (!covered.has(o.id) && pool >= n) { covered.add(o.id); pool -= n; }
  }
  return { covered, spareCents: pool };
}

export type OwedIn = { id: string; type: string; amountCents: number; leftCents: number };
export type MoneyLine = { amountCents: number; deductionsCents?: number; loanPaymentId?: string | null; state: string };

/** The Money in checklist from what is owed to us and the money recorded for the car. */
export function moneyInCheck(deal: MoneyDeal, owed: OwedIn[], money: MoneyLine[], loanInWithoutLine: boolean): MoneyCheck {
  const cover = coverMoneyOwed(owed.map((o) => ({ id: o.id, leftCents: o.leftCents })), money);
  const loan = owed.find((o) => o.type === 'loan_disbursement');
  return moneyCheck(deal, {
    customerPaidCents: owed.filter((o) => o.type === 'customer_collection').reduce((s, o) => s + (cover.covered.has(o.id) ? o.amountCents : o.amountCents - o.leftCents), 0),
    spareCents: cover.spareCents,
    loanIn: loan ? cover.covered.has(loan.id) : loanInWithoutLine,
  });
}

/** Customer money (deposit, down payment, balance) not yet in. */
export function customerMoneyLeft(check: MoneyCheck): { id: MoneyPieceId; label: string; cents: number }[] {
  return check.pieces.filter((p) => (p.id === 'deposit' || p.id === 'down' || p.id === 'balance') && (p.state === 'waiting' || p.state === 'part'))
    .map((p) => ({ id: p.id, label: p.label, cents: p.cents - p.inCents }));
}

export type MoneyFound = {
  /** Customer money already recorded on this car's customer payment. */
  customerPaidCents: number;
  /** Money recorded for this car in the bank that is not matched to anything yet. */
  spareCents: number;
  loanIn: boolean;
};
export type MoneyCheck = {
  totalCents: number; addOns: { label: string; cents: number }[]; priceCents: number;
  pieces: MoneyPiece[]; expectedCents: number; inCents: number; leftCents: number; allIn: boolean;
};

/**
 * Lays the deal out piece by piece: deposit, down payment, bank loan, trade-in,
 * and the balance paid when the car is collected. Customer money found on the
 * car (recorded payments first, then unmatched bank money) fills the customer's
 * pieces in that order, so nothing is counted twice.
 */
export function moneyCheck(deal: MoneyDeal, found: MoneyFound): MoneyCheck {
  const addOnSum = deal.addOns.reduce((s, a) => s + a.cents, 0);
  const extra = deal.totalCents - deal.priceCents - addOnSum;
  const addOns = extra !== 0 ? [...deal.addOns, { label: 'Other add-ons', cents: extra }] : deal.addOns;
  const loanCents = deal.loan?.cents ?? 0, tradeCents = deal.trade?.cents ?? 0;
  const balance = deal.totalCents - deal.depositCents - deal.downCents - loanCents - tradeCents;
  let pool = Math.max(0, found.customerPaidCents) + Math.max(0, found.spareCents);
  const take = (cents: number) => { const got = Math.min(pool, cents); pool -= got; return got; };
  const customerPiece = (id: MoneyPieceId, label: string, cents: number, proof: string | null): MoneyPiece => {
    const got = take(cents);
    if (got >= cents) return { id, label, cents, inCents: cents, state: 'in', how: 'Received' };
    if (proof) return { id, label, cents, inCents: cents, state: 'in', how: proof };
    return got > 0
      ? { id, label, cents, inCents: got, state: 'part', how: `${fmt(cents - got)} to come` }
      : { id, label, cents, inCents: 0, state: 'waiting', how: 'Waiting' };
  };
  const pieces: MoneyPiece[] = [];
  if (deal.depositCents > 0) pieces.push(customerPiece('deposit', 'Deposit', deal.depositCents, deal.depositProof ? 'Proof uploaded' : null));
  if (deal.downCents > 0) pieces.push(customerPiece('down', 'Down payment', deal.downCents, null));
  if (deal.loan && loanCents > 0) pieces.push({ id: 'loan', label: `Bank loan · ${deal.loan.bank}`, cents: loanCents, inCents: found.loanIn ? loanCents : 0,
    state: found.loanIn ? 'in' : 'waiting', how: found.loanIn ? 'Received' : 'Waiting' });
  if (deal.trade && tradeCents > 0) pieces.push({ id: 'trade', label: `Trade-in · ${deal.trade.label}`, cents: tradeCents, inCents: 0, state: 'not_money', how: 'Not cash' });
  // Loan deal: what the customer pays besides the loan is the down payment.
  if (balance > 0) pieces.push(deal.loan && loanCents > 0 && deal.downCents === 0
    ? customerPiece('down', 'Down payment', balance, deal.receiptUploaded ? 'Receipt uploaded' : null)
    : customerPiece('balance', 'Balance', balance, deal.receiptUploaded ? 'Receipt uploaded' : null));
  if (balance < 0) pieces.push({ id: 'refund', label: 'Refund to customer', cents: -balance, inCents: 0,
    state: deal.refundSent ? 'paid_back' : 'pay_back', how: deal.refundSent ? 'Paid back' : 'To refund · Final deal tab' });
  const money = pieces.filter((p) => p.state === 'in' || p.state === 'part' || p.state === 'waiting');
  const expectedCents = money.reduce((s, p) => s + p.cents, 0);
  const inCents = money.reduce((s, p) => s + p.inCents, 0);
  return { totalCents: deal.totalCents, addOns, priceCents: deal.priceCents, pieces, expectedCents, inCents, leftCents: expectedCents - inCents, allIn: expectedCents === inCents };
}

function fmt(cents: number) {
  return 'RM ' + (cents / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
