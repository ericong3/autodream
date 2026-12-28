import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/tallyLearn.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const L = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const line = (id, date, who, text = 'DUITNOW TRSF DR 552972') => ({ id, date, cents: 100, text, who });
const gen = (id, lineId, group) => ({ id, lineId, kind: 'general', bills: [], adds: [], overCents: 0, group, note: null, why: null, by: 'Eric', at: '' });
const car = (id, lineId, bills) => ({ id, lineId, kind: 'car', bills: bills.map((b) => ({ id: b, cents: 100 })), adds: [], overCents: 0, group: null, note: null, why: null, by: 'Eric', at: '' });
const mapOf = (ls) => new Map(ls.map((l) => [l.id, l]));

test('name key: payee on the line, without bank words, numbers or months', () => {
  assert.equal(L.nameKey({ who: 'TENAGA NASIONAL BHD', text: 'JOMPAY 2200193' }), 'TENAGA NASIONAL');
  assert.equal(L.nameKey({ text: 'JOMPAY TNB 220019384 JUL' }), 'TNB');
  assert.equal(L.nameKey({ text: 'DUITNOW TRSF DR 123' }), null);
});

test('step 1: same name → same General group; newest answers win', () => {
  const ls = [line('a', '2026-04-03', 'TNB'), line('b', '2026-05-03', 'TNB'), line('c', '2026-06-03', 'TNB')];
  let book = L.notebook([gen('1', 'a', 'Utilities'), gen('2', 'b', 'Utilities'), gen('3', 'c', 'Utilities')], mapOf(ls), new Map());
  assert.deepEqual(book.get('TNB'), { kind: 'general', key: 'TNB', group: 'Utilities', times: 3 });
  // The last 3 disagree (Office twice, newest): Office wins.
  const ls2 = [...ls, line('d', '2026-07-03', 'TNB'), line('e', '2026-08-03', 'TNB')];
  book = L.notebook([gen('1', 'a', 'Utilities'), gen('2', 'b', 'Utilities'), gen('3', 'c', 'Utilities'), gen('4', 'd', 'Office'), gen('5', 'e', 'Office')], mapOf(ls2), new Map());
  assert.equal(book.get('TNB').group, 'Office');
  // Split 1-1: no guess. "Other" and one-off groups are never learned.
  assert.equal(L.notebook([gen('1', 'a', 'Utilities'), gen('2', 'b', 'Office')], mapOf(ls), new Map()).get('TNB'), undefined);
  assert.equal(L.notebook([gen('1', 'a', 'Other')], mapOf(ls), new Map()).get('TNB'), undefined);
  assert.equal(L.notebook([gen('1', 'a', 'Customer refund')], mapOf(ls), new Map()).get('TNB'), undefined);
});

test('step 2: same person → their payslip, same month gap', () => {
  const ls = [line('a', '2026-05-05', 'AARON LIM'), line('b', '2026-06-05', 'AARON LIM')];
  const slipOf = new Map([['p1', { userId: 'u1', month: '2026-04' }], ['p2', { userId: 'u1', month: '2026-05' }], ['p3', { userId: 'u2', month: '2026-05' }]]);
  const book = L.notebook([car('1', 'a', ['p1']), car('2', 'b', ['p2'])], mapOf(ls), slipOf);
  assert.deepEqual(book.get('AARON LIM'), { kind: 'pay', key: 'AARON LIM', userId: 'u1', gap: 1, times: 2 });
  assert.equal(L.learnedMonth('2026-07-05', 1), '2026-06');
  assert.equal(L.learnedMonth('2026-01-05', 1), '2025-12');
  // Bills on two people's payslips, or a car bill: not a pay lesson.
  assert.equal(L.notebook([car('1', 'a', ['p1', 'p3'])], mapOf(ls), slipOf).get('AARON LIM'), undefined);
  assert.equal(L.notebook([car('1', 'a', ['bill9'])], mapOf(ls), slipOf).get('AARON LIM'), undefined);
});
