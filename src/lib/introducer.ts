// Introducer: the person who brought the buyer (our salesperson or a registered outside agent).
// Paid and booked exactly like the spotter: a 'source_commission' bill on the car and the same
// books account. The introducer's bill always has the id `intro-<carId>`, so it is never taken
// for the spotter's bill, and its books entry is keyed to that bill id (the spotter's is keyed to the car).
import type { Car, ExternalSalesman, Payment, User } from '../types';

export const INTRO_PREFIX = 'intro-';
export const introBillId = (carId: string) => INTRO_PREFIX + carId;
export const isIntroBill = (p: Pick<Payment, 'id'>) => p.id.startsWith(INTRO_PREFIX);
/** A spotter bill: source commission that is not an introducer's. */
export const isSpotterBill = (p: Pick<Payment, 'id' | 'type'>) => p.type === 'source_commission' && !isIntroBill(p);

const cents = (v: number | undefined) => Math.round((Number(v) || 0) * 100);
export const introAmount = (car: Car) => (cents(car.introducerCommission) > 0 ? Number(car.introducerCommission) : 0);

/** Who the car says gets the introducer's commission, or null. */
export function introducerOf(car: Car, users: User[], agents: ExternalSalesman[]): Pick<Payment, 'recipientType' | 'recipientId' | 'recipientName' | 'bankName' | 'accountNumber' | 'accountHolder'> | null {
  if (!introAmount(car)) return null;
  if (car.introducerType === 'external' && car.introducerAgentId) {
    const a = agents.find((x) => x.id === car.introducerAgentId);
    return a ? { recipientType: 'external_salesman', recipientId: a.id, recipientName: a.name, bankName: a.bank, accountNumber: a.bankAccount, accountHolder: undefined } : null;
  }
  if (car.introducerType === 'internal' && car.introducerUserId) {
    const u = users.find((x) => x.id === car.introducerUserId);
    return u ? { recipientType: 'user', recipientId: u.id, recipientName: u.name, bankName: u.bankName, accountNumber: u.bankAccountNumber, accountHolder: u.bankAccountHolder } : null;
  }
  return null;
}

/** The one value for the Introducer picker: '' (none), 'u:<userId>' or 'a:<agentId>'. */
export const introPick = (car: Pick<Car, 'introducerType' | 'introducerUserId' | 'introducerAgentId'>) =>
  car.introducerType === 'internal' && car.introducerUserId ? 'u:' + car.introducerUserId
  : car.introducerType === 'external' && car.introducerAgentId ? 'a:' + car.introducerAgentId : '';

export type IntroFields = Pick<Car, 'introducerType' | 'introducerUserId' | 'introducerAgentId' | 'introducerCommission'>;
export function introFields(pick: string, amount: number | undefined): IntroFields {
  if (pick.startsWith('u:')) return { introducerType: 'internal', introducerUserId: pick.slice(2), introducerAgentId: undefined, introducerCommission: amount && amount > 0 ? amount : undefined };
  if (pick.startsWith('a:')) return { introducerType: 'external', introducerAgentId: pick.slice(2), introducerUserId: undefined, introducerCommission: amount && amount > 0 ? amount : undefined };
  return { introducerType: undefined, introducerUserId: undefined, introducerAgentId: undefined, introducerCommission: undefined };
}
