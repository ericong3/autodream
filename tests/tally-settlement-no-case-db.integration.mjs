// Disposable local database only. Tally pays a loan settlement on a consignment car with no
// consignment deal (2TN-style); a car WITH a deal still needs the deal; payouts stay blocked.
// node tests/tally-settlement-no-case-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']);
const LAST='20261228010000_tally_settlement_no_case.sql';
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
 await db.exec(`insert into cars(id,make,model,year,status,car_plate,consignment) values
  ('c1','Perodua','Axia',2019,'delivered','QAA1823Y','{"dealerName":"2TN"}'),('c2','Proton','Saga',2020,'delivered','QX1','{"dealerName":"2TN"}')`);
 await db.exec(`insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,created_at) values
  ('s1','purchase_settlement','pending',6986.65,'c1','merchant','c1','Ambank','2026-08-15'),
  ('o1','consignment_payout','pending',100,'c2','dealer','x','2TN','2026-08-15')`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 await db.exec("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values('L1','u1','2026-07-14','QAA1823Y LOAN SETTLEMENT',6986.65,'debit','unmatched'),('L2','u1','2026-07-15','PAYOUT',100,'debit','unmatched')");
 await db.exec('set session_replication_role=origin');
 // No deal: the settlement is paid.
 const a=(await out('out_mark',{lineId:'L1',kind:'car',bills:[{id:'s1',cents:698665}]})).answer;
 assert.equal((await db.query("select status from payments where id='s1'")).rows[0].status,'transferred','settlement paid');
 await out('out_undo',{id:a.id});
 assert.equal((await db.query("select status from payments where id='s1'")).rows[0].status,'pending','Undo puts it back');
 // A consignment payout is still paid through Dealer accounts.
 await err(out('out_mark',{lineId:'L2',kind:'car',bills:[{id:'o1',cents:10000}]}),'PAYMENT_WORKFLOW_REQUIRED');
 // A car WITH a consignment deal: the unlinked settlement is still blocked.
 await db.exec('set session_replication_role=replica');
 await db.exec("insert into customers(id,name,phone) values('cu1','Buyer','0')").catch(()=>{});
 const cols=(await db.query("select column_name,is_nullable,column_default from information_schema.columns where table_name='uc_consignment_cases'")).rows;
 const need=cols.filter(c=>c.is_nullable==='NO'&&c.column_default==null).map(c=>c.column_name);
 const val={car_id:"'c1'",customer_id:"'cu1'",terms:"'fixed_amount'",revenue_cents:'100',loan_cents:'0',lender_cents:'0',dealer:"'{}'",opened_by:"'d'",capital_cents:'100',fixed_cents:'100'};
 for(const c of need)if(!(c in val))val[c]=(cols.find(x=>x.column_name===c),"'x'");
 await db.exec(`insert into uc_consignment_cases(${Object.keys(val).filter(k=>need.includes(k)||k in val).join(',')}) values(${Object.values(val).join(',')})`).catch(async(e)=>{throw new Error('case insert: '+e.message+' need='+need.join(','));});
 await db.exec('set session_replication_role=origin');
 await err(out('out_mark',{lineId:'L1',kind:'car',bills:[{id:'s1',cents:698665}]}),'PAYMENT_WORKFLOW_REQUIRED');
 console.log('PASS settlement no deal: paid in Tally, Undo back; payout and cars with a deal still blocked');
}finally{await db.close();}
