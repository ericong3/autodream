// Tally, money out (Director): every payment out of the bank, answered one by one.
// Pure rules, no I/O, so they can be tested alone. Money is in cents, always positive here.
// The answer only says what the payment was; the books are rebuilt from the answers later.

export type OutItem = { id: string; cents: number };          // a bill, or "buy:<car id>" (the car's purchase price)
export type OutAdd = { carId: string; what: string; cents: number; name?: string; shop?: string }; // a cost the app never had (name/shop: only while adding it)
export type OutKind = 'car' | 'general' | 'wait';
export type OutAnswer = { id: string; lineId: string; kind: OutKind; bills: OutItem[]; adds: OutAdd[]; overCents: number; overKind?: 'back' | 'customer' | 'general'; group: string | null; note: string | null; why: string | null; by: string | null; at: string };
/** A money-out bank line. `cents` is positive. */
export type OutLine = { id: string; date: string; cents: number; text: string; who?: string };
/** Something a payment can pay: a bill in the app, or a car's purchase price. `cents` = its full price. */
export type Payable = { id: string; carId?: string; plate: string; car: string; what: string; to: string; cents: number; date: string; buy?: boolean; noBill?: boolean };
/** What the Director is about to save (or what the app suggests). */
export type Proposal = { kind: 'car'; bills: OutItem[]; adds: OutAdd[]; overCents: number; overKind?: 'back' | 'customer' | 'general'; group?: string; note?: string; from: 'draft' | 'match' | 'you' | 'learned'; known?: string[]; shop?: boolean; more?: boolean; times?: number; gap?: number }
  | { kind: 'general'; group: string; note?: string; tieInId?: string; from: 'draft' | 'you' | 'learned'; times?: number };

export const GROUPS = ['Rent', 'Bank charges', 'Utilities', 'Phone & internet', 'Office', 'Accountant & lawyer', 'Advertising', 'Licence & permits', 'Insurance (company)', 'Entertainment', 'Consignment costs', 'Fixed assets', 'Deposit', 'Car deposit', 'Deposit given back', 'Credit card', 'Salary', 'Director', 'Former director', 'Garage', 'Customer refund', 'Loan payoff', 'Investor / dealer', 'Other'];
export const WAIT_WHY = ['Ask salesman', 'Bill not in yet', 'Ask accountant', 'Not sure'];
export const ADD_WHAT = ['Repair', 'Parts', 'Tyres', 'Polish', 'Puspakom', 'Road tax', 'Insurance', 'Transport', 'Petrol', 'Commission', 'Other'];
/** Payment types that are not bills of a car or a supplier (pay, money coming in). */
// Salary and allowance are paid in Tally too (Pay · the payslip); a campaign bonus is paid in Payroll.
export const NOT_BILLS = new Set(['campaign_bonus', 'panel_charge', 'customer_collection', 'loan_disbursement', 'consignment_collection', 'supplier_credit_collection']);

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Cents of each bill (or car price) already used by answers in force. */
export function usedCents(answers: OutAnswer[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of answers) if (a.kind === 'car') for (const b of a.bills) m.set(b.id, (m.get(b.id) ?? 0) + b.cents);
  return m;
}
/** A saved answer that no longer matches the app: the bill or car price went down below what the
 *  bank lines paid on it, or the bill / car is gone. Saved answers never change by themselves. */
export type Stale = { billId: string; why: 'over' | 'gone' | 'dup'; buy: boolean; paid: number; now: number };
export function staleAnswers(answers: OutAnswer[], payById: Map<string, Payable>): Map<string, Stale[]> {
  const used = usedCents(answers), out = new Map<string, Stale[]>();
  const taken = new Set<string>();
  for (const a of answers) {
    if (a.kind !== 'car') continue;
    // An old "to add" when the car already has a cost of that amount still free: it would be counted twice.
    for (const d of a.adds) {
      const p = [...payById.values()].find((x) => !x.buy && x.carId === d.carId && !taken.has(x.id) && x.cents === d.cents && roomOf(x, used) >= d.cents);
      if (p) { taken.add(p.id); out.set(a.id, [...(out.get(a.id) ?? []), { billId: p.id, why: 'dup', buy: false, paid: d.cents, now: p.cents }]); }
    }
    for (const b of a.bills) {
      const p = payById.get(b.id), paid = used.get(b.id) ?? 0;
      const st: Stale | null = !p ? { billId: b.id, why: 'gone', buy: b.id.startsWith('buy:'), paid, now: 0 }
        : paid > p.cents ? { billId: b.id, why: 'over', buy: !!p.buy, paid, now: p.cents } : null;
      if (st) out.set(a.id, [...(out.get(a.id) ?? []), st]);
    }
  }
  return out;
}
export const roomOf = (p: Payable, used: Map<string, number>) => Math.max(p.cents - (used.get(p.id) ?? 0), 0);

