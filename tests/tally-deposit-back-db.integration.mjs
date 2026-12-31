// Disposable local database only. Money in › Deposit back ties to the money-out Deposit it returns.
// node tests/tally-deposit-back-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql']);
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<'20261218').sort())await db.exec(readFileSync(new URL(n,dir),'utf8'));
 for(const n of ['20261218000000_tally_pays.sql','20261218010000_tally_in_money.sql'])await db.exec(readFileSync(new URL(n,dir),'utf8').split('-- Check:')[0]);
 for(const n of ['20261220000000_tally_in_capital.sql','20261220010000_tally_in_link_any.sql','20261220020000_tally_in_link_parts.sql'])await db.exec(readFileSync(new URL(n,dir),'utf8'));
 const r=await db.exec(readFileSync(new URL('20261221000000_tally_deposit_back.sql',dir),'utf8'));
 assert.equal(r.at(-1).rows[0].ok,true,'migration check');
 const r2=await db.exec(readFileSync(new URL('20261221020000_tally_car_deposit.sql',dir),'utf8'));
 assert.equal(r2.at(-1).rows[0].ok,true,'car deposit check');
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true)",[pw]);
 await db.exec("set session_replication_role=replica");
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 for(const [id,d,amt,dir2] of [['O1','2026-03-12',5000,'debit'],['O2','2026-03-13',300,'debit'],['I1','2026-03-20',6000,'credit'],['I2','2026-03-20',2000,'credit'],['I3','2026-03-21',3000,'credit'],['O3','2026-04-01',4000,'debit'],['I4','2026-04-05',4000,'credit']])
  await db.query("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values($1,'u1',$2,'x',$3,$4,'unmatched')",[id,d,amt,dir2]);
 await db.exec(`insert into uc_tally_out(id,line_id,kind,grp,marked_by) values('00000000-0000-4000-8000-0000000000d1','O1','general','Deposit','d'),('00000000-0000-4000-8000-0000000000d2','O2','general','Rent','d'),('00000000-0000-4000-8000-0000000000d3','O3','general','Car deposit','d')`);
 await db.exec("set session_replication_role=origin");
 const mark=(data)=>db.query("select uc_tally_in_action('d','oin_mark',$1::jsonb) r",[data]).then(x=>x.rows[0].r);
 const err=async(p,code)=>{await assert.rejects(p,(e)=>String(e.message).includes(code),code);};
 const dep='00000000-0000-4000-8000-0000000000d1';
 await err(mark({lineId:'I1',kind:'deposit_back',tieId:dep}),'TIE_TOO_SMALL');            // 6,000 back > 5,000 out
 await err(mark({lineId:'I2',kind:'deposit_back',tieId:'00000000-0000-4000-8000-0000000000d2'}),'TIE_NOT_OPEN'); // Rent is no deposit
 const a=(await mark({lineId:'I2',kind:'deposit_back',tieId:dep})).answer;                // 2,000 of 5,000 back
 assert.equal(a.tieId,dep);
 const b=(await mark({lineId:'I3',kind:'deposit_back',tieId:dep})).answer;                // 3,000 more: owes 0
 assert.equal(b.tieId,dep);
 const left=Number((await db.query("select 500000-sum(cents) v from uc_tally_in where tie_id=$1 and undone_at is null",[dep])).rows[0].v);
 assert.equal(left,0,'owes 0');
 await db.query("select uc_tally_in_action('d','oin_undo',$1::jsonb)",[{id:b.id}]);
 await err(mark({lineId:'I1',kind:'deposit_back',tieId:dep}),'TIE_TOO_SMALL');            // 3,000 open again, 6,000 too big
 assert.ok((await mark({lineId:'I3',kind:'deposit_back',tieId:dep})).answer,'re-tie after Undo');
 assert.ok((await mark({lineId:'I1',kind:'deposit_back'})).answer,'deposit back without a tie still allowed');
 assert.equal((await mark({lineId:'I4',kind:'deposit_back',tieId:'00000000-0000-4000-8000-0000000000d3'})).answer.tieId,'00000000-0000-4000-8000-0000000000d3','car deposit back');
 console.log('PASS deposit back (and car deposit): ties to the money-out Deposit, never more than it, owes 0, Undo unties');
}finally{await db.close();}
