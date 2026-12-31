// Disposable local database only. After Tally Pay, a loan-deduction cost saves without papers again,
// a bill can be paid with its invoice to follow, and the slip check stays.
// node tests/bill-paid-rules-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']);
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<'20261218').sort())await db.exec(readFileSync(new URL(n,dir),'utf8'));
 await db.exec(readFileSync(new URL('20261218000000_tally_pays.sql',dir),'utf8').split('-- Check:')[0]);
 await db.exec("set session_replication_role=replica");
 await db.exec("insert into cars(id,make,model,year,status,car_plate,misc_costs) values('c1','Perodua','Bezza',2020,'delivered','VLB1','[]')");
 await db.exec("set session_replication_role=origin");
 // Before the fix: the loan-deduction cost is stopped, as Eric saw.
 await assert.rejects(db.transaction(async(tx)=>{await tx.query("select set_config('autodream.loan_deduction',txid_current()::text||':p1',true),set_config('autodream.company_bank_payment',txid_current()::text||':p1',true)");await tx.query("insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values('p1','misc_cost','transferred',1500,'c1','merchant','m','Bank fee','2026-12-11')");}),/SUPPLIER_INVOICE_REQUIRED/);
 const r=await db.exec(readFileSync(new URL('20261221010000_restore_bill_paid_rules.sql',dir),'utf8'));
 assert.equal(r.at(-1).rows[0].ok,true,'check');
 await db.transaction(async(tx)=>{await tx.query("select set_config('autodream.loan_deduction',txid_current()::text||':p1',true),set_config('autodream.company_bank_payment',txid_current()::text||':p1',true)");await tx.query("insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values('p1','misc_cost','transferred',1500,'c1','merchant','m','Bank fee','2026-12-11')");});
 assert.equal((await db.query("select count(*)::int n from payments where id='p1'")).rows[0].n,1,'loan-deduction cost saved');
 await assert.rejects(db.transaction(async(tx)=>{await tx.query("select set_config('autodream.company_bank_payment',txid_current()::text||':p2',true)");await tx.query("insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values('p2','misc_cost','transferred',1500,'c1','merchant','m','Shell','2026-12-11')");}),/PAYMENT_RECEIPT_REQUIRED/,'other paid bills still need their proof, not the invoice first');
 await db.query("insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values('p3','misc_cost','pending',100,'c1','merchant','m','X','2026-12-11')");
 console.log('PASS bill paid rules: loan-deduction cost saves; invoice can follow; slip check kept');
}finally{await db.close();}
