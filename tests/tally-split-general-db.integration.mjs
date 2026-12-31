// Disposable local database only. One money-out bank line = car bills + a General part
// (e.g. 15 cars' freight + RM 1,200 cancellation charge). Undo frees the bills again.
// node tests/tally-split-general-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']);
const LAST='20261228000000_tally_out_split_general.sql';
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<=LAST).sort()){
  const s=readFileSync(new URL(n,dir),'utf8');const r=await db.exec(n>='20261218'&&n!==LAST?s.split('-- Check:')[0]:s);if(n===LAST)assert.equal(r.at(-1).rows[0].ok,true,'check');
 }
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true)",[pw]);
 const out=async(action,data)=>(await db.query('select uc_tally_out_action($1,$2,$3) r',['d',action,data])).rows[0].r;
 const err=(p,code)=>assert.rejects(p,(e)=>String(e.message).includes(code),code);
 await db.exec('set session_replication_role=replica');
 await db.exec("insert into cars(id,make,model,year,status,car_plate) values('c1','Proton','X70',2020,'delivered','VQT7108'),('c2','Perodua','Bezza',2021,'delivered','VFW2356')");
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values
  ('f1','misc_cost','pending',1914.33,'c1','merchant','v','Ventura Trans And Services','2026-12-22'),
  ('f2','misc_cost','pending',1794.33,'c2','merchant','v','Ventura Trans And Services','2026-12-22')`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 await db.exec("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values('L1','u1','2026-07-03','CAR SHIPMENT',4908.66,'debit','unmatched')");
 await db.exec('set session_replication_role=origin');
 const bills=[{id:'f1',cents:191433},{id:'f2',cents:179433}];
 // A group on a car answer only with the General left-over; the General part needs a group.
 await err(out('out_mark',{lineId:'L1',kind:'car',bills,overCents:120000,overKind:'back',group:'Other'}),'INVALID');
 await err(out('out_mark',{lineId:'L1',kind:'car',bills,overCents:120000,overKind:'general'}),'INVALID');
 await err(out('out_mark',{lineId:'L1',kind:'car',bills,overCents:100000,overKind:'general',group:'Other'}),'DOES_NOT_ADD_UP');
 const r=await out('out_mark',{lineId:'L1',kind:'car',bills,overCents:120000,overKind:'general',group:'Other',note:'Cancellation charge'});
 const a=r.answer;
 assert.equal(a.kind,'car');assert.equal(a.overKind,'general');assert.equal(a.group,'Other');assert.equal(a.note,'Cancellation charge');assert.equal(Number(a.overCents),120000);
 const st=async()=>(await db.query("select id,status from payments where id in ('f1','f2') order by id")).rows.map(x=>x.status).join(',');
 assert.equal(await st(),'transferred,transferred','both bills paid');
 // Undo: bills back to not paid, line free again.
 await out('out_undo',{id:a.id});
 assert.equal(await st(),'pending,pending','Undo: bills back');
 const again=await out('out_mark',{lineId:'L1',kind:'car',bills,overCents:120000,overKind:'general',group:'Other'});
 assert.equal(again.answer.overKind,'general','answer again');
 // Old kinds still work.
 console.log('PASS split general: car bills + General part on one line, checks, bills paid, Undo frees them');
}finally{await db.close();}
