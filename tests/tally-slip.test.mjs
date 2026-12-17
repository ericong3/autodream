import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/tallyOut.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const { slipsToPay, slipTicks } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

// Tally > Money out > Pay: a payslip = the person's pay lines still to pay that month.
const pays = new Map([
  ['sal', { id: 'sal', type: 'salary', amount: 2000, status: 'pending' }],
  ['com', { id: 'com', type: 'salesman_commission', amount: 1500, status: 'pending' }],
  ['old', { id: 'old', type: 'allowance', amount: 300, status: 'transferred' }],
  ['bon', { id: 'bon', type: 'campaign_bonus', amount: 750, status: 'pending' }],
]);
const people = [{ month: '2026-04', userId: 'v', name: 'Voon', paymentIds: ['sal', 'com', 'old', 'bon'] }];

test('a payslip: paid lines left out, part paid counts what is left, bonus stays in Payroll', () => {
  const [s] = slipsToPay(people, pays, new Map([['com', 50000]]));
  assert.deepEqual(s.items, [{ id: 'sal', cents: 200000 }, { id: 'com', cents: 100000 }]);
  assert.equal(s.leftCents, 300000);
  assert.equal(s.bonusCents, 75000);
  assert.equal(slipsToPay(people, pays, new Map([['sal', 200000], ['com', 150000]])).length, 0, 'all paid: not listed');
});

test('one bank line: all of it, part of it (rest on another transfer), or too much (to get back)', () => {
  const [s] = slipsToPay(people, pays, new Map());
  assert.deepEqual(slipTicks(s, 350000), { bills: [{ id: 'sal', cents: 200000 }, { id: 'com', cents: 150000 }], overCents: 0 });
  assert.deepEqual(slipTicks(s, 250000), { bills: [{ id: 'sal', cents: 200000 }, { id: 'com', cents: 50000 }], overCents: 0 });
  assert.deepEqual(slipTicks(s, 360000).overCents, 10000);
});