/** Ticked bills (with the part of each), bills to add and "to get back" against the bank line. */
export function carFit(lineCents: number, bills: OutItem[], adds: OutAdd[], overCents = 0): { sum: number; gap: number; ok: boolean } {
  const sum = bills.reduce((s, b) => s + b.cents, 0) + adds.reduce((s, a) => s + a.cents, 0);
  const gap = lineCents - sum - overCents;
  return { sum, gap, ok: bills.length + adds.length > 0 && gap === 0 && bills.every((b) => b.cents > 0) && adds.every((a) => a.cents > 0) };
}

/** Ticking a bill takes what is left of it, but never more than the bank line still needs. */
export function tickCents(p: Payable, used: Map<string, number>, lineCents: number, tickedSum: number): number {
  return Math.min(roomOf(p, used), Math.max(lineCents - tickedSum, 0)) || roomOf(p, used);
}

/** Months from Dec 2025 to `today`'s month ("2025-12"). */
export function outMonths(today: string, first = '2025-12'): string[] {
  const out: string[] = [];
  let [y, m] = first.split('-').map(Number);
  const [ty, tm] = today.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1; } }
  return out;
}

/** Lines of this month still to answer, in statement order. */
export function outQueue(lines: OutLine[], answered: Set<string>, month: string): OutLine[] {
  return lines.filter((l) => l.date.startsWith(month) && !answered.has(l.id));
}

// The old Bank check draft of a line ("Before 1 Nov" answers, or the ticks on a later line).
export type OldDraft = { billIds?: string[]; billCents?: Record<string, number>; toAdd?: { plate: string; what: string; cents: number }[]; answer?: { kind: string; type?: string; car?: string; note?: string; month?: string } };
const OFFICE: Record<string, string> = { Rent: 'Rent', 'Electricity and water': 'Utilities', 'Internet and phone': 'Phone & internet', Refreshments: 'Entertainment' };
const KIND_GROUP: Record<string, string> = { salary: 'Salary', customer_refund: 'Customer refund', garage_back: 'Garage', own_transfer: 'Garage', loan_payoff: 'Loan payoff', investor_out: 'Investor / dealer', other: 'Other' };

/**
 * What the Director said about this line in Bank check, as a money-out answer, when it
 * still fits exactly: bills ticked (+ bills to add) adding up to the line, a car bought
 * for its price, or a kind of payment that is not for a car. Otherwise null.
 */
