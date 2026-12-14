// Customer payments proven by the salesman, confirmed by the Director.
// The salesman keys what the customer paid (booking fee, down payment, balance;
// part by part) as soon as it is received: amount, date, how paid, with the slip; the Director confirms it (it becomes money received
// in the chosen bank) or sends it back with a reason. The database decides who
// may do what; the browser never chooses the actor or a storage path.
import {createHash} from 'node:crypto';
import {ApiError,authenticate,canUseApp,respond,readJson,onlyKeys} from '../garageBuilding/core.mjs';
import {decodeProof,cleanFileName} from './investorActivation.mjs';

export const SCOPE='payment_claims';
const BODY_MAX=4096,UPLOAD_BODY_MAX=2_100_000;
export const FIELDS={submit:['carId','piece','amountCents','paidOn','method','note','requestId','fileName','mimeType','base64'],mine:[],waiting:[],list:['carId'],car_money:['carId'],
 gaps:[],bank_money:[],tally:[],tally_mark:['claimId','kind','lineId','lineIds','why'],tally_undo:['id'],tally_reject:['claimId','reason'],gap_answer:['carId','kind','note','leftCents'],gap_undo:['carId'],
 confirm:['id','bankAccountId','bankReference','receivedOn'],send_back:['id','reason'],undo:['id','reason'],open_slip:['id']};
