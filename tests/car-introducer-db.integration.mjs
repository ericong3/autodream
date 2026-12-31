// Disposable local database only. Introducer on the deal: 4 new car columns; the introducer's
// bill (intro-<carId>, source_commission) is paid in Tally exactly like the spotter's, on its own
// books line, and Undo takes it back. The spotter's bill on the same car is not touched.
// node tests/car-introducer-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']);
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<'20261218').sort())await db.exec(readFileSync(new URL(n,dir),'utf8'));
 await db.exec(readFileSync(new URL('20261218000000_tally_pays.sql',dir),'utf8').split('-- Check:')[0]);
 const sql=readFileSync(new URL('20261222020000_car_introducer.sql',dir),'utf8');
 assert.equal((await db.exec(sql)).at(-1).rows[0].ok,true,'columns added');
 assert.equal((await db.exec(sql)).at(-1).rows[0].ok,true,'safe to run twice');
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true)",[pw]);
 const one=async(s,p)=>(await db.query(s,p)).rows[0];
 const call=async(action,data)=>(await db.query('select uc_tally_out_action($1,$2,$3) r',['d',action,data])).rows[0].r;
 await db.exec("set session_replication_role=replica");
 await db.exec("insert into cars(id,make,model,year,status,car_plate,misc_costs) values('c1','Perodua','Bezza',2025,'delivered','VNT1','[]')");
 await db.exec("set session_replication_role=origin");
 // Saved on a delivered car, triggers on.
 await db.exec("update cars set introducer_type='external',introducer_agent_id='a1',introducer_commission=500 where id='c1'");
 assert.deepEqual(await one("select introducer_type t,introducer_agent_id a,introducer_commission::text c from cars where id='c1'"),{t:'external',a:'a1',c:'500.00'});
 await assert.rejects(db.exec("update cars set introducer_type='friend' where id='c1'"),/introducer_type_check/);
 await assert.rejects(db.exec("update cars set introducer_commission=-1 where id='c1'"),/introducer_commission_check/);
 await db.exec("set session_replication_role=replica");
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values
  ('intro-c1','source_commission','pending',500,'c1','external_salesman','a1','AHMAD LUTFI','2026-12-10'),
  ('s1','source_commission','pending',300,'c1','external_salesman','a9','SPOTTER','2026-12-10')`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 await db.exec("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values('L1','u1','2026-12-12','x',500,'debit','unmatched')");
 await db.exec("set session_replication_role=origin");
 const r=await call('out_mark',{lineId:'L1',kind:'car',bills:[{id:'intro-c1',cents:50000}]});
 const st=async id=>(await one("select status,uc_company_paid_cents(id) paid from payments where id=$1",[id]));
 assert.deepEqual([(await st('intro-c1')).status,Number((await st('intro-c1')).paid)],['transferred',50000],'paid on the bank date');
 assert.equal((await st('s1')).status,'pending','spotter bill untouched');
 const j=await one("select source_type,source_id,date::text d from journal_entries where source_id='intro-c1' and not coalesce(voided,false)");
 assert.deepEqual([j.source_type,j.source_id,j.d],['source_commission_paid','intro-c1','2026-12-12'],'books: paid line for the introducer bill');
 await call('out_undo',{id:r.id??r.answer?.id??(await one("select id from uc_tally_out where line_id='L1'")).id});
 assert.equal((await st('intro-c1')).status,'pending','Undo: back to be paid');
 assert.equal(Number((await one("select count(*) n from journal_entries where source_id='intro-c1' and not coalesce(voided,false)")).n),0,'Undo: books line gone');
 console.log('PASS car introducer: columns + checks; introducer bill paid in Tally like the spotter, own books line, Undo takes it back');
}finally{await db.close();}
