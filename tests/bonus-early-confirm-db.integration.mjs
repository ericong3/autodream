// Disposable local database only. Bonus: confirm the current month early; a later delivery shows
// "changed"; Undo confirm removes the pending bonuses and voids the books entry; confirm again.
// Undo is refused once a bonus is paid or the payroll month is confirmed.
// node tests/bonus-early-confirm-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql']);
const LAST='20261231010000_bonus_early_confirm.sql';
try{
 // The fixture has the bonus tables (production shape) but not its functions: add them in order.
 for(const n of ['20261101000000_used_car_bonus_campaigns.sql','20261101020000_bonus_early_commission_units.sql','20261101030000_bonus_payroll_accounting.sql','20261101040000_bonus_payroll_refresh.sql']){
  const sql=readFileSync(new URL(n,dir),'utf8').replaceAll('\r\n','\n');
  for(const m of sql.matchAll(/^(create (?:or replace )?function [\s\S]*?^(?:end )?\$\$;|alter function public\.used_car_bonus_campaign\(text,text,jsonb\) rename to used_car_bonus_campaign_core;)/gm)){
   if(/used_car_bonus_finance_guard\(\)/.test(m[0].split('\n')[0]))continue;
   await db.exec(m[0]);
  }
 }
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)&&n<=LAST).sort()){
  const s=readFileSync(new URL(n,dir),'utf8');const r=await db.exec(n>='20261218'&&n!==LAST?s.split('-- Check:')[0]:s);if(n===LAST)assert.equal(r.at(-1).rows[0].ok,true,'check');
 }
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 for(const [id,role] of [['d','director'],['a','salesperson'],['b','salesperson']]){
  await db.query("insert into users(id,name,username,password,role,business_access) values($1,$1,$1,$2,$3,'both')",[id,pw,role]);
  await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values($1,$1,$1,$2,$3,'both','active',true)",[id,pw,role]);
 }
 const call=async(action,data)=>(await db.query('select used_car_bonus_campaign($1,$2,$3) r',['d',action,data])).rows[0].r;
 const err=(p,code)=>assert.rejects(p,(e)=>String(e.message).includes(code),code);
 let k=0;const key=()=>'bonus-early-request-'+(++k).toString().padStart(4,'0');
 const month=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7);
 const deliver=async(n)=>{await db.exec('set session_replication_role=replica');
  await db.query("insert into cars(id,make,model,year,status,car_plate) values($1,'Perodua','Axia',2020,'delivered',$1)",['car-'+n]);
  await db.query("insert into customers(id,name,phone,interested_car_id,delivered,delivered_at) values($1,'C','0',$1,true,$2)",['car-'+n,month+'-02T04:00:00Z']);
  await db.exec('set session_replication_role=origin');};
 for(let n=1;n<=5;n++)await deliver(n);
 const s=await call('save',{requestId:key(),campaign:{title:'Year-end',startMonth:month,endMonth:month,minimumUnits:5,amountPerUnit:500,participantIds:['a','b']}});
 await call('publish',{requestId:key(),id:s.id,revision:s.revision});
 // 1. Confirm in the current month (used to be refused until the month ended).
 const p=await call('preview',{id:s.id,month});assert.equal(p.units,5);
 const c=await call('confirm_and_post',{id:s.id,month,requestId:key(),previewHash:p.previewHash});
 assert.equal(c.confirmed,true);assert.equal(c.payrollPayments.length,2);
 assert.equal((await call('preview',{id:s.id,month})).changed,false,'nothing changed yet');
 // 2. Another car delivered this month: the confirmed month says changed.
 await deliver(6);
 const p2=await call('preview',{id:s.id,month});
 assert.equal(p2.confirmed,true);assert.equal(p2.units,5,'saved count stays');assert.equal(p2.changed,true);assert.equal(p2.liveUnits,6);assert.equal(Number(p2.livePool),3000);
 // 3. Undo confirm: bonuses gone, books voided, logged; then confirm again with 6.
 const jid=(await db.query("select journal_id from used_car_bonus_payroll_postings")).rows[0].journal_id;
 const u=await call('unconfirm_month',{id:s.id,month});
 assert.equal(u.undone,true);assert.equal(u.confirmed,false);assert.equal(u.units,6);
 assert.equal((await db.query("select count(*)::int n from payments where type='campaign_bonus'")).rows[0].n,0,'bonuses removed');
 assert.equal((await db.query('select voided from journal_entries where id=$1',[jid])).rows[0].voided,true,'books voided');
 assert.equal((await db.query('select count(*)::int n from uc_bonus_unconfirms')).rows[0].n,1,'logged');
 await err(call('unconfirm_month',{id:s.id,month}),'BONUS_NOT_CONFIRMED');
 const c2=await call('confirm_and_post',{id:s.id,month,requestId:key(),previewHash:u.previewHash});
 assert.equal(Number(c2.pool),3000);assert.equal(c2.payrollPayments.length,2);
 // 4. Payroll month confirmed with a bonus inside: no undo.
 const ids=(await db.query("select array_agg(id) a from payments where type='campaign_bonus'")).rows[0].a;
 await db.query("insert into payroll_months(id,month,mode,total,people,payment_ids,locked_by) values($1,$1,'confirmed',3000,'[]',$2,'d')",[month,ids]);
 await err(call('unconfirm_month',{id:s.id,month}),'PAYROLL_LOCKED');
 await db.query('delete from payroll_months where id=$1',[month]);
 // 5. A bonus paid: no undo.
 await db.exec('set session_replication_role=replica');await db.query("update payments set status='transferred' where id=$1",[ids[0]]);await db.exec('set session_replication_role=origin');
 const paid=(await db.query("select count(*)::int n from payments where type='campaign_bonus' and status='transferred'")).rows[0].n;
 if(paid>0)await err(call('unconfirm_month',{id:s.id,month}),'BONUS_PAID');
 console.log('PASS bonus early confirm: current month confirm, changed flag, Undo confirm (bonuses removed, books voided, logged), confirm again; locked payroll'+(paid?' and paid bonus':'')+' refused');
}finally{await db.close();}
