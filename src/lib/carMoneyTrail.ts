// Car page › Money tab (Director): every money in and out of one car, each with the bank lines
// Tally tied to it. "Left on this car" counts only money that really went through the bank.
// Pure rules, no I/O. Money in cents.
import { NOT_BILLS, noBillCosts, type OutAnswer } from './tallyOut';
import type { InAnswer } from './tallyIn';

export type Bank = { on: string; cents: number };
export type TrailGroup = 'Money in' | 'Buy car' | 'Repairs' | 'Costs' | 'Commission' | 'Refund' | 'Other';
export type TrailRow = { id: string; group: TrailGroup; title: string; to: string; cents: number; banks: Bank[]; state: 'bank' | 'part' | 'no_line' | 'to_pay' };
const GROUP: Record<string, TrailGroup> = { repair: 'Repairs', misc_cost: 'Costs', salesman_commission: 'Commission', source_commission: 'Commission', intake_bonus: 'Commission', customer_refund: 'Refund' };
/** Money out groups, in the order they show. */
export const OUT_GROUPS: TrailGroup[] = ['Buy car', 'Repairs', 'Costs', 'Commission', 'Refund', 'Other'];
export type CarTrail = { ins: TrailRow[]; outs: TrailRow[]; inCents: number; outCents: number; left: number; inBank: number; outBank: number; withLine: number; noLine: number };

type Entry = { id: string; amountCents: number; receivedOn: string; note: string; state: string; matchedAt?: string | null; bankName: string | null };
type Pay = { id: string; type: string; carId?: string; amount: number; status: string; description?: string; recipientName?: string; obligationReplaced?: boolean; miscCostId?: string; repairJobId?: string };
type Misc = { id: string; description: string; amount: number; merchant?: string; createdAt: string; loanDeduction?: boolean; paidOn?: string; tallyLineId?: string };

const WORD: Record<string, string> = { repair: 'Repair', misc_cost: 'Cost', salesman_commission: 'Commission', source_commission: 'Source commission', intake_bonus: 'Intake bonus', customer_refund: 'Refund to customer', expense_claim: 'Staff claim' };
const sum = (b: Bank[]) => b.reduce((s, x) => s + x.cents, 0);
const stateOf = (cents: number, banks: Bank[], paid: boolean): TrailRow['state'] => sum(banks) >= cents && banks.length ? 'bank' : banks.length ? 'part' : paid ? 'no_line' : 'to_pay';

