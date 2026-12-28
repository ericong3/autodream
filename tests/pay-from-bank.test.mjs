import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/payFromBank.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const P = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const raw = [
  { id: 'a', date: '2026-07-14', cents: -698665, text: 'DUITNOW TRSF DR 959960', details: { who: 'THEN YIN LING' } },
  { id: 'b', date: '2026-07-15', cents: -100000, text: 'WINDSCREEN', details: {} },
  { id: 'c', date: '2026-07-16', cents: 50000, text: 'MONEY IN', details: {} },
  { id: 'd', date: '2026-08-02', cents: -900000, text: 'BIG', details: {} },
  { id: 'e', date: '2026-08-03', cents: -200000, text: 'DONE', details: {} },
];

test('only money-out lines not tallied yet; opens on the month with the same amount', () => {
  const free = P.freeOutLines(raw, new Set(['e']));
  assert.deepEqual(free.map((l) => l.id), ['a', 'b', 'd']);
  assert.equal(free[0].cents, 698665); assert.equal(free[0].who, 'THEN YIN LING');
  assert.equal(P.startMonth(free, 698665), '2026-07');
  assert.equal(P.startMonth(free, 1), '2026-08', 'no same amount: newest month');
  assert.deepEqual(P.monthLines(free, '2026-07', 100000).map((l) => l.id), ['b', 'a'], 'same amount first');
});

test('what the line pays: all bills when equal, part of one bill when smaller, never bigger', () => {
  const L = (cents) => ({ id: 'x', date: '2026-07-14', cents, text: '' });
  assert.deepEqual(P.billsFor(L(698665), [{ id: 'p', cents: 698665 }]), [{ id: 'p', cents: 698665 }]);
  assert.deepEqual(P.billsFor(L(500000), [{ id: 'p', cents: 698665 }]), [{ id: 'p', cents: 500000 }]);
  assert.equal(P.billsFor(L(900000), [{ id: 'p', cents: 698665 }]), null);
  assert.deepEqual(P.billsFor(L(300), [{ id: 'p', cents: 100 }, { id: 'q', cents: 200 }]), [{ id: 'p', cents: 100 }, { id: 'q', cents: 200 }]);
  assert.equal(P.billsFor(L(250), [{ id: 'p', cents: 100 }, { id: 'q', cents: 200 }]), null, 'many bills: only the exact total');
});
