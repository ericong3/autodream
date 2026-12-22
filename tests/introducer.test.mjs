// Introducer (who brought the buyer): paid and booked like the spotter, on its own bill `intro-<carId>`.
// Checks the links: bill, books, payslip, profit, change / remove, locks — and that the spotter is never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const load = async (p) => {
  const out = await build({ entryPoints: [fileURLToPath(new URL(p, import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent', external: ['@supabase/*'] });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};
const S = await load('../src/lib/spotterBill.ts');
const P = await load('../src/utils/payrollMonth.ts');
const G = await load('../src/utils/generatePayments.ts');
const F = await load('../src/lib/staffPayFollowsCar.ts');
const I = await load('../src/lib/introducer.ts');

const agents = [{ id: 'a1', name: 'AHMAD LUTFI', bank: 'Maybank', bankAccount: '123', createdAt: 'x' }, { id: 'a9', name: 'SPOTTER AGENT', bank: 'CIMB', bankAccount: '9', createdAt: 'x' }];
const users = [{ id: 'u1', name: 'VOON', role: 'salesperson', bankName: 'CIMB', bankAccountNumber: '9', employmentType: 'freelance' }, { id: 'u2', name: 'YEO', role: 'salesperson' }];
const sold = { id: 'j-sold', sourceType: 'car_sold', sourceId: 'c1', date: '2026-12-10', lines: [], voided: false };
const spot = { sourceType: 'external', externalSalesmanId: 'a9', sourceCommission: 300 };
const introA = { introducerType: 'external', introducerAgentId: 'a1', introducerCommission: 500 };
const introU = { introducerType: 'internal', introducerUserId: 'u1', introducerCommission: 400 };
const car = (x = {}) => ({ id: 'c1', year: 2024, make: 'Perodua', model: 'Bezza', carPlate: 'VNT1', status: 'delivered', purchasePrice: 30000, sellingPrice: 40000, dateAdded: '2026-11-01', carInDate: '2026-11-02', assignedSalesperson: 'u2', finalDeal: { dealPrice: 40000, submittedAt: '2026-12-10T12:00:00Z', bank: 'Cash' }, ...x });
const plan = (before, after, payments = [], journalEntries = [sold], saved = new Set()) =>
  S.introducerBillPlan({ before, after, payments, journalEntries, users, agents, savedBillIds: saved, actorId: 'dir', today: '2026-12-22' });
const spotBill = { id: 's1', type: 'source_commission', carId: 'c1', recipientType: 'external_salesman', recipientId: 'a9', recipientName: 'SPOTTER AGENT', amount: 300, status: 'pending' };
const spotEntry = { id: 'j-spot', sourceType: 'source_commission', sourceId: 'c1', carId: 'c1', date: '2026-12-10', lines: [], voided: false };

test('picker value ↔ car fields', () => {
  assert.deepEqual(I.introFields('a:a1', 500), { introducerType: 'external', introducerAgentId: 'a1', introducerUserId: undefined, introducerCommission: 500 });
  assert.deepEqual(I.introFields('', 500), { introducerType: undefined, introducerUserId: undefined, introducerAgentId: undefined, introducerCommission: undefined });
  assert.equal(I.introPick(car(introU)), 'u:u1');
  assert.equal(I.introPick(car(introA)), 'a:a1');
});

test('outside agent at delivery: own intro- bill, spotter bill still made, profit counts both', () => {
  const bills = G.collectMissingPayments({ cars: [car({ ...spot, ...introA })], payments: [], users, externalSalesmen: agents, dealers: [], customers: [], repairs: [] });
  const intro = bills.find((b) => b.id === 'intro-c1'), sp = bills.find((b) => b.type === 'source_commission' && b.id !== 'intro-c1');
  assert.deepEqual([intro.type, intro.recipientId, intro.recipientName, intro.amount, intro.status], ['source_commission', 'a1', 'AHMAD LUTFI', 500, 'pending']);
  assert.ok(sp && sp.recipientId === 'a9' && sp.amount === 300, 'spotter bill made too');
  const b = G.calcCarNetProfitBreakdown(car({ ...spot, ...introA }), [], []);
  assert.equal(b.introducerCommission, 500);
  assert.equal(G.carPageProfit(car({ ...spot, ...introA }), [], []), 40000 - 30000 - 300 - 500 - G.calcCarNetProfitBreakdown(car(), [], []).commission);
});

test('our salesperson: payslip line in the sale month; Confirm makes intro- bill and books keyed to it', () => {
  const c = car({ ...spot, ...introU });
  const lines = P.carPayLines(c, [], []);
  const l = lines.find((x) => x.kind === 'introducer');
  assert.deepEqual([l.key, l.userId, l.amount, l.month], ['introducer:c1', 'u1', 400, '2026-12']);
  const draft = { month: '2026-12', people: [{ userId: 'u1', lines: [l] }] };
  const bills = P.collectConfirmBills({ month: '2026-12', draft, users, cars: [c], customers: [], payments: [spotBill] });
  const ib = bills.find((b) => b.id === 'intro-c1');
  assert.deepEqual([ib.type, ib.recipientId, ib.amount], ['source_commission', 'u1', 400], 'spotter bill on the car does not block it');
  const je = P.collectPayrollJournal({ month: '2026-12', bills: [ib], users, cars: [c], journalEntries: [spotEntry], createdBy: 'dir', today: '2026-12-22' });
  assert.equal(je.length, 1, 'spotter entry on the car does not stop the introducer entry');
  assert.deepEqual([je[0].sourceType, je[0].sourceId, je[0].lines[0].accountId, je[0].lines[0].debit], ['source_commission', 'intro-c1', 'acct-exp-source-comm', 400]);
});

test('added after delivery → bill + books; change → bill follows, only its own entry voided; remove → gone', () => {
  const add = plan(car(spot), car({ ...spot, ...introA }), [spotBill], [sold, spotEntry]);
  assert.equal(add.kind, 'add');
  assert.deepEqual([add.bill.id, add.bill.amount, add.entry.sourceId, add.entry.date], ['intro-c1', 500, 'intro-c1', '2026-12-10']);
  const ib = { ...add.bill };
  const ie = { ...add.entry, voided: false };
  const ch = plan(car({ ...spot, ...introA }), car({ ...spot, ...introA, introducerCommission: 800 }), [spotBill, ib], [sold, spotEntry, ie]);
  assert.equal(ch.kind, 'change');
  assert.deepEqual(ch.voidIds, [ie.id], 'spotter entry never voided');
  assert.equal(ch.patch.amount, 800);
  const rm = plan(car({ ...spot, ...introA }), car(spot), [spotBill, ib], [sold, spotEntry, ie]);
  assert.deepEqual([rm.kind, rm.bill.id, rm.voidIds], ['remove', 'intro-c1', [ie.id]]);
  // spotter plan ignores the introducer bill
  assert.equal(S.spotterBillPlan({ before: car({ ...spot, ...introA }), after: car({ ...spot, ...introA, sourceCommission: 350 }), payments: [spotBill, ib], journalEntries: [sold, spotEntry, ie], users, agents, savedBillIds: new Set(), actorId: 'd', today: 'x' }).bill.id, 's1');
});

test('paid introducer is locked; not delivered or investor car → nothing', () => {
  const paid = { id: 'intro-c1', type: 'source_commission', carId: 'c1', recipientId: 'a1', recipientName: 'AHMAD LUTFI', amount: 500, status: 'transferred' };
  assert.match(S.introLockProblem(car(introA), car({ ...introA, introducerCommission: 9 }), [paid], new Set()), /introducer can't change/);
  assert.equal(S.introLockProblem(car(introA), car({ ...introA, colour: 'Red' }), [paid], new Set()), null);
  assert.equal(plan(car({ status: 'available' }), car({ ...introA, status: 'available' })), null);
  assert.equal(plan(car({ investorFunded: true }), car({ ...introA, investorFunded: true })), null);
});

test('staff introducer amount changed on the car → its unpaid bill follows (not the spotter)', () => {
  const ib = { id: 'intro-c1', type: 'source_commission', carId: 'c1', recipientType: 'user', recipientId: 'u1', recipientName: 'VOON', amount: 400, status: 'pending' };
  const sp = { ...spotBill, recipientType: 'user', recipientId: 'u2' };
  const fixes = F.staffPayFixes({ car: car({ ...introU, introducerCommission: 450, sourceType: 'internal', sourceSalesmanId: 'u2', sourceCommission: 300 }), customers: [], payments: [ib, sp], savedBillIds: new Set() });
  assert.deepEqual(fixes.map((f) => [f.bill.id, f.to]), [['intro-c1', 450]]);
});
