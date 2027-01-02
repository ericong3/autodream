import {test} from 'node:test';import assert from 'node:assert/strict';import bcrypt from 'bcryptjs';
import {handleAppSession,COOKIE_NAME} from '../server/garageBuilding/core.mjs';
import {handleSales} from '../server/sales/core.mjs';
import {validateBooking,bookingError} from '../server/usedCar/bookingFee.mjs';
const origin='https://app.example',scope='booking_fee';
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const send={action:'submit',customerId:'c1',amountCents:50000,paidOn:'2026-12-01',method:'transfer',requestId:'booking_0123456789abcdef',fileName:'slip.png',mimeType:'image/png',base64:PNG};
function fixture(role='salesperson',access='used_car',answer=()=>({data:{booking:{state:'checking'}}})){
 const user={id:'s1',username:'staff',name:'Sample',password:bcrypt.hashSync('sample-password',4),role,business_access:access,enabled:true,registration_status:'active'};
 const sessions=new Map(),log=[],sent=[];
 const repo={findUserByUsername:async()=>user,findUserById:async()=>user,createSession:async s=>sessions.set(s.tokenHash,s),findSession:async h=>sessions.get(h),touchSession:async()=>{},deleteSession:async()=>{},deleteExpiredSessions:async()=>{},
  throttleHit:async()=>({allowed:true}),throttleClear:async()=>{},
  rpc:async(fn,a)=>{assert.equal(fn,'uc_booking_action');assert.equal(a.p_actor,'s1');log.push(a.p_action);sent.push(a.p_data);return answer(a.p_action);},
  uploadInvestorProof:async p=>{log.push('upload '+p);},investorProofUrl:async p=>'https://files.example/'+p};
 const deps={env:{USED_CAR_PRIVATE_FINANCE_ONLINE:'1',GARAGE_BUILDING_ONLINE:'1',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'not-real-service-key-123456789',GARAGE_SESSION_SECRET:'not-real-session-secret-123456789012345',GARAGE_ALLOWED_ORIGINS:origin},bcrypt,repo:()=>repo};
 const req=(body,cookie)=>({method:'POST',headers:{origin,'x-garage-building':'1','content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
 const login=async()=>{const r=await handleAppSession(req({username:'staff',password:'sample-password'}),deps);return [].concat(r.headers['Set-Cookie']).find(c=>c.startsWith(COOKIE_NAME+'=')&&!c.includes('Max-Age=0')).split(';')[0];};
 const call=async(body,cookie)=>{const r=await handleSales(req({scope,...body},cookie),deps);return {status:r.status,body:JSON.parse(r.body)};};
 return {log,sent,call,login};
}
test('send: checked, file stored, then saved; the photo itself never reaches the database',async()=>{
 const w=fixture(),c=await w.login(),r=await w.call(send,c);
 assert.equal(r.status,200);assert.equal(r.body.booking.state,'checking');
 assert.equal(w.log[0],'submit_check');assert.match(w.log[1],/^upload payment-claims\/c1\/[0-9a-f]{64}\.png$/);assert.equal(w.log[2],'submit');
 assert.equal('upload '+w.sent[1].path,w.log[1]);assert.ok(!('base64' in w.sent[1]));
});
test('pressed twice: finds its own booking and stores nothing again; a refused customer stores nothing',async()=>{
 const w=fixture('salesperson','used_car',a=>a==='submit_check'?{error:{message:'BOOKING_EXISTS'}}:{data:{booking:{state:'checking'}}}),c=await w.login();
 assert.equal((await w.call(send,c)).status,200);assert.deepEqual(w.log,['submit_check','submit']);
 const x=fixture('salesperson','used_car',()=>({error:{message:'NOT_ALLOWED'}})),d=await x.login();
 assert.equal((await x.call(send,d)).status,403);assert.deepEqual(x.log,['submit_check']);
});
test('who may do what',async()=>{
 assert.equal((await fixture().call({action:'list'})).status,401);
 for(const role of ['salesperson','admin']){const w=fixture(role),c=await w.login();
  for(const b of [{action:'confirm'},{action:'match',lineId:'L1'},{action:'send_back',reason:'x'},{action:'approve',state:'keep_asked'},{action:'reject',reason:'x'},{action:'paid',lineId:'L1'},{action:'undo',state:'kept',reason:'x'}])
   assert.equal((await w.call({customerId:'c1',...b},c)).status,403,role+' '+b.action);
  assert.equal(w.log.length,0);}
 for(const role of ['banker','investor','mechanic']){const w=fixture(role),c=await w.login();assert.equal((await w.call({action:'list'},c)).status,403);assert.equal(w.log.length,0);}
 const g=fixture('garage_salesman','garage');assert.equal((await g.call({action:'list'},await g.login())).status,403);
 assert.throws(()=>validateBooking({role:'shareholder'},'list',{}));
 const d=fixture('director','both'),c=await d.login();assert.equal((await d.call({action:'confirm',customerId:'c1',lineId:'L1'},c)).status,200);
 assert.equal((await d.call({action:'submit_check',customerId:'c1'},c)).status,400);
 assert.equal((await d.call({action:'confirm',customerId:'c1',amountCents:1},c)).status,400,'no extra fields');
});
test('receipt opens by a short link; details are checked; plain words for errors',async()=>{
 const w=fixture('salesperson','used_car',()=>({data:{path:'payment-claims/c1/x.png',fileName:'x.png'}})),c=await w.login();
 assert.match((await w.call({action:'open_slip',customerId:'c1'},c)).body.url,/^https:/);
 const u={role:'director'},ok={customerId:'c1',kind:'refund',reason:'x',bankName:'B',accountNo:'1',accountName:'A'};
 assert.doesNotThrow(()=>validateBooking(u,'ask',ok));
 for(const bad of [{reason:' '},{kind:'half'},{accountNo:''},{kind:'keep'}])assert.throws(()=>validateBooking(u,'ask',{...ok,...bad}));
 for(const bad of [{amountCents:0},{amountCents:1.5},{paidOn:'x'},{method:'cheque'},{requestId:'x'},{mimeType:'text/html'}])assert.throws(()=>validateBooking(u,'submit',{...send,...bad}));
 assert.throws(()=>validateBooking(u,'paid',{customerId:'c1'}));
 assert.equal(bookingError({code:'PGRST202',message:'x'}).code,'SETUP');assert.match(bookingError({message:'DEAL_FIRST'}).message,/Revert/);
 assert.ok(!bookingError({message:'secret detail'}).message.includes('secret'));
});