export function fromDraft(line: OutLine, d: OldDraft | undefined, payables: Map<string, Payable>, used: Map<string, number>, carIdOfPlate: (plate: string) => string | undefined): Proposal | null {
  if (!d) return null;
  const ids = d.billIds ?? [], adds0 = d.toAdd ?? [];
  if (ids.length || adds0.length) {
    const bills: OutItem[] = [];
    for (const id of ids) {
      const p = payables.get(id);
      if (!p) return null;
      const want = d.billCents?.[id] ?? p.cents;
      if (want <= 0 || want > roomOf(p, used)) return null;
      bills.push({ id, cents: want });
    }
    const adds: OutAdd[] = [], known: string[] = [];
    for (const a of adds0) {
      const carId = carIdOfPlate(a.plate);
      if (!carId || a.cents <= 0) return null;
      // Already on the car (a bill, or a cost with no bill) with this amount free: link it, never add it twice.
      const have = [...payables.values()].find((p) => !p.buy && p.carId === carId && p.cents === a.cents && roomOf(p, used) >= a.cents && !bills.some((b) => b.id === p.id));
      if (have) { bills.push({ id: have.id, cents: a.cents }); known.push(have.id); continue; }
      adds.push({ carId, what: a.what.slice(0, 60) || 'Other', cents: a.cents });
    }
    return carFit(line.cents, bills, adds).ok ? { kind: 'car', bills, adds, overCents: 0, from: 'draft', ...(known.length ? { known } : {}) } : null;
  }
  const a = d.answer;
  if (!a) return null;
  if (a.kind === 'car_purchase') {
    const carId = a.car ? carIdOfPlate(a.car) : undefined, p = carId ? payables.get('buy:' + carId) : undefined;
    return p && roomOf(p, used) >= line.cents ? { kind: 'car', bills: [{ id: p.id, cents: line.cents }], adds: [], overCents: 0, from: 'draft' } : null;
  }
  if (a.kind === 'office') return { kind: 'general', group: OFFICE[a.type ?? ''] ?? 'Office', note: [a.type && !OFFICE[a.type] ? a.type : '', a.note ?? ''].filter(Boolean).join(' · ') || undefined, from: 'draft' };
  const g = KIND_GROUP[a.kind];
  if (!g) return null;
  const note = [a.car, a.type, a.month, a.note].filter(Boolean).join(' · ');
  // Old answers could only say Other: let the line words (and the old note) point to a newer group.
  const better = g === 'Other' ? guessGroup(`${line.who ?? ''} ${line.text} ${note}`) : null;
  return { kind: 'general', group: better ?? g, note: note || undefined, from: 'draft' };
}

/**
 * The app's own guess when there is no draft: exactly ONE bill or car price with this
 * amount still free, whose car plate is written on the bank line. Otherwise none.
 */
export function matchOne(line: OutLine, payables: Payable[], used: Map<string, number>): Proposal | null {
  const key = norm(`${line.text} ${line.who ?? ''}`);
  const fits = payables.filter((p) => p.plate.length >= 4 && key.includes(norm(p.plate)) && roomOf(p, used) === line.cents);
  return fits.length === 1 ? { kind: 'car', bills: [{ id: fits[0].id, cents: line.cents }], adds: [], overCents: 0, from: 'match' } : null;
}

// Words in a shop name that say nothing about which shop it is.
const SHOP_STOP = new Set(['SDN', 'BHD', 'BERHAD', 'ENTERPRISE', 'ENTERPRISES', 'TRADING', 'SERVICES', 'SERVICE', 'AND', 'THE', 'PLT', 'RESOURCES', 'AUTO', 'AUTOMOBILE', 'MOTOR', 'MOTORS', 'CAR', 'CARS', 'GARAGE', 'WORKSHOP', 'CENTRE', 'CENTER', 'COMPANY', 'GROUP', 'MALAYSIA', 'KEDAI', 'TRANS', 'TRANSPORT', 'GLOBAL', 'INDUSTRIES', 'HOLDINGS', 'MR', 'MS', 'BIN', 'BINTI']);
const words = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
/** The shop name on the bill is on the bank line: its first word that names the shop (e.g. "VENTURA"). */
export function sameShop(to: string, line: OutLine): boolean {
  const key = words(to).find((w) => w.length >= 4 && !SHOP_STOP.has(w) && !/^\d+$/.test(w));
  return !!key && words(`${line.who ?? ''} ${line.text}`).includes(key);
}
/** Shops whose name has the search words, with their bills not yet linked to a bank line. */
export function findShops(payables: Payable[], used: Map<string, number>, q: string): { name: string; open: number; cents: number }[] {
  const k = norm(q);
  if (k.length < 2) return [];
  const by = new Map<string, { name: string; open: number; cents: number }>();
  for (const p of payables) {
    if (p.buy || !p.to.trim() || !norm(p.to).includes(k)) continue;
    const key = norm(p.to), x = by.get(key) ?? { name: p.to.trim(), open: 0, cents: 0 }, r = roomOf(p, used);
    if (r > 0) { x.open += 1; x.cents += r; }
    by.set(key, x);
  }
  return [...by.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name)).slice(0, 8);
}
/** A shop's bills (any car), by its name as findShops gives it. */
export const shopBills = (payables: Payable[], name: string) => payables.filter((p) => !p.buy && norm(p.to) === norm(name));
/**
 * The app's guess when the line has no plate: bills to the shop named on the bank line (one or
 * several cars) that add up to exactly the line. Nearest date first (bills are often keyed in
 * long after the bank date, so a later bill still counts). Only a suggestion: the Director still says yes. `more` = another set fits too.
 */
