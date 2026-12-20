import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const out = await build({ entryPoints: ['src/lib/tallyIn.ts'], bundle: true, format: 'esm', write: false, platform: 'node' });
const m = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const ans = (id, kind, cents, lineId, extra = {}) => ({ id, lineId, kind, carId: 'c1', tieId: null, cents, note: null, why: null, by: null, at: '', ...extra });

test('the plate written on the bank line picks the car (longest plate wins)', () => {
  const cars = [{ id: 'a', plate: 'QS5092N' }, { id: 'b', plate: 'QS5029N' }, { id: 'c', plate: 'QS502' }];
  assert.equal(m.plateInText('TSFR FUND CR PERODUA ARUZ QS5029N', cars), 'b');
  assert.equal(m.plateInText('IBG CR MAYBANK LOAN', cars), undefined);
});

test('car payments: ticked loan with no record can take the line; linked ones carry the bank date', () => {
  const rows = m.carPayRows({ carId: 'c1', kind: 'loan_payout', entries: [{ id: 'e1', amountCents: 50000, receivedOn: '2026-04-02', bankName: null, note: 'Deposit', state: 'to_match' }],
    answers: [ans('a1', 'customer_car', 50000, 'L1', { moneyId: 'e1' })], lineDate: (id) => (id === 'L1' ? '2026-04-02' : undefined),
    loan: { bank: 'Chailease', cents: 3000000 }, loanTicked: true });
  assert.deepEqual(rows.map((r) => [r.v, r.title, r.cents, r.full, r.links]), [['flag', 'Bank loan · Chailease', 3000000, false, []], ['e1', 'Deposit', 50000, true, [{ on: '2026-04-02', cents: 50000 }]]]);
  // Once the loan has its bank line, it shows linked (can't link twice).
  const after = m.carPayRows({ carId: 'c1', kind: 'loan_payout', entries: [], answers: [ans('a2', 'loan_payout', 3000000, 'L2')], lineDate: () => '2026-05-04', loan: { bank: 'Chailease', cents: 3000000 }, loanTicked: true });
  assert.equal(after[0].full, true); assert.equal(after[0].links[0].on, '2026-05-04');
  // A loan paid in parts: 30,000 linked of 57,500 → still open for the next line.
  const part = m.carPayRows({ carId: 'c1', kind: 'loan_payout', entries: [{ id: 'e3', amountCents: 5750000, receivedOn: '', bankName: 'CIMB', note: 'Bank loan · CIMB', state: 'to_match', loanPaymentId: 'p1' }],
    answers: [ans('a3', 'loan_payout', 3000000, 'L3', { moneyId: 'e3' })], lineDate: () => '2026-05-04', loan: { bank: 'CIMB', cents: 5750000 }, loanTicked: true });
  assert.equal(part[0].full, false); assert.equal(part[0].links[0].cents, 3000000);
  // A loan already recorded as money on the car is not offered again as "ticked".
  const rec = m.carPayRows({ carId: 'c1', kind: 'loan_payout', entries: [{ id: 'e2', amountCents: 3000000, receivedOn: '', bankName: 'CIMB', note: '', state: 'to_match', loanPaymentId: 'p1' }], answers: [], lineDate: () => undefined, loan: { bank: 'CIMB', cents: 3000000 }, loanTicked: true });
  assert.deepEqual(rec.map((r) => r.v), ['e2']);
});

test('car page trail: loan and same-amount customer pieces get the bank date', () => {
  const t = m.pieceTrail([{ id: 'deposit', cents: 50000, state: 'in' }, { id: 'loan', cents: 3000000, state: 'in' }, { id: 'balance', cents: 120000, state: 'in' }],
    [ans('a1', 'customer_car', 50000, 'L1'), ans('a2', 'loan_payout', 3000000, 'L2')], { L1: '2026-04-02', L2: '2026-05-04' });
  assert.equal(t.get('deposit'), '2026-04-02'); assert.equal(t.get('loan'), '2026-05-04'); assert.equal(t.get('balance'), undefined);
});
