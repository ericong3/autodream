// Disposable local database only. Change a car bill's amount (Director, reason, no invoice):
// bill + repair / car cost + books change together; a part-paid bill becomes paid on its bank date;
// Tally Undo still puts it back; the change is logged; blocked cases.
// node tests/bill-amount-change-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']);
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)).sort()){
  const s=readFileSync(new URL(n,dir),'utf8');const r=await db.exec(n>='20261218'&&n!=='20261222040000_bill_amount_change.sql'?s.split('-- Check:')[0]:s);if(n==='20261222040000_bill_amount_change.sql')assert.equal(r.at(-1).rows[0].ok,true,'check');
 }
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both'),('a','Ann','a',$1,'admin','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true),('a','Ann','a',$1,'admin','both','active',true)",[pw]);
 const one=async(s,p)=>(await db.query(s,p)).rows[0];
 const call=async(actor,action,data)=>(await db.query('select uc_bill_amount_action($1,$2,$3) r',[actor,action,data])).rows[0].r;
 const out=async(action,data)=>(await db.query('select uc_tally_out_action($1,$2,$3) r',['d',action,data])).rows[0].r;
 await db.exec('set session_replication_role=replica');
 await db.exec(`insert into cars(id,make,model,year,status,car_plate,misc_costs) values
  ('c1','Perodua','Alza',2019,'delivered','QAA8563K','[{"id":"m1","description":"Tow","amount":300}]'),('cinv','Proton','X70',2021,'available','QS9','[]')`);
 await db.exec("update cars set investor_id='inv1' where id='cinv'");
 await db.exec("insert into repairs(id,car_id,type_of_repair,status,actual_cost) values('r1','c1','Body paint','done',2200)").catch(async()=>{await db.exec("insert into repairs(id,car_id,status,actual_cost) values('r1','c1','done',2200)");});
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at,repair_job_id,misc_cost_id) values
  ('rp1','repair','pending',2200,'c1','workshop','w','Min Shin','2026-02-01','r1',null),
  ('mc1','misc_cost','pending',300,'c1','merchant','m','Tow Co','2026-02-01',null,'m1'),
  ('pd1','repair','transferred',100,'c1','workshop','w','Paid Co','2026-02-01',null,null),
  ('iv1','repair','pending',90,'cinv','workshop','w','Inv Co','2026-02-01',null,null)`);
 await db.exec(`insert into journal_entries(id,date,description,lines,source_type,source_id,car_id,created_by) values
  ('j-rp1','2026-02-01','Repair bill','[{"accountId":"acct-cogs-own","debit":2200,"credit":0},{"accountId":"acct-ap","debit":0,"credit":2200}]','repair','rp1','c1','d')`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 await db.exec("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values('L1','u1','2026-02-04','MIN SHIN',2120,'debit','unmatched')");
 await db.exec('set session_replication_role=origin');
 const st=async id=>(await one('select status,(amount::numeric)::float8::text a,transferred_at::date::text d from payments where id=$1',[id]));
 // Tally: bank 2,120 on a 2,200 bill = part paid.
 const ans=(await out('out_mark',{lineId:'L1',kind:'car',bills:[{id:'rp1',cents:212000}]})).answer;
 assert.equal((await st('rp1')).status,'pending');
 // Only the Director; a reason; not less than paid; not other bills.
 await assert.rejects(()=>call('a','bill_amount',{paymentId:'rp1',amountCents:212000,reason:'Discount'}),/NOT_ALLOWED/);
 await assert.rejects(()=>call('d','bill_amount',{paymentId:'rp1',amountCents:212000,reason:''}),/REASON_REQUIRED/);
 await assert.rejects(()=>call('d','bill_amount',{paymentId:'rp1',amountCents:200000,reason:'Discount'}),/LESS_THAN_PAID/);
 await assert.rejects(()=>call('d','bill_amount',{paymentId:'pd1',amountCents:5000,reason:'Discount'}),/BILL_ALREADY_PAID/);
 await assert.rejects(()=>call('d','bill_amount',{paymentId:'iv1',amountCents:5000,reason:'Discount'}),/BILL_OWN_PAGE/);
 await assert.rejects(()=>call('d','bill_amount',{paymentId:'rp1',amountCents:220000,reason:'Discount'}),/NO_CHANGE/);
 // 2,200 → 2,120: bill, repair and books change; now fully paid on the bank date.
 const r=await call('d','bill_amount',{paymentId:'rp1',amountCents:212000,reason:'Discount RM 80'});
 assert.deepEqual(await st('rp1'),{status:'transferred',a:'2120',d:'2026-02-04'});
 assert.equal(Number((await one("select actual_cost from repairs where id='r1'")).actual_cost),2120);
 assert.deepEqual(r.journal.lines.map(l=>[l.accountId,Number(l.debit),Number(l.credit)]),[['acct-ap',80,0],['acct-cogs-own',0,80]]);
 assert.equal(r.change.made_paid,true);
 const ap=Number((await one("select coalesce(sum((l->>'credit')::numeric-(l->>'debit')::numeric),0) s from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where not coalesce(j.voided,false) and l->>'accountId'='acct-ap' and (j.source_id='rp1' or j.id='"+r.journal.id+"')")).s);
 assert.equal(ap,0,'pay owed on the bill is 0');
 // Log.
 const log=(await call('d','bill_changes',{carId:'c1'})).changes;
 assert.equal(log.length,1);assert.equal(log[0].beforeCents,220000);assert.equal(log[0].afterCents,212000);assert.equal(log[0].reason,'Discount RM 80');assert.equal(log[0].by,'Eric');
 await assert.rejects(()=>db.exec("update uc_bill_amount_changes set reason='x'"),/./,'log cannot be changed');
 // Tally Undo puts the bill back to pay.
 await out('out_undo',{id:ans.id});
 assert.equal((await st('rp1')).status,'pending');
 // Car cost bill (misc): the car cost line changes too, still to pay.
 await call('d','bill_amount',{paymentId:'mc1',amountCents:35000,reason:'Extra tow km'});
 assert.equal((await st('mc1')).a,'350');assert.equal((await st('mc1')).status,'pending');
 const misc=(await one("select misc_costs from cars where id='c1'")).misc_costs;
 assert.equal(Number(misc.find(m=>m.id==='m1').amount),350);
 console.log('PASS bill amount change: bill + repair/cost + books together, part-paid → paid on bank date, Tally Undo puts it back, logged, blocked cases');
}finally{await db.close();}
