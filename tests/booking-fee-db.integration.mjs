// Disposable local database only. Booking fee: keyed for a customer (car or no car), Director confirms, bank line,
// car change, refund, company keeps, bin lock, and Undo of every step.
// node tests/booking-fee-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
const dir=new URL('../supabase/migrations/',import.meta.url);
// 20261205000000 never reached the live database: run with it too by WITH_EARLY=1 (the new file must work both ways).
const SKIP=new Set(['20261202030000_bonus_skip_investor_cars.sql','20261229000000_qaa1823y_2tn_fix.sql','20261231010000_bonus_early_confirm.sql',...(process.env.WITH_EARLY?[]:['20261205000000_payment_claims_early.sql'])]);
let at='';
try{
 for(const n of readdirSync(dir).filter(n=>/^2026(111[6-9]|112|12)\d*.*\.sql$/.test(n)&&!SKIP.has(n)).sort()){at=n;const sql=readFileSync(new URL(n,dir),'utf8');await db.exec(n<'20261218'?sql:sql.split('-- Check:')[0]);}
 at='20270102010000_booking_fee.sql';
 const res=await db.exec(readFileSync(new URL(at,dir),'utf8'));
 assert.equal(res.at(-1).rows[0].ok,true,'the check row says true');at='';
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 for(const [id,name,role] of [['d','Eric','director'],['s','Voon','salesperson'],['s2','Other','salesperson'],['a','Adm','admin']]){
  await db.query("insert into users(id,name,username,password,role,business_access) values($1,$2,$1,$3,$4,'both')",[id,name,pw,role]);
  await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values($1,$2,$1,$3,$4,'both','active',true)",[id,name,pw,role]);}
 const one=async(s,p)=>(await db.query(s,p)).rows[0];
 let n=0;const req=()=>'booking_req_'+String(++n).padStart(8,'0');
 const call=async(fn,actor,action,data={})=>(await db.query('select '+fn+'($1,$2,$3) result',[actor,action,data])).rows[0].result;
 const bk=async(action,data,actor='d')=>{const r=await call('uc_booking_action',actor,action,data);return r.booking??r;};
 const no=(p,re)=>assert.rejects(p,e=>{assert.match(e.message,re);return true;});
 const bank=(await call('uc_investor_activation','d','save_bank',{name:'Public Bank',openingDate:'2026-11-01',openingCents:10000000,requestId:req()})).bank;
 const balance=async()=>Number((await one('select uc_registered_bank_position($1) b',[bank.id])).b);
 const acct=async id=>Number((await one("select coalesce(sum((l->>'debit')::numeric-(l->>'credit')::numeric),0) b from journal_entries j,jsonb_array_elements(j.lines) l where not coalesce(j.voided,false) and l->>'accountId'=$1",[id])).b);
 const held=()=>acct('acct-money-to-match');
 const start=await balance();
 await db.exec('set session_replication_role=replica');
 await db.exec("insert into cars(id,make,model,year,status,car_plate,misc_costs) values('c1','Toyota','Vios',2020,'available','QS1','[]'),('c2','Honda','City',2019,'available','QS2','[]')");
 await db.exec(`insert into customers(id,name,assigned_sales_id,interested_car_id,booking_fee,lead_status) values
  ('k1','Ali','s',null,null,'follow_up'),('k2','Bala','s','c1',null,'follow_up'),('k3','Old','s','c2',300,'follow_up'),('k4','Chan','s','c1',null,'follow_up'),('k5','Plain','s','c1',null,'contacted')`);
 await db.exec("insert into bank_statement_uploads(id) values('u1')").catch(()=>{});
 for(const [id,d,amt,dir2] of [['I1','2026-12-02',500,'credit'],['I2','2026-12-03',500,'credit'],['I3','2026-12-05',800,'credit'],['O1','2026-12-20',500,'debit'],['O2','2026-12-21',300,'debit'],['O3','2026-12-22',77,'debit'],['I4','2026-09-02',200,'credit'],['O4','2026-12-23',200,'debit']])
  await db.query("insert into bank_transactions(id,upload_id,txn_date,description,amount,direction,status) values($1,'u1',$2,'x',$3,$4,'unmatched')",[id,d,amt,dir2]);
 await db.exec('set session_replication_role=origin');
 let h=0;const slip=(c,x={})=>{const s=(++h).toString(16).padStart(64,'0');return {customerId:c,amountCents:50000,paidOn:'2026-12-01',method:'transfer',path:`payment-claims/${c}/${s}.jpg`,fileName:'slip.jpg',mimeType:'image/jpeg',requestId:req(),...x};};
 const hasStorage=(await one("select to_regclass('storage.objects') t")).t;
 const send=async(c,x,actor='s')=>{const p=slip(c,x);if(hasStorage)await db.query("insert into storage.objects(bucket_id,name) values('finance-evidence',$1)",[p.path]);return [await bk('submit',p,actor),p];};
 const cust=id=>one('select booking_fee fee,booking_fee_claimed claimed,interested_car_id car,is_trashed bin from customers where id=$1',[id]);
 const bin=(id,v=true)=>db.query('update customers set is_trashed=$2 where id=$1',[id,v]);

 // 1. No car yet: the salesman sends it, only for own customer.
 await no(()=>bk('submit',slip('k1'),'s2'),/NOT_ALLOWED/);
 let [b,p]=await send('k1');
 assert.equal(b.state,'checking');assert.equal(b.held,true);assert.equal(Number((await cust('k1')).fee),500);
 assert.equal((await bk('submit',p,'s')).claimId,b.claimId,'pressed twice: one booking');
 await no(()=>send('k1'),/BOOKING_EXISTS/);
 await no(()=>send('k2',{requestId:req(),path:p.path.replace('k1','k2')}),/DUPLICATE_SLIP/);
 await no(()=>bin('k1'),/BOOKING_HELD/);
 await no(()=>db.query("delete from customers where id='k1'"),/BOOKING_HELD/);
 await no(()=>db.query("update customers set booking_fee=900 where id='k1'"),/BOOKING_FIXED/);
 await no(()=>bk('ask',{customerId:'k1',kind:'keep',reason:'x'},'s'),/BOOKING_NOT_READY/);
 await no(()=>bk('confirm',{customerId:'k1'},'s'),/NOT_ALLOWED/);await no(()=>bk('confirm',{customerId:'k1'},'a'),/NOT_ALLOWED/);
 assert.equal((await call('uc_payment_claim_action','d','waiting')).claims.length,0,'not in the car money list');
 await no(()=>call('uc_payment_claim_action','d','confirm',{id:b.claimId}),/BOOKING_OWN_PAGE/);

 // 2. Director list with the bank lines that fit; confirm first, match later.
 let w=await call('uc_booking_action','d','waiting');assert.equal(w.items.length,1);assert.deepEqual(w.items[0].lines.map(l=>l.id),['I1','I2']);
 b=await bk('confirm',{customerId:'k1'});assert.equal(b.state,'confirmed');
 assert.equal(await balance(),start+50000);assert.equal(await held(),-500);
 assert.equal(Number((await one("select count(*) n from journal_entries where description like 'Booking fee received%'")).n),1);
 b=await bk('match',{customerId:'k1',lineId:'I1'});assert.equal(b.state,'in_bank');
 assert.equal(await balance(),start+50000,'matching does not count the money twice');

 // 3. The customer picks, then changes car: the money follows, books untouched.
 const onCar=async()=>[(await one('select car_id c from uc_payment_claims where id=$1',[b.claimId])).c,(await one('select m.car_id c from uc_money_received m join uc_payment_claims k on k.money_id=m.id where k.id=$1',[b.claimId])).c];
 for(const car of ['c1','c2',null,'c2']){await db.query("update customers set interested_car_id=$1 where id='k1'",[car]);assert.deepEqual(await onCar(),[car,car]);}
 assert.equal(await held(),-500);
 await no(()=>db.query('update uc_money_received set car_id=null'),/IMMUTABLE/);await no(()=>db.query('update uc_payment_claims set car_id=null'),/IMMUTABLE/);
 await call('uc_money_received_action','d','summary').catch(e=>{throw Error('summary: '+e.message);});

 // 4. Full refund: asked, approved, paid with the bank line; only then the bin.
 await no(()=>bk('ask',{customerId:'k1',kind:'refund',reason:'No loan'},'s'),/violates check/);
 const ask={customerId:'k1',kind:'refund',reason:'No loan',bankName:'Maybank',accountNo:'123',accountName:'Ali'};
 b=await bk('ask',ask,'s');assert.equal(b.state,'refund_asked');
 await no(()=>bk('ask',ask,'s'),/BOOKING_NOT_READY/);
 b=await bk('unask',{customerId:'k1'},'s');assert.equal(b.state,'in_bank');
 b=await bk('ask',ask,'s');b=await bk('reject',{customerId:'k1',reason:'Call first'});assert.equal(b.state,'in_bank');assert.equal(b.rejected,'Call first');
 b=await bk('ask',ask,'s');
 await no(()=>db.query("update customers set delivered=true where id='k1'"),/BOOKING_CANCEL_OPEN/);
 await no(()=>bk('paid',{customerId:'k1',lineId:'O1'}),/NOT_WAITING/);
 b=await bk('approve',{customerId:'k1',state:'refund_asked'});assert.equal(b.state,'refund_to_pay');await no(()=>bin('k1'),/BOOKING_HELD/);
 w=await call('uc_booking_action','d','waiting');assert.ok(w.items[0].lines.every(l=>l.id==='O1'));
 await no(()=>bk('paid',{customerId:'k1',lineId:'O3'}),/LINE_NOT_MONEY_OUT/);await no(()=>bk('paid',{customerId:'k1'}),/LINE_NOT_MONEY_OUT/);
 b=await bk('paid',{customerId:'k1',lineId:'O1'});assert.equal(b.state,'refunded');assert.equal(b.held,false);
 assert.equal(await balance(),start);assert.equal(await held(),0);assert.equal((await cust('k1')).fee,null);assert.deepEqual(await onCar(),[null,null]);
 assert.equal((await one("select grp from uc_tally_out where line_id='O1' and undone_at is null")).grp,'Customer refund');
 const outId=(await one("select id from uc_tally_out where line_id='O1' and undone_at is null")).id;
 await no(()=>call('uc_tally_out_action','d','out_undo',{id:outId}),/BOOKING_OWN_PAGE/);
 // Undo: everything back.
 b=await bk('undo',{customerId:'k1',state:'refunded',reason:'Wrong line'});assert.equal(b.state,'refund_to_pay');
 assert.equal(await balance(),start+50000);assert.equal(await held(),-500);assert.equal(Number((await cust('k1')).fee),500);assert.deepEqual(await onCar(),['c2','c2']);
 assert.equal(Number((await one("select count(*) n from uc_tally_out where line_id='O1' and undone_at is null")).n),0,'bank line free');
 b=await bk('paid',{customerId:'k1',lineId:'O1'});assert.equal(b.state,'refunded');
 await bin('k1');await no(()=>bk('undo',{customerId:'k1',state:'refunded',reason:'x'}),/CUSTOMER_IN_BIN/);await bin('k1',false);

 // 5. Company keeps it: income, no bank movement; Undo.
 await send('k2',{amountCents:80000,paidOn:'2026-12-05'});b=await bk('confirm',{customerId:'k2',lineId:'I3'});assert.equal(b.state,'in_bank');
 const bal=await balance();
 b=await bk('ask',{customerId:'k2',kind:'keep',reason:'Changed mind'},'s');assert.equal(b.state,'keep_asked');
 await no(()=>call('uc_payment_claim_action','d','tally_reject',{claimId:b.claimId,reason:'x'}),/BOOKING_CANCEL_OPEN/);
 b=await bk('approve',{customerId:'k2',state:'keep_asked'});assert.equal(b.state,'kept');
 assert.equal(await acct('acct-booking-kept'),-800);assert.equal(await held(),0);assert.equal(await balance(),bal);
 b=await bk('undo',{customerId:'k2',state:'kept',reason:'x'});assert.equal(b.state,'keep_asked');assert.equal(await acct('acct-booking-kept'),0);assert.equal(await held(),-800);
 b=await bk('approve',{customerId:'k2',state:'keep_asked'});await bin('k2');

 // 6. Sent back, sent again, confirmed, confirm undone.
 await send('k4',{paidOn:'2026-12-03'});b=await bk('send_back',{customerId:'k4',reason:'Blur'});assert.equal(b.state,'sent_back');assert.equal(b.sentBack,'Blur');assert.equal((await cust('k4')).fee,null);
 [b]=await send('k4',{paidOn:'2026-12-03'});b=await bk('confirm',{customerId:'k4',lineId:'I2'});assert.equal(b.state,'in_bank');
 b=await bk('undo',{customerId:'k4',state:'in_bank',reason:'x'});assert.equal(b.state,'checking');assert.equal(await held(),0);
 b=await bk('confirm',{customerId:'k4',lineId:'I2'});
 // A deal on the car blocks the cancel.
 await db.exec("update customers set cash_work_order='{}' where id='k4'");await no(()=>bk('ask',{customerId:'k4',kind:'keep',reason:'x'},'s'),/DEAL_FIRST/);
 await db.exec("update customers set cash_work_order=null where id='k4'");

 // 7. Old booking fee (no record): still held; refund answers the bank line only.
 const before=[await held(),await balance()];
 await no(()=>bin('k3'),/BOOKING_HELD/);
 b=await bk('ask',{...ask,customerId:'k3'},'s');b=await bk('approve',{customerId:'k3',state:'refund_asked'});b=await bk('paid',{customerId:'k3',lineId:'O2'});assert.equal(b.state,'refunded');
 assert.deepEqual([await held(),await balance()],before,'never in the books, so not taken out');
 b=await bk('undo',{customerId:'k3',state:'refunded',reason:'x'});assert.equal(Number((await cust('k3')).fee),300);
 b=await bk('undo',{customerId:'k3',state:'refund_to_pay',reason:'x'});b=await bk('unask',{customerId:'k3'},'s');assert.equal(b.state,'old');
 [b]=await send('k3',{amountCents:30000});assert.equal(b.state,'checking','an old fee can get its receipt');

 // 8. Money from before the bank start: no entry on the way in. Refund after the start balances.
 await bin('k1',false);const z=[await held(),await balance()];
 await send('k1',{amountCents:20000,paidOn:'2026-09-02'});b=await bk('confirm',{customerId:'k1',lineId:'I4'});assert.deepEqual([await held(),await balance()],z);
 await bk('ask',{...ask},'s');await bk('approve',{customerId:'k1',state:'refund_asked'});b=await bk('paid',{customerId:'k1',lineId:'O4'});
 assert.equal(await balance(),z[1]-20000);assert.equal(await held(),z[0],'never in the holding account, so not taken out of it');

 // Normal car payments still go the old way.
 await db.exec("set session_replication_role=replica");await db.exec("insert into cars(id,make,model,year,status,car_plate,misc_costs,assigned_salesperson) values('c9','Kia','Rio',2018,'delivered','QS9','[]','s')");await db.exec('set session_replication_role=origin');
 {const s=slip('c9');const pay={carId:'c9',piece:'balance',amountCents:12300,paidOn:'2026-12-10',method:'transfer',path:s.path,fileName:s.fileName,mimeType:s.mimeType,requestId:s.requestId};
  if(hasStorage)await db.query("insert into storage.objects(bucket_id,name) values('finance-evidence',$1)",[s.path]);
  const c=(await call('uc_payment_claim_action','s','submit',pay)).claim;
  assert.equal((await call('uc_payment_claim_action','d','waiting')).claims.length,1);
  const hb=await held();await call('uc_payment_claim_action','d','confirm',{id:c.id,bankAccountId:bank.id,receivedOn:'2026-12-10'});assert.equal(await held(),hb-123);
  await call('uc_payment_claim_action','d','undo',{id:c.id,reason:'x'});assert.equal(await held(),hb);}

 // 9. Others are left alone.
 await bin('k5');await db.query("update customers set interested_car_id='c2',name='P' where id='k5'");
 const l=await call('uc_booking_action','s','list');assert.ok(l.bookings.length>=4);assert.equal((await call('uc_booking_action','s2','list')).bookings.length,0);
 await no(()=>call('uc_booking_action','s','waiting'),/NOT_ALLOWED/);
 console.log('PASS booking fee: no car, confirm, match, car change, refund, keep, send back, bin lock, old fee, every Undo');
}catch(e){console.error('FAIL',at,e.message,at&&e.position?JSON.stringify(readFileSync(new URL(at,dir),'utf8').slice(+e.position-120,+e.position+60)):'',e.where??'',(e.stack.match(/booking-fee-db[^)]*/)||[])[0]);process.exitCode=1;}finally{await db.close();}