export function carTrail(o: {
  car: { id: string; purchasePrice?: number; miscCosts?: Misc[] };
  payments: Pay[]; repairs: Parameters<typeof noBillCosts>[1];
  entries: Entry[]; inAnswers: InAnswer[]; outAnswers: OutAnswer[]; lineDate: (lineId: string) => string | undefined; depositCents?: number;
}): CarTrail {
  const id = o.car.id;
  const date = (lineId: string) => o.lineDate(lineId) ?? '';
  // Money in: each money record on the car, plus Tally answers on the car with no money record (e.g. a ticked loan).
  const ins: TrailRow[] = [];
  const mine = o.inAnswers.filter((a) => a.carId === id);
  for (const m of o.entries) {
    let banks = mine.filter((a) => a.moneyId === m.id).map((a) => ({ on: date(a.lineId), cents: a.cents }));
    if (!banks.length && m.state === 'matched') banks = [{ on: (m.matchedAt ?? m.receivedOn ?? '').slice(0, 10), cents: m.amountCents }];
    // Money Tally added has a robot note ("Tally · bank line …"): give it a plain name.
    const tallyNote = /^tally\b/i.test(m.note?.trim() ?? '');
    const via = mine.find((a) => a.moneyId === m.id);
    const title = !tallyNote && m.note?.trim() ? m.note.trim()
      : o.depositCents && m.amountCents === o.depositCents ? 'Deposit'
      : via && (via.kind === 'loan_payout' || via.kind === 'dealer_paid') ? 'Bank loan' : 'Customer payment';
    ins.push({ id: m.id, group: 'Money in', title, to: tallyNote ? '' : m.bankName ?? '', cents: m.amountCents, banks, state: stateOf(m.amountCents, banks, true) });
  }
  const loose = mine.filter((a) => !a.moneyId);
  const loans = loose.filter((a) => a.kind === 'loan_payout' || a.kind === 'dealer_paid');
  if (loans.length) { const banks = loans.map((a) => ({ on: date(a.lineId), cents: a.cents })); ins.push({ id: 'loan', group: 'Money in', title: 'Bank loan', to: '', cents: sum(banks), banks, state: 'bank' }); }
  for (const a of loose.filter((x) => !loans.includes(x))) ins.push({ id: a.id, group: 'Money in', title: a.note?.trim() || 'Money in', to: '', cents: a.cents, banks: [{ on: date(a.lineId), cents: a.cents }], state: 'bank' });

  // Money out: buy car, the car's bills, costs with no bill.
  const paidBy = new Map<string, Bank[]>();
  for (const a of o.outAnswers) for (const b of a.bills) { const l = paidBy.get(b.id) ?? []; l.push({ on: date(a.lineId), cents: b.cents }); paidBy.set(b.id, l); }
  const outs: TrailRow[] = [];
  const price = Math.round((o.car.purchasePrice || 0) * 100);
  if (price > 0) { const banks = paidBy.get('buy:' + id) ?? []; outs.push({ id: 'buy:' + id, group: 'Buy car', title: 'Buy car', to: '', cents: price, banks, state: stateOf(price, banks, true) }); }
  const pays = o.payments.filter((p) => p.carId === id && !p.obligationReplaced);
  for (const p of pays) {
    if (NOT_BILLS.has(p.type)) continue;
    const cents = Math.round(Math.abs(p.amount) * 100); if (!cents) continue;
    const banks = paidBy.get(p.id) ?? [];
    outs.push({ id: p.id, group: GROUP[p.type] ?? 'Other', title: p.description || WORD[p.type] || p.type, to: p.recipientName ?? '', cents, banks, state: stateOf(cents, banks, p.status === 'transferred') });
  }
  const misc = new Map((o.car.miscCosts ?? []).map((m) => [m.id, m]));
  for (const x of noBillCosts([{ id, miscCosts: o.car.miscCosts }], o.repairs.filter((r) => r.carId === id), pays)) {
    let banks = paidBy.get(x.id) ?? [];
    const m = x.id.startsWith('cost:') ? misc.get(x.id.slice(5)) : undefined;
    if (!banks.length && m?.tallyLineId) banks = [{ on: date(m.tallyLineId) || (m.paidOn ?? ''), cents: x.cents }];
    outs.push({ id: x.id, group: x.id.startsWith('rep:') ? 'Repairs' : 'Costs', title: x.what, to: x.to, cents: x.cents, banks, state: stateOf(x.cents, banks, true) });
  }
  const inBank = ins.reduce((s, r) => s + sum(r.banks), 0), outBank = outs.reduce((s, r) => s + sum(r.banks), 0);
  const all = [...ins, ...outs];
  const inCents = ins.reduce((s, r) => s + r.cents, 0), outCents = outs.reduce((s, r) => s + r.cents, 0);
  return { ins, outs, inCents, outCents, left: inCents - outCents, inBank, outBank, withLine: all.filter((r) => r.state === 'bank').length, noLine: all.filter((r) => r.state !== 'bank').length };
}

/** Every bank line id the trail needs a date for. */
export function trailLineIds(carId: string, car: { miscCosts?: Misc[] }, inAnswers: InAnswer[], outAnswers: OutAnswer[], billIds: Set<string>): string[] {
  const ids = new Set<string>();
  for (const a of inAnswers) if (a.carId === carId) ids.add(a.lineId);
  for (const a of outAnswers) if (a.bills.some((b) => billIds.has(b.id))) ids.add(a.lineId);
  for (const m of car.miscCosts ?? []) if (m.tallyLineId) ids.add(m.tallyLineId);
  return [...ids].sort();
}
