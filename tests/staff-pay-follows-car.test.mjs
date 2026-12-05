import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as consignmentRules from '../shared/consignmentRules.mjs';
const cache=new Map();
function load(path){
 const url=new URL(path,import.meta.url);if(cache.has(url.href))return cache.get(url.href);
 const module={exports:{}};cache.set(url.href,module.exports);
 const code=ts.transpileModule(readFileSync(url,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,require:n=>n.endsWith('consignmentRules.mjs')?consignmentRules:load(new URL(n+'.ts',url).href),Date,Math,crypto:{randomUUID:()=>String(Math.random())}});
 return module.exports;
}
const {staffPayFixes,applyStaffPayFixes}=load('../src/lib/staffPayFollowsCar.ts');
const car={id:'qs',make:'Honda',model:'City',status:'delivered',sourceType:'internal',sourceSalesmanId:'voon',sourceCommission:1000,dateAdded:'2026-05-14'};
const bill=(over={})=>({id:'b1',type:'source_commission',carId:'qs',recipientType:'user',recipientId:'voon',recipientName:'Voon',amount:500,status:'pending',...over});
const fixes=(o={})=>staffPayFixes({car,customers:[],payments:[bill()],savedBillIds:new Set(),...o});

test('an unpaid staff bill follows the car amount',()=>{
 const f=fixes();assert.equal(f.length,1);assert.equal(f[0].from,500);assert.equal(f[0].to,1000);
});
test('paid, part paid, payroll-saved, outside-salesman, dealer-deal and investor bills never change',()=>{
 assert.equal(fixes({payments:[bill({status:'transferred'})]}).length,0);
 assert.equal(fixes({payments:[bill({bankPaidCents:100})]}).length,0);
 assert.equal(fixes({savedBillIds:new Set(['b1'])}).length,0);
 assert.equal(fixes({payments:[bill({recipientType:'external_salesman'})]}).length,0);
 assert.equal(fixes({payments:[bill({id:'consign-salesman_commission:x'})]}).length,0);
 assert.equal(fixes({car:{...car,investorId:'inv'}}).length,0);
 assert.equal(fixes({payments:[bill({amount:1000})]}).length,0,'already equal');
 assert.equal(fixes({car:{...car,sourceCommission:0}}).length,0,'an empty car amount never zeroes a bill');
});
test('bill and books entry change together; a failure puts everything back',async()=>{
 const calls=[];const entry={id:'j1',sourceType:'source_commission',sourceId:'qs',date:'2026-05-14',lines:[]};
 const deps={journalEntries:[entry],updatePayment:async(id,p)=>calls.push(['bill',id,p.amount]),voidJournalEntry:async id=>calls.push(['void',id]),restoreJournalEntry:async id=>calls.push(['restore',id]),addJournalEntry:async e=>calls.push(['add',e.date,e.lines[0].debit,e.sourceId])};
 assert.equal(await applyStaffPayFixes({car,fixes:fixes(),actorId:'dir'},deps),1);
 assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['bill','b1',1000],['void','j1'],['add','2026-05-14',1000,'qs']]);
 calls.length=0;
 await assert.rejects(applyStaffPayFixes({car,fixes:fixes(),actorId:'dir'},{...deps,addJournalEntry:async()=>{throw new Error('down')}}),/left at RM 500\.00/);
 assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['bill','b1',1000],['void','j1'],['restore','j1'],['bill','b1',500]]);
});

test('Confirm brings an older unpaid bill to the amount and person on Payroll',()=>{
 const {confirmBillFixes}=load('../src/lib/staffPayFollowsCar.ts');
 const users=[{id:'voon',name:'Voon'},{id:'new',name:'New Voon',bankName:'Bank'}];
 const line={kind:'sourcing',carId:'qs',userId:'new',amount:1000,billId:'b1'};
 const f=confirmBillFixes([line],[bill()],users);
 assert.equal(f.length,1);assert.equal(f[0].to,1000);assert.equal(f[0].person.recipientId,'new');
 assert.equal(confirmBillFixes([{...line,userId:'voon',amount:500}],[bill()],users).length,0,'already the same');
 assert.equal(confirmBillFixes([line],[bill({status:'transferred'})],users).length,0,'paid bill never changes');
});