export function matchShop(line: OutLine, payables: Payable[], used: Map<string, number>): Proposal | null {
  const t = Date.parse(line.date.slice(0, 10)), DAY = 86400000;
  const near = (p: Payable) => { const d = Date.parse(p.date); return Number.isNaN(d) ? 365 : Math.abs(t - d) / DAY; };
  const pool = payables
    .filter((p) => !p.buy && p.to && roomOf(p, used) > 0 && roomOf(p, used) <= line.cents && sameShop(p.to, line))
    .sort((a, b) => near(a) - near(b)).slice(0, 40);
  if (!pool.length) return null;
  // Every set that adds up (stop after 2: one to suggest, and "another fits too"). Few steps at most.
  const found: Payable[][] = [], pick: Payable[] = [];
  const rest: number[] = []; for (let i = pool.length - 1, s = 0; i >= 0; i--) { s += roomOf(pool[i], used); rest[i] = s; }
  let steps = 0;
  const go = (i: number, left: number): void => {
    if (found.length >= 2 || ++steps > 200000) return;
    if (left === 0) { found.push([...pick]); return; }
    if (i >= pool.length || rest[i] < left) return;
    const c = roomOf(pool[i], used);
    if (c <= left) { pick.push(pool[i]); go(i + 1, left - c); pick.pop(); }
    go(i + 1, left);
  };
  go(0, line.cents);
  if (!found.length) return null;
  return { kind: 'car', bills: found[0].map((p) => ({ id: p.id, cents: roomOf(p, used) })), adds: [], overCents: 0, from: 'match', shop: true, more: found.length > 1 };
}

/** Costs on cars that have no bill ("No one to pay", old repairs): a bank line can be linked to them.
 *  "cost:<id>" = a car cost, "rep:<id>" = a finished repair. Costs paid from the loan are left out. */
export function noBillCosts(cars: { id: string; miscCosts?: { id: string; description: string; amount: number; merchant?: string; createdAt: string; loanDeduction?: boolean; paidOn?: string }[] }[],
  repairs: { id: string; carId: string; status: string; typeOfRepair: string; location?: string; actualCost?: number; totalCost: number; completedAt?: string; createdAt: string }[],
  billed: { miscCostId?: string; repairJobId?: string; obligationReplaced?: boolean }[]): { id: string; carId: string; what: string; to: string; cents: number; date: string }[] {
  const miscB = new Set(billed.filter((p) => p.miscCostId).map((p) => p.miscCostId)), repB = new Set(billed.filter((p) => p.repairJobId).map((p) => p.repairJobId));
  const out: { id: string; carId: string; what: string; to: string; cents: number; date: string }[] = [];
  for (const c of cars) for (const m of c.miscCosts ?? []) {
    const cents = Math.round(Math.abs(m.amount) * 100);
    if (cents > 0 && !m.loanDeduction && !miscB.has(m.id)) out.push({ id: 'cost:' + m.id, carId: c.id, what: m.description || 'Cost', to: m.merchant ?? '', cents, date: (m.paidOn ?? m.createdAt ?? '').slice(0, 10) });
  }
  for (const r of repairs) {
    const cents = Math.round(Math.abs(r.actualCost ?? r.totalCost ?? 0) * 100);
    if (r.status === 'done' && cents > 0 && !repB.has(r.id)) out.push({ id: 'rep:' + r.id, carId: r.carId, what: r.typeOfRepair || 'Repair', to: r.location ?? '', cents, date: (r.completedAt ?? r.createdAt ?? '').slice(0, 10) });
  }
  return out;
}

/** Cars for the search: plate or name has the words typed. */
export function findCars<C extends { id: string; plate: string; name: string }>(cars: C[], q: string): C[] {
  const k = norm(q);
  return (k ? cars.filter((c) => norm(c.plate + c.name).includes(k)) : cars).slice(0, 40);
}

