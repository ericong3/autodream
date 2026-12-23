// Investor page cards: bought → asking / sold, profit, investor share vs company share.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/investorCards.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const C = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

test('car for sale: profit is a guess from the asking price, 40 / 60', () => {
  const f = C.investorCarFig({ carId: 'a', state: 'in_stock', purchaseCents: 6491000, costCents: 50000, investorBasisPoints: 4000 }, 7280000);
  assert.equal(f.sold, false);
  assert.equal(f.sellCents, 7280000);
  assert.equal(f.profitCents, 7280000 - 6491000 - 50000);
  assert.equal(f.investorCents, Math.round(f.profitCents * 0.4));
  assert.equal(f.investorCents + f.companyCents, f.profitCents);
});

test('car for sale with no asking price: no profit shown', () => {
  const f = C.investorCarFig({ carId: 'a', state: 'in_stock', purchaseCents: 100, investorBasisPoints: 4000 }, null);
  assert.equal(f.profitCents, null);
  assert.equal(f.investorCents, null);
});

test('loss: investor carries the whole loss', () => {
  const f = C.investorCarFig({ carId: 'a', state: 'sold', purchaseCents: 100000, saleCents: 90000, profitCents: -10000, investorBasisPoints: 4000 }, null);
  assert.equal(f.investorCents, -10000);
  assert.equal(f.companyCents, 0);
});

test('delivered deal: draft uses live profit, confirmed uses the confirmed share', () => {
  const r = { purchaseCents: 6175000, carCostsCents: 646255, otherCents: 100000, saleCents: 7479622, profitCents: 558367 };
  const draft = C.dealFig(r, 4000, null, null);
  assert.equal(draft.investorCents, 223347);
  assert.equal(draft.sellCents, 7479622);
  const done = C.dealFig(r, 4000, 300000, 700000);
  assert.equal(done.investorCents, 300000);
  assert.equal(done.companyCents, 400000);
});

test('consigned car: payout wins, else the fixed amount; paid when fully paid or kept', () => {
  const car = { status: 'delivered', sellingPriceCents: 3300000, terms: { terms: 'fixed_amount', fixedAmount: 29150 } };
  const none = C.consignFig(car, 2650000, 3180000, []);
  assert.equal(none.getsCents, 2915000);
  assert.equal(none.sellCents, 3180000);
  assert.equal(none.paid, false);
  const pays = [{ carId: 'x', amountCents: 2900000, paidCents: 2000000, convertedCents: 900000, replaced: false }, { carId: 'x', amountCents: 1, paidCents: 0, convertedCents: 0, replaced: true }];
  const p = C.consignFig(car, 2650000, 3180000, pays);
  assert.equal(p.getsCents, 2900000);
  assert.equal(p.paid, true);
  const forSale = C.consignFig({ status: 'available', sellingPriceCents: 2850000, terms: { terms: 'profit_split', splitPercent: 50 } }, 2400000, null, []);
  assert.equal(forSale.sold, false);
  assert.equal(forSale.getsCents, null);
  assert.equal(forSale.terms, '50% profit');
});
