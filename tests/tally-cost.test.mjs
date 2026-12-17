import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const load = async (f) => { const out = await build({ entryPoints: [fileURLToPath(new URL(f, import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent', define: { 'import.meta.env': '{}' } }); return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')); };
const C = await load('../src/lib/tallyCost.ts');
const G = await load('../src/utils/generatePayments.ts');

const car = (x = {}) => ({ id: 'c1', carPlate: 'QAA8563K', status: 'in_stock', ...x });
const base = (x = {}) => ({ car: car(), cents: 9571, name: 'Petrol for Alza', type: 'Petrol', shop: '', date: '2026-01-20', lineId: 'L1', actorId: 'dir', id: 'm9', ...x });
const fake = (fail = {}) => {
  const log = [], costs = new Map();
  return { log, costs, deps: {
    addMiscCost: async (carId, m) => { log.push('addCost'); if (fail.add) return false; costs.set(m.id, m); return true; },
    deleteMiscCost: async (carId, id) => { log.push('delCost'); if (fail.del) return false; costs.delete(id); return true; },
  } };
};

test('a cost added in Tally: on the car as paid that day (no bill, so never paid twice); the books entry is made by the server', () => {
  const misc = C.tallyCostMisc(base());
  assert.deepEqual([misc.description, misc.amount, misc.category, misc.merchant, misc.paidOn, misc.tallyLineId], ['Petrol for Alza', 95.71, 'Petrol', undefined, '2026-01-20', 'L1']);
  const shop = C.tallyCostMisc(base({ shop: ' Shell ' }));
  assert.equal(shop.merchant, 'Shell');
  assert.equal(G.collectMissingPayments({ cars: [{ ...car(), miscCosts: [shop] }], customers: [], repairs: [], users: [], externalSalesmen: [], dealers: [], workshops: [], merchants: [], payments: [] }).filter((p) => p.type === 'misc_cost').length, 0);
});

test('add: only the cost on the car (no books entry from the app); investor cars are refused; a failed add says so', async () => {
  const f = fake();
  await C.addTallyCost(base(), f.deps);
  assert.deepEqual([f.log, f.costs.size], [['addCost'], 1]);
  const g = fake();
  await assert.rejects(C.addTallyCost(base({ car: car({ investorFunded: true }) }), g.deps), /investor/);
  assert.deepEqual(g.log, []);
  await assert.rejects(C.addTallyCost(base(), fake({ add: true }).deps), /Could not add the cost to QAA8563K/);
});

test('undo: cost removed; put back adds it again; a failed remove changes nothing', async () => {
  const f = fake();
  const misc = await C.addTallyCost(base(), f.deps);
  const back = await C.removeTallyCost(car(), misc, f.deps);
  assert.equal(f.costs.size, 0);
  await back();
  assert.equal(f.costs.size, 1);
  const g = fake({ del: true });
  const m2 = await C.addTallyCost(base(), g.deps);
  await assert.rejects(C.removeTallyCost(car(), m2, g.deps), /nothing was undone/);
  assert.equal(g.costs.size, 1);
});