/** General expenses per month and group, from the answers in force. */
export function generalByMonth(answers: OutAnswer[], lines: Map<string, OutLine>): Map<string, Map<string, { line: OutLine; note: string | null; cents: number }[]>> {
  const out = new Map<string, Map<string, { line: OutLine; note: string | null; cents: number }[]>>();
  for (const a of answers) {
    // A General answer (the whole line), or the General part of a car answer (only that part).
    const part = a.kind === 'car' && a.overKind === 'general';
    if ((a.kind !== 'general' && !part) || !a.group) continue;
    const l = lines.get(a.lineId);
    if (!l) continue;
    const m = l.date.slice(0, 7);
    const g = out.get(m) ?? new Map();
    g.set(a.group, [...(g.get(a.group) ?? []), { line: l, note: a.note, cents: part ? a.overCents : l.cents }]);
    out.set(m, g);
  }
  return out;
}

/** The General groups in short sections, with a hint for the unclear ones. */
export const GROUP_SECTIONS: [string, [string, string?][]][] = [
  ['Shop running costs', [['Rent'], ['Utilities', 'water, electric'], ['Phone & internet'], ['Office', 'supplies, small items'], ['Entertainment', 'meals, refreshments'], ['Consignment costs', 'petrol etc · car not in the app']]],
  ['Fees', [['Bank charges'], ['Accountant & lawyer'], ['Licence & permits'], ['Insurance (company)'], ['Advertising']]],
  ['People', [['Salary'], ['Director'], ['Former director', 'no longer with us']]],
  ['Money moved', [['Garage', 'to the garage account'], ['Customer refund'], ['Loan payoff', 'a car’s old loan'], ['Investor / dealer'], ['Deposit', 'money we get back later'], ['Car deposit', 'to a seller, for a car we’re buying'], ['Deposit given back', 'money we held, paid back'], ['Credit card', 'paid to the company card · its spending later'], ['Fixed assets', 'cabin, aircon, equipment']]],
  ['', [['Other', 'say what it was']]],
];

// Words on a bank line that point to one group. First match wins (Advertising before "ADV" = lawyer).
const GUESS: [RegExp, string][] = [
  [/\b(CR CARD|CREDIT CARD|CC PYMT|CARD PYMT)\b/, 'Credit card'],
  [/\b(ADS|ADVERT\w*|MUDAH|CARLIST|FACEBOOK|BANNER|PRINTING)\b/, 'Advertising'],
  [/\b(SEWA|RENT|RENTAL)\b/, 'Rent'],
  [/\b(SESCO|SEB|KWB|SYABAS|WATER|ELECTRIC\w*)\b/, 'Utilities'],
  [/\b(UNIFI|MAXIS|CELCOM|DIGI|INTERNET|TELEKOM)\b/, 'Phone & internet'],
  [/\b(ADV|ADVS|ADVOCATES?|LAWYERS?|LEGAL|ACCOUNT(ING|ANTS?)|AUDIT\w*|SECRETAR\w*|TAX AGENT)\b/, 'Accountant & lawyer'],
  [/\b(MBKS|DBKU|MPP|LICEN[CS]E\w*|PERMIT|SSM)\b/, 'Licence & permits'],
  [/\b(SALARY|GAJI|WAGES?)\b/, 'Salary'],
  [/\b(CHARGES?|CHRG|STAMP FEE|SERVICE FEE|HANDLING)\b/, 'Bank charges'],
  [/\b(MAKAN|LUNCH|DINNER|REFRESH\w*|FOOD|DRINKS?)\b/, 'Entertainment'],
];
/** The group the words on the bank line point to, if any. */
export function guessGroup(text: string): string | null {
  const t = ` ${text.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ')} `;
  // Money held for a purchase (land deposit paid to a lawyer, etc.) is not a fee: never guess it.
  if (/\b(DEPOSIT|DEPO|LAND|PROPERTY|SPA|STAKEHOLDER)\b/.test(t)) return null;
  for (const [re, g] of GUESS) if (re.test(t)) return g;
  return null;
}

