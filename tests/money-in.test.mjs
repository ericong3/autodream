import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carSum, carsToCheck, isPdf, customerPartCents, savePlan, sentDay } from '../src/lib/moneyIn.ts';

const k = (id, car, cents, paidOn, sentAt, extra = {}) => ({ id, carId: car, piece: 'deposit', amountCents: cents, paidOn, method: 'transfer', note: '', slipName: 's.png',
  submittedBy: 'Voon', submittedAt: sentAt, state: 'waiting', reviewedBy: null, reviewedAt: null, reason: null, moneyId: null, carPlate: car.toUpperCase(), carName: 'Sample', ...extra });

test('payments are grouped by car, oldest money first; answered ones are left out', () => {
  const cars = carsToCheck([
    k('a', 'qkl', 450000, '2026-12-09', '2026-12-09T02:00:00Z'),
    k('b', 'pqq', 100000, '2026-10-01', '2026-10-02T02:00:00Z'),
    k('c', 'qkl', 200000, '2026-11-01', '2026-11-02T02:00:00Z'),
    k('d', 'old', 100000, '2026-01-01', '2026-01-02T02:00:00Z', { state: 'confirmed' }),
  ]);
  assert.deepEqual(cars.map((c) => c.carId), ['pqq', 'qkl']);
  assert.deepEqual(cars[1].items.map((i) => i.claims[0].id), ['c', 'a']);
  assert.equal(cars[1].totalCents, 650000);
});

test('same car + same amount stays two lines: monthly payments are real', () => {
  const [car] = carsToCheck([k('a', 'vfh', 41000, '2026-08-03', '2026-12-05T02:00:00Z'), k('b', 'vfh', 41000, '2026-09-18', '2026-12-05T02:01:00Z')]);
  assert.equal(car.items.length, 2);
  assert.deepEqual(car.items.map((i) => i.claims.length), [1, 1]);
});

test('customer sum: pays less loan and trade-in; short, exact, over; sent back slips do not count', () => {
  const deal = { priceCents: 4480000, addOns: [], totalCents: 4651591, depositCents: 10000, depositProof: false, downCents: 0, loan: { bank: 'Bank', cents: 4390000 }, trade: null, receiptUploaded: false, refundSent: false };
  assert.equal(customerPartCents(deal), 261591);
  assert.equal(customerPartCents({ ...deal, trade: { label: 'Trade', cents: 61591 } }), 200000);
  const [car] = carsToCheck([k('a', 'vfh', 10000, '2026-05-06', '2026-12-05T02:00:00Z'), k('b', 'vfh', 1591, '2026-07-15', '2026-12-05T02:00:00Z'),
    ...[1, 2, 3, 4].map((n) => k('m' + n, 'vfh', 41000, `2026-0${n + 4}-03`, '2026-12-05T02:0' + n + ':00Z'))]);
  const short = carSum(car, {}, 261591, 0);
  assert.deepEqual([short.slipsCents, short.leftCents, short.state], [175591, 86000, 'short']);
  assert.equal(carSum(car, {}, 175591, 0).state, 'exact');
  const over = carSum(car, {}, 175591, 41000);
  assert.deepEqual([over.leftCents, over.state], [-41000, 'over']);
  const back = carSum(car, { m4: { kind: 'back', reason: 'Wrong car' } }, 175591, 41000);
  assert.equal(back.state, 'exact');
  assert.equal(carSum(car, {}, null, 0).state, 'missing');
  assert.equal(carSum(car, {}, 261591, null).state, 'loading');
});

test('a paid date equal to the day it was sent (Malaysia time) is flagged', () => {
  assert.equal(sentDay(k('a', 'x', 1, '2026-12-09', '2026-12-08T17:30:00Z')), '2026-12-09');
  const [car] = carsToCheck([k('a', 'x', 1, '2026-12-09', '2026-12-08T17:30:00Z'), k('b', 'x', 2, '2026-10-14', '2026-12-09T02:00:00Z')]);
  assert.deepEqual(car.items.map((i) => i.uploadDay), [false, true]);
});

test('Save car plan: send-backs first, then money with the chosen bank date', () => {
  const [car] = carsToCheck([
    k('a', 'qkl', 450000, '2026-12-09', '2026-12-09T02:00:00Z'),
    k('b', 'qkl', 450000, '2026-12-09', '2026-12-09T02:05:00Z', { piece: 'down' }),
    k('c', 'qkl', 85000, '2026-12-02', '2026-12-09T02:00:00Z'),
  ]);
  assert.throws(() => savePlan(car, {}), /Answer every payment/);
  const steps = savePlan(car, { a: { kind: 'back', reason: 'Wrong car' }, b: { kind: 'in', date: '2026-10-14' }, c: { kind: 'in', date: '2026-11-30' } });
  assert.deepEqual(steps, [
    { claimId: 'a', action: 'send_back', reason: 'Wrong car' },
    { claimId: 'c', action: 'confirm', receivedOn: '2026-11-30' },
    { claimId: 'b', action: 'confirm', receivedOn: '2026-10-14' },
  ]);
});

test('PDF or photo comes from the stored file, not the name the phone gave it', () => {
  assert.equal(isPdf('https://x.supabase.co/storage/v1/object/sign/finance-evidence/payment-claims/c1/abc.png?token=1', 'receipt.pdf'), false);
  assert.equal(isPdf('https://x.supabase.co/storage/v1/object/sign/finance-evidence/payment-claims/c1/abc.pdf?token=1', 'IMG_001.jpg'), true);
  assert.equal(isPdf('https://x.supabase.co/storage/v1/object/sign/finance-evidence/payment-claims/c1/abc.jpg?token=1', 'slip'), false);
  assert.equal(isPdf('not a url', 'slip.pdf'), true);
});

test('PDF or photo from inside the file: a PDF starts with %PDF', async () => {
  const { looksLikePdf } = await import('../src/lib/slipFile.ts');
  assert.equal(looksLikePdf(new TextEncoder().encode('%PDF-1.7')), true);
  assert.equal(looksLikePdf(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), false);
  assert.equal(looksLikePdf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), false);
  assert.equal(looksLikePdf(new Uint8Array([])), false);
});
