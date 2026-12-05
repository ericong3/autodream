import test from 'node:test';
import assert from 'node:assert/strict';
import { buyerOf, carInfoRows, coverMoneyOwed, dealerSaleOf, phoneLink, repairDetail } from '../src/lib/soldCarPage.ts';

const car = { carPlate: 'QTS2610', year: 2019, make: 'Perodua', model: 'Alza', variant: '', colour: 'Silver', mileage: 81234, transmission: 'auto',
  currentLocation: 'Sam Hin Auto Service', status: 'sold', dateAdded: '2026-09-02', sellingPrice: 43800, sourceSalesman: '', sourceType: undefined, isStaffSale: false };
const value = (rows, label) => rows.find(([k]) => k === label)?.[1];

test('car info: a workshop is shown only while a repair is running there', () => {
  assert.equal(value(carInfoRows(car, true), 'Where it is'), 'Sam Hin Auto Service');
  assert.equal(value(carInfoRows(car, false), 'Where it is'), 'Showroom');
  assert.equal(value(carInfoRows({ ...car, status: 'delivered' }, true), 'Where it is'), 'Delivered');
});

test('car info: asking price, date added, who brought it in and staff sale', () => {
  const rows = carInfoRows({ ...car, sourceSalesman: ' Ah Keat ', sourceType: 'external', isStaffSale: true }, false);
  assert.equal(value(rows, 'Asking price'), 'RM 43,800.00');
  assert.equal(value(rows, 'Date added'), '2026-09-02');
  assert.equal(value(rows, 'External salesman'), 'Ah Keat');
  assert.equal(value(rows, 'Staff sale'), 'Yes · no commission');
  assert.equal(value(carInfoRows({ ...car, sellingPrice: 0, sourceSalesman: 'Eric', sourceType: 'internal' }, false), 'Asking price'), 'Not set');
  assert.equal(value(carInfoRows({ ...car, sourceSalesman: 'Eric', sourceType: 'internal' }, false), 'Brought in by'), 'Eric');
  assert.equal(value(carInfoRows(car, false), 'Staff sale'), undefined);
});

test('dealer sale: only for cars sent to another dealer, paid only once finished', () => {
  assert.equal(dealerSaleOf({ outgoingConsignment: null, status: 'delivered', moneyReceived: true }), null);
  const oc = { dealer: 'Kar Motor', terms: 'fixed_amount', fixedAmount: 52000 };
  assert.deepEqual(dealerSaleOf({ outgoingConsignment: oc, status: 'sold', moneyReceived: true }),
    { dealer: 'Kar Motor', amount: 52000, finished: false, paid: false, status: 'Not finished' });
  assert.equal(dealerSaleOf({ outgoingConsignment: oc, status: 'delivered', moneyReceived: false }).status, 'Waiting for the dealer to pay');
  assert.equal(dealerSaleOf({ outgoingConsignment: oc, status: 'delivered', moneyReceived: true }).status, 'Dealer has paid');
});

test('repair detail: parts, labour and notes; costs hidden when not allowed', () => {
  const r = { parts: [{ name: ' Brake pad ', cost: 180 }, { name: '', cost: 5 }], labourCost: 60, notes: ' Front only ' };
  assert.deepEqual(repairDetail(r, true), { parts: [{ name: 'Brake pad', cost: 180 }], labour: 60, notes: 'Front only' });
  assert.deepEqual(repairDetail(r, false), { parts: [{ name: 'Brake pad', cost: null }], labour: null, notes: 'Front only' });
  assert.equal(repairDetail({ parts: [], labourCost: 0, notes: '' }, true), null);
});

test('buyer details and phone links', () => {
  assert.equal(buyerOf(null), null);
  assert.equal(buyerOf({ customerName: '  ' }), null);
  assert.deepEqual(buyerOf({ customerName: 'Tan Ah Kow ', customerIc: '900101-14-5555', customerPhone: '012-345 6789' }),
    { name: 'Tan Ah Kow', ic: '900101-14-5555', phone: '012-345 6789', email: '', address: '' });
  assert.equal(phoneLink('012-345 6789'), 'tel:0123456789');
  assert.equal(phoneLink('+60 12-345 6789'), 'tel:+60123456789');
  assert.equal(phoneLink('n/a'), null);
});

import { moneyCheck } from '../src/lib/soldCarPage.ts';
const deal = (o = {}) => ({ priceCents: 40_000_00, addOns: [{ label: 'Insurance', cents: 1_500_00 }, { label: 'Tinted', cents: 300_00 }], totalCents: 41_800_00,
  depositCents: 1_000_00, depositProof: false, downCents: 0, loan: { bank: 'Aeon', cents: 38_000_00 }, trade: null, receiptUploaded: false, refundSent: false, ...o });