/** The customer's money in that a "passed on" extra most likely came from: same amount, within
 *  30 days before (or 7 after) the payment out; one with the car plate on it wins. Only a hint. */
/** The money in lines that make up a top up, one by one (e.g. 1,500 + 2,229.95 = 3,729.95).
 *  Near the date (30 days before to 7 after); lines naming the car's plate win; a guess is only
 *  made when exactly one set fits. `left` = what is still not found. */
export function topUpSources<L extends OutLine>(ins: L[], out: OutLine, cents: number, plates: string[]): { lines: L[]; left: number } {
  const one = customerMoneyIn(ins, out, cents, plates);
  if (one) return { lines: [one], left: 0 };
  const t = Date.parse(out.date.slice(0, 10)), keys = plates.map(norm).filter(Boolean);
  const near = ins.filter((x) => x.cents > 0 && x.cents < cents && Date.parse(x.date.slice(0, 10)) - t <= 7 * 864e5 && t - Date.parse(x.date.slice(0, 10)) <= 30 * 864e5);
  const hasPlate = (x: L) => keys.some((k) => norm(`${x.who ?? ''} ${x.text}`).includes(k));
  const plated = near.filter(hasPlate).slice(0, 8);
  // Sets of the plate lines that add up exactly.
  const sets: L[][] = [];
  for (let m = 1; m < 1 << plated.length; m++) {
    const set = plated.filter((_, i) => m & (1 << i));
    if (set.length > 1 && set.reduce((a, x) => a + x.cents, 0) === cents) sets.push(set);
  }
  if (sets.length === 1) return { lines: sets[0], left: 0 };
  if (!sets.length) {
    // Two lines that add up; a pair with the plate wins.
    const pairs: [L, L][] = [];
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) if (near[i].cents + near[j].cents === cents) pairs.push([near[i], near[j]]);
    const withPlate = pairs.filter(([a, b]) => hasPlate(a) || hasPlate(b));
    const pool = withPlate.length ? withPlate : pairs;
    if (pool.length === 1) return { lines: pool[0].slice().sort((a, b) => a.date.localeCompare(b.date)), left: 0 };
  }
  // Only part is clear: the plate lines that fit inside the top up.
  const part = plated.reduce((a, x) => a + x.cents, 0) <= cents ? plated : [];
  return { lines: part, left: cents - part.reduce((a, x) => a + x.cents, 0) };
}
export function customerMoneyIn<L extends OutLine>(ins: L[], out: OutLine, cents: number, plates: string[]): L | null {
  const t = Date.parse(out.date.slice(0, 10));
  const near = ins.filter((x) => x.cents === cents && Date.parse(x.date.slice(0, 10)) - t <= 7 * 864e5 && t - Date.parse(x.date.slice(0, 10)) <= 30 * 864e5);
  const keys = plates.map(norm).filter(Boolean);
  const withPlate = near.filter((x) => keys.some((k) => norm(`${x.who ?? ''} ${x.text}`).includes(k)));
  const pool = withPlate.length ? withPlate : near;
  return pool.length === 1 ? pool[0] : null;
}

/** A person's payslip for one month, as Tally pays it: the pay lines still to pay. */
export type Slip = { key: string; userId: string; name: string; month: string; items: { id: string; cents: number }[]; leftCents: number; bonusCents: number };
type SlipPay = { id: string; type: string; amount: number; status: string };
/** Payslips with something still to pay. People = each month's payslip (Payroll, Director card). */
export function slipsToPay(people: { month: string; userId: string; name: string; paymentIds: string[] }[], payById: Map<string, SlipPay>, used: Map<string, number>): Slip[] {
  const out: Slip[] = [];
  const seen = new Set<string>();
  for (const p of people) {
    const key = p.userId + ':' + p.month;
    if (seen.has(key)) continue;
    seen.add(key);
    const items: { id: string; cents: number }[] = [];
    let bonusCents = 0;
    for (const id of p.paymentIds) {
      const b = payById.get(id);
      if (!b || b.status === 'transferred') continue;
      const room = Math.max(Math.round(Math.abs(b.amount) * 100) - (used.get(id) ?? 0), 0);
      if (!room) continue;
      if (b.type === 'campaign_bonus') { bonusCents += room; continue; }
      items.push({ id, cents: room });
    }
    const leftCents = items.reduce((s, i) => s + i.cents, 0);
    if (leftCents > 0) out.push({ key, userId: p.userId, name: p.name, month: p.month, items, leftCents, bonusCents });
  }
  return out.sort((a, b) => b.month.localeCompare(a.month) || a.name.localeCompare(b.name));
}
/** Which pay lines of a payslip a bank line most likely pays: the lines that make exactly its amount
 * (one line first, e.g. 1,500 = the commission), else all of them. */
