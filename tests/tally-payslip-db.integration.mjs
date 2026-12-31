// Disposable local database only. Tally money out = Pay: a salary bank line pays the person's payslip
// (salary, allowance, commission) on the bank date; two transfers; over = to get back; Undo; Payroll locks.
// node tests/tally-payslip-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']); // needs the bonus preview, not part of this
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<'20261218').sort())await db.exec(readFileSync(new URL(n,dir),'utf8'));
 for(const n of ['20261218000000_tally_pays.sql','20261218010000_tally_in_money.sql','20261218020000_tally_refund.sql','20261218030000_tally_payslip.sql'])await db.exec(readFileSync(new URL(n,dir),'utf8').split('-- Check:')[0]);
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
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values
  ('s1','salary','pending',2000,null,'user','s','Voon','2026-04-30'),('s2','allowance','pending',500,null,'user','s','Voon','2026-04-30'),
  ('s3','salesman_commission','pending',1500,'c2','user','s','Voon','2026-04-30'),('d1','salary','pending',3000,null,'user','d','Eric','2026-04-30')`);
 await db.exec("insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at,bonus_campaign_id,bonus_month) values('b1','campaign_bonus','pending',750,null,'user','s','Voon','2026-04-30',gen_random_uuid(),'2026-04')");
 await db.exec("insert into payroll_months(id,month,mode,total,people,payment_ids,locked_by) values('2026-04','2026-04','confirmed',4000,'[]',array['s1','s2','s3'],'d')");
 for(const [id,d,amt] of [['P1','2026-04-28',4000],['P2','2026-05-28',2500],['P3','2026-05-29',1500],['P4','2026-05-30',3100],['P5','2026-05-31',5000],['P6','2026-06-01',750]])
  await db.query("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values($1,'u1',$2,'PAY',$3,'debit','unmatched')",[id,d,amt]);
 await db.exec('set session_replication_role=origin');
 const st=async id=>(await one('select status from payments where id=$1',[id])).status;
 const lines=j=>j.lines.map(l=>[l.accountId,Number(l.debit),Number(l.credit)]);
 // 1. One transfer = the whole payslip: every line paid on the bank date, books pay owed / bank.
 let r=await out('out_mark',{lineId:'P1',kind:'car',bills:[{id:'s1',cents:200000},{id:'s2',cents:50000},{id:'s3',cents:150000}]});
 for(const id of ['s1','s2','s3'])assert.equal(await st(id),'transferred');
 assert.equal(r.journals.length,3);assert.deepEqual(lines(r.journals[0]).map(x=>x[0]),['acct-ap','acct-opening-review']);
 // Payroll can't be unlocked once paid.
 await assert.rejects(()=>db.exec("delete from payroll_months where id='2026-04'"),/PAYROLL_PAID/);
 // Undo: back to pay.
 await out('out_undo',{id:r.answer.id});
 for(const id of ['s1','s2','s3'])assert.equal(await st(id),'pending');
 // 2. Two transfers: the first pays part, the payslip is paid when the second comes.
 const r1=await out('out_mark',{lineId:'P2',kind:'car',bills:[{id:'s1',cents:200000},{id:'s2',cents:50000}]});
 assert.equal(await st('s1'),'transferred');assert.equal(await st('s3'),'pending');
 await assert.rejects(()=>db.exec("delete from payroll_months where id='2026-04'"),/PAYROLL_PAID/);
 await out('out_mark',{lineId:'P3',kind:'car',bills:[{id:'s3',cents:150000}]});
 assert.equal(await st('s3'),'transferred');
 // 3. Paid too much: the extra is to get back (no pay line gets more than it is).
 const rd=await out('out_mark',{lineId:'P4',kind:'car',bills:[{id:'d1',cents:300000}],overCents:10000,overKind:'back'});
 assert.equal(await st('d1'),'transferred');assert.equal(rd.journals.length,1);assert.equal(Number(rd.journals[0].lines[0].debit),3000);
 // 4. Two people on one line, or a campaign bonus: refused, nothing saved.
 await out('out_undo',{id:rd.answer.id});
 await assert.rejects(()=>out('out_mark',{lineId:'P5',kind:'car',bills:[{id:'d1',cents:300000},{id:'s1',cents:200000}]}),/ONE_PERSON_PER_LINE|BILL_ALREADY_USED/);
 await out('out_undo',{id:r1.answer.id});
 await assert.rejects(()=>out('out_mark',{lineId:'P5',kind:'car',bills:[{id:'d1',cents:300000},{id:'s1',cents:200000}]}),/ONE_PERSON_PER_LINE/);
 assert.equal(await st('d1'),'pending');
 await assert.rejects(()=>out('out_mark',{lineId:'P6',kind:'car',bills:[{id:'b1',cents:75000}]}),/BONUS_PAY_IN_PAYROLL/);
 console.log('PASS tally payslip: one transfer pays the whole payslip on the bank date (books pay owed / bank), Undo puts it back, two transfers part then full, too much = to get back, one person per line, bonus stays in Payroll, Payroll unlock refused once paid');
}catch(e){console.error("FAIL",e.message,e.where??"",(e.stack.match(/tally-pay-db[^)]*/)||[])[0]);process.exitCode=1;}finally{await db.close();}