test('money in: deposit, loan and down payment add up to the deal, add-ons included', () => {
  const m = moneyCheck(deal(), { customerPaidCents: 0, spareCents: 0, loanIn: true });
  // Loan deal: what the customer pays besides the loan and the booking fee is the down payment.
  assert.deepEqual(m.pieces.map((p) => [p.id, p.label, p.cents, p.state]), [['deposit', 'Deposit', 1_000_00, 'waiting'], ['loan', 'Bank loan · Aeon', 38_000_00, 'in'], ['down', 'Down payment', 2_800_00, 'waiting']]);
  assert.equal(m.expectedCents, 41_800_00);
  assert.equal(m.leftCents, 3_800_00);
  assert.equal(m.allIn, false);
});

test('money in: customer money fills the deposit first, then the balance, never twice', () => {
  const part = moneyCheck(deal(), { customerPaidCents: 1_500_00, spareCents: 0, loanIn: true });
  assert.equal(part.pieces[0].state, 'in');
  assert.equal(part.pieces[2].state, 'part');
  assert.equal(part.pieces[2].inCents, 500_00);
  assert.equal(part.leftCents, 2_300_00);
  const all = moneyCheck(deal(), { customerPaidCents: 1_000_00, spareCents: 2_800_00, loanIn: true });
  assert.equal(all.allIn, true);
});

test('money in: proofs count when no money is recorded; a trade-in is not money', () => {
  const m = moneyCheck(deal({ depositProof: true, receiptUploaded: true, trade: { label: 'Myvi', cents: 2_000_00 } }), { customerPaidCents: 0, spareCents: 0, loanIn: false });
  assert.deepEqual(m.pieces.map((p) => [p.id, p.state]), [['deposit', 'in'], ['loan', 'waiting'], ['trade', 'not_money'], ['down', 'in']]);
  assert.equal(m.pieces[3].cents, 800_00);
  assert.equal(m.leftCents, 38_000_00);
});

test('money in: a loan bigger than the deal means paying the customer back', () => {
  const m = moneyCheck(deal({ depositCents: 0, loan: { bank: 'Aeon', cents: 42_300_00 } }), { customerPaidCents: 0, spareCents: 0, loanIn: true });
  assert.deepEqual(m.pieces.map((p) => [p.id, p.cents, p.state]), [['loan', 42_300_00, 'in'], ['refund', 500_00, 'pay_back']]);
  assert.equal(m.allIn, true);
});

test('money in: add-ons that do not add up to the total show as other add-ons', () => {
  const m = moneyCheck(deal({ totalCents: 42_000_00 }), { customerPaidCents: 0, spareCents: 0, loanIn: true });
  assert.deepEqual(m.addOns.at(-1), { label: 'Other add-ons', cents: 200_00 });
});

test('money in: loan money with deductions pays the loan, not the deposit line', () => {
  // Deposit line RM 2,000 not recorded; RM 53,030 came in for the RM 53,200 loan, RM 170 bank fee taken off.
  const owed = [{ id: 'deposit', leftCents: 2_000_00 }, { id: 'loan', leftCents: 53_200_00 }];
  const entry = { amountCents: 53_030_00, deductionsCents: 170_00, loanPaymentId: 'loan', state: 'to_match' };
  const r = coverMoneyOwed(owed, [entry]);
  assert.deepEqual([...r.covered], ['loan']);
  assert.equal(r.spareCents, 0);
  // Part of the loan stays with the loan; it never fills the deposit.
  const part = coverMoneyOwed(owed, [{ ...entry, amountCents: 30_000_00, deductionsCents: 0 }]);
  assert.deepEqual([...part.covered], []);
  assert.equal(part.spareCents, 0);
  // A matched record no longer counts here.
  assert.deepEqual([...coverMoneyOwed(owed, [{ ...entry, state: 'matched' }]).covered], []);
});

test('money in: money without a loan link pays the line it matches exactly, the rest in order', () => {
  const owed = [{ id: 'deposit', leftCents: 2_000_00 }, { id: 'loan', leftCents: 53_200_00 }, { id: 'paid', leftCents: 0 }];
  const exact = coverMoneyOwed(owed, [{ amountCents: 53_200_00, state: 'to_match' }]);
  assert.deepEqual([...exact.covered].sort(), ['loan', 'paid']);
  const pool = coverMoneyOwed(owed, [{ amountCents: 1_500_00, state: 'to_match' }, { amountCents: 1_000_00, state: 'to_match' }]);
  assert.deepEqual([...pool.covered].sort(), ['deposit', 'paid']);
  assert.equal(pool.spareCents, 500_00);
});

test('money in: a cash deal keeps Balance; part paid shows what is left', () => {
  const m = moneyCheck(deal({ loan: null, totalCents: 50_000_00, priceCents: 50_000_00, addOns: [], depositCents: 0 }), { customerPaidCents: 25_000_00, spareCents: 0, loanIn: false });
  assert.deepEqual(m.pieces.map((p) => [p.id, p.label, p.state, p.how]), [['balance', 'Balance', 'part', 'RM 25,000.00 to come']]);
  assert.equal(m.leftCents, 25_000_00);
});
