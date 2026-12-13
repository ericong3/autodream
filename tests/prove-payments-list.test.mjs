import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/proofCars.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const { proofCars } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

// Salesman dashboard "Prove payments": a car stays as long as the customer still owes money.
const car = { id: 'c1', carPlate: 'AAA 1', make: 'Sample', model: 'Car', status: 'delivered', sellingPrice: 20000, purchasePrice: 15000, photos: [], createdAt: '2026-11-01T00:00:00Z' };
const buyer = { id: 'u1', name: 'Sample Buyer', phone: '', interestedCarId: 'c1', cashWorkOrder: { sellingPrice: 20000, discount: 0, bookingFee: 0, insurance: 0, bankProduct: 0, additionalItems: [], hasTradeIn: false, tradeInPrice: 0 } };
const claim = (cents, state) => ({ id: 'k' + cents + state, carId: 'c1', piece: 'balance', amountCents: cents, paidOn: '2026-12-01', method: 'transfer', note: '', slipName: 's.png', submittedBy: 'S', submittedAt: '2026-12-01T00:00:00Z', state, reviewedBy: null, reviewedAt: null, reason: null, moneyId: null, carPlate: 'AAA 1', carName: 'Sample' });
const mine = (leftCents, claims = []) => [{ carId: 'c1', owed: [{ id: 'p1', type: 'customer_collection', amountCents: 2000000, leftCents }], money: [], claims }];

test('the car stays while money is owed, even when every slip is sent and waiting', () => {
  const [p] = proofCars(mine(2000000, [claim(2000000, 'waiting')]), [car], [buyer]);
  assert.ok(p, 'still on the list');
  assert.equal(p.leftCents, 2000000);
  assert.equal(p.waitingCents, 2000000);
});

test('part confirmed: the car stays with what is still owed', () => {
  const [p] = proofCars(mine(86000, [claim(1914000, 'confirmed')]), [car], [buyer]);
  assert.equal(p.leftCents, 86000);
});

test('a slip sent back does not count: the car stays to prove again', () => {
  const [p] = proofCars(mine(2000000, [claim(2000000, 'sent_back')]), [car], [buyer]);
  assert.equal(p.leftCents - p.waitingCents, 2000000);
});

test('only when everything is in the bank does the car go away', () => {
  assert.equal(proofCars(mine(0, [claim(2000000, 'confirmed')]), [car], [buyer]).length, 0);
});
