// Disposable local database only. A bill matched to a bank line in Tally no longer asks for a slip;
// Undo in Tally brings the ask back. The invoice is still asked for.
// node tests/bank-line-proof-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']);
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<'20261218').sort())await db.exec(readFileSync(new URL(n,dir),'utf8'));
 for(const n of ['20261218000000_tally_pays.sql','20261218010000_tally_in_money.sql'])await db.exec(readFileSync(new URL(n,dir),'utf8').split('-- Check:')[0]);
 const r=await db.exec(readFileSync(new URL('20261220040000_bank_line_is_proof.sql',dir),'utf8'));
 assert.equal(r.at(-1).rows[0].ok,true,'patch check');
 const r2=await db.exec(readFileSync(new URL('20261220050000_loan_summary.sql',dir),'utf8'));
 assert.equal(r2.at(-1).rows[0].ok,true,'loan patch check');
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true)",[pw]);
 await db.exec("set session_replication_role=replica");
 await db.exec("insert into cars(id,make,model,year,status,car_plate,misc_costs) values('c1','Honda','HRV',2020,'delivered','QTT1','[]')");
 await db.exec("insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values('p1','repair','transferred',600,'c1','workshop','w','Formula Motor','2026-05-23'),('p2','loan_disbursement','transferred',28000,'c1','workshop','hlb','HLB','2026-05-15')");
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 await db.exec("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values('L1','u1','2026-05-23','x',600,'debit','unmatched')");
 await db.exec("set session_replication_role=origin");
 const item=async()=>((await db.query("select uc_company_evidence('d','missing','{}'::jsonb) r")).rows[0].r.items).find(x=>x.paymentId==='p1');
 const cases=async()=>(await db.query("select uc_car_cases() r")).rows[0].r.c1.missingDocs;
 let x=await item();assert.equal(x.needReceipt,true);assert.equal(x.needInvoice,true);assert.equal(await cases(),2);
 await db.exec("set session_replication_role=replica");
 await db.exec(`insert into uc_tally_out(id,line_id,kind,bills,marked_by) values('00000000-0000-4000-8000-000000000001','L1','car','[{"id":"p1","cents":60000}]','d')`);
 await db.exec("set session_replication_role=origin");
 x=await item();assert.equal(x.needReceipt,false,'bank line = proof');assert.equal(x.needInvoice,true,'invoice still asked');
 await db.exec("update uc_tally_out set undone_by='d',undone_at=now()").catch(async()=>{await db.exec("set session_replication_role=replica");await db.exec("update uc_tally_out set undone_by='d',undone_at=now()");await db.exec("set session_replication_role=origin");});
 x=await item();assert.equal(x.needReceipt,true,'Undo brings the slip ask back');
 const loan=async()=>((await db.query("select uc_company_evidence('d','missing','{}'::jsonb) r")).rows[0].r.items).find(x=>x.paymentId==='p2');
 let l=await loan();assert.equal(l.needInvoice,true,'loan asks for the disbursement summary');assert.equal(l.needReceipt,true);
 assert.equal((await db.query("select uc_outgoing_invoice_allowed('p2') v")).rows[0].v,true,'summary upload allowed');
 await db.exec("set session_replication_role=replica");
 await db.exec("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values('L2','u1','2026-05-15','x',28000,'credit','unmatched')");
 await db.exec("insert into uc_tally_in(line_id,kind,car_id,cents,marked_by) values('L2','loan_payout','c1',2800000,'d')");
 await db.exec("set session_replication_role=origin");
 l=await loan();assert.equal(l.needReceipt,false,'loan bank line = no slip');assert.equal(l.needInvoice,true,'summary still asked');
  const r3=await db.exec(readFileSync(new URL('20261222010000_no_slip_asks.sql',dir),'utf8'));
 assert.equal(r3.at(-1).rows[0].ok,true,'no slip asks check');
 x=await item();assert.equal(x.needReceipt,false,'no slip asked at all');assert.equal(x.needInvoice,true,'invoice still asked');
 l=await loan();assert.equal(l.needReceipt,false);assert.equal(l.needInvoice,true,'loan summary still asked');
 console.log('PASS bank line is proof: slip not asked when a bank line is linked; invoice still asked; Undo brings it back');
}finally{await db.close();}
