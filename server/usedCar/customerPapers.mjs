// Papers box on the customer page. PDFs sit in the private customer-papers
// bucket; the browser only ever gets a short-lived link from here.
import {createHash} from 'node:crypto';
import {ApiError,authenticate,canUseApp,respond,readJson,onlyKeys} from '../garageBuilding/core.mjs';

export const SCOPE='customer_papers';
export const MAX_BYTES=40*1024*1024;
export const FIELDS={list:['customerId'],start:['customerId','fileName','pages','sizeBytes'],finish:['id'],open:['id'],remove:['id'],copy:['customerId','caseId','papers']};
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const invalid=m=>new ApiError(400,'INVALID',m);
const ERRORS={
 NOT_ALLOWED:[403,'You can only use papers of your own customers.'],
 CUSTOMER_NOT_FOUND:[409,'This customer no longer exists.'],
 CUSTOMER_NOT_ACTIVE:[409,'This customer is not active.'],
 PAPER_NOT_FOUND:[409,'This paper is no longer there. Refresh the page.'],
 TOO_MANY_PAPERS:[409,'This customer already has 50 papers. Delete some first.'],
 UPLOAD_MISSING:[409,'The file did not arrive. Try again.'],
};
export function papersError(error){
 const message=String(error?.message??'');
 for(const [code,[status,text]] of Object.entries(ERRORS))if(message.includes(code))return new ApiError(status,code,text);
 if(['PGRST202','42883','42P01'].includes(error?.code))return new ApiError(503,'SETUP','Papers is not switched on yet.');
 if(message.includes('INVALID')||['22P02','23514','23502','22003'].includes(error?.code))return invalid('Check the file and try again.');
 return new ApiError(503,'UNAVAILABLE','Could not save. Try again.');
}
export function validatePapers(user,action,d){
 if(!['director','admin','salesperson'].includes(user.role))throw new ApiError(403,'FORBIDDEN','You cannot open customer papers.');
 if('customerId' in d||['list','start','copy'].includes(action))if(typeof d.customerId!=='string'||!d.customerId||d.customerId.length>180)throw invalid('Choose the customer again.');
 if(['finish','open','remove'].includes(action)&&!uuid(d.id))throw invalid('Open the paper again.');
 if(action==='start'){
  if(typeof d.fileName!=='string'||!d.fileName.trim()||d.fileName.length>120)throw invalid('Give the file a shorter name.');
  if(!Number.isSafeInteger(d.sizeBytes)||d.sizeBytes<=0||d.sizeBytes>MAX_BYTES)throw invalid('The file is too big (40 MB at most).');
  if(d.pages!=null&&(!Number.isSafeInteger(d.pages)||d.pages<1||d.pages>2000))throw invalid('Check the file and try again.');
 }
 if(action==='copy'){
  if(!uuid(d.caseId))throw invalid('Open the loan form again.');
  if(!Array.isArray(d.papers)||!d.papers.length||d.papers.length>20||d.papers.some(p=>!p||typeof p!=='object'||Object.keys(p).some(k=>!['id','type'].includes(k))||!uuid(p.id)||!['applicant','guarantor'].includes(p.type))
   ||new Set(d.papers.map(p=>p.id.toLowerCase())).size!==d.papers.length)throw invalid('Choose the papers again.');
 }
 return d;
}
export async function handleCustomerPapers(req,deps){return respond(req,deps,['POST'],async(ctx,res)=>{
 const {user}=await authenticate(req,ctx,res,canUseApp);
 if(!['used_car','both'].includes(user.business_access)||user.registration_status!=='active')throw new ApiError(403,'FORBIDDEN','Used Car access is required.');
 const body=readJson(req,8192);
 if(body.scope!==SCOPE||typeof body.action!=='string'||!Object.hasOwn(FIELDS,body.action))throw invalid('Choose a valid action.');
 onlyKeys(body,['scope','action',...FIELDS[body.action]]);
 const {scope:_,action,...input}=body;
 const data=validatePapers(user,action,input);
 const hit=await ctx.repo.throttleHit('papers:'+createHash('sha256').update(action+'\n'+user.id).digest('hex'),action==='list'?400:120,900);
 if(!hit.allowed)throw new ApiError(429,'RATE_LIMITED','Wait a moment and try again.');
 const call=async(p_action,p_data)=>{
  let out;try{out=await ctx.repo.rpc('uc_customer_papers',{p_actor:user.id,p_action,p_data});}catch{throw papersError();}
  if(out?.error)throw papersError(out.error);
  if(!out?.data||typeof out.data!=='object')throw papersError();
  return out.data;
 };
 const storage=async job=>{try{return await job();}catch{throw new ApiError(503,'UNAVAILABLE','File storage did not answer. Try again.');}};
 // Files first, then their rows: a failed delete stays listed and is tried again later.
 const sweep=async ids=>{if(!ids?.length)return;try{await ctx.repo.removeCustomerPapers(ids.map(id=>`papers/${id}.pdf`));await call('swept',{ids});}catch{/* next upload tries again */}};

 if(action==='list')return {status:200,body:{papers:(await call('list',data)).papers??[]}};
 if(action==='start'){
  const row=await call('start',data);
  await sweep(row.sweep);
  const up=await storage(()=>ctx.repo.customerPaperUpload(row.path));
  return {status:200,body:{id:row.id,path:row.path,token:up.token}};
 }
 if(action==='finish')return {status:200,body:{id:(await call('finish',data)).id,saved:true}};
 if(action==='open'){
  const row=await call('open',data);
  return {status:200,body:{url:await storage(()=>ctx.repo.customerPaperUrl(row.path)),fileName:row.fileName}};
 }
 if(action==='remove'){const row=await call('remove',data);await sweep([row.id]);return {status:200,body:{removed:true}};}
 // copy: the bank gets its own copy, so deleting one never touches the other.
 const {files}=await call('copy',{customerId:data.customerId,caseId:data.caseId,ids:data.papers.map(p=>p.id)});
 const type=new Map(data.papers.map(p=>[p.id.toLowerCase(),p.type]));
 const out=files.map(f=>({type:type.get(f.id),fileName:f.fileName,from:f.path,filePath:`${data.caseId}/${type.get(f.id)}/${f.id}.pdf`}));
 await storage(()=>Promise.all(out.map(f=>ctx.repo.copyCustomerPaper(f.from,f.filePath))));
 return {status:200,body:{files:out.map(({from:_from,...f})=>f)}};
});}
