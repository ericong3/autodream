// Bank statement page: each bank line → what the app says it is, what it is linked to, and its state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/bankStatement.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const B = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const cars = [{ id: 'c1', plate: 'VNT5639', name: 'Perodua Bezza', purchaseCents: 2000000, costIds: ['cost:m1'] }, { id: 'c2', plate: 'QAA1823Y', name: 'Perodua Axia', purchaseCents: 1000000, costIds: [] }];
const payments = [
  { id: 'p1', type: 'misc_cost', status: 'transferred', amount: 72, carId: 'c1', recipientName: 'Shell' },
  { id: 'p2', type: 'purchase_settlement', status: 'pending', amount: 6986.65, carId: 'c2', recipientName: 'Ambank' },
  { id: 'p3', type: 'repair', status: 'transferred', amount: 100, carId: 'c1', recipientName: 'Skk' },
];
const L = (id, date, cents, text) => ({ id, date, cents, text });
const lines = [L('o1', '2026-07-15', -7200, 'SHELL'), L('o2', '2026-07-16', -124000, 'TNB'), L('o3', '2026-07-20', -550000, 'DUITNOW ALI'),
  L('o4', '2026-07-14', -698665, 'THEN YIN LING'), L('o5', '2026-07-21', -20000, 'SKK'), L('o6', '2026-07-22', -5000, 'X'), L('o7', '2026-07-23', -9000, 'GONE'),
  L('i1', '2026-07-18', 4275000, 'AEON'), L('i2', '2026-06-17', 3000000, 'LINDA GOH'), L('i3', '2026-07-19', 50000, 'CUSTOMER'), L('i4', '2026-07-24', 100, 'Y')];
const A = (lineId, kind, x = {}) => ({ id: 'a-' + lineId, lineId, kind, bills: [], adds: [], overCents: 0, group: null, note: null, why: null, by: 'd', at: 'x', ...x });
const outs = [A('o1', 'car', { bills: [{ id: 'p1', cents: 7200 }] }), A('o2', 'general', { group: 'Utilities' }), A('o3', 'wait', { why: 'Ask accountant' }),
  A('o4', 'car', { bills: [{ id: 'p2', cents: 698665 }] }), A('o5', 'car', { bills: [{ id: 'p3', cents: 20000 }] }), A('o6', 'car', { bills: [{ id: 'cost:m1', cents: 5000 }] }), A('o7', 'car', { bills: [{ id: 'pX', cents: 9000 }] })];
const ins = [{ id: 'n1', lineId: 'i1', kind: 'loan_payout', carId: 'c1', tieId: null, cents: 4275000, note: null, why: null, by: 'd', at: 'x' },
  { id: 'n2', lineId: 'i2', kind: 'held', carId: null, tieId: null, cents: 3000000, note: 'Linda Goh', why: null, by: 'd', at: 'x' }];
const marks = [{ id: 'k1', claimId: 'cl1', kind: 'same', lineId: 'i3', why: null, by: 'd', at: 'x' }];
const claims = [{ id: 'cl1', carId: 'c1', carPlate: 'VNT5639' }];

test('every bank line gets what it is, what it links to, and a state', () => {
  const rows = new Map(B.statementRows({ lines, outs, ins, marks, claims, payments, cars, heldTies: [{ inId: 'n2', cents: 1000000 }] }).map((r) => [r.id, r]));
  const s = (id) => { const r = rows.get(id); return [r.says, r.linked, r.state]; };
  assert.deepEqual(s('o1'), ['Car cost', 'VNT5639', 'ok'], 'bill paid in Tally');
  assert.deepEqual(s('o2'), ['Utilities', 'General', 'ok']);
  assert.deepEqual(s('o3'), ['Not sure yet', 'Ask accountant', 'open']);
  assert.deepEqual(s('o4'), ['Loan settlement', 'QAA1823Y', 'open'], 'answered but the bill is not marked paid (dealer deal not saved)');
  assert.match(rows.get('o4').why, /not marked paid/);
  assert.equal(rows.get('o5').state, 'problem', 'bank paid 200 on a 100 bill');
  assert.match(rows.get('o5').why, /bill now RM 100/);
  assert.deepEqual(s('o6'), ['Car cost', 'VNT5639', 'ok'], 'cost on the car with no bill');
  assert.deepEqual([rows.get('o7').state, rows.get('o7').why], ['problem', 'Bill removed']);
  assert.deepEqual(s('i1'), ['Loan payout', 'VNT5639', 'ok']);
  assert.deepEqual(s('i2'), ['Deposit held', 'Linda Goh', 'open'], '20,000 still to give back');
  assert.match(rows.get('i2').why, /20,000\.00 still to give back/);
  assert.deepEqual(s('i3'), ['Customer receipt', 'VNT5639', 'ok']);
  assert.deepEqual(s('i4'), ['Not answered', '', 'open']);
  assert.deepEqual(rows.get('o1').trail.map((t) => t.k), ['Bank', 'Bill']);
  assert.deepEqual(B.statementMonths([...rows.values()]), ['2026-06', '2026-07']);
});

test('deposit held fully given back is linked', () => {
  const [r] = B.statementRows({ lines: [lines[8]], outs: [], ins: [ins[1]], marks: [], claims: [], payments: [], cars: [], heldTies: [{ inId: 'n2', cents: 3000000 }] });
  assert.equal(r.state, 'ok');
  assert.match(r.trail.at(-1).text, /Given back/);
});

test('a top up shows the money-out line it is tied to', () => {
  const ls = [{ id: 'o1', date: '2026-01-14', cents: -500000, text: 'SETTLEMENT' }, { id: 'i1', date: '2026-01-15', cents: 222995, text: 'ABDUL AZIZ' }];
  const outs2 = [{ id: 'oa', lineId: 'o1', kind: 'car', bills: [{ id: 'buy:c1', cents: 277005 }], adds: [], overCents: 222995, overKind: 'customer', group: null, note: null, why: null }];
  const ins2 = [{ id: 'n1', lineId: 'i1', kind: 'passed_on', carId: null, tieId: 'oa', cents: 222995, note: null, why: null }];
  const r = B.statementRows({ lines: ls, outs: outs2, ins: ins2, marks: [], claims: [], payments: [], cars }).find((x) => x.id === 'i1');
  assert.equal(r.says, 'Top up');
  assert.equal(r.linked, 'VNT5639');
  assert.match(r.trail.at(-1).text, /2026-01-14 · −RM 5,000\.00 · Buy car · VNT5639/);
});

test('a bill paid less than its total says how much is left', () => {
  const ls = [{ id: 'o1', date: '2026-02-04', cents: -212000, text: 'MIN SHIN' }];
  const pays = [{ id: 'r1', type: 'repair', status: 'pending', amount: 2200, carId: 'c1', recipientName: 'Min Shin' }];
  const outs2 = [{ id: 'oa', lineId: 'o1', kind: 'car', bills: [{ id: 'r1', cents: 212000 }], adds: [], overCents: 0, group: null, note: null, why: null }];
  const [r] = B.statementRows({ lines: ls, outs: outs2, ins: [], marks: [], claims: [], payments: pays, cars });
  assert.equal(r.state, 'open');
  assert.match(r.why, /bill RM 2,200\.00 · RM 80\.00 left/);
});
