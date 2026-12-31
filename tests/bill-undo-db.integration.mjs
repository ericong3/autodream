// Disposable local database only. Undo repair (bill + repair + books together, logged) and
// Change amount on a consignment car before its deal is approved; locked once approved or paid.
// node tests/bill-undo-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql']);
const LAST='20261231000000_bill_undo_consignment.sql';
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<=LAST).sort()){
  const s=readFileSync(new URL(n,dir),'utf8');const r=await db.exec(n>='20261218'&&n!==LAST?s.split('-- Check:')[0]:s);if(n===LAST)assert.equal(r.at(-1).rows[0].ok,true,'check');
 }
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true)",[pw]);
 const act=async(action,data)=>(await db.query('select uc_bill_amount_action($1,$2,$3) r',['d',action,data])).rows[0].r;
 const err=(p,code)=>assert.rejects(p,(e)=>String(e.message).includes(code),code);
 await db.exec('set session_replication_role=replica');
 await db.exec(`insert into cars(id,make,model,year,status,car_plate,consignment) values('c1','Proton','Persona',2019,'delivered','QM8165F','{"dealerName":"Customer"}'),('c2','Proton','Saga',2020,'delivered','QX2','{"dealerName":"D"}')`);
 await db.exec(`insert into repairs(id,car_id,type_of_repair,location,status,total_cost,actual_cost) values('r1','c1','Exterior','Benry','done',237,237),('r2','c1','Exterior','Benry','done',23,23),('r3','c2','Exterior','Benry','done',50,50)`);
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,repair_job_id,created_at) values
  ('b1','repair','pending',237,'c1','workshop','w','Benry Auto Sdn Bhd','r1','2026-12-31'),('b2','repair','pending',23,'c1','workshop','w','Benry Auto Sdn Bhd','r2','2026-12-31'),('b3','repair','pending',50,'c2','workshop','w','Benry','r3','2026-12-31')`);
 await db.exec(`insert into journal_entries(id,date,description,lines,source_type,source_id,car_id,created_by) values('j1','2026-12-31','Repair recognized','[{"accountId":"acct-inv-own","debit":237,"credit":0},{"accountId":"acct-ap","debit":0,"credit":237}]','repair','b1','c1','d')`);
 await db.exec('set session_replication_role=origin');
 // 1. Undo the double (237): bill, repair gone; books voided; log on the car.
 await err(act('bill_undo',{paymentId:'b1',reason:'x'}),'REASON_REQUIRED');
 const u=await act('bill_undo',{paymentId:'b1',reason:'Keyed twice, 23 is right'});
 assert.equal(u.repairId,'r1');
 assert.equal((await db.query("select count(*)::int n from payments where id='b1'")).rows[0].n,0,'bill gone');
 assert.equal((await db.query("select count(*)::int n from repairs where id='r1'")).rows[0].n,0,'repair gone');
 assert.equal((await db.query("select voided from journal_entries where id='j1'")).rows[0].voided,true,'books voided');
 const log=await act('bill_changes',{carId:'c1'});
 assert.equal(log.undos.length,1);assert.equal(log.undos[0].cents,23700);assert.match(log.undos[0].name,/Exterior · Benry/);
 await err(act('bill_undo',{paymentId:'b1',reason:'again'}),'BILL_NOT_FOUND');
 // 2. Change amount on the consignment car (no deal yet).
 const ch=await act('bill_amount',{paymentId:'b2',amountCents:2500,reason:'Invoice 25'});
 assert.equal(Number(ch.payment.amount),25);
 assert.equal(Number((await db.query("select actual_cost from repairs where id='r2'")).rows[0].actual_cost),25,'repair cost follows');
 // A changed bill cannot be undone (use Change amount).
 await err(act('bill_undo',{paymentId:'b2',reason:'test'}),'BILL_WAS_CHANGED');
 // 2b. Deal opened, not approved yet: undo and change still work.
 await db.exec('set session_replication_role=replica');
 await db.exec("insert into cars(id,make,model,year,status,car_plate,consignment) values('c3','Proton','Iriz',2018,'delivered','QX3','{\"dealerName\":\"D\"}')");
 await db.exec("insert into repairs(id,car_id,type_of_repair,location,status,total_cost,actual_cost) values('r4','c3','Exterior','Benry','done',40,40),('r5','c3','Tyre','Benry','done',60,60)");
 await db.exec("insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,repair_job_id,created_at) values('b4','repair','pending',40,'c3','workshop','w','Benry','r4','2026-12-31'),('b5','repair','pending',60,'c3','workshop','w','Benry','r5','2026-12-31')");
 await db.exec("insert into customers(id,name,phone) values('cu3','Buyer3','0')");
 await db.exec("insert into uc_consignment_cases(car_id,customer_id,terms,capital_cents,fixed_cents,revenue_cents,loan_cents,lender_cents,dealer,opened_by) values('c3','cu3','fixed_amount',100,100,100,0,0,'{}','d')");
 await db.exec('set session_replication_role=origin');
 await act('bill_undo',{paymentId:'b4',reason:'Double'});
 assert.equal((await db.query("select count(*)::int n from payments where id='b4'")).rows[0].n,0,'open deal: undone');
 await act('bill_amount',{paymentId:'b5',amountCents:5500,reason:'Invoice 55'});
 // 3. Deal approved: both locked.
 await db.exec('set session_replication_role=replica');
 await db.exec("insert into customers(id,name,phone) values('cu1','Buyer','0')");
 await db.exec("insert into uc_consignment_cases(car_id,customer_id,terms,capital_cents,fixed_cents,revenue_cents,loan_cents,lender_cents,dealer,opened_by,approved_at,approved_by,settlement) values('c2','cu1','fixed_amount',100,100,100,0,0,'{}','d',now(),'d','{}')");
 await db.exec('set session_replication_role=origin');
 await err(act('bill_undo',{paymentId:'b3',reason:'test'}),'BILL_OWN_PAGE');
 await err(act('bill_amount',{paymentId:'b3',amountCents:6000,reason:'test'}),'BILL_OWN_PAGE');
 // 4. Paid bill: no undo.
 await db.exec('set session_replication_role=replica');
 await db.exec("update payments set status='transferred' where id='b2'");
 await db.exec('set session_replication_role=origin');
 await err(act('bill_undo',{paymentId:'b2',reason:'test'}),'BILL_');
 console.log('PASS bill undo: bill + repair gone, books voided, logged; change amount on consignment car; locked once deal approved or paid');
}finally{await db.close();}
