// Disposable local database only. Papers box: who may use it, upload must arrive, delete and
// left-over files are swept, copy to a loan case only for the same customer.
// node tests/customer-papers-db.integration.mjs <path-to-pglite-package>
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import bcrypt from 'bcryptjs';
import {productionFinanceFixture} from './helpers/production-finance-fixture.mjs';
const db=await productionFinanceFixture(process.argv[2]);
try{
 const r=await db.exec(readFileSync(new URL('../supabase/migrations/20270102000000_customer_papers.sql',import.meta.url),'utf8'));
 assert.equal(r.at(-1).rows[0].ok,true,'check');
 const pw=bcrypt.hashSync('Disposable-test-only',4);
 await db.exec('set session_replication_role=replica');
 for(const [id,role] of [['d','director'],['ad','admin'],['a','salesperson'],['b','salesperson'],['m','mechanic'],['bk','banker']])
  await db.query("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status,enabled) values($1,$1,$1,$4,$2,$3,'active',true)",[id,role,id==='d'?'both':'used_car',pw]);
 for(const [id,sales] of [['c1','a'],['c2','b']])await db.query("insert into customers(id,name,phone,assigned_sales_id) values($1,$1,'0',$2)",[id,sales]);
 const CASE='33333333-3333-4333-8333-333333333333';
 await db.query("insert into loan_cases(id,customer_id,salesman_id,banker_id,bank,loan_amount,status) values($1,'c2','b','bk','X',1,'pending')",[CASE]);
 await db.exec('set session_replication_role=origin');
 const call=async(who,action,data)=>(await db.query('select uc_customer_papers($1,$2,$3) r',[who,action,data])).rows[0].r;
 const err=(p,code)=>assert.rejects(p,e=>String(e.message).includes(code),code);
 const arrive=path=>db.query("insert into storage.objects(bucket_id,name) values('customer-papers',$1)",[path]);
 const add=async(who,customerId,fileName='IC.pdf')=>{const s=await call(who,'start',{customerId,fileName,pages:2,sizeBytes:1000});await arrive(s.path);await call(who,'finish',{id:s.id});return s.id;};
 // 1. Nothing shows until the file is really there.
 const s=await call('a','start',{customerId:'c1',fileName:'IC.pdf',pages:2,sizeBytes:1000});
 await err(call('a','finish',{id:s.id}),'UPLOAD_MISSING');
 assert.equal((await call('a','list',{customerId:'c1'})).papers.length,0);
 await arrive(s.path);await call('a','finish',{id:s.id});
 const l=(await call('a','list',{customerId:'c1'})).papers;assert.equal(l.length,1);assert.equal(l[0].fileName,'IC.pdf');assert.equal(l[0].by,'a');
 // 2. Own customers only; admin and Director all; mechanic and banker none.
 for(const [act,data] of [['list',{customerId:'c1'}],['start',{customerId:'c1',fileName:'x',pages:1,sizeBytes:1}],['open',{id:s.id}],['remove',{id:s.id}],['copy',{customerId:'c1',caseId:CASE,ids:[s.id]}]]){
  for(const who of ['b','m','bk','nobody'])await err(call(who,act,data),'NOT_ALLOWED');
 }
 for(const who of ['ad','d'])assert.equal((await call(who,'open',{id:s.id})).path,s.path);
 // 3. Copy: same customer's case or a new one; never another customer's.
 await err(call('ad','copy',{customerId:'c1',caseId:CASE,ids:[s.id]}),'NOT_ALLOWED');
 await err(call('ad','copy',{customerId:'c2',caseId:CASE,ids:[s.id]}),'PAPER_NOT_FOUND');
 assert.equal((await call('a','copy',{customerId:'c1',caseId:'44444444-4444-4444-8444-444444444444',ids:[s.id]})).files[0].path,s.path);
 // 4. Delete hides it at once; the row goes only after the file is swept.
 const x=await add('a','c1');await err(call('a','swept',{ids:[x,'x']}),'invalid input');
 await call('a','swept',{ids:[x]});assert.equal((await call('a','list',{customerId:'c1'})).papers.length,2,'a saved paper is never swept');
 await call('a','remove',{id:x});assert.equal((await call('a','list',{customerId:'c1'})).papers.length,1);
 await err(call('a','open',{id:x}),'PAPER_NOT_FOUND');
 const y=await call('a','start',{customerId:'c1',fileName:'y',pages:1,sizeBytes:1});assert.deepEqual(y.sweep,[x]);
 await call('a','swept',{ids:[x]});assert.equal((await db.query('select count(*)::int n from uc_customer_papers where id=$1',[x])).rows[0].n,0);
 // 5. Customer deleted: the left-over file is handed back to delete.
 const z=await add('b','c2');await db.exec('set session_replication_role=replica');await db.query("delete from customers where id='c2'");await db.exec('set session_replication_role=origin');
 assert.deepEqual((await call('a','start',{customerId:'c1',fileName:'q',pages:1,sizeBytes:1})).sweep,[z]);
 // 6. Dead, binned or delivered: no new papers, old ones still open.
 for(const col of ['is_dead','is_trashed','delivered']){
  await db.exec('set session_replication_role=replica');await db.query(`update customers set is_dead=false,is_trashed=false,delivered=false where id='c1'`);await db.query(`update customers set ${col}=true where id='c1'`);await db.exec('set session_replication_role=origin');
  await err(call('a','start',{customerId:'c1',fileName:'q',pages:1,sizeBytes:1}),'CUSTOMER_NOT_ACTIVE');
  assert.equal((await call('a','open',{id:s.id})).path,s.path);
 }
 // 7. The browser can't reach the table or the function.
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await err(db.query('select * from uc_customer_papers'),'permission denied');
  await err(db.query("select uc_customer_papers('d','list','{}')"),'permission denied');
  await db.exec('reset role');
 }
 console.log('PASS customer papers: own customers only, upload must arrive, delete and left-overs swept, copy to own case only, browser locked out');
}finally{await db.close();}
