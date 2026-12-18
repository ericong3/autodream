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

test('which payslip a bank line pays: the name and the month on the line win', async () => {
  const { rankSlips } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
  const slip = (name, month) => ({ key: name + month, userId: name, name, month, items: [{ id: name + month, cents: 200000 }], leftCents: 200000, bonusCents: 0 });
  const all = ['Eric Ong Li Chieh', 'Nelson', 'Tan Ke Wei'].flatMap((n) => ['2026-01', '2026-02', '2026-06'].map((m) => slip(n, m)));
  const line = { text: 'ERIC ONG LI CHIEH DIRECTOR FEE - JAN', date: '2026-01-30', cents: 200000 };
  const r = rankSlips(all, line);
  assert.equal(r.best?.key, 'Eric Ong Li Chieh2026-01');
  assert.equal(r.ranked[0].key, 'Eric Ong Li Chieh2026-01');
  // No month on the line: paid early Feb = January's pay (or February's): both close, so no single best… unless one.
  const feb = rankSlips(all, { text: 'TRSF NELSON', date: '2026-02-03', cents: 200000 });
  assert.equal(feb.best, null, 'Jan and Feb both fit: you pick');
  assert.equal(feb.ranked[0].name, 'Nelson');
  // Name not on the line: no suggestion.
  assert.equal(rankSlips(all, { text: 'IBG TRSF', date: '2026-01-30', cents: 200000 }).best, null);
});

test('a part transfer goes on the line with its exact amount (1,500 = the commission, not the fee)', () => {
  const [s] = slipsToPay(people, pays, new Map());
  assert.deepEqual(slipTicks(s, 150000), { bills: [{ id: 'com', cents: 150000 }], overCents: 0 });
  assert.deepEqual(slipTicks(s, 200000), { bills: [{ id: 'sal', cents: 200000 }], overCents: 0 });
  assert.deepEqual(slipTicks(s, 100000, ['com']), { bills: [{ id: 'com', cents: 100000 }], overCents: 0 }, 'you tick: only that line');
});

test('a card payment line is guessed as Credit card', async () => {
  const { guessGroup } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
  assert.equal(guessGroup('4484358200602836 AUTODREAM SDN BHD CR CARD PYMT-ATM/EFT 203452'), 'Credit card');
});
