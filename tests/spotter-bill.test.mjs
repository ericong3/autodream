// Spotter on a delivered car: its commission bill and books entry follow the car.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/spotterBill.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const S = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const car = (x = {}) => ({ id: 'c1', make: 'Perodua', model: 'Aruz', carPlate: 'QS5092N', status: 'delivered', purchasePrice: 39770.05, ...x });
const agents = [{ id: 'a1', name: 'LIEW CHUEN YEW', bank: 'Maybank', bankAccount: '123', createdAt: 'x' }, { id: 'a2', name: 'AH KEONG', createdAt: 'x' }];
const users = [{ id: 'u1', name: 'VOON', role: 'salesperson', bankName: 'CIMB', bankAccountNumber: '9' }];
const sold = { id: 'j-sold', sourceType: 'car_sold', sourceId: 'c1', date: '2026-01-20', lines: [], voided: false };
const spot = { sourceType: 'external', externalSalesmanId: 'a1', sourceSalesman: 'LIEW CHUEN YEW', sourceCommission: 2229.95 };
const plan = (before, after, payments = [], journalEntries = [sold], saved = new Set()) =>
  S.spotterBillPlan({ before, after, payments, journalEntries, users, agents, savedBillIds: saved, actorId: 'dir', today: '2026-12-16' });

test('spotter added to a delivered car → bill to the agent + books entry on the sale date', () => {
  const st = plan(car(), car(spot));
  assert.equal(st.kind, 'add');
  assert.deepEqual([st.bill.type, st.bill.carId, st.bill.recipientType, st.bill.recipientId, st.bill.recipientName, st.bill.bankName, st.bill.accountNumber, st.bill.amount, st.bill.status],
    ['source_commission', 'c1', 'external_salesman', 'a1', 'LIEW CHUEN YEW', 'Maybank', '123', 2229.95, 'pending']);
  assert.equal(st.entry.date, '2026-01-20', 'same date as the sale');
  assert.equal(st.entry.lines[0].accountId, 'acct-exp-source-comm');
  assert.equal(st.entry.lines[0].debit, st.entry.lines[1].credit);
  assert.deepEqual([st.entry.sourceType, st.entry.sourceId, st.entry.carId], ['source_commission', 'c1', 'c1']);
  // In-house spotter: bill to the salesperson.
  const st2 = plan(car(), car({ sourceType: 'internal', sourceSalesmanId: 'u1', sourceCommission: 500 }));
  assert.deepEqual([st2.bill.recipientType, st2.bill.recipientId, st2.bill.bankName], ['user', 'u1', 'CIMB']);
});

test('nothing happens when the spotter did not change, the car is not delivered, or it is an investor / dealer car', () => {
  assert.equal(plan(car(spot), car({ ...spot, colour: 'White' })), null, 'old car with a spotter and no bill: never a surprise bill');
  assert.equal(plan(car({ status: 'available' }), car({ ...spot, status: 'available' })), null, 'not delivered: delivery makes the bill');
  assert.equal(plan(car({ investorFunded: true }), car({ ...spot, investorFunded: true })), null);
  assert.equal(plan(car({ consignment: { dealer: 'X' } }), car({ ...spot, consignment: { dealer: 'X' } })), null);
});

test('amount or person changed → unpaid bill follows; old books entry cancelled, new one added', () => {
  const bill = { id: 'b1', type: 'source_commission', carId: 'c1', recipientType: 'external_salesman', recipientId: 'a1', recipientName: 'LIEW CHUEN YEW', amount: 2229.95, status: 'pending' };
  const je = { id: 'j1', sourceType: 'source_commission', sourceId: 'c1', carId: 'c1', date: '2026-01-20', lines: [], voided: false };
  const st = plan(car(spot), car({ ...spot, sourceCommission: 2000 }), [bill], [sold, je]);
  assert.equal(st.kind, 'change');
  assert.deepEqual(st.patch, { amount: 2000 });
  assert.deepEqual(st.voidIds, ['j1']);
  assert.equal(st.entry.lines[0].debit, 2000);
  assert.equal(st.entry.date, '2026-01-20');
  const st2 = plan(car(spot), car({ ...spot, externalSalesmanId: 'a2' }), [bill], [sold, je]);
  assert.deepEqual([st2.patch.recipientId, st2.patch.recipientName, st2.before.recipientId], ['a2', 'AH KEONG', 'a1']);
  // Same amount and person: nothing.
  assert.equal(plan(car(spot), car({ ...spot, sourceSalesman: 'renamed' }), [bill], [sold, je]), null);
});

