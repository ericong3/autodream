import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/tally.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const T = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const claim = (id, paidOn, cents, state = 'confirmed') => ({ id, carId: 'c' + id, piece: 'down', amountCents: cents, paidOn, method: 'cash', note: '', slipName: 's.png', submittedBy: 'Voon', submittedAt: paidOn + 'T10:00:00Z', state, reviewedBy: 'Eric', reviewedAt: null, reason: null, moneyId: null, carPlate: 'P' + id, carName: 'Car' });
const line = (id, date, cents, text = 'DEP-CASH') => ({ id, date, cents, text });
const mark = (id, claimId, kind, lineId = null, why = null) => ({ id, claimId, kind, lineId, why, by: 'Eric', at: '2026-12-14T00:00:00Z' });
const lbl = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

test('months run from Dec 2025 to this month', () => {
  assert.deepEqual(T.tallyMonths('2026-03-10'), ['2025-12', '2026-01', '2026-02', '2026-03']);
  assert.equal(T.tallyMonths('2026-12-14').length, 13);
});

test('queue: only approved receipts of the month, not answered yet, oldest first', () => {
  const cs = [claim('a', '2026-07-09', 100), claim('b', '2026-07-05', 200), claim('c', '2026-08-01', 300), claim('d', '2026-07-06', 400, 'waiting'), claim('e', '2026-07-07', 500)];
  const { byClaim } = T.answers([mark('m1', 'e', 'same', 'L1')]);
  assert.deepEqual(T.queue(cs, byClaim, '2026-07').map((c) => c.id), ['b', 'a']);
});

test('suggest only when exactly ONE untouched line has the amount, 0–3 days after payment', () => {
  const c = claim('a', '2026-07-05', 901000);
  const room = (ls, ms = [], cs = [c]) => T.lineRoom(ls, ms, cs);
  let ls = [line('L1', '2026-07-06', 901000), line('L2', '2026-07-06', 500)];
  assert.equal(T.suggestLine(c, ls, room(ls)).id, 'L1');
  ls = [line('L1', '2026-07-06', 901000), line('L2', '2026-07-07', 901000)];
  assert.equal(T.suggestLine(c, ls, room(ls)), null, 'two fit: no guess');
  assert.equal(T.sameAmountCount(c, ls, room(ls)), 2);
  ls = [line('L1', '2026-07-04', 901000)];
  assert.equal(T.suggestLine(c, ls, room(ls)), null, 'bank before the payment: no');
  ls = [line('L1', '2026-07-09', 901000)];
  assert.equal(T.suggestLine(c, ls, room(ls)), null, '4 days later: no');
  ls = [line('L1', '2026-07-06', 901000)];
  const other = claim('x', '2026-07-05', 901000);
  assert.equal(T.suggestLine(c, ls, room(ls, [mark('m', 'x', 'same', 'L1')], [c, other])), null, 'line already used');
});

test('room: one bank line can hold several receipts, never more than its amount', () => {
  const a = claim('a', '2026-07-09', 400000), b = claim('b', '2026-07-09', 600000), c = claim('c', '2026-07-09', 500000);
  const ls = [line('L1', '2026-07-10', 1000000)];
  const r1 = T.lineRoom(ls, [mark('m1', 'a', 'same', 'L1')], [a, b, c]);
  assert.equal(r1.get('L1'), 600000);
  assert.deepEqual(T.pickList(b, ls, r1, '', lbl).map((l) => l.id), ['L1'], '6,000 fits the 6,000 left');
  assert.deepEqual(T.pickList(c, ls, T.lineRoom(ls, [mark('m1', 'a', 'same', 'L1'), mark('m2', 'b', 'same', 'L1')], [a, b, c]), '', lbl), [], 'full line not offered');
  assert.equal(T.lineRoom(ls, [mark('m1', 'a', 'wait', null, 'x')], [a]).get('L1'), 1000000, 'waiting does not use the line');
});

