// Disposable local database only. Catch-up after the late Tally payslip SQL: old answers get paid
// on the bank date; Brandon, two-people lines and lines with a car cost are skipped; a 2nd run does nothing.
// node tests/tally-payslip-catchup-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const LATE='20261218030000_tally_payslip.sql',CATCH='20261222030000_tally_payslip_catchup.sql';
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql',LATE,CATCH,'20261222020000_car_introducer.sql']);
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)).sort()){
  const s=readFileSync(new URL(n,dir),'utf8');await db.exec(n>='20261218'?s.split('-- Check:')[0]:s);
 }
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both'),('s','Voon','s',$1,'salesperson','both'),('f','Fafa','f',$1,'salesperson','both'),('b','Brandon','b',$1,'salesperson','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true)",[pw]);
 const one=async(s,p)=>(await db.query(s,p)).rows[0];
 const out=async(action,data)=>(await db.query('select uc_tally_out_action($1,$2,$3) r',['d',action,data])).rows[0].r;
 await db.exec('set session_replication_role=replica');
 await db.exec(`insert into cars(id,make,model,year,status,car_plate,misc_costs) values('c1','Toyota','Vios',2020,'delivered','QS1','[{"id":"m1","description":"Polish","amount":50}]')`);
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values
  ('a1','salary','pending',1700,null,'user','s','VOON WU HAN','2026-07-30'),('a2','salesman_commission','pending',1500,'c1','user','s','Sammy Voon ','2026-07-30'),
  ('b1','salesman_commission','pending',1000,'c1','user','b','Brandon Goh','2026-05-30'),
  ('f1','salesman_commission','pending',1000,'c1','user','f','Fafa Ho','2026-07-01'),('f2','salesman_commission','pending',1500,'c1','user','s','Nurfaziera','2026-07-01'),
  ('k1','salary','pending',500,null,'user','f','Fafa Ho','2026-06-30')`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 await db.exec(`insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values
  ('L1','u1','2026-08-01','PAY',3200,'debit','unmatched'),('L2','u1','2026-05-31','PAY',1000,'debit','unmatched'),
  ('L3','u1','2026-07-05','PAY',2500,'debit','unmatched'),('L4','u1','2026-06-30','PAY',550,'debit','unmatched')`);
 await db.exec('set session_replication_role=origin');
 // Answered BEFORE the payslip SQL: linked only.
 await out('out_mark',{lineId:'L1',kind:'car',bills:[{id:'a1',cents:170000},{id:'a2',cents:150000}]});
 await out('out_mark',{lineId:'L2',kind:'car',bills:[{id:'b1',cents:100000}]});
 await out('out_mark',{lineId:'L3',kind:'car',bills:[{id:'f1',cents:100000},{id:'f2',cents:150000}]});
 await out('out_mark',{lineId:'L4',kind:'car',bills:[{id:'k1',cents:50000},{id:'cost:m1',cents:5000}]});
 const st=async id=>(await one('select status,transferred_at::date::text d from payments where id=$1',[id]));
 for(const id of ['a1','a2','b1','f1','k1'])assert.equal((await st(id)).status,'pending');
 const costPays=async()=>Number((await one("select count(*) n from uc_tally_out_pays where ref_id='cost:m1' and undone_at is null")).n);
 const costBefore=await costPays();
 await db.exec(readFileSync(new URL(LATE,dir),'utf8'));
 const res=(await db.exec(readFileSync(new URL(CATCH,dir),'utf8'))).at(-1).rows;
 const by=Object.fromEntries(res.map(r=>[r.bank_date,r.result]));
 assert.deepEqual(by,{'2026-05-31':'skipped · Brandon','2026-06-30':'skipped · has a car cost','2026-07-05':'skipped · two people','2026-08-01':'paid'},JSON.stringify(res));
 assert.deepEqual(await st('a1'),{status:'transferred',d:'2026-08-01'});assert.deepEqual(await st('a2'),{status:'transferred',d:'2026-08-01'});
 for(const id of ['b1','f1','f2','k1'])assert.equal((await st(id)).status,'pending',id);
 assert.equal(await costPays(),costBefore,'car cost not booked twice');
 const j=Number((await one("select count(*) n from journal_entries where source_id in ('a1','a2') and source_type like '%_paid'")).n);
 assert.equal(j,2,'books: one paid entry each');
 // Run again: nothing more.
 const again=(await db.exec(readFileSync(new URL(CATCH,dir),'utf8'))).at(-1).rows;
 assert.equal(again.filter(r=>r.result==='paid').length,0);
 assert.equal(Number((await one("select count(*) n from journal_entries where source_id in ('a1','a2') and source_type like '%_paid'")).n),2);
 console.log('PASS tally payslip catch-up: old answers paid on the bank date; Brandon / two people / car cost skipped; run twice = no double');
}finally{await db.close();}
