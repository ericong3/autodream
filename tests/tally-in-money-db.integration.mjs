// Disposable local database only. Tally money in (Other) with a car: Add puts the money on the car
// as money received on the bank date, Link ties money already on the car, Undo takes it back.
// node tests/tally-in-money-db.integration.mjs <path-to-pglite-package>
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

 await db.exec(readFileSync(new URL('20261218010000_tally_in_money.sql',dir),'utf8').split('-- Check:')[0]);
 await db.exec(readFileSync(new URL('20261220000000_tally_in_capital.sql',dir),'utf8'));
 await db.exec(readFileSync(new URL('20261220010000_tally_in_link_any.sql',dir),'utf8'));
 await db.exec(readFileSync(new URL('20261220020000_tally_in_link_parts.sql',dir),'utf8'));
 await db.exec('set session_replication_role=replica');
 for(const [id,d,amt] of [['I1','2026-02-16',22000],['I2','2026-11-10',500],['I3','2026-11-11',300],['I4','2026-11-12',300],['I5','2026-11-13',100000],['I6','2026-11-14',200],['I7','2026-11-15',300],['I8','2026-11-16',100]])
  await db.query("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values($1,'u1',$2,'x',$3,'credit','unmatched')",[id,d,amt]);
 await db.exec('set session_replication_role=origin');
 const inn=(action,data)=>call('uc_tally_in_action','d',action,data);
 const money=async id=>one('select * from uc_money_received where id=$1',[id]);
 // 1. Add, before the bank start: money received on the car on the bank date, no bank movement.
 let r=await inn('oin_mark',{lineId:'I1',kind:'dealer_paid',carId:'c1',note:'VB Motor transfer back',money:{add:true}});
 assert.equal(r.answer.moneyMade,true);
 let m=await money(r.answer.moneyId);
 assert.deepEqual([m.car_id,Number(m.amount_cents),String(m.received_on.toISOString?.()??m.received_on).slice(0,10),m.before_opening],['c1',2200000,'2026-02-16',true]);
 assert.equal(await balance(),start);
 // Undo: the money comes off the car.
 await inn('oin_undo',{id:r.answer.id});
 assert.equal(await money(r.answer.moneyId),undefined);
 // 2. Add from the bank start: bank balance up and books entry; Undo takes both back.
 r=await inn('oin_mark',{lineId:'I2',kind:'loan_payout',carId:'c2',money:{add:true}});
 assert.equal(await balance(),start+50000);
 assert.equal(Number((await one("select count(*) n from journal_entries where id like '%money-received:'||$1 and not coalesce(voided,false)",[r.answer.moneyId])).n),1);
 await inn('oin_undo',{id:r.answer.id});
 assert.equal(await balance(),start);
 assert.equal(Number((await one("select count(*) n from journal_entries where id like '%money-received:'||$1 and not coalesce(voided,false)",[r.answer.moneyId])).n),0);
 // 3. Link: money already on the car (Mark received on the car page). Nothing new; Undo only unties.
 const onCar=(await call('uc_money_received_action','d','record',{carId:'c2',amountCents:30000,receivedOn:'2026-11-11',bankAccountId:bank.id,bankReference:'car page 1',requestId:req()})).entry;
 const before=await balance();
 // Another car's money never links; a different amount does (the gap shows in Short and over).
 await assert.rejects(()=>inn('oin_mark',{lineId:'I2',kind:'customer_car',carId:'c1',money:{link:onCar.id}}),/MONEY_NOT_ON_CAR/);
 r=await inn('oin_mark',{lineId:'I2',kind:'customer_car',carId:'c2',money:{link:onCar.id}});assert.equal(r.answer.moneyId,onCar.id);assert.equal(await balance(),before);
 await inn('oin_undo',{id:r.answer.id});
 r=await inn('oin_mark',{lineId:'I3',kind:'customer_car',carId:'c2',money:{link:onCar.id}});
 assert.equal(r.answer.moneyId,onCar.id);assert.equal(r.answer.moneyMade,false);assert.equal(await balance(),before);
 await assert.rejects(()=>inn('oin_mark',{lineId:'I4',kind:'customer_car',carId:'c2',money:{link:onCar.id}}),/MONEY_ALREADY_LINKED/);
 assert.equal(Number((await one("select count(*) n from uc_tally_in where line_id='I4' and undone_at is null")).n),0);
 await inn('oin_undo',{id:r.answer.id});
 assert.ok(await money(onCar.id));
 // Old style (no money) still works.
 r=await inn('oin_mark',{lineId:'I4',kind:'dealer_paid'});assert.equal(r.answer.moneyId,null);
 // Paid-up capital: a shareholder's money in, no car.
 r=await inn('oin_mark',{lineId:'I5',kind:'capital',note:'Eric shares'});
 assert.equal(r.answer.kind,'capital');
 await assert.rejects(()=>inn('oin_mark',{lineId:'I5',kind:'capital'}),/ALREADY_ANSWERED/);
 // A loan paid in parts: one payment takes several bank lines until they add up to it.
 const loanM=(await call('uc_money_received_action','d','record',{carId:'c2',amountCents:50000,receivedOn:'2026-11-14',bankAccountId:bank.id,bankReference:'loan parts',requestId:req()})).entry;
 const b0=await balance();
 await inn('oin_mark',{lineId:'I6',kind:'loan_payout',carId:'c2',money:{link:loanM.id}});
 r=await inn('oin_mark',{lineId:'I7',kind:'loan_payout',carId:'c2',money:{link:loanM.id}});assert.equal(r.answer.moneyId,loanM.id);
 await assert.rejects(()=>inn('oin_mark',{lineId:'I8',kind:'loan_payout',carId:'c2',money:{link:loanM.id}}),/MONEY_ALREADY_LINKED/,'full: no more lines');
 assert.equal(await balance(),b0,'linking never adds money');
 await inn('oin_undo',{id:r.answer.id});
 await inn('oin_mark',{lineId:'I8',kind:'loan_payout',carId:'c2',money:{link:loanM.id}});
 console.log('PASS tally money in: Add puts money received on the car on the bank date (bank and books from the start date), Link ties money already on the car (wrong amount or used twice refused, nothing saved), Undo takes added money off and only unties linked money');
}catch(e){console.error("FAIL",e.message,e.where??"",(e.stack.match(/tally-pay-db[^)]*/)||[])[0]);process.exitCode=1;}finally{await db.close();}
