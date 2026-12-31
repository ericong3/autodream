// Disposable local database only. Tally money out: Refund to customer for a car with no refund bill.
// Ticking it makes the refund and pays it on the bank date; Undo takes the payment back.
// node tests/tally-refund-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']); // needs the bonus preview, not part of this
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<'20261218').sort())await db.exec(readFileSync(new URL(n,dir),'utf8'));
 for(const n of ['20261218000000_tally_pays.sql','20261218010000_tally_in_money.sql','20261218020000_tally_refund.sql','20261219000000_tally_refund_bin.sql'])await db.exec(readFileSync(new URL(n,dir),'utf8').split('-- Check:')[0]);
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

 await db.exec('set session_replication_role=replica');
 await db.exec("insert into customers(id,name,interested_car_id,delivered) values('cu1','Mohd Asraf','c2',true),('cu0','Old lead','c2',false)");
 await db.exec("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values('R1','u1','2026-04-24','QS2 REFUND',500,'debit','unmatched'),('R2','u1','2026-11-20','QS2 REFUND',500,'debit','unmatched')");
 await db.exec('set session_replication_role=origin');
 const lines=j=>j.lines.map(l=>[l.accountId,Number(l.debit),Number(l.credit)]);
 const refunds=async()=>(await db.query("select id,status,amount,recipient_name,recipient_id from payments where car_id='c2' and type='customer_refund'")).rows;
 // 1. Before the bank start: refund made for the buyer and paid on the bank date (no bank money moves).
 let r=await out('out_mark',{lineId:'R1',kind:'car',bills:[{id:'refund:c2',cents:50000}]});
 let rf=await refunds();
 assert.equal(rf.length,1);assert.deepEqual([rf[0].status,Number(rf[0].amount),rf[0].recipient_name,rf[0].recipient_id],['transferred',500,'Mohd Asraf','cu1']);
 assert.deepEqual(lines(r.journals[0]),[['acct-customer-refunds',500,0],['acct-opening-review',0,500]]);
 assert.equal(String(r.journals[0].date).slice(0,10),'2026-04-24');
 assert.ok(r.payments.some(p=>p.id===rf[0].id&&p.status==='transferred'),'the new refund comes back to the page');
 // A second one for the same car is refused (tick the one that is there).
 await assert.rejects(()=>out('out_mark',{lineId:'R2',kind:'car',bills:[{id:'refund:c2',cents:50000}]}),/REFUND_EXISTS/);
 // 2. Undo: payment taken back, the refund stays on the car to pay.
 r=await out('out_undo',{id:r.answer.id});
 rf=await refunds();assert.equal(rf.length,1);assert.equal(rf[0].status,'pending');assert.equal(r.journals[0].voided,true);
 // 3. Now it is a normal bill: tick it after the bank start, the bank goes down.
 r=await out('out_mark',{lineId:'R2',kind:'car',bills:[{id:rf[0].id,cents:50000}]});
 assert.equal((await refunds())[0].status,'transferred');assert.equal(await balance(),start-50000);
 // Only the Director; the investor car rule still holds.
 await assert.rejects(()=>call('uc_tally_out_action','s','out_mark',{lineId:'R1',kind:'car',bills:[{id:'refund:c1',cents:100}]}),/NOT_ALLOWED/);
 await assert.rejects(()=>out('out_mark',{lineId:'R1',kind:'car',bills:[{id:'refund:cinv',cents:50000}]}),/TALLY_INVESTOR_CAR/);
 await assert.rejects(()=>out('out_mark',{lineId:'R1',kind:'car',bills:[{id:'refund:c1',cents:50000}]}),/REFUND_NO_BUYER/);
 assert.equal(Number((await one("select count(*) n from payments where car_id='cinv' and type='customer_refund'")).n),0,'nothing left half done');
 // A buyer a salesman put in the bin is still the buyer (the bin is only their follow-up list); a binned old lead loses to them.
 await db.exec("insert into customers(id,name,interested_car_id,delivered,is_trashed,created_at) values('cu8','Binned lead','c1',false,true,now()),('cu9','Symon','c1',true,true,now()-interval '1 day')");
 await out('out_mark',{lineId:'R1',kind:'car',bills:[{id:'refund:c1',cents:50000}]});
 assert.equal((await one("select recipient_id r from payments where car_id='c1' and type='customer_refund'")).r,'cu9','refund goes to the binned buyer');
 console.log('PASS tally refund: Refund to customer is made for the buyer and paid on the bank date (books customer refunds / bank), one per car, Undo leaves it to pay, then it is a normal bill; Director only; investor cars refused with nothing left behind');
}catch(e){console.error("FAIL",e.message,e.where??"",(e.stack.match(/tally-pay-db[^)]*/)||[])[0]);process.exitCode=1;}finally{await db.close();}
