import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const load = async (f) => { const out = await build({ entryPoints: [fileURLToPath(new URL(f, import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent', define: { 'import.meta.env': '{}' } }); return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')); };
const C = await load('../src/lib/tallyCost.ts');
const G = await load('../src/utils/generatePayments.ts');

const car = (x = {}) => ({ id: 'c1', carPlate: 'QAA8563K', status: 'in_stock', ...x });
const base = (x = {}) => ({ car: car(), cents: 9571, name: 'Petrol for Alza', type: 'Petrol', shop: '', date: '2026-01-20', lineId: 'L1', actorId: 'dir', id: 'm9', entryId: 'e9', ...x });
const fake = (fail = {}) => {
  const log = [], costs = new Map(), entries = [];
  return { log, costs, entries, deps: {
    addMiscCost: async (carId, m) => { log.push('addCost'); if (fail.add) return false; costs.set(m.id, m); return true; },
    deleteMiscCost: async (carId, id) => { log.push('delCost'); if (fail.del) return false; costs.delete(id); return true; },
    addJournalEntry: async (e) => { log.push('addEntry'); if (fail.entry) throw new Error('x'); entries.push(e); },
    voidJournalEntry: async (id) => { log.push('void'); entries.find((e) => e.id === id).voided = true; },
    restoreJournalEntry: async (id) => { log.push('restore'); entries.find((e) => e.id === id).voided = false; },
  } };
};

test('a cost added in Tally: on the car as paid that day (no bill), books entry cost / bank on the bank date', () => {
  const { misc, entry } = C.tallyCostRecords(base());
  assert.deepEqual([misc.description, misc.amount, misc.category, misc.merchant, misc.paidOn, misc.tallyLineId], ['Petrol for Alza', 95.71, 'Petrol', undefined, '2026-01-20', 'L1']);
  assert.deepEqual([entry.date, entry.sourceType, entry.sourceId, entry.carId, entry.lines.map((l) => [l.accountId, l.debit, l.credit])],
    ['2026-01-20', 'tally_cost', 'm9', 'c1', [['acct-inv-own', 95.71, 0], ['acct-bank-operating', 0, 95.71]]]);
  // A sold car: the cost goes to cost of sales. A shop name is kept.
  const sold = C.tallyCostRecords(base({ car: car({ status: 'delivered' }), shop: ' Shell ' }));
  assert.equal(sold.entry.lines[0].accountId, 'acct-cogs-own');
  assert.equal(sold.misc.merchant, 'Shell');
  // Paid already: it never gets a bill (no double pay), even with a shop.
  assert.equal(G.collectMissingPayments({ cars: [{ ...car(), miscCosts: [sold.misc] }], customers: [], repairs: [], users: [], externalSalesmen: [], dealers: [], workshops: [], merchants: [], payments: [] }).filter((p) => p.type === 'misc_cost').length, 0);
});

test('add: the books entry failing takes the cost back off; investor cars are refused', async () => {
  const f = fake({ entry: true });
  await assert.rejects(C.addTallyCost(base(), f.deps), /taken off QAA8563K/);
  assert.deepEqual([f.log, f.costs.size], [['addCost', 'addEntry', 'delCost'], 0]);
  const g = fake();
  await assert.rejects(C.addTallyCost(base({ car: car({ investorFunded: true }) }), g.deps), /investor/);
  assert.deepEqual(g.log, []);
});

test('undo: entry cancelled and cost removed; put back restores both; a failed remove changes nothing', async () => {
  const f = fake();
  const misc = await C.addTallyCost(base(), f.deps);
  const back = await C.removeTallyCost(car(), misc, f.entries, 'dir', f.deps);
  assert.deepEqual([f.costs.size, f.entries[0].voided], [0, true]);
  await back();
  assert.deepEqual([f.costs.size, f.entries[0].voided], [1, false]);
  const g = fake({ del: true });
  const m2 = await C.addTallyCost(base(), g.deps);
  await assert.rejects(C.removeTallyCost(car(), m2, g.entries, 'dir', g.deps), /nothing was undone/);
  assert.deepEqual([g.costs.size, g.entries[0].voided], [1, false]);
});