test('spotter removed → unpaid bill removed, books entry cancelled', () => {
  const bill = { id: 'b1', type: 'source_commission', carId: 'c1', recipientType: 'external_salesman', recipientId: 'a1', recipientName: 'LIEW CHUEN YEW', amount: 2229.95, status: 'pending' };
  const je = { id: 'j1', sourceType: 'source_commission', sourceId: 'c1', carId: 'c1', date: '2026-01-20', lines: [], voided: false };
  const st = plan(car(spot), car({ sourceType: undefined, externalSalesmanId: undefined, sourceCommission: undefined }), [bill], [sold, je]);
  assert.deepEqual([st.kind, st.bill.id, st.voidIds], ['remove', 'b1', ['j1']]);
});

test('a paid, part-paid or payroll-saved bill locks the spotter; the car save is stopped', () => {
  const base = { id: 'b1', type: 'source_commission', carId: 'c1', recipientType: 'external_salesman', recipientId: 'a1', recipientName: 'LIEW CHUEN YEW', amount: 2229.95, status: 'pending' };
  for (const [bill, saved] of [[{ ...base, status: 'transferred' }, new Set()], [{ ...base, bankPaidCents: 100 }, new Set()], [base, new Set(['b1'])]]) {
    assert.match(S.spotterLockProblem(car(spot), car({ ...spot, sourceCommission: 1 }), [bill], saved), /can't change/);
    assert.equal(plan(car(spot), car({ ...spot, sourceCommission: 1 }), [bill], [sold], saved), null, 'never touched');
  }
  assert.equal(S.spotterLockProblem(car(spot), car({ ...spot, colour: 'Red' }), [{ ...base, status: 'transferred' }], new Set()), null, 'other changes still save');
  assert.equal(S.spotterLockProblem(car(spot), car({ ...spot, sourceCommission: 1 }), [base], new Set()), null, 'unpaid: allowed');
});

test('apply: a failed step puts back what was done', async () => {
  const log = [];
  const d = { addPayment: async (p) => log.push(['add', p.id]), deletePayment: async (id) => log.push(['del', id]), updatePayment: async (id, p) => log.push(['upd', id, p.amount]),
    addJournalEntry: async () => { throw new Error('books down'); }, voidJournalEntry: async (id) => log.push(['void', id]), restoreJournalEntry: async (id) => log.push(['restore', id]) };
  const st = plan(car(), car(spot));
  await assert.rejects(S.applySpotterStep(st, 'dir', d), /left as before/);
  assert.deepEqual(log, [['add', st.bill.id], ['del', st.bill.id]]);
  log.length = 0;
  const bill = { id: 'b1', type: 'source_commission', carId: 'c1', recipientType: 'external_salesman', recipientId: 'a1', recipientName: 'LIEW CHUEN YEW', amount: 2229.95, status: 'pending' };
  const je = { id: 'j1', sourceType: 'source_commission', sourceId: 'c1', carId: 'c1', date: '2026-01-20', lines: [], voided: false };
  const ch = plan(car(spot), car({ ...spot, sourceCommission: 2000 }), [bill], [sold, je]);
  await assert.rejects(S.applySpotterStep(ch, 'dir', d), /left as before/);
  assert.deepEqual(log, [['void', 'j1'], ['upd', 'b1', 2000], ['upd', 'b1', 2229.95], ['restore', 'j1']]);
});

test('car page: a delivered car with a spotter but no spotter bill offers "Make bill"; never when any spotter bill exists', () => {
  const m = (c, payments = []) => S.missingSpotterBill({ car: c, payments, journalEntries: [sold], users, agents, actorId: 'dir', today: '2026-12-16' });
  const st = m(car(spot));
  assert.deepEqual([st.kind, st.bill.recipientName, st.bill.amount, st.entry.date], ['add', 'LIEW CHUEN YEW', 2229.95, '2026-01-20']);
  assert.equal(m(car({ ...spot, commissionSettledOutside: true })).kind, 'add', 'salesman paid outside does not hide the spotter bill');
  assert.equal(m(car(spot), [{ id: 'x', type: 'source_commission', carId: 'c1', status: 'transferred', amount: 1 }]), null);
  assert.equal(m(car({ ...spot, status: 'available' })), null);
  assert.equal(m(car()), null);
});
