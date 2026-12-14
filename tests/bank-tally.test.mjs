import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/bankTally.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const T = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const line = (date, cents, text, details = {}) => ({ id: 'l' + date + cents, date, cents, text, status: 'unmatched', details: { bankId: 'b', ...details } });
const money = (id, date, cents) => ({ moneyId: id, journalId: 'money-received:' + id, carId: 'c', amountCents: cents, receivedOn: date, bankId: 'b', plate: 'P' + id, carName: 'Car', slips: [] });

test('groups: cash, card and personal transfers are customer money; loan dealers apart', () => {
  assert.equal(T.lineGroup('DEP-CASH- NO:019626'), 'customer');
  assert.equal(T.lineGroup('DEP-MERCHANT PYMT- NO:000000VISA CARD PAYMNT 3332503936250528 1881.00'), 'customer');
  assert.equal(T.lineGroup('DUITNOW TRSF CR- NO:081179SAMPLE PERSON Down payment'), 'customer');
  assert.equal(T.lineGroup('TSFR FUND CR-ATM/EFT- NO:770774XXXXXX4112 SYARIKAT L.M. MOTORPROTON X50'), 'loan');
  assert.equal(T.lineGroup('DUITNOW TRSF CR- NO:110857BINGO CAR TRADING COMPANYqaa9365qambp2611/014'), 'loan');
  assert.equal(T.lineGroup('TSFR FUND CR-ATM/EFT- NO:517106XXXXXX1019 BORNEO MOBILITY (SWK) SBDirect Purchase'), 'other');
  assert.equal(T.lineHow('DEP-MERCHANT PYMT- NO:0000006631629772250528 1991.00'), 'card');
  assert.equal(T.lineTitle('DEP-CASH- NO:019626'), 'Cash deposit');
  assert.equal(T.lineTitle('DUITNOW TRSF CR- NO:081179SAMPLE PERSON Down payment'), 'SAMPLE PERSON');
  assert.equal(T.lineTitle('TSFR FUND CR-ATM/EFT- NO:972554XXXXXX6918 SAMPLE NAMEFINAL PAYMENT X'), 'SAMPLE NAMEFINAL PAYMENT X', 'capitals all the way: kept, cut at 40');
  assert.equal(T.lineTitle('DUITNOW QR CR- NO:012702SAMPLE PERSON AUTODREAMQR REF NO:59931083'), 'SAMPLE PERSON');
  assert.equal(T.lineTitle('DUITNOW QR CR- NO:000000QR PAYMENTQR REF NO:37074245 AUTODREAMSAMPLE BUYER BIN MOH'), 'SAMPLE BUYER BIN MOH');
  assert.equal(T.lineTitle('DUITNOW TRSF CR 111919 SAMPLE PERSON DEPOSIT FOR CAR 20260306UOVBMYKL010ORM02928897'), 'SAMPLE PERSON', 'older statement style');
  assert.equal(T.lineTitle('TSFR FUND CR-ATM/EFT 938475 3142XXXXXX SAMPLE NAME BIN ALI FUND TRANSFER'), 'SAMPLE NAME BIN ALI');
});

test('suggest: same amount same day first, then same-day money that adds up', () => {
  const l = line('2026-11-03', 1000000, 'DEP-CASH- NO:1');
  const near = T.candidates(l, [money('a', '2026-11-03', 400000), money('b', '2026-11-03', 600000), money('c', '2026-11-20', 1000000)], new Set());
  assert.deepEqual(near.map((m) => m.moneyId), ['a', 'b'], 'only from 7 days before to 3 days after');
  assert.deepEqual(T.suggest(l, near), ['money-received:a', 'money-received:b']);
  const exact = T.candidates(l, [money('x', '2026-11-02', 1000000), money('y', '2026-11-03', 1000000)], new Set());
  assert.deepEqual(T.suggest(l, exact), ['money-received:y'], 'the same day wins');
  assert.deepEqual(T.suggest(l, T.candidates(l, [money('z', '2026-11-03', 300000)], new Set())), [], 'no guess when nothing adds up');
});

test('money bigger than the bank line is never offered', () => {
  const l = line('2026-11-17', 450003, 'x');
  assert.deepEqual(T.candidates(l, [money('big', '2026-11-17', 3033000), money('ok', '2026-11-17', 450003)], new Set()).map((m) => m.moneyId), ['ok']);
});

test('money already on another line is not offered again', () => {
  const l = line('2026-11-03', 40000, 'x');
  assert.equal(T.candidates(l, [money('a', '2026-11-03', 40000)], new Set(['money-received:a'])).length, 0);
});

test('fit: exact, bank more, app more', () => {
  const l = line('2026-11-03', 1000000, 'x');
  assert.deepEqual(T.fit(l, [money('a', '2026-11-03', 1000000)]), { state: 'exact', diffCents: 0 });
  assert.deepEqual(T.fit(l, [money('a', '2026-11-03', 400000)]), { state: 'bank_more', diffCents: 600000 });
  assert.deepEqual(T.fit(l, [money('a', '2026-11-03', 1200000)]), { state: 'app_more', diffCents: 200000 });
  assert.equal(T.fit(l, []).state, 'none');
});

test('state: matched here, found by itself, done in Bank check, answered, open', () => {
  assert.equal(T.tallyState(line('d', 1, 'x', { done: { how: 'marked', from: 'tally', journalIds: ['money-received:a'], at: '', by: '' } }), ['money-received:a']), 'tally');
  assert.equal(T.tallyState(line('d', 1, 'x'), ['money-received:a']), 'auto');
  assert.equal(T.tallyState(line('d', 1, 'x'), ['bank-check:z']), 'elsewhere');
  assert.equal(T.tallyState({ ...line('d', 1, 'x'), status: 'matched' }, undefined), 'elsewhere');
  assert.equal(T.tallyState(line('d', 1, 'x', { answer: { kind: 'ask_slip', at: '', by: '' } }), undefined), 'answered');
  assert.equal(T.tallyState(line('d', 1, 'x'), undefined), 'open');
});

test('app money with no bank line: only up to the last statement day', () => {
  const m = [money('a', '2026-11-03', 1), money('b', '2026-12-20', 1), money('c', '2026-11-04', 1)];
  assert.deepEqual(T.moneyWithoutLine(m, new Set(['money-received:c']), '2026-12-12').map((x) => x.moneyId), ['a']);
});
