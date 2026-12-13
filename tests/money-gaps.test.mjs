import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/moneyGaps.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const { moneyGaps, SHORT_KINDS, OVER_KINDS } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

// Short and over: customer pays − money in − slips waiting, for every delivered car.
const car = (id, extra = {}) => ({ id, carPlate: 'P' + id, make: 'Sample', model: 'Car', status: 'delivered', sellingPrice: 20000, purchasePrice: 15000, photos: [], assignedSalesperson: 's1', createdAt: '2026-11-01T00:00:00Z', ...extra });
const cash = (carId) => ({ id: 'u' + carId, name: 'Buyer ' + carId, phone: '', interestedCarId: carId, cashWorkOrder: { sellingPrice: 20000, discount: 0, bookingFee: 0, insurance: 0, bankProduct: 0, additionalItems: [], hasTradeIn: false, tradeInPrice: 0 } });
const users = [{ id: 's1', name: 'Voon', role: 'salesperson' }];
const owedPaid = (leftCents) => [{ id: 'p1', type: 'customer_collection', amountCents: 2000000, leftCents }];
const row = (carId, o) => ({ carId, owed: owedPaid(2000000), money: [], waitingCents: 0, answer: null, ...o });

test('short: the customer still owes; waiting slips count towards it', () => {
  const [g] = moneyGaps([row('a', { owed: owedPaid(86000) })], [car('a')], [cash('a')], users);
  assert.equal(g.leftCents, 86000);
  assert.equal(g.inCents, 1914000);
  assert.equal(g.who, 'Voon');
  assert.equal(g.buyer, 'Buyer a');
  const [w] = moneyGaps([row('a', { owed: owedPaid(86000), waitingCents: 40000 })], [car('a')], [cash('a')], users);
  assert.equal(w.leftCents, 46000);
});

test('exact (money in + waiting slips = deal): not on the list', () => {
  assert.equal(moneyGaps([row('a', { waitingCents: 2000000 })], [car('a')], [cash('a')], users).length, 0);
  assert.equal(moneyGaps([row('a', { owed: owedPaid(0) })], [car('a')], [cash('a')], users).length, 0);
});

test('over: money beyond the deal shows, however small', () => {
  const money = [{ amountCents: 92200, state: 'to_match' }];
  const [g] = moneyGaps([row('a', { owed: owedPaid(0), money })], [car('a')], [cash('a')], users);
  assert.equal(g.leftCents, -92200);
  const [s] = moneyGaps([row('a', { owed: owedPaid(0), money: [{ amountCents: 59, state: 'to_match' }] })], [car('a')], [cash('a')], users);
  assert.equal(s.leftCents, -59, 'sen count too: no "small" group');
  const [w] = moneyGaps([row('a', { owed: owedPaid(0), waitingCents: 1300 })], [car('a')], [cash('a')], users);
  assert.equal(w.leftCents, -1300, 'a waiting slip on a paid car is over');
});

test('loan money recorded without a loan line is not counted as customer money', () => {
  const loanCar = car('l', { sellingPrice: 50000, moneyReceived: true });
  const buyer = { id: 'ul', name: 'Loan Buyer', phone: '', interestedCarId: 'l', loanWorkOrder: { sellingPrice: 50000, discount: 0, bookingFee: 0, downpayment: 5000, loanAmount: 45000, bank: 'Bank', insurance: 0, bankProduct: 0, additionalItems: [], hasTradeIn: false, tradeInPrice: 0 } };
  const r = { carId: 'l', owed: [{ id: 'p1', type: 'customer_collection', amountCents: 500000, leftCents: 0 }], money: [{ amountCents: 4500000, state: 'to_match' }], waitingCents: 0, answer: null };
  assert.equal(moneyGaps([r], [loanCar], [buyer], users).length, 0);
});

test('an answer counts only for the amount it was given for; answered cars go last', () => {
  const ans = (leftCents) => ({ kind: 'remind', note: null, leftCents, by: 'Eric', at: '2026-12-13T00:00:00Z' });
  const gaps = moneyGaps([
    row('a', { owed: owedPaid(500000), answer: ans(500000) }),
    row('b', { owed: owedPaid(100), answer: ans(999) }),
    row('c', { owed: owedPaid(200) }),
  ], [car('a'), car('b'), car('c')], [cash('a'), cash('b'), cash('c')], users);
  assert.deepEqual(gaps.map((g) => [g.car.id, g.answered]), [['c', false], ['b', false], ['a', true]]);
});

test('no deal keyed in: left out (Money in shows "Deal missing")', () => {
  assert.equal(moneyGaps([row('x')], [car('x')], [], users).length, 0);
});

test('answers fit the side: short and over have their own', () => {
  assert.deepEqual(SHORT_KINDS, ['remind', 'monthly', 'deal']);
  assert.deepEqual(OVER_KINDS, ['slip', 'deal', 'refund', 'keep']);
});
