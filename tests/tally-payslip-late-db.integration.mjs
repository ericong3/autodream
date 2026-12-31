// Disposable local database only. The Tally payslip SQL run LATE, on top of everything after it
// (as on the live database on 22 Dec): staff pay answered in Tally is marked paid; the 12 Dec
// director allowance guard is kept; nothing else changes.
// node tests/tally-payslip-late-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const LATE='20261218030000_tally_payslip.sql';
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql',LATE,'20261222020000_car_introducer.sql']);
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)).sort()){
  const s=readFileSync(new URL(n,dir),'utf8');await db.exec(n>='20261218'?s.split('-- Check:')[0]:s);
 }
 const guard=async()=>(await db.query("select pg_get_functiondef('public.director_pay_line_guard()'::regprocedure) d")).rows[0].d;
 assert.match(await guard(),/allowance_payment_id/,'12 Dec allowance guard is live before');
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both'),('s','Voon','s',$1,'salesperson','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true),('s','Voon','s',$1,'salesperson','both','active',true)",[pw]);
 const one=async(s,p)=>(await db.query(s,p)).rows[0];
 const out=async(action,data)=>(await db.query('select uc_tally_out_action($1,$2,$3) r',['d',action,data])).rows[0].r;
 await db.exec('set session_replication_role=replica');
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values
  ('s1','salary','pending',2000,null,'user','s','Voon','2026-01-30'),('s0','salary','pending',2000,null,'user','s','Voon','2025-12-30')`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 await db.exec("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values('P1','u1','2026-01-30','PAY',2000,'debit','unmatched'),('P0','u1','2025-12-30','PAY',2000,'debit','unmatched')");
 await db.exec('set session_replication_role=origin');
 const st=async id=>(await one('select status from payments where id=$1',[id])).status;
 // Before: an answer only links the pay (what Eric sees as orange).
 await out('out_mark',{lineId:'P0',kind:'car',bills:[{id:'s0',cents:200000}]});
 assert.equal(await st('s0'),'pending','before the SQL: linked, not paid');
 const r=await db.exec(readFileSync(new URL(LATE,dir),'utf8'));
 assert.equal(r.at(-1).rows[0].ok,true,'check');
 assert.match(await guard(),/allowance_payment_id/,'allowance guard kept');
 assert.match(await guard(),/uc_tally_out_pays/,'and now also counts Tally pay');
 // After: a new answer pays it on the bank date.
 await out('out_mark',{lineId:'P1',kind:'car',bills:[{id:'s1',cents:200000}]});
 assert.equal(await st('s1'),'transferred','after the SQL: paid');
 assert.equal((await one("select transferred_at::date::text d from payments where id='s1'")).d,'2026-01-30');
 assert.equal(await st('s0'),'pending','old answers are not changed by the SQL');
 console.log('PASS tally payslip late: staff pay answered in Tally is paid; 12 Dec allowance guard kept; old answers untouched');
}finally{await db.close();}
