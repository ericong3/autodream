import test from 'node:test';
import assert from 'node:assert/strict';
import { buyerOf, carInfoRows, dealerSaleOf, phoneLink, repairDetail } from '../src/lib/soldCarPage.ts';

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
