// Tally money out: a cost the car never had, added right on the Tally card.
// It goes on the car as a cost already paid from the bank on the line's date (never a bill,
// so it can't be paid twice). The server then pays it with the Tally answer: books entry
// (car cost / bank) on that date, in the same save. Undo in Tally takes it all back.
import type { Car, MiscCost } from '../types';

export type TallyCostDeps = {
  addMiscCost: (carId: string, misc: MiscCost) => Promise<boolean>;
  deleteMiscCost: (carId: string, miscId: string) => Promise<boolean>;
};
export type NewCost = { car: Car; cents: number; name: string; type: string; shop?: string; date: string; lineId: string; actorId: string; id: string };

/** The cost as it goes on the car (pure, so it can be tested). */
export function tallyCostMisc(o: NewCost): MiscCost {
  return {
    id: o.id, description: o.name.trim().slice(0, 200) || o.type, amount: o.cents / 100, category: o.type,
    ...(o.shop?.trim() ? { merchant: o.shop.trim().slice(0, 200) } : {}),
    createdAt: new Date().toISOString(), createdBy: o.actorId, paidOn: o.date.slice(0, 10), tallyLineId: o.lineId,
  };
}

/** Puts the cost on the car. */
export async function addTallyCost(o: NewCost, deps: TallyCostDeps): Promise<MiscCost> {
  if (o.car.investorFunded || o.car.investorId) throw new Error(`${o.car.carPlate} has investor money. Add this cost on the car's page.`);
  if (!(o.cents > 0)) throw new Error('Enter the amount.');
  const misc = tallyCostMisc(o);
  if (!(await deps.addMiscCost(o.car.id, misc))) throw new Error(`Could not add the cost to ${o.car.carPlate}. Try again.`);
  return misc;
}

/** Takes a Tally cost back off the car. Returns how to put it back. */
export async function removeTallyCost(car: Car, misc: MiscCost, deps: TallyCostDeps): Promise<() => Promise<void>> {
  if (!(await deps.deleteMiscCost(car.id, misc.id))) throw new Error(`Could not take the cost off ${car.carPlate}, so nothing was undone. Try again.`);
  return async () => { await deps.addMiscCost(car.id, misc); };
}
