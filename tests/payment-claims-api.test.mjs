import {test} from 'node:test';import assert from 'node:assert/strict';import bcrypt from 'bcryptjs';import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {handleSales} from '../server/sales/core.mjs';
import {claimError} from '../server/usedCar/paymentClaims.mjs';
import {handleAppSession,COOKIE_NAME} from '../server/garageBuilding/core.mjs';
const origin='https://app.example',scope='payment_claims',bankId='55555555-5555-4555-8555-555555555555',claimId='77777777-7777-4777-8777-777777777777';
const PNG=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]);
function fixture(role){
 const user={id:'private-user',username:'staff',name:'Sample',password:bcrypt.hashSync('sample-password',4),role,business_access:role==='director'?'both':'used_car',enabled:true,registration_status:'active'};
 const sessions=new Map(),calls=[],uploads=[],limits=[];
 const results={submit_check:{ok:true},submit:{claim:{id:claimId,state:'waiting'}},mine:{cars:[]},waiting:{claims:[]},list:{claims:[]},confirm:{claim:{id:claimId,state:'confirmed'}},send_back:{claim:{id:claimId,state:'sent_back'}},undo:{claim:{id:claimId,state:'waiting'}},car_money:{carId:'car-1',owed:[],money:[]},gaps:{cars:[]},bank_money:{money:[]},tally:{claims:[],marks:[]},tally_mark:{mark:{kind:'same'}},tally_undo:{undone:true},out_list:{answers:[]},out_mark:{answer:{kind:'car'}},out_undo:{undone:true},bill_amount:{change:{id:'x'}},bill_changes:{changes:[]},bill_undo:{paymentId:'rp1'},oin_list:{answers:[],receiptLines:[]},oin_mark:{answer:{kind:'director_in'}},oin_undo:{undone:true},tally_reject:{mark:{kind:'reject'}},gap_answer:{carId:'car-1',answer:{kind:'remind'}},gap_undo:{carId:'car-1',undone:true},slip_read:{path:'payment-claims/car-1/x.png',fileName:'slip.png'}};
 const refuse={};
 const repo={findUserByUsername:async()=>user,findUserById:async()=>user,createSession:async s=>sessions.set(s.tokenHash,s),findSession:async h=>sessions.get(h),touchSession:async()=>{},deleteSession:async h=>sessions.delete(h),deleteExpiredSessions:async()=>{},
  throttleHit:async(key,count,windowSeconds)=>{limits.push({key,count,windowSeconds});return {allowed:true};},throttleClear:async()=>{},
  rpc:async(fn,args)=>{calls.push({fn,args});return refuse[args.p_action]?{error:{message:refuse[args.p_action]}}:{data:results[args.p_action]};},
  uploadInvestorProof:async(p,bytes,mime)=>{uploads.push({path:p,bytes,mime});},investorProofUrl:async p=>'https://storage.example/signed/'+p};
 const deps={env:{USED_CAR_PRIVATE_FINANCE_ONLINE:'1',GARAGE_BUILDING_ONLINE:'1',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'not-real-service-key-123456789',GARAGE_SESSION_SECRET:'not-real-session-secret-123456789012345',GARAGE_ALLOWED_ORIGINS:origin},bcrypt,repo:()=>repo};
 const req=(body,cookie)=>({method:'POST',headers:{origin,'x-garage-building':'1','content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
 const login=async()=>{const r=await handleAppSession(req({username:'staff',password:'sample-password'}),deps);assert.equal(r.status,200,r.body);return [].concat(r.headers['Set-Cookie']).find(c=>c.startsWith(COOKIE_NAME+'=')&&!c.includes('Max-Age=0')).split(';')[0];};
 const call=async(body,cookie)=>{const r=await handleSales(req(body,cookie),deps);return {...r,body:JSON.parse(r.body)};};
 return {calls,uploads,call,login,refuse,limits};
}
const submit=(extra={})=>({scope,action:'submit',carId:'car-1',piece:'deposit',amountCents:200000,paidOn:'2026-11-20',method:'transfer',requestId:'claim_request_000001',fileName:'slip.png',mimeType:'image/png',base64:PNG.toString('base64'),...extra});

test('salesman sends a customer payment with its slip; the server names the slip path',async()=>{
 const f=fixture('salesperson'),c=await f.login();
 const out=await f.call(submit({note:'Paid at the showroom'}),c);
 assert.equal(out.status,200,JSON.stringify(out.body));assert.equal(out.body.claim.id,claimId);
 const sha=createHash('sha256').update(PNG).digest('hex');
 assert.deepEqual(f.uploads.map(u=>u.path),[`payment-claims/car-1/${sha}.png`]);
 assert.deepEqual(f.calls.map(x=>x.args.p_action),['submit_check','submit']);
 assert.equal(f.calls[1].fn,'uc_payment_claim_action');assert.equal(f.calls[1].args.p_actor,'private-user');
 assert.deepEqual(f.calls[1].args.p_data,{carId:'car-1',piece:'deposit',amountCents:200000,paidOn:'2026-11-20',method:'transfer',requestId:'claim_request_000001',fileName:'slip.png',mimeType:'image/png',note:'Paid at the showroom',path:`payment-claims/car-1/${sha}.png`});
 assert.equal((await f.call({scope,action:'mine'},c)).status,200);
});
test('a car that is not theirs stores nothing',async()=>{
 const f=fixture('salesperson'),c=await f.login();f.refuse.submit_check='NOT_YOUR_CAR';
 const out=await f.call(submit(),c);
 assert.equal(out.status,403);assert.equal(out.body.error.message,'This car is not yours. Ask the Director.');
 assert.equal(f.uploads.length,0);
});
test('bad input never reaches the database or storage',async()=>{
 const f=fixture('salesperson'),c=await f.login();
 for(const bad of [{amountCents:0},{amountCents:1.5},{paidOn:'20-11-2026'},{method:'cheque'},{piece:'loan'},{requestId:'short'},{mimeType:'image/gif'},{base64:'bm90LWEtcG5n'},{note:'x'.repeat(301)},{extra:true}])
  assert.equal((await f.call(submit(bad),c)).status,400,JSON.stringify(bad));
 assert.equal(f.calls.length,0);assert.equal(f.uploads.length,0);
});
test('only the Director confirms or sends back; admin can only look; salesman cannot confirm',async()=>{
 const s=fixture('salesperson'),sc=await s.login();
 assert.equal((await s.call({scope,action:'confirm',id:claimId,bankAccountId:bankId},sc)).status,403);
 assert.equal((await s.call({scope,action:'waiting'},sc)).status,403);
 const a=fixture('admin'),ac=await a.login();
 assert.equal((await a.call({scope,action:'waiting'},ac)).status,200);
 assert.equal((await a.call({scope,action:'send_back',id:claimId,reason:'Wrong'},ac)).status,403);
 assert.equal((await a.call(submit(),ac)).status,403);
 const d=fixture('director'),dc=await d.login();
 const ok=await d.call({scope,action:'confirm',id:claimId,bankAccountId:bankId,receivedOn:'2026-11-21'},dc);
 assert.equal(ok.status,200);assert.deepEqual(d.calls.at(-1).args.p_data,{id:claimId,bankAccountId:bankId,receivedOn:'2026-11-21'});
 assert.equal((await d.call({scope,action:'confirm',id:claimId},dc)).status,400);
 assert.equal((await d.call({scope,action:'send_back',id:claimId,reason:'  '},dc)).status,400);
 assert.equal((await d.call({scope,action:'send_back',id:claimId,reason:'Amount is wrong'},dc)).status,200);
 const slip=await d.call({scope,action:'open_slip',id:claimId},dc);
 assert.equal(slip.status,200);assert.ok(slip.body.url.startsWith('https://'));
});
test('database refusals become plain messages',()=>{
 for(const [code,status] of [['NOT_YOUR_CAR',403],['DUPLICATE_SLIP',409],['NOT_WAITING',409],['BANK_REQUIRED',400],['INVALID_DATE',400],['CAR_NOT_DELIVERED',409],['NO_DEAL_YET',409]]){const e=claimError({message:code});assert.equal(e.status,status);assert.equal(e.code,code);}
 assert.match(claimError({message:'NO_DEAL_YET'}).message,/no booking fee or Final deal yet/);
 assert.match(claimError({message:'SOMETHING_NEW'}).message,/SOMETHING_NEW/);
});
test('the database keeps claims as history and only the Director turns them into money',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261204000000_payment_claims.sql',import.meta.url),'utf8');
 assert.match(sql,/old\.state='waiting' and new\.state in \('confirmed','sent_back'\)/);
 assert.match(sql,/actor\.role='salesperson' and p_action in \('submit_check','submit','mine','slip_read'\)/);
 assert.match(sql,/actor\.role='director' and p_action in \('waiting','list','confirm','send_back','slip_read'\)/);
 assert.match(sql,/res:=uc_money_received_action\(p_actor,'record'/);
 assert.match(sql,/revoke all on uc_payment_claims from public,anon,authenticated,service_role/);
});

test('only the Director can undo an answer, always with a reason',async()=>{
 const s=fixture('salesperson'),sc=await s.login();
 assert.equal((await s.call({scope,action:'undo',id:claimId,reason:'x'},sc)).status,403);
 const a=fixture('admin'),ac=await a.login();
 assert.equal((await a.call({scope,action:'undo',id:claimId,reason:'x'},ac)).status,403);
 const d=fixture('director'),dc=await d.login();
 assert.equal((await d.call({scope,action:'undo',id:claimId,reason:'  '},dc)).status,400);
 assert.equal((await d.call({scope,action:'undo',id:'not-an-id',reason:'Mistake'},dc)).status,400);
 assert.equal((await d.call({scope,action:'undo',id:claimId,reason:'Mistake',bankAccountId:bankId},dc)).status,400);
 const ok=await d.call({scope,action:'undo',id:claimId,reason:'Mistake'},dc);
 assert.equal(ok.status,200);assert.deepEqual(d.calls.at(-1).args,{p_actor:'private-user',p_action:'undo',p_data:{id:claimId,reason:'Mistake'}});
 for(const code of ['SENT_AGAIN','MONEY_ALREADY_MATCHED','MONEY_HAS_DEDUCTIONS','MONEY_HAS_NOTES'])assert.equal(claimError({message:code}).status,409);
});
test('undo puts the payment back to waiting and undoes its money the normal way; history is kept',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261213000000_payment_claim_undo.sql',import.meta.url),'utf8');
 assert.match(sql,/old\.state in \('confirmed','sent_back'\) and new\.state='waiting'/);
 assert.match(sql,/current_setting\('autodream\.claim_undo',true\)=txid_current\(\)::text\|\|':'\|\|old\.id::text/);
 assert.match(sql,/actor\.role='director'/);
 assert.match(sql,/perform uc_money_received_action\(p_actor,'undo'/);
 assert.match(sql,/insert into uc_payment_claim_undos/);
 assert.match(sql,/raise exception 'SENT_AGAIN'/);
 assert.match(sql,/create trigger uc_payment_claim_undos_fixed before update or delete/);
});

test('a car\'s customer money (Money in sum): Director and admin only, read only',async()=>{
 const s=fixture('salesperson'),sc=await s.login();
 assert.equal((await s.call({scope,action:'car_money',carId:'car-1'},sc)).status,403);
 const d=fixture('director'),dc=await d.login();
 assert.equal((await d.call({scope,action:'car_money',carId:'bad id!'},dc)).status,400);
 assert.equal((await d.call({scope,action:'car_money',carId:'car-1',x:1},dc)).status,400);
 const ok=await d.call({scope,action:'car_money',carId:'car-1'},dc);
 assert.equal(ok.status,200);assert.deepEqual(d.calls.at(-1).args,{p_actor:'private-user',p_action:'car_money',p_data:{carId:'car-1'}});
 const a=fixture('admin'),ac=await a.login();
 assert.equal((await a.call({scope,action:'car_money',carId:'car-1'},ac)).status,200);
 const sql=readFileSync(new URL('../supabase/migrations/20261213010000_payment_claim_car_money.sql',import.meta.url),'utf8');
 assert.match(sql,/if p_action<>'car_money' then return uc_payment_claim_before_car_money/);
 assert.match(sql,/actor\.role in \('director','admin'\)/);
 assert.doesNotMatch(sql,/\b(insert|update|delete)\s/i);
});

test('Money in has room to go car after car: car money is a read; Director and admin get more room',async()=>{
 const d=fixture('director'),dc=await d.login();
 d.limits.length=0;await d.call({scope,action:'car_money',carId:'car-1'},dc);
 const read=d.limits.find(l=>l.key.startsWith('claims:'));assert.equal(read.count,600);
 d.limits.length=0;await d.call({scope,action:'send_back',id:claimId,reason:'Wrong car'},dc);
 const write=d.limits.find(l=>l.key.startsWith('claims:'));assert.equal(write.count,240);
 assert.notEqual(read.key,write.key,'reads and saves are counted apart');
 const sm=fixture('salesperson'),smc=await sm.login();
 sm.limits.length=0;await sm.call({scope,action:'mine'},smc);
 assert.equal(sm.limits.find(l=>l.key.startsWith('claims:')).count,240);
});

test('Short and over: Director and admin read; only the Director answers; answers fit short/over',async()=>{
 const s=fixture('salesperson'),sc=await s.login();
 assert.equal((await s.call({scope,action:'gaps'},sc)).status,403);
 assert.equal((await s.call({scope,action:'gap_answer',carId:'car-1',kind:'remind',leftCents:5},sc)).status,403);
 const a=fixture('admin'),ac=await a.login();
 assert.equal((await a.call({scope,action:'gaps'},ac)).status,200);
 assert.equal((await a.call({scope,action:'gap_answer',carId:'car-1',kind:'remind',leftCents:5},ac)).status,403);
 assert.equal((await a.call({scope,action:'gap_undo',carId:'car-1'},ac)).status,403);
 const d=fixture('director'),dc=await d.login();
 assert.equal((await d.call({scope,action:'gaps',x:1},dc)).status,400);
 assert.equal((await d.call({scope,action:'gap_answer',carId:'car-1',kind:'refund',leftCents:5},dc)).status,400,'refund is for over only');
 assert.equal((await d.call({scope,action:'gap_answer',carId:'car-1',kind:'remind',leftCents:-5},dc)).status,400,'remind is for short only');
 assert.equal((await d.call({scope,action:'gap_answer',carId:'car-1',kind:'keep',leftCents:-5},dc)).status,400,'keep needs a reason');
 assert.equal((await d.call({scope,action:'gap_answer',carId:'car-1',kind:'deal',leftCents:0},dc)).status,400);
 assert.equal((await d.call({scope,action:'gap_answer',carId:'car-1',kind:'deal',leftCents:'5'},dc)).status,400);
 assert.equal((await d.call({scope,action:'gap_answer',carId:'bad id!',kind:'deal',leftCents:5},dc)).status,400);
 const ok=await d.call({scope,action:'gap_answer',carId:'car-1',kind:'keep',note:'rounding',leftCents:-59},dc);
 assert.equal(ok.status,200);assert.deepEqual(d.calls.at(-1).args,{p_actor:'private-user',p_action:'gap_answer',p_data:{carId:'car-1',kind:'keep',note:'rounding',leftCents:-59}});
 assert.equal((await d.call({scope,action:'gap_undo',carId:'car-1'},dc)).status,200);
 d.limits.length=0;await d.call({scope,action:'gaps'},dc);
 assert.equal(d.limits.find(l=>l.key.startsWith('claims:')).count,600,'the list is a read');
 const sql=readFileSync(new URL('../supabase/migrations/20261213020000_money_gap_answers.sql',import.meta.url),'utf8');
 assert.match(sql,/if p_action not in \('gaps','gap_answer','gap_undo'\) then return uc_payment_claim_before_gaps/);
 assert.match(sql,/if actor\.role<>'director' then raise exception 'NOT_ALLOWED'/);
 assert.match(sql,/create unique index if not exists uc_money_gap_answers_one on public\.uc_money_gap_answers\(car_id\) where undone_at is null/);
 assert.match(sql,/enable row level security/);
 assert.doesNotMatch(sql,/uc_money_received_action|journal|bank_line/i,'an answer never moves money or writes books');
});

test('Bank tally money list: Director and admin read only',async()=>{
 const s=fixture('salesperson'),sc=await s.login();
 assert.equal((await s.call({scope,action:'bank_money'},sc)).status,403);
 const d=fixture('director'),dc=await d.login();
 assert.equal((await d.call({scope,action:'bank_money',x:1},dc)).status,400);
 assert.equal((await d.call({scope,action:'bank_money'},dc)).status,200);
 assert.deepEqual(d.calls.at(-1).args,{p_actor:'private-user',p_action:'bank_money',p_data:{}});
 const a=fixture('admin'),ac=await a.login();
 a.limits.length=0;assert.equal((await a.call({scope,action:'bank_money'},ac)).status,200);
 assert.equal(a.limits.find(l=>l.key.startsWith('claims:')).count,600,'a read');
 const sql=readFileSync(new URL('../supabase/migrations/20261213030000_bank_tally_money.sql',import.meta.url),'utf8');
 assert.match(sql,/if p_action<>'bank_money' then return uc_payment_claim_before_bank_money/);
 assert.match(sql,/where not m\.before_opening/);
 assert.doesNotMatch(sql,/\b(insert|update|delete)\s/i);
});

test('Tally: Director answers, admin reads, salesman blocked; checks before the database',async()=>{
 const cid='11111111-2222-4333-8444-555555555555';
 const s=fixture('salesperson'),sc=await s.login();
 assert.equal((await s.call({scope,action:'tally'},sc)).status,403);
 const a=fixture('admin'),ac=await a.login();
 assert.equal((await a.call({scope,action:'tally'},ac)).status,200);
 assert.equal((await a.call({scope,action:'tally_mark',claimId:cid,kind:'same',lineId:'bc-1'},ac)).status,403,'admin cannot answer');
 const d=fixture('director'),dc=await d.login();
 d.limits.length=0;assert.equal((await d.call({scope,action:'tally'},dc)).status,200);
 assert.equal(d.limits.find(l=>l.key.startsWith('claims:')).count,600,'the list is a read');
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'same',lineId:'bc-11223344-2026-07-06-i901000-1'},dc)).status,200);
 assert.deepEqual(d.calls.at(-1).args,{p_actor:'private-user',p_action:'tally_mark',p_data:{claimId:cid,kind:'same',lineId:'bc-11223344-2026-07-06-i901000-1'}});
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'same'},dc)).status,400,'same needs a line');
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'same',lineIds:['bc-a','bc-b']},dc)).status,200,'several lines');
 assert.deepEqual(d.calls.at(-1).args.p_data,{claimId:cid,kind:'same',lineIds:['bc-a','bc-b']});
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'same',lineIds:['bc-a']},dc)).status,400,'at least 2');
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'same',lineIds:['bc-a','bc-a']},dc)).status,400,'no line twice');
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'same',lineId:'bc-a',lineIds:['bc-a','bc-b']},dc)).status,400,'one or several, not both');
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'wait',why:'x',lineIds:['bc-a','bc-b']},dc)).status,400);
 const split=readFileSync(new URL('../supabase/migrations/20261214010000_tally_split.sql',import.meta.url),'utf8');
 assert.match(split,/LINES_DO_NOT_ADD_UP/);
 assert.doesNotMatch(split,/update bank_transactions|insert into bank_transactions|journal/i,'still never changes the bank line or the books');
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'wait'},dc)).status,400,'wait needs why');
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'wait',why:'Garage account'},dc)).status,200);
 assert.equal((await d.call({scope,action:'tally_mark',claimId:cid,kind:'other',why:'x'},dc)).status,400);
 assert.equal((await d.call({scope,action:'tally_mark',claimId:'nope',kind:'wait',why:'x'},dc)).status,400);
 assert.equal((await d.call({scope,action:'tally_reject',claimId:cid,reason:' '},dc)).status,400,'reject needs a reason');
 assert.equal((await d.call({scope,action:'tally_reject',claimId:cid,reason:'Wrong amount'},dc)).status,200);
 assert.equal((await d.call({scope,action:'tally_undo',id:cid},dc)).status,200);
 assert.equal((await d.call({scope,action:'tally_undo',id:cid,x:1},dc)).status,400);
 const sql=readFileSync(new URL('../supabase/migrations/20261214000000_tally_marks.sql',import.meta.url),'utf8');
 assert.match(sql,/return uc_payment_claim_before_tally\(p_actor,p_action,p_data\)/);
 assert.match(sql,/uc_payment_claim_before_tally\(p_actor,'undo'/,'reject undoes the money the normal way');
 assert.match(sql,/uc_payment_claim_before_tally\(p_actor,'send_back'/,'reject goes back to the salesman');
 assert.match(sql,/LINE_TOO_SMALL/);
 assert.match(sql,/enable row level security/);
 assert.doesNotMatch(sql,/update bank_transactions|insert into bank_transactions|journal/i,'a tally answer never changes the bank line or the books');
});

