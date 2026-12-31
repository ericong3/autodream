// Disposable local database only. Money in › Deposit held, then Money out › Deposit given back ties to it.
// node tests/tally-deposit-held-db.integration.mjs <path-to-pglite-package>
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
 for(const n of readdirSync(dir).filter(n=>n>'20261218010000_z'&&n<'20261222'&&n.endsWith('.sql')).sort())await db.exec(readFileSync(new URL(n,dir),'utf8'));
 const r=await db.exec(readFileSync(new URL('20261222000000_tally_deposit_held.sql',dir),'utf8'));
 assert.equal(r.at(-1).rows[0].ok,true,'migration check');
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.query("insert into users(id,name,username,password,role,business_access) values('d','Eric','d',$1,'director','both')",[pw]);
 await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values('d','Eric','d',$1,'director','both','active',true)",[pw]);
 await db.exec("set session_replication_role=replica");
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 for(const [id,d,amt,dr] of [['I1','2026-06-17',30000,'credit'],['O1','2026-06-20',10000,'debit'],['O2','2026-06-25',25000,'debit'],['O3','2026-06-26',20000,'debit']])
  await db.query("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values($1,'u1',$2,'x',$3,$4,'unmatched')",[id,d,amt,dr]);
 await db.exec("set session_replication_role=origin");
 const call=(fn,a,d)=>db.query(`select ${fn}('d',$1,$2::jsonb) r`,[a,d]).then(x=>x.rows[0].r);
 const err=(p,code)=>assert.rejects(p,(e)=>String(e.message).includes(code),code);
 const held=(await call('uc_tally_in_action','oin_mark',{lineId:'I1',kind:'held',note:'Linda Goh'})).answer;
 assert.equal(held.kind,'held');
 const give=(lineId)=>call('uc_tally_out_action','out_mark',{lineId,kind:'general',group:'Deposit given back',tieInId:held.id});
 const a=(await give('O1')).answer;                                   // 10,000 of 30,000 given back
 await err(give('O2'),'TIE_TOO_SMALL');                               // 25,000 > 20,000 still held
 const b=(await give('O3')).answer;                                   // 20,000 more: owes 0
 let ties=(await call('uc_tally_out_action','out_list',{})).heldTies;
 assert.equal(ties.reduce((s,x)=>s+Number(x.cents),0),3000000,'owes 0');
 await err(call('uc_tally_in_action','oin_undo',{id:held.id}),'HAS_MONEY_OUT');
 await err(call('uc_tally_out_action','out_mark',{lineId:'O2',kind:'general',group:'Rent',tieInId:held.id}),'INVALID');
 await call('uc_tally_out_action','out_undo',{id:b.id});
 ties=(await call('uc_tally_out_action','out_list',{})).heldTies;
 assert.equal(ties.length,1,'Undo unties');
 await call('uc_tally_out_action','out_undo',{id:a.id});
 assert.equal((await call('uc_tally_in_action','oin_undo',{id:held.id})).undone,true,'free again: money in can be undone');
 console.log('PASS deposit held: money in held, given back in parts, never more, owes 0, Undo unties, in blocked while tied');
}finally{await db.close();}
