import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carsToCheck, savePlan, sentDay } from '../src/lib/moneyIn.ts';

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

test('same car + same amount is one double to pick from', () => {
  const [car] = carsToCheck([k('a', 'pqq', 100000, '2026-12-12', '2026-12-12T02:00:00Z'), k('b', 'pqq', 100000, '2026-12-12', '2026-12-12T03:00:00Z')]);
  assert.equal(car.items.length, 1);
  assert.equal(car.items[0].double, true);
  assert.equal(car.items[0].claims.length, 2);
});

test('a paid date equal to the day it was sent (Malaysia time) is flagged', () => {
  assert.equal(sentDay(k('a', 'x', 1, '2026-12-09', '2026-12-08T17:30:00Z')), '2026-12-09');
  const [car] = carsToCheck([k('a', 'x', 1, '2026-12-09', '2026-12-08T17:30:00Z'), k('b', 'x', 2, '2026-10-14', '2026-12-09T02:00:00Z')]);
  assert.deepEqual(car.items.map((i) => i.uploadDay), [false, true]);
});

test('Save car plan: send-backs first, then money with the chosen bank date; a kept double sends the other back as "Sent twice"', () => {
  const [car] = carsToCheck([
    k('a', 'qkl', 450000, '2026-12-09', '2026-12-09T02:00:00Z'),
    k('b', 'qkl', 450000, '2026-12-09', '2026-12-09T02:05:00Z', { piece: 'down' }),
    k('c', 'qkl', 85000, '2026-12-02', '2026-12-09T02:00:00Z'),
  ]);
  const [double, single] = [car.items.find((i) => i.double), car.items.find((i) => !i.double)];
  assert.throws(() => savePlan(car, {}), /Answer every payment/);
  const steps = savePlan(car, { [double.key]: { kind: 'keep', keepId: 'b', date: '2026-10-14' }, [single.key]: { kind: 'back', reason: 'Wrong amount' } });
  assert.deepEqual(steps, [
    { claimId: 'c', action: 'send_back', reason: 'Wrong amount' },
    { claimId: 'a', action: 'send_back', reason: 'Sent twice' },
    { claimId: 'b', action: 'confirm', receivedOn: '2026-10-14' },
  ]);
  const both = savePlan(car, { [double.key]: { kind: 'both' }, [single.key]: { kind: 'in', date: '2026-11-30' } });
  assert.equal(both.length, 3);
  assert.ok(both.every((s) => s.action === 'confirm'));
  assert.equal(both.find((s) => s.claimId === 'c').receivedOn, '2026-11-30');
});
