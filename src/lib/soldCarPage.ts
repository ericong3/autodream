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
