import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const out = await build({ entryPoints: ['src/lib/carMoneyTrail.ts'], bundle: true, format: 'esm', write: false, platform: 'node' });
const { carTrail } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const inA = (id, kind, cents, lineId, extra = {}) => ({ id, lineId, kind, carId: 'c1', tieId: null, cents, note: null, why: null, by: null, at: '', ...extra });

test('car Money tab: each money in and out with its bank lines; left counts bank lines only', () => {
  const t = carTrail({
    car: { id: 'c1', purchasePrice: 44986.26, miscCosts: [{ id: 'm1', description: 'Petrol', amount: 50, createdAt: '2026-07-16', paidOn: '2026-07-16', tallyLineId: 'O3' }] },
    payments: [{ id: 'p1', type: 'salesman_commission', carId: 'c1', amount: 1500, status: 'transferred', description: 'Commission' },
      { id: 'p2', type: 'repair', carId: 'c1', amount: 94, status: 'pending', description: 'Detailing repair', recipientName: 'Sam Hin' },
      { id: 'p3', type: 'customer_collection', carId: 'c1', amount: 500, status: 'pending' }],
    repairs: [],
    entries: [{ id: 'e1', amountCents: 5750000, receivedOn: '2026-05-04', note: 'Bank loan · CIMB', state: 'to_match', bankName: 'CIMB' },
      { id: 'e2', amountCents: 50000, receivedOn: '2026-04-06', note: 'Deposit', state: 'to_match', bankName: null }],
    inAnswers: [inA('a1', 'loan_payout', 3000000, 'L1', { moneyId: 'e1' }), inA('a2', 'loan_payout', 2471459, 'L2', { moneyId: 'e1' }), inA('a3', 'customer_car', 50000, 'L3', { moneyId: 'e2' })],
    outAnswers: [{ id: 'o1', lineId: 'O1', kind: 'car', bills: [{ id: 'buy:c1', cents: 4498626 }], adds: [], overCents: 0, group: null, note: null, why: null, by: null, at: '' }],
    lineDate: (id) => ({ L1: '2026-05-04', L2: '2026-05-04', L3: '2026-04-06', O1: '2026-04-13', O3: '2026-07-16' })[id],
  });
  assert.deepEqual(t.ins.map((r) => [r.title, r.state, r.banks.length]), [['Bank loan · CIMB', 'part', 2], ['Deposit', 'bank', 1]]);
  assert.deepEqual(t.outs.map((r) => [r.title, r.state]), [['Buy car', 'bank'], ['Commission', 'no_line'], ['Detailing repair', 'to_pay'], ['Petrol', 'bank']]);
  assert.equal(t.inBank, 5521459); assert.equal(t.outBank, 4498626 + 5000);
  assert.equal(t.inCents, 5800000); assert.equal(t.outCents, 4498626 + 150000 + 9400 + 5000);
  assert.equal(t.left, t.inCents - t.outCents, 'left = all money in − all money out');
  assert.deepEqual(t.outs.map((r) => r.group), ['Buy car', 'Commission', 'Repairs', 'Costs']);
  assert.equal(t.withLine, 3); assert.equal(t.noLine, 3);
});
