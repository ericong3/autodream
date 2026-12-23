// Investor page cards: the numbers on each car card (bought → asking / sold,
// profit, investor share vs company share). Pure, so tests can check them.
import type { CarSummary } from './investorFinance';

export type CardFig = {
  boughtCents: number; costsCents: number; sellCents: number | null; sold: boolean;
  profitCents: number | null; bp: number; investorCents: number | null; companyCents: number | null;
};

/** Investor gets bp of a profit, and the whole of a loss (the agreed rule). */
export const shareOf = (profitCents: number, bp: number) => (profitCents > 0 ? Math.round((profitCents * bp) / 10000) : profitCents);

const split = (profitCents: number | null, bp: number) => {
  if (profitCents === null) return { investorCents: null, companyCents: null };
  const investorCents = shareOf(profitCents, bp);
  return { investorCents, companyCents: profitCents - investorCents };
};

/** A car in the investor's account. Not sold yet: profit is a guess from the asking price. */
export function investorCarFig(c: CarSummary, askingCents: number | null): CardFig {
  const sold = c.state === 'sold' || c.state === 'settled';
  const boughtCents = c.purchaseCents ?? 0, costsCents = c.costCents ?? 0, bp = c.investorBasisPoints ?? 0;
  const sellCents = sold ? (c.saleCents ?? null) : (askingCents && askingCents > 0 ? askingCents : null);
  const profitCents = sold && c.profitCents != null ? c.profitCents : sellCents === null ? null : sellCents - boughtCents - costsCents;
  return { boughtCents, costsCents, sellCents, sold, profitCents, bp, ...split(profitCents, bp) };
}

/** A delivered company car on paper as the investor's car (deal). Confirmed = the confirmed share. */
export function dealFig(r: { purchaseCents: number; carCostsCents: number; otherCents: number; saleCents: number; profitCents: number } | null, bp: number, confirmedShareCents: number | null, confirmedProfitCents: number | null): CardFig {
  const profitCents = confirmedProfitCents ?? r?.profitCents ?? null;
  const base = split(profitCents, bp);
  const investorCents = confirmedShareCents ?? base.investorCents;
  return {
    boughtCents: r?.purchaseCents ?? 0, costsCents: r ? r.carCostsCents + r.otherCents : 0, sellCents: r?.saleCents ?? null, sold: true,
    profitCents, bp, investorCents, companyCents: profitCents === null || investorCents === null ? null : profitCents - investorCents,
  };
}

export type ConsignPayout = { carId: string | null; amountCents: number; paidCents: number; convertedCents: number; replaced: boolean };
export type ConsignFig = { boughtCents: number; sellCents: number | null; sold: boolean; getsCents: number | null; paid: boolean; terms: string };

/** A consigned car: what we bought it for, asking or sold price, and what the dealer gets (payout, or the fixed amount typed in). */
export function consignFig(
  car: { status: string; sellingPriceCents: number; terms: Record<string, unknown> | null },
  purchaseCents: number, dealCents: number | null, payouts: ConsignPayout[],
): ConsignFig {
  const sold = car.status === 'sold' || car.status === 'delivered';
  const live = payouts.filter((p) => !p.replaced);
  const owed = live.reduce((s, p) => s + p.amountCents, 0), paid = live.reduce((s, p) => s + p.paidCents + p.convertedCents, 0);
  const t = car.terms ?? {};
  const fixed = t.terms === 'fixed_amount' && Number(t.fixedAmount) > 0 ? Math.round(Number(t.fixedAmount) * 100) : null;
  const terms = t.terms === 'profit_split' ? `${Number(t.splitPercent ?? 0)}% profit` : t.terms === 'fixed_amount' ? 'Fixed' : '';
  return {
    boughtCents: purchaseCents, sellCents: sold ? (dealCents ?? (car.sellingPriceCents || null)) : (car.sellingPriceCents || null), sold,
    getsCents: live.length ? owed : fixed, paid: live.length > 0 && paid >= owed && owed > 0, terms,
  };
}