test('pick list: same amount first, then nearest; search by amount, word or day', () => {
  const c = claim('a', '2026-07-05', 50000);
  const ls = [line('L1', '2026-07-05', 100000, 'DEP-CASH'), line('L2', '2026-07-18', 50000, 'DUITNOW JENIFER'), line('L3', '2026-07-07', 50000, 'DUITNOW WELLINTON'), line('L4', '2026-06-01', 50000, 'OLD'), line('L5', '2026-07-05', 100, 'SMALL')];
  const room = T.lineRoom(ls, [], [c]);
  assert.deepEqual(T.pickList(c, ls, room, '', lbl).map((l) => l.id), ['L3', 'L2', 'L1', 'L5'], 'small lines can be ticked with others; nothing too far');
  assert.deepEqual(T.pickList(c, ls, room, 'jenifer', lbl).map((l) => l.id), ['L2']);
  assert.deepEqual(T.pickList(c, ls, room, '1,000', lbl).map((l) => l.id), ['L1']);
  assert.deepEqual(T.pickList(c, ls, room, '1 jun', lbl).map((l) => l.id), ['L4'], 'search reaches any date');
});

test('answers: rejected receipts kept apart', () => {
  const { byClaim, rejected } = T.answers([mark('1', 'a', 'same', 'L1'), mark('2', 'b', 'reject', null, 'Wrong amount'), mark('3', 'c', 'wait', null, 'Garage account')]);
  assert.deepEqual([...byClaim.keys()], ['a', 'c']);
  assert.deepEqual([...rejected.keys()], ['b']);
});

test('one receipt on several bank lines: 46,000.00 cash + 47.58 transfer = 46,047.58', () => {
  const c = claim('a', '2026-05-29', 4604758), other = claim('b', '2026-05-29', 135050);
  const ls = [line('C1', '2026-05-29', 135050), line('C2', '2026-05-29', 4600000), line('T1', '2026-05-29', 4758, 'DUITNOW NURFAZIERA'), line('Z', '2026-05-29', 3118989)];
  const room = T.lineRoom(ls, [], [c, other]);
  assert.deepEqual(T.suggestPair(c, ls, room).map((l) => l.id), ['C2', 'T1'], 'exactly one pair adds up: suggested');
  assert.equal(T.suggestLine(c, ls, room), null);
  { const l2 = [...ls, line('C3', '2026-05-30', 4600000)]; assert.equal(T.suggestPair(c, l2, T.lineRoom(l2, [], [c])), null, 'two possible pairs: no guess'); }
  { const l3 = [...ls, line('X', '2026-05-30', 4604758)]; assert.equal(T.suggestPair(c, l3, T.lineRoom(l3, [], [c])), null, 'a single line fits: no pair'); }
  { const l4 = [line('C2', '2026-05-26', 4600000), line('T1', '2026-05-29', 4758)]; assert.equal(T.suggestPair(c, l4, T.lineRoom(l4, [], [c])), null, 'a line before the payment: no'); }
  assert.deepEqual(T.ticksFit(c, ['C2', 'T1'], room), { sum: 4604758, ok: true });
  assert.equal(T.ticksFit(c, ['C2'], room).ok, false, 'one line too small');
  assert.equal(T.ticksFit(c, ['C2', 'C1'], room).ok, false, 'must add up exactly');
  assert.equal(T.ticksFit(other, ['Z'], room).ok, true, 'one bigger line: part of it');
  // Saved: both lines used by their own share; Undo frees both.
  const m = { ...mark('m', 'a', 'same', 'C2'), lines: [{ lineId: 'C2', cents: 4600000 }, { lineId: 'T1', cents: 4758 }] };
  const r2 = T.lineRoom(ls, [m], [c, other]);
  assert.equal(r2.get('C2'), 0); assert.equal(r2.get('T1'), 0); assert.equal(r2.get('C1'), 135050);
  assert.equal(T.pickList(other, ls, r2, '', lbl).some((l) => l.id === 'T1'), false, 'full lines not offered');
  assert.deepEqual(T.markLines(mark('old', 'b', 'same', 'C1'), [c, other]), [{ lineId: 'C1', cents: 135050 }], 'older answers: one line, receipt amount');
});
