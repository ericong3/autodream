import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const out = await build({ entryPoints: ['src/lib/customerMoney.ts'], bundle: true, format: 'esm', write: false, platform: 'node' });
const { boughtCar } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
test('a buyer (deal or delivered) never goes in the bin; a lead can', () => {
  assert.equal(boughtCar({ delivered: true }), true);
  assert.equal(boughtCar({ loanWorkOrder: {} }), true);
  assert.equal(boughtCar({ cashWorkOrder: {} }), true);
  assert.equal(boughtCar({}), false);
});