export function slipGuess(s: Slip, lineCents: number): string[] {
  if (lineCents >= s.leftCents) return s.items.map((i) => i.id);
  const one = s.items.find((i) => i.cents === lineCents);
  if (one) return [one.id];
  const n = Math.min(s.items.length, 12);
  for (let mask = 1; mask < 1 << n; mask++) {
    let sum = 0; const ids: string[] = [];
    for (let k = 0; k < n; k++) if (mask & (1 << k)) { sum += s.items[k].cents; ids.push(s.items[k].id); }
    if (sum === lineCents) return ids;
  }
  return s.items.map((i) => i.id);
}
/** What one bank line pays: the ticked pay lines in order up to its amount (rest on another transfer);
 * more than the ticked lines = to get back. */
export function slipTicks(s: Slip, lineCents: number, ticked: string[] = slipGuess(s, lineCents)): { bills: { id: string; cents: number }[]; overCents: number } {
  const items = s.items.filter((i) => ticked.includes(i.id));
  const total = items.reduce((x, i) => x + i.cents, 0);
  if (lineCents >= total) return { bills: items.map((i) => ({ ...i })), overCents: lineCents - total };
  const bills: { id: string; cents: number }[] = [];
  let left = lineCents;
  for (const i of items) { if (left <= 0) break; const c = Math.min(i.cents, left); bills.push({ id: i.id, cents: c }); left -= c; }
  return { bills, overCents: 0 };
}

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const prevMonth = (m: string) => { const [y, n] = m.split('-').map(Number); return n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`; };
/**
 * Payslips for one bank line, best first: the name on the line, the month on the line
 * ("DIRECTOR FEE - JAN"), else the bank month or the month before, and the same amount.
 * best = the one to suggest (only when it clearly wins: name and amount match, nothing ties).
 */
export function rankSlips(slips: Slip[], line: { text: string; who?: string; date: string; cents: number }): { ranked: Slip[]; best: Slip | null; topScore: number } {
  const words = (line.text + ' ' + (line.who ?? '')).toUpperCase().replace(/[^A-Z0-9]+/g, ' ');
  const has = (w: string) => (' ' + words + ' ').includes(' ' + w + ' ');
  const bankMonth = line.date.slice(0, 7);
  const said = MON.map((m, i) => (has(m) || (m === 'SEP' && has('SEPT')) ? i + 1 : 0)).filter(Boolean);
  const score = (s: Slip) => {
    const parts = s.name.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter((w) => w.length >= 3);
    const hit = parts.filter(has).length;
    const name = parts.length && hit === parts.length ? 4 : hit ? 2 : 0;
    const n = Number(s.month.slice(5));
    // The last 12 months up to the bank month (pay is never for a later month).
    const within = s.month <= bankMonth && s.month > `${Number(bankMonth.slice(0, 4)) - 1}-${bankMonth.slice(5)}`;
    const month = said.length ? (said.includes(n) && within ? 3 : 0) : s.month === bankMonth || s.month === prevMonth(bankMonth) ? 2 : 0;
    const amount = s.leftCents === line.cents ? 3 : 0;
    return { name, month, amount, all: name + month + amount };
  };
  const scored = slips.map((s) => ({ s, k: score(s) })).sort((a, b) => b.k.all - a.k.all || b.s.month.localeCompare(a.s.month));
  const top = scored[0];
  const best = top && top.k.name > 0 && top.k.amount > 0 && top.k.month > 0 && (scored.length < 2 || scored[1].k.all < top.k.all) ? top.s : null;
  return { ranked: scored.map((x) => x.s), best, topScore: top?.k.all ?? 0 };
}
