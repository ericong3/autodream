import {test} from 'node:test';import assert from 'node:assert/strict';import bcrypt from 'bcryptjs';
import {handleAppSession,COOKIE_NAME} from '../server/garageBuilding/core.mjs';
import {handleSales} from '../server/sales/core.mjs';
import {validatePapers,papersError} from '../server/usedCar/customerPapers.mjs';
const origin='https://app.example',scope='customer_papers',id='44444444-4444-4444-8444-444444444444',old='55555555-5555-4555-8555-555555555555',caseId='66666666-6666-4666-8666-666666666666',path=`papers/${id}.pdf`;
function fixture(role='salesperson',access='used_car'){
 const user={id:'s1',username:'staff',name:'Sample',password:bcrypt.hashSync('sample-password',4),role,business_access:access,enabled:true,registration_status:'active'};
 const sessions=new Map(),log=[];
 const rows={list:{papers:[{id,fileName:'IC.pdf'}]},start:{id,path,sweep:[old]},finish:{id,saved:true},open:{id,path,fileName:'IC.pdf'},remove:{id,path},swept:{ok:true},copy:{files:[{id,fileName:'IC.pdf',path}]}};
 const repo={findUserByUsername:async()=>user,findUserById:async()=>user,createSession:async s=>sessions.set(s.tokenHash,s),findSession:async h=>sessions.get(h),touchSession:async()=>{},deleteSession:async h=>sessions.delete(h),deleteExpiredSessions:async()=>{},
  throttleHit:async()=>({allowed:true}),throttleClear:async()=>{},
  rpc:async(fn,a)=>{log.push(a.p_action);assert.equal(fn,'uc_customer_papers');assert.equal(a.p_actor,'s1');return {data:rows[a.p_action]};},
  customerPaperUpload:async p=>{log.push('sign '+p);return {token:'t'};},customerPaperUrl:async p=>'https://files.example/'+p,
  removeCustomerPapers:async p=>{log.push('delete '+p);},copyCustomerPaper:async(a,b)=>{log.push(a+' > '+b);}};
 const deps={env:{GARAGE_BUILDING_ONLINE:'1',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'not-real-service-key-123456789',GARAGE_SESSION_SECRET:'not-real-session-secret-123456789012345',GARAGE_ALLOWED_ORIGINS:origin},bcrypt,repo:()=>repo};
 const req=(body,cookie)=>({method:'POST',headers:{origin,'x-garage-building':'1','content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
 const login=async()=>{const r=await handleAppSession(req({username:'staff',password:'sample-password'}),deps);return [].concat(r.headers['Set-Cookie']).find(c=>c.startsWith(COOKIE_NAME+'=')&&!c.includes('Max-Age=0')).split(';')[0];};
 const call=async(body,cookie)=>{const r=await handleSales(req({scope,...body},cookie),deps);return {status:r.status,body:JSON.parse(r.body)};};
 return {repo,log,call,login,rows};
}
test('upload, open, delete and copy go through the server in the right order',async()=>{
 const w=fixture(),c=await w.login();
 const s=await w.call({action:'start',customerId:'c1',fileName:'IC.pdf',pages:2,sizeBytes:10},c);
 assert.deepEqual(s,{status:200,body:{id,path,token:'t'}});
 assert.deepEqual(w.log.splice(0),['start',`delete papers/${old}.pdf`,'swept','sign '+path]);
 assert.equal((await w.call({action:'finish',id},c)).body.saved,true);
 assert.match((await w.call({action:'open',id},c)).body.url,/^https:/);w.log.length=0;
 assert.equal((await w.call({action:'remove',id},c)).body.removed,true);assert.deepEqual(w.log.splice(0),['remove','delete '+path,'swept']);
 const k=await w.call({action:'copy',customerId:'c1',caseId,papers:[{id,type:'guarantor'}]},c);
 assert.deepEqual(k.body.files,[{type:'guarantor',fileName:'IC.pdf',filePath:`${caseId}/guarantor/${id}.pdf`}]);
 assert.deepEqual(w.log,['copy',`${path} > ${caseId}/guarantor/${id}.pdf`]);
});
test('file storage failing on delete keeps the row for the next sweep, and never leaks details',async()=>{
 const w=fixture(),c=await w.login();
 w.repo.removeCustomerPapers=async()=>{throw new Error('secret');};
 assert.equal((await w.call({action:'remove',id},c)).status,200);assert.ok(!w.log.includes('swept'));
 w.repo.customerPaperUrl=async()=>{throw new Error('secret');};
 const r=await w.call({action:'open',id},c);assert.equal(r.status,503);assert.ok(!JSON.stringify(r.body).includes('secret'));
});
test('signed out, banker, investor, mechanic and garage staff are refused; swept cannot be called',async()=>{
 assert.equal((await fixture().call({action:'list',customerId:'c1'})).status,401);
 for(const role of ['banker','investor','mechanic']){const w=fixture(role),c=await w.login();assert.equal((await w.call({action:'list',customerId:'c1'},c)).status,403);assert.equal(w.log.length,0);}
 const g=fixture('garage_salesman','garage');assert.equal((await g.call({action:'list',customerId:'c1'},await g.login())).status,403);
 const w=fixture(),c=await w.login();assert.equal((await w.call({action:'swept',ids:[id]},c)).status,400);
});
test('bad details are refused',()=>{
 const u={role:'admin'},ok={customerId:'c1',fileName:'a.pdf',sizeBytes:5};
 assert.doesNotThrow(()=>validatePapers(u,'start',ok));
 for(const bad of [{sizeBytes:0},{sizeBytes:50*1024*1024},{fileName:' '},{customerId:''},{pages:0}])assert.throws(()=>validatePapers(u,'start',{...ok,...bad}));
 const copy={customerId:'c1',caseId,papers:[{id,type:'applicant'}]};assert.doesNotThrow(()=>validatePapers(u,'copy',copy));
 for(const bad of [{caseId:'../x'},{papers:[]},{papers:[{id,type:'additional'}]},{papers:[{id,type:'applicant'},{id,type:'guarantor'}]}])assert.throws(()=>validatePapers(u,'copy',{...copy,...bad}));
 assert.equal(papersError({code:'PGRST202',message:'no function'}).code,'SETUP');assert.equal(papersError({message:'NOT_ALLOWED'}).status,403);
});
