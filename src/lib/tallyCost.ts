// Tally money out: a cost the car never had, added right on the Tally card.
// It goes on the car as a cost already paid from the bank on the line's date (never a bill,
// so it can't be paid twice), with its books entry (cost / bank) on that date.
// Undo in Tally takes all of it back: the cost off the car and the books entry cancelled.
import type { Car, JournalEntry, MiscCost } from '../types';
import { LEDGER_ACCOUNTS } from '../utils/generateJournalEntries';

export type TallyCostDeps = {
  addMiscCost: (carId: string, misc: MiscCost) => Promise<boolean>;
  deleteMiscCost: (carId: string, miscId: string) => Promise<boolean>;
  addJournalEntry: (e: JournalEntry) => Promise<void>;
  voidJournalEntry: (id: string, by: string, reason: string) => Promise<void>;
  restoreJournalEntry: (id: string) => Promise<void>;
};
export type NewCost = { car: Car; cents: number; name: string; type: string; shop?: string; date: string; lineId: string; actorId: string; id: string; entryId: string };

export const TALLY_COST = 'tally_cost';

/** The cost and its books entry (pure, so it can be tested). Sold cars: the cost goes to cost of sales. */
export function tallyCostRecords(o: NewCost): { misc: MiscCost; entry: JournalEntry } {
  const amount = o.cents / 100, now = new Date().toISOString();
  const misc: MiscCost = {
    id: o.id, description: o.name.trim().slice(0, 200) || o.type, amount, category: o.type,
    ...(o.shop?.trim() ? { merchant: o.shop.trim().slice(0, 200) } : {}),
    createdAt: now, createdBy: o.actorId, paidOn: o.date.slice(0, 10), tallyLineId: o.lineId,
  };
  const sold = o.car.status === 'delivered' || o.car.status === 'sold';
  const entry: JournalEntry = {
    id: o.entryId, date: o.date.slice(0, 10), description: `Car cost paid — ${misc.description}`,
    lines: [
      { accountId: sold ? LEDGER_ACCOUNTS.cogsOwn : LEDGER_ACCOUNTS.inventoryOwn, debit: amount, credit: 0 },
      { accountId: LEDGER_ACCOUNTS.bankOperating, debit: 0, credit: amount },
    ],
    sourceType: TALLY_COST, sourceId: misc.id, carId: o.car.id, createdBy: o.actorId, createdAt: now,
  };
  return { misc, entry };
}

/** Puts the cost on the car and makes its books entry. If either step fails, nothing is left. */
export async function addTallyCost(o: NewCost, deps: TallyCostDeps): Promise<MiscCost> {
  if (o.car.investorFunded || o.car.investorId) throw new Error(`${o.car.carPlate} has investor money. Add this cost on the car's page.`);
  if (!(o.cents > 0)) throw new Error('Enter the amount.');
  const { misc, entry } = tallyCostRecords(o);
  if (!(await deps.addMiscCost(o.car.id, misc))) throw new Error(`Could not add the cost to ${o.car.carPlate}. Try again.`);
  try { await deps.addJournalEntry(entry); }
  catch (e) { await deps.deleteMiscCost(o.car.id, misc.id); throw new Error(`Could not make the books entry, so the cost was taken off ${o.car.carPlate}. Try again.`); }
  return misc;
}

/** Takes a Tally cost back off: books entry cancelled, cost removed. Returns how to put it back. */
export async function removeTallyCost(car: Car, misc: MiscCost, entries: JournalEntry[], actorId: string, deps: TallyCostDeps): Promise<() => Promise<void>> {
  const entry = entries.find((e) => e.sourceType === TALLY_COST && e.sourceId === misc.id && !e.voided);
  if (entry) await deps.voidJournalEntry(entry.id, actorId, 'Tally answer undone');
  if (!(await deps.deleteMiscCost(car.id, misc.id))) {
    if (entry) await deps.restoreJournalEntry(entry.id);
    throw new Error(`Could not take the cost off ${car.carPlate}, so nothing was undone. Try again.`);
  }
  return async () => {
    await deps.addMiscCost(car.id, misc);
    if (entry) await deps.restoreJournalEntry(entry.id);
  };
}