test('Tally money out: Director answers, admin reads, salesman blocked; checks before the database',async()=>{
 const id='11111111-2222-4333-8444-555555555555',lineId='bc-11223344-2026-07-03-o185000-1';
 const s=fixture('salesperson'),sc=await s.login();
 assert.equal((await s.call({scope,action:'out_list'},sc)).status,403);
 const a=fixture('admin'),ac=await a.login();
 a.limits.length=0;assert.equal((await a.call({scope,action:'out_list'},ac)).status,200);
 assert.equal(a.calls.at(-1).fn,'uc_tally_out_action');
 assert.equal(a.limits.find(l=>l.key.startsWith('claims:')).count,600,'the list is a read');
 assert.equal((await a.call({scope,action:'out_mark',lineId,kind:'general',group:'Rent'},ac)).status,403,'admin cannot answer');
 const d=fixture('director'),dc=await d.login();
 const ok=async(body,label)=>assert.equal((await d.call({scope,action:'out_mark',lineId,...body},dc)).status,200,label);
 const bad=async(body,label)=>assert.equal((await d.call({scope,action:'out_mark',lineId,...body},dc)).status,400,label);
 await ok({kind:'car',bills:[{id:'pay-1',cents:185000}]},'one bill');
 assert.deepEqual(d.calls.at(-1),{fn:'uc_tally_out_action',args:{p_actor:'private-user',p_action:'out_mark',p_data:{lineId,kind:'car',bills:[{id:'pay-1',cents:185000}]}}});
 await ok({kind:'car',bills:[{id:'buy:car-1',cents:100000},{id:'pay-2',cents:5000}],adds:[{carId:'car-1',what:'Polish',cents:68000}],overCents:2000},'car price + bill + add + to get back');
 await ok({kind:'general',group:'Rent',note:'July'},'general');
 await ok({kind:'wait',why:'Not sure'},'wait');
 await bad({kind:'car'},'car needs a bill');
 await bad({kind:'car',bills:[{id:'pay-1',cents:0}]},'cents above 0');
 await bad({kind:'car',bills:[{id:'pay-1',cents:1.5}]},'whole cents');
 await bad({kind:'car',bills:[{id:'pay-1',cents:100},{id:'pay-1',cents:100}]},'a bill once');
 await bad({kind:'car',bills:[{id:'pay-1',cents:100,x:1}]},'bill fields');
 await bad({kind:'car',adds:[{carId:'car-1',what:' ',cents:100}]},'add needs what');
 await bad({kind:'car',bills:[{id:'pay-1',cents:100}],overCents:-5},'to get back above 0');
 await bad({kind:'car',bills:[{id:'pay-1',cents:100}],group:'Rent'},'car has no group');
 await bad({kind:'general'},'general needs a group');
 await bad({kind:'general',group:'Rent',bills:[{id:'pay-1',cents:100}]},'general has no bills');
 await bad({kind:'wait'},'wait needs why');
 await bad({kind:'other',why:'x'},'kind');
 assert.equal((await d.call({scope,action:'out_mark',lineId:'bad line!',kind:'wait',why:'x'},dc)).status,400,'line id');
 assert.equal((await d.call({scope,action:'out_mark',lineId,kind:'wait',why:'x',z:1},dc)).status,400,'extra field');
 assert.equal((await d.call({scope,action:'out_undo',id},dc)).status,200);
 assert.equal((await d.call({scope,action:'out_undo',id:'nope'},dc)).status,400);
 assert.equal(claimError({message:'DOES_NOT_ADD_UP'}).status,409);
 assert.equal(claimError({message:'BILL_ALREADY_USED'}).status,409);
 const sql=readFileSync(new URL('../supabase/migrations/20261215000000_tally_out.sql',import.meta.url),'utf8');
 assert.match(sql,/enable row level security/);
 assert.match(sql,/uc_tally_out_one on public\.uc_tally_out\(line_id\) where undone_at is null/,'one answer per bank line');
 assert.doesNotMatch(sql,/update bank_transactions|insert into bank_transactions|update payments|insert into payments|journal/i,'an answer never changes the bank line, a bill or the books');
});

