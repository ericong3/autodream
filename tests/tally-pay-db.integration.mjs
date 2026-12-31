// Disposable local database only. Tally money out = paid: a ticked bill is paid on the bank
// date (books, bank, bill status), Undo takes it all back.
// node tests/tally-pay-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']); // needs the bonus preview, not part of this
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<'20261218').sort())await db.exec(readFileSync(new URL(n,dir),'utf8'));
 await db.exec(readFileSync(new URL('20261218000000_tally_pays.sql',dir),'utf8').split('-- Check:')[0]);
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both'),('s','Voon','s',$1,'salesperson','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true),('s','Voon','s',$1,'salesperson','both','active',true)",[pw]);
 const one=async(s,p)=>(await db.query(s,p)).rows[0];
 let n=0;const req=()=>'tally_pay_req_'+String(++n).padStart(8,'0');
 const call=async(fn,actor,action,data={})=>(await db.query('select '+fn+'($1,$2,$3) result',[actor,action,data])).rows[0].result;
 const out=(action,data)=>call('uc_tally_out_action','d',action,data);
 const bank=(await call('uc_investor_activation','d','save_bank',{name:'Public Bank',openingDate:'2026-11-01',openingCents:10000000,requestId:req()})).bank;
 const balance=async()=>Number((await one('select uc_registered_bank_position($1) b',[bank.id])).b);
 const start=await balance();
 await db.exec("set session_replication_role=replica");
 await db.exec(`insert into cars(id,make,model,year,status,car_plate,misc_costs) values
  ('c1','Toyota','Vios',2020,'available','QS1',$$[{"id":"m1","description":"KM Transport","amount":318},{"id":"m2","description":"Polish","amount":80,"paidOn":"2026-09-01"}]$$),
  ('c2','Honda','City',2019,'delivered','QS2','[]'),('cinv','Proton','X70',2021,'available','QS9','[]')`);
 await db.exec("update cars set investor_id='inv1' where id='cinv'");
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values
  ('p1','repair','pending',300,'c1','workshop','w','Workshop A','2026-09-01'),
  ('p2','misc_cost','pending',100,'c2','merchant','m','Shell','2026-11-02'),
  ('p3','repair','pending',500,'c1','workshop','w','Workshop A','2026-09-02'),
  ('p4','repair','transferred',70,'c1','workshop','w','Workshop A','2026-09-03'),
  ('p5','salesman_commission','pending',400,'c2','user','s','Voon','2026-09-04'),
  ('p6','repair','pending',90,'cinv','workshop','w','Workshop A','2026-09-05')`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 for(const [id,d,amt] of [['L1','2026-09-10',300],['L2','2026-11-05',100],['L3','2026-09-11',200],['L4','2026-09-12',300],['L5','2026-09-13',70],['L6','2026-09-14',400],['L7','2026-09-15',318],['L8','2026-09-16',90],['L9','2026-11-06',80]])
  await db.query("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values($1,'u1',$2,'x',$3,'debit','unmatched')",[id,d,amt]);
 await db.exec("set session_replication_role=origin");
 const pay=async id=>one("select status,uc_company_paid_cents(id) paid,transferred_at from payments where id=$1",[id]);
 const lines=j=>j.lines.map(l=>[l.accountId,Number(l.debit),Number(l.credit)]);

 // 1. Before the bank start: paid, books AP / opening review, no bank money moves.
 let r=await out('out_mark',{lineId:'L1',kind:'car',bills:[{id:'p1',cents:30000}]});
 assert.equal((await pay('p1')).status,'transferred');assert.equal(Number((await pay('p1')).paid),30000);
 assert.equal(String((await pay('p1')).transferred_at.toISOString?.()??(await pay('p1')).transferred_at).slice(0,10),'2026-09-10');
 assert.equal(r.payments[0].status,'transferred');assert.equal(r.journals.length,1);
 assert.deepEqual(lines(r.journals[0]),[['acct-ap',300,0],['acct-opening-review',0,300]]);
 assert.equal(String(r.journals[0].date).slice(0,10),'2026-09-10');
 assert.equal(await balance(),start);
 // Cannot be paid again another way, cannot be deleted.
 await assert.rejects(()=>db.exec("delete from payments where id='p1'"),/BANK_PAYMENT_IMMUTABLE/);
 // Undo: not paid again, books entry cancelled.
 r=await out('out_undo',{id:r.answer.id});
 assert.equal((await pay('p1')).status,'pending');assert.equal(Number((await pay('p1')).paid),0);
 assert.equal(r.journals[0].voided,true);assert.equal(r.payments[0].status,'pending');
 // And again (a second answer on the same line works after Undo).
 r=await out('out_mark',{lineId:'L1',kind:'car',bills:[{id:'p1',cents:30000}]});
 assert.equal((await pay('p1')).status,'transferred');

 // 2. From the bank start: books AP / bank, and the bank balance goes down. Undo puts it back.
 r=await out('out_mark',{lineId:'L2',kind:'car',bills:[{id:'p2',cents:10000}]});
 assert.equal(r.journals[0].lines[1].accountId,'acct-bank-uc-'+(await one("select md5('bank:'||$1) h",[bank.id])).h);
 assert.equal(await balance(),start-10000);
 await out('out_undo',{id:r.answer.id});
 assert.equal(await balance(),start);assert.equal((await pay('p2')).status,'pending');

 // 3. Part paid by two lines: stays to pay until the last part.
 r=await out('out_mark',{lineId:'L3',kind:'car',bills:[{id:'p3',cents:20000}]});
 assert.equal((await pay('p3')).status,'pending');assert.equal(Number((await pay('p3')).paid),20000);
 const r4=await out('out_mark',{lineId:'L4',kind:'car',bills:[{id:'p3',cents:30000}]});
 assert.equal((await pay('p3')).status,'transferred');
 await out('out_undo',{id:r4.answer.id});
 assert.equal((await pay('p3')).status,'pending');assert.equal(Number((await pay('p3')).paid),20000);

 // 4. Already paid: only linked. Staff pay: only linked (payslip).
 r=await out('out_mark',{lineId:'L5',kind:'car',bills:[{id:'p4',cents:7000}]});
 assert.equal(r.journals.length,0);
 r=await out('out_mark',{lineId:'L6',kind:'car',bills:[{id:'p5',cents:40000}]});
 assert.equal(r.journals.length,0);assert.equal((await pay('p5')).status,'pending');

 // 5. A cost on the car with no bill: books car stock / opening review, cost marked paid. Undo takes it off.
 r=await out('out_mark',{lineId:'L7',kind:'car',bills:[{id:'cost:m1',cents:31800}]});
 assert.deepEqual(lines(r.journals[0]),[['acct-inv-own',318,0],['acct-opening-review',0,318]]);
 let m1=(await one("select misc_costs from cars where id='c1'")).misc_costs.find(m=>m.id==='m1');
 assert.equal(m1.paidOn,'2026-09-15');assert.equal(m1.tallyLineId,'L7');
 r=await out('out_undo',{id:r.answer.id});
 m1=(await one("select misc_costs from cars where id='c1'")).misc_costs.find(m=>m.id==='m1');
 assert.equal(m1.paidOn,undefined);assert.equal(r.journals[0].voided,true);
 // A cost already marked paid (added in Tally) keeps its date; from the bank start the bank goes down.
 r=await out('out_mark',{lineId:'L9',kind:'car',bills:[{id:'cost:m2',cents:8000}]});
 assert.equal(await balance(),start-8000);
 await out('out_undo',{id:r.answer.id});
 assert.equal((await one("select misc_costs from cars where id='c1'")).misc_costs.find(m=>m.id==='m2').paidOn,'2026-09-01');
 assert.equal(await balance(),start);

 // 6. Investor car: refused, nothing saved.
 await assert.rejects(()=>out('out_mark',{lineId:'L8',kind:'car',bills:[{id:'p6',cents:9000}]}),/TALLY_INVESTOR_CAR/);
 assert.equal(Number((await one("select count(*) n from uc_tally_out where line_id='L8'")).n),0);

 // History is fixed.
 await assert.rejects(()=>db.exec("delete from uc_tally_out_pays"),/IMMUTABLE/);
 await out('out_mark',{lineId:'L2',kind:'car',bills:[{id:'p2',cents:10000}]});assert.equal(await balance(),start-10000);
 await assert.rejects(()=>db.exec("delete from uc_bank_movements where source_kind='tally_pay'"),/IMMUTABLE/);
 console.log('PASS tally pay: paid on the bank date (books AP/bank or opening review, bank balance), part pay, already paid and staff pay only linked, car cost marked paid, Undo takes it all back, investor car refused, fixed history');
}catch(e){console.error("FAIL",e.message,e.where??"",(e.stack.match(/tally-pay-db[^)]*/)||[])[0]);process.exitCode=1;}finally{await db.close();}