const READ_ONLY=new Set(['mine','waiting','list','open_slip','car_money','gaps','bank_money','tally']);
const GAP_SHORT=['remind','monthly','deal'],GAP_OVER=['slip','deal','refund','keep'];
const PIECES=['deposit','down','balance','other'],METHODS=['transfer','card','cash'];
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v);
const invalid=m=>new ApiError(400,'INVALID',m);
const ERRORS={
 NOT_ALLOWED:[403,'You cannot do this.'],
 NOT_YOUR_CAR:[403,'This car is not yours. Ask the Director.'],
 CAR_NOT_DELIVERED:[409,'Only delivered cars. Reload the page.'],
 NO_DEAL_YET:[409,'This car has no booking fee or Final deal yet.'],
 INVALID_DATE:[400,'Choose the date the customer paid (not in the future).'],
 DUPLICATE_SLIP:[409,'This slip is already sent for this car.'],
 UPLOAD_MISSING:[503,'The slip did not finish uploading. Send it again.'],
 REQUEST_CHANGED:[409,'Send the same payment again before changing it.'],
 NOT_WAITING:[409,'Already answered. Reload the list.'],
 REASON_REQUIRED:[400,'Say why it is sent back.'],
 BANK_REQUIRED:[400,'Choose the bank the money went into.'],
 DUPLICATE_REFERENCE:[409,'This bank reference is already recorded. Check it is not the same money twice.'],
 IMMUTABLE_HISTORY:[409,'This record cannot be changed.'],
 SENT_AGAIN:[409,'The salesman already sent this slip again. Answer the new one.'],
 MONEY_ALREADY_MATCHED:[409,'This money is already used on the car. Undo it on the car first.'],
 MONEY_HAS_DEDUCTIONS:[409,'This money has loan deductions. Undo it on the car.'],
 MONEY_HAS_NOTES:[409,'This money has a note from the admin. Undo it on the car.'],
 NOT_CONFIRMED:[409,'This receipt is not approved any more. Reload the page.'],
 ALREADY_ANSWERED:[409,'Already answered. Reload the page.'],
 LINE_NOT_MONEY_IN:[409,'That bank line is not money in. Pick another one.'],
 LINE_TOO_SMALL:[409,'That bank line is already full. Pick another one.'],
 LINES_DO_NOT_ADD_UP:[409,'The ticked lines must add up to the receipt exactly.'],
};
export function claimError(error){
 const message=String(error?.message??'');
 for(const [code,[status,text]] of Object.entries(ERRORS))if(message.includes(code))return new ApiError(status,code,text);
 if(message.includes('INVALID')||['22007','22008','22P02','23514','22003'].includes(error?.code))return invalid('Check the amount, date and slip.');
 const code=/[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+/.exec(message)?.[0];
 return new ApiError(503,'UNAVAILABLE','Could not confirm the save. Try again.'+(code?` (${code})`:''));
}
async function call(ctx,actor,action,data){
 let out;
 try{out=await ctx.repo.rpc('uc_payment_claim_action',{p_actor:actor,p_action:action,p_data:data});}
 catch{throw new ApiError(503,'UNAVAILABLE','Could not confirm the save. Try again.');}
 if(out?.error)throw claimError(out.error);
 return out?.data;
}
async function limit(ctx,kind,actorId,count,windowSeconds){
 const hit=await ctx.repo.throttleHit('claims:'+createHash('sha256').update(kind+'\n'+actorId).digest('hex'),count,windowSeconds);
 if(!hit.allowed)throw new ApiError(429,'RATE_LIMITED','Wait a moment and try again.');
}

/** Input checks before the database. Returns cleaned data. */
export function validateClaim(user,action,data){
 const salesman=user.role==='salesperson',director=user.role==='director';
 if(['submit','mine'].includes(action)&&!salesman)throw new ApiError(403,'FORBIDDEN','Only the salesman keys customer payments.');
 if(['confirm','send_back','undo'].includes(action)&&!director)throw new ApiError(403,'FORBIDDEN','Only the Director confirms payments.');
 if(['tally_mark','tally_undo','tally_reject'].includes(action)&&!director)throw new ApiError(403,'FORBIDDEN','Only the Director answers this.');
 if(['gap_answer','gap_undo'].includes(action)&&!director)throw new ApiError(403,'FORBIDDEN','Only the Director answers this.');
 if(['waiting','list','car_money','gaps','bank_money','tally'].includes(action)&&!['director','admin'].includes(user.role))throw new ApiError(403,'FORBIDDEN','Only the Director or admin can see this.');
 if(action==='open_slip'&&!['director','admin','salesperson'].includes(user.role))throw new ApiError(403,'FORBIDDEN','You cannot open this slip.');
 if(action==='submit'){
  if(typeof data.carId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(data.carId))throw invalid('Open the car again.');
  if(!PIECES.includes(data.piece))throw invalid('Choose what the customer paid for.');
  if(!Number.isSafeInteger(data.amountCents)||data.amountCents<=0||data.amountCents>99999999999)throw invalid('Enter the amount paid.');
  if(!day(data.paidOn))throw invalid(ERRORS.INVALID_DATE[1]);
  if(!METHODS.includes(data.method))throw invalid('Choose how the customer paid.');
  if(data.note!==undefined&&(typeof data.note!=='string'||data.note.length>300))throw invalid('Keep the note under 300 characters.');
  if(typeof data.requestId!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(data.requestId))throw invalid('A save reference is required.');
  if(!['image/png','image/jpeg','application/pdf'].includes(data.mimeType))throw invalid('Upload a PNG, JPG or PDF.');
  return {...data,fileName:cleanFileName(data.fileName)};
 }
 if(['list','car_money','gap_answer','gap_undo'].includes(action)&&(typeof data.carId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(data.carId)))throw invalid('Open the car again.');
 if(action==='gap_answer'){
  if(!Number.isSafeInteger(data.leftCents)||data.leftCents===0||Math.abs(data.leftCents)>99999999999)throw invalid('Reload the page.');
  if(!(data.leftCents>0?GAP_SHORT:GAP_OVER).includes(data.kind))throw invalid('Choose an answer.');
  if(data.note!==undefined&&(typeof data.note!=='string'||data.note.length>300))throw invalid('Keep the note under 300 characters.');
  if(data.kind==='keep'&&!(typeof data.note==='string'&&data.note.trim()))throw invalid('Say why the money is kept.');
 }
 if(['confirm','send_back','undo','open_slip','tally_undo'].includes(action)&&!uuid(data.id))throw invalid('Reload the list.');
 if(['tally_mark','tally_reject'].includes(action)&&!uuid(data.claimId))throw invalid('Reload the page.');
 if(action==='tally_mark'){
  const lineOk=(x)=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(x);
  if(data.kind==='same'){
   const one=data.lineId!==undefined,many=data.lineIds!==undefined;
   if(one===many||data.why!==undefined)throw invalid('Pick the bank line.');
   if(one&&!lineOk(data.lineId))throw invalid('Pick the bank line.');
   if(many&&!(Array.isArray(data.lineIds)&&data.lineIds.length>=2&&data.lineIds.length<=6&&data.lineIds.every(lineOk)&&new Set(data.lineIds).size===data.lineIds.length))throw invalid('Tick 2 to 6 bank lines.');
  }
  else if(data.kind==='wait'){if(data.lineId!==undefined||data.lineIds!==undefined||typeof data.why!=='string'||!data.why.trim()||data.why.length>300)throw invalid('Say why.');}
  else throw invalid('Reload the page.');
 }
 if(action==='tally_reject'&&(typeof data.reason!=='string'||!data.reason.trim()||data.reason.length>300))throw invalid('Say why it is rejected.');
 if(action==='confirm'){
  if(!uuid(data.bankAccountId))throw invalid(ERRORS.BANK_REQUIRED[1]);
  if(data.bankReference!==undefined&&(typeof data.bankReference!=='string'||data.bankReference.length>200))throw invalid('Check the bank reference.');
  if(data.receivedOn!==undefined&&!day(data.receivedOn))throw invalid('Choose the date it reached the bank.');
 }
 if(action==='undo'&&(typeof data.reason!=='string'||!data.reason.trim()||data.reason.length>300))throw invalid('Say why it is undone.');
 if(action==='send_back'&&(typeof data.reason!=='string'||!data.reason.trim()||data.reason.length>300))throw invalid(ERRORS.REASON_REQUIRED[1]);
 return data;
}

export async function handlePaymentClaims(req,deps){return respond(req,deps,['POST'],async(ctx,res)=>{
 const {user}=await authenticate(req,ctx,res,canUseApp);
 if(user.role==='investor'||!['used_car','both'].includes(user.business_access)||user.registration_status!=='active')throw new ApiError(403,'FORBIDDEN','Used Car access is required.');
 const body=readJson(req,UPLOAD_BODY_MAX);
 if(body.scope!==SCOPE||typeof body.action!=='string'||!Object.hasOwn(FIELDS,body.action))throw invalid('Choose a valid action.');
 if(body.action!=='submit'&&Buffer.byteLength(typeof req.body==='string'?req.body:JSON.stringify(body))>BODY_MAX)throw new ApiError(413,'INVALID','Request is too large.');
 onlyKeys(body,['scope','action',...FIELDS[body.action]]);
 const {scope:_,action,...input}=body;
 const data=validateClaim(user,action,input);
 if(deps.env.USED_CAR_PRIVATE_FINANCE_ONLINE!=='1')throw new ApiError(503,'SETUP','Private finance saving is waiting for activation.');
 // Money in goes car after car (slips, car money, answers): the Director and admin get more room.
 const boss=['director','admin'].includes(user.role);
 await limit(ctx,READ_ONLY.has(action)?'read':'write',user.id,READ_ONLY.has(action)?(boss?600:240):(boss?240:60),900);

 if(action==='submit'){
  if(typeof ctx.repo.uploadInvestorProof!=='function')throw new ApiError(503,'SETUP','Slip storage is not activated yet. No changes were made.');
  const {bytes,digest}=decodeProof(data.mimeType,data.base64);
  await call(ctx,user.id,'submit_check',{carId:data.carId});
  const ext=data.mimeType==='application/pdf'?'pdf':data.mimeType==='image/jpeg'?'jpg':'png';
  const path=`payment-claims/${data.carId}/${digest}.${ext}`;
  try{await ctx.repo.uploadInvestorProof(path,bytes,data.mimeType);}
  catch{throw new ApiError(503,'UNAVAILABLE','The slip could not be stored. Send it again.');}
  const {base64:__,...rest}=data;
  return {status:200,body:await call(ctx,user.id,'submit',{...rest,path})};
 }
 if(action==='open_slip'){
  if(typeof ctx.repo.investorProofUrl!=='function')throw new ApiError(503,'SETUP','Slip storage is not activated yet.');
  const out=await call(ctx,user.id,'slip_read',{id:data.id});
  let url;try{url=await ctx.repo.investorProofUrl(out.path);}catch{throw new ApiError(503,'UNAVAILABLE','Could not open the slip. Try again.');}
  if(typeof url!=='string'||!url.startsWith('https://'))throw new ApiError(503,'UNAVAILABLE','Could not open the slip. Try again.');
  return {status:200,body:{url,name:out.fileName}};
 }
 return {status:200,body:await call(ctx,user.id,action,data)};
});}
