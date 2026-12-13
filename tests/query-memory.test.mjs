import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';

// The shared-request part of useInvestorQuery: one key asks the server once at a time,
// remembers the answer, and logout forgets it.
const src=readFileSync(new URL('../src/lib/investorFinance.ts',import.meta.url),'utf8');
const part=src.slice(src.indexOf('const queryMemory'),src.indexOf('export function useInvestorQuery'));
const ctx=vm.createContext({Date,Promise,Map});
vm.runInContext(transformSync(part.replace(/export /g,'')+';globalThis.api={shared,forgetQueries,queryMemory};',{loader:'ts'}).code,ctx);
const {shared,forgetQueries,queryMemory}=ctx.api;

test('many boxes with the same key ask the server once',async()=>{
 let calls=0;let open;
 const load=()=>{calls++;return new Promise(r=>{open=r;});};
 const a=shared('car-cases:A',load),b=shared('car-cases:A',load),c=shared('car-cases:A',load);
 open(['x']);
 assert.deepEqual(await Promise.all([a,b,c]),[['x'],['x'],['x']]);
 assert.equal(calls,1);
 assert.deepEqual(queryMemory.get('car-cases:A').data,['x']);
 await shared('car-cases:A',async()=>{calls++;return ['y'];});
 assert.equal(calls,2,'after the answer, a new ask goes to the server again');
});

test('a failed ask is not remembered, and logout forgets everything',async()=>{
 await assert.rejects(shared('k:A',async()=>{throw new Error('down');}));
 assert.equal(queryMemory.has('k:A'),false);
 await shared('k:B',async()=>1);
 forgetQueries();
 assert.equal(queryMemory.size,0);
});
