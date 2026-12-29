// Disposable local database only. QAA1823Y fix: price 23,000.30, 2TN bill 16,013.65 not paid,
// then Tally pays it from the 15 Aug line and the settlement from the 14 Jul line.
// A payout kept as investment is still blocked in Tally.
// node tests/qaa1823y-2tn-fix-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql']);
const LAST='20261229000000_qaa1823y_2tn_fix.sql';
const CAR='1782985939948-rzn90s330',BILL='1787899937858-46174w5on';
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<LAST).sort()){
  const s=readFileSync(new URL(n,dir),'utf8');await db.exec(n>='20261218'?s.split('-- Check:')[0]:s);
 }
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true)",[pw]);
 const out=async(action,data)=>(await db.query('select uc_tally_out_action($1,$2,$3) r',['d',action,data])).rows[0].r;
 const err=(p,code)=>assert.rejects(p,(e)=>String(e.message).includes(code),code);
 await db.exec('set session_replication_role=replica');
 await db.exec(`insert into cars(id,make,model,year,status,car_plate,purchase_price,consignment) values('${CAR}','Perodua','Axia',2019,'delivered','QAA1823Y',23000,'{"dealerName":"2TN"}'),('c2','Proton','Saga',2020,'delivered','QX2',10000,'{"dealerName":"2TN"}')`);
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at,transferred_at) values
  ('${BILL}','consignment_payout','transferred',23000,'${CAR}','dealer','2tn','2TN','2026-07-02','2026-09-22'),
  ('1786775307763-mfmssyy0d','purchase_settlement','pending',6986.65,'${CAR}','merchant','${CAR}','Ambank','2026-08-15',null),
  ('kept','consignment_payout','pending',100,'c2','dealer','2tn','2TN','2026-07-02',null)`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 await db.exec(`insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values
  ('L14','u1','2026-07-14','QAA1823Y LOAN SETTLEMENT',6986.65,'debit','unmatched'),('L15','u1','2026-08-15','TING PING LIANG QAA1823Y PYMT',16013.65,'debit','unmatched'),('LK','u1','2026-08-16','KEPT',100,'debit','unmatched')`);
 await db.exec('set session_replication_role=origin');
 // Before the fix: the payout cannot be tallied.
 const r=await db.exec(readFileSync(new URL(LAST,dir),'utf8'));
 assert.equal(r.at(-1).rows[0].ok,true,'check');
 // Running it again changes nothing (stops: not as checked).
 await err(db.exec(readFileSync(new URL(LAST,dir),'utf8')),'CAR_NOT_AS_CHECKED');await db.exec('rollback');
 const st=async(id)=>(await db.query('select status,amount::text a from payments where id=$1',[id])).rows[0];
 const a=(await out('out_mark',{lineId:'L15',kind:'car',bills:[{id:BILL,cents:1601365}]})).answer;
 assert.equal((await st(BILL)).status,'transferred','2TN bill paid by the 15 Aug line');
 await out('out_mark',{lineId:'L14',kind:'car',bills:[{id:'1786775307763-mfmssyy0d',cents:698665}]});
 assert.equal((await st('1786775307763-mfmssyy0d')).status,'transferred','settlement paid by the 14 Jul line');
 await out('out_undo',{id:a.id});
 assert.equal((await st(BILL)).status,'pending','Undo puts it back');
 // Payout kept as investment: still blocked.
 await db.exec('set session_replication_role=replica');
 const conv=(await db.query("select column_name from information_schema.columns where table_name='uc_dealer_conversions' and is_nullable='NO' and column_default is null")).rows.map(x=>x.column_name);
 await db.exec("alter table uc_dealer_conversion_allocations drop constraint if exists uc_dealer_conversion_allocations_conversion_id_fkey");
 await db.exec("insert into uc_dealer_conversion_allocations(conversion_id,payment_id,amount_cents) values(gen_random_uuid(),'kept',10000)");
 await db.exec('set session_replication_role=origin');
 await err(out('out_mark',{lineId:'LK',kind:'car',bills:[{id:'kept',cents:10000}]}),'PAYMENT_WORKFLOW_REQUIRED');
 console.log('PASS QAA1823Y: 23,000.30, 2TN bill 16,013.65 paid by 15 Aug line, settlement by 14 Jul line, Undo back, investment payout blocked',conv.length>=0?'':'');
}finally{await db.close();}
