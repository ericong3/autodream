import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const out = await build({ entryPoints: ['src/components/CarPaperwork.tsx'], bundle: true, format: 'esm', write: false, platform: 'node', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-router-dom'], loader: { '.css': 'empty' },
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /lib\/(investorFinance|companyEvidence|moneyReceived|consignmentFinance)$/ }, (a) => ({ path: a.path, namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const formatCents=(c)=>"RM "+(c/100).toFixed(2);export const prepareProof=async()=>({});export const uploadCompanyEvidence=async()=>{};export const uploadMoneySlip=async()=>{};export const consignmentRequest=async()=>{};export const investorRequest=async()=>{};', loader: 'js' })); } }] });
import { mkdirSync, writeFileSync } from 'node:fs';
const tmp = new URL('../node_modules/.cache/car-paperwork.test.bundle.mjs', import.meta.url);
mkdirSync(new URL('.', tmp), { recursive: true }); writeFileSync(tmp, out.outputFiles[0].text);
const { carPaperRows } = await import(tmp.href);

test('Paperwork on the car: only this car, each with its upload; sent back waits; green card when missing', () => {
  const data = { total: 3, items: [
      { paymentId: 'p1', type: 'repair', status: 'pending', carId: 'c1', car: 'QS1', recipientName: 'Premium Eleven', amountCents: 39000, date: '2026-04-28', needInvoice: true, needReceipt: true },
      { paymentId: 'p2', type: 'repair', status: 'pending', carId: 'c2', car: 'QS2', recipientName: 'X', amountCents: 100, date: null, needInvoice: true, needReceipt: false },
      { paymentId: 'p4', type: 'loan_disbursement', status: 'transferred', carId: 'c1', car: 'QS1', recipientName: 'HLB', amountCents: 2800000, date: '2026-05-15', needInvoice: true, needReceipt: false },
      { paymentId: 'p3', type: 'misc_cost', status: 'transferred', carId: 'c1', car: 'QS1', recipientName: null, amountCents: 5000, date: null, needInvoice: false, needReceipt: true }],
    agreements: [], moneyWithoutSlip: [{ id: 'm1', carId: 'c1', car: 'QS1', amountCents: 50000, receivedOn: '2026-04-06', bankName: 'Public Bank', note: 'Tally · bank line 06 Apr 2026' }],
    open: [{ id: 'r1', paymentId: 'p3', moneyId: null, carId: 'c1', car: 'QS1', label: 'misc cost', reason: 'duplicate', raisedBy: null, raisedAt: '' }], answered: [] };
  const rows = carPaperRows({ id: 'c1', greenCard: '' }, data, () => {});
  assert.deepEqual(rows.map((r) => [r.group, r.title, r.needs.map((n) => n.label)]), [
    ['Bills', 'repair · Premium Eleven', ['Invoice', 'Slip']],
    ['Loan', 'loan disbursement · HLB', ['Disbursement summary']],
    ['Money received', 'Money received', ['Slip']],
    ['Car papers', 'Green card', ['Photo']],
    ['Sent back', 'misc cost', []]]);
  assert.equal(carPaperRows({ id: 'c1', greenCard: 'x.jpg' }, { ...data, items: [], moneyWithoutSlip: [], open: [] }, () => {}).length, 0);
});

test('Paperwork on an investor car: investor bills with no invoice ask for one', () => {
  const data = { total: 0, items: [], agreements: [], moneyWithoutSlip: [], open: [], answered: [] };
  const bill = { id: 'b1', category: 'other', purpose: 'Petrol', payee: 'Shell', amountCents: 7200, paidCents: 0, state: 'pending', createdAt: '2026-12-22', reviewedAt: null, documents: [] };
  const rows = carPaperRows({ id: 'c1', greenCard: 'x.jpg' }, data, () => {}, [bill]);
  assert.deepEqual(rows.map((r) => [r.group, r.title, r.needs.map((n) => n.label)]), [['Investor bills', 'Petrol · Shell', ['Invoice']]]);
});