test('Tally other money in: Director answers, admin reads, salesman blocked; passed on needs a tie; overKind needs overCents',async()=>{
 const id='11111111-2222-4333-8444-555555555555',lineId='bc-11223344-2026-01-13-i150000-1';
 const s=fixture('salesperson'),sc=await s.login();
 assert.equal((await s.call({scope,action:'oin_list'},sc)).status,403);
 const a=fixture('admin'),ac=await a.login();
 a.limits.length=0;assert.equal((await a.call({scope,action:'oin_list'},ac)).status,200);
 assert.equal(a.calls.at(-1).fn,'uc_tally_in_action');
 assert.equal(a.limits.find(l=>l.key.startsWith('claims:')).count,600,'the list is a read');
 assert.equal((await a.call({scope,action:'oin_mark',lineId,kind:'director_in'},ac)).status,403,'admin cannot answer');
 const d=fixture('director'),dc=await d.login();
 const ok=async(body,label)=>assert.equal((await d.call({scope,action:'oin_mark',lineId,...body},dc)).status,200,label);
 const bad=async(body,label)=>assert.equal((await d.call({scope,action:'oin_mark',lineId,...body},dc)).status,400,label);
 await ok({kind:'passed_on',tieId:id},'passed on');
 assert.deepEqual(d.calls.at(-1),{fn:'uc_tally_in_action',args:{p_actor:'private-user',p_action:'oin_mark',p_data:{lineId,kind:'passed_on',tieId:id}}});
 await ok({kind:'customer_car',carId:'car-1',note:'balance'},'customer car');
 await ok({kind:'refund'},'refund without a tie');
 await ok({kind:'wait',why:'Not sure'},'wait');
 await bad({kind:'passed_on'},'passed on needs a tie');
 await bad({kind:'customer_car'},'customer car needs a car');
 await bad({kind:'director_in',carId:'car-1'},'no car on director in');
 await bad({kind:'director_in',tieId:id},'no tie on director in');
 await bad({kind:'other'},'other needs a note');
 await bad({kind:'wait'},'wait needs why');
 await bad({kind:'nope'},'kind');
 await bad({kind:'director_in',z:1},'extra field');
 assert.equal((await d.call({scope,action:'oin_undo',id},dc)).status,200);
 assert.equal((await d.call({scope,action:'oin_undo',id:'nope'},dc)).status,400);
 assert.equal((await d.call({scope,action:'out_mark',lineId:'bc-1',kind:'car',bills:[{id:'buy:car-1',cents:100}],overCents:50,overKind:'customer'},dc)).status,200,'customer passed on');
 assert.equal((await d.call({scope,action:'out_mark',lineId:'bc-1',kind:'car',bills:[{id:'buy:car-1',cents:100}],overKind:'customer'},dc)).status,400,'overKind needs overCents');
 for(const c of ['LINE_HAS_RECEIPT','TIE_NOT_OPEN','TIE_TOO_SMALL','HAS_MONEY_IN'])assert.equal(claimError({message:c}).status,409,c);
 const sql=readFileSync(new URL('../supabase/migrations/20261216000000_tally_in_other.sql',import.meta.url),'utf8');
 assert.match(sql,/enable row level security/);
 assert.match(sql,/uc_tally_in_one on public\.uc_tally_in\(line_id\) where undone_at is null/,'one answer per bank line');
 assert.match(sql,/HAS_MONEY_IN/,'undo money out only after the money in tied to it');
 assert.doesNotMatch(sql,/update bank_transactions|insert into bank_transactions|journal/i,'answers only');
});
test('bill undo: Director only, a reason, goes to the bill amount function',async()=>{
 const a=fixture('admin'),ac=await a.login();
 assert.equal((await a.call({scope,action:'bill_undo',paymentId:'rp1',reason:'Keyed twice'},ac)).status,403);
 const d=fixture('director'),dc=await d.login();
 for(const bad of [{reason:'x'},{reason:'x'.repeat(301)},{paymentId:'bad id'},{amountCents:5}])
  assert.equal((await d.call({scope,action:'bill_undo',paymentId:'rp1',reason:'Keyed twice',...bad},dc)).status,400,JSON.stringify(bad));
 assert.equal(d.calls.length,0);
 assert.equal((await d.call({scope,action:'bill_undo',paymentId:'rp1',reason:'Keyed twice'},dc)).status,200);
 assert.equal(d.calls.at(-1).fn,'uc_bill_amount_action');assert.deepEqual(d.calls.at(-1).args.p_data,{paymentId:'rp1',reason:'Keyed twice'});
});
test('bill amount change: Director only, a reason, goes to the bill amount function; the log is a read',async()=>{
 const a=fixture('admin'),ac=await a.login();
 assert.equal((await a.call({scope,action:'bill_amount',paymentId:'rp1',amountCents:212000,reason:'Discount'},ac)).status,403);
 assert.equal((await a.call({scope,action:'bill_changes',carId:'car-1'},ac)).status,403);
 const d=fixture('director'),dc=await d.login();
 for(const bad of [{amountCents:-1},{amountCents:1.5},{reason:'x'},{reason:'x'.repeat(301)},{paymentId:'bad id'}])
  assert.equal((await d.call({scope,action:'bill_amount',paymentId:'rp1',amountCents:212000,reason:'Discount',...bad},dc)).status,400,JSON.stringify(bad));
 assert.equal(d.calls.length,0);
 assert.equal((await d.call({scope,action:'bill_amount',paymentId:'rp1',amountCents:212000,reason:'Discount RM 80'},dc)).status,200);
 assert.equal(d.calls.at(-1).fn,'uc_bill_amount_action');assert.deepEqual(d.calls.at(-1).args.p_data,{paymentId:'rp1',amountCents:212000,reason:'Discount RM 80'});
 d.limits.length=0;assert.equal((await d.call({scope,action:'bill_changes',carId:'car-1'},dc)).status,200);
 assert.equal(d.limits.find(l=>l.key.startsWith('claims:')).count,600,'the log is a read');
 assert.equal(claimError({message:'LESS_THAN_PAID'}).message,'The bank already paid more than that. Enter at least what was paid.');
});
