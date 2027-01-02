// Booking fee: the salesman keys it with the receipt (car or no car), the Director confirms, matches the bank line,
// and approves a refund or the company keeping it. The database decides who may do what.
import {createHash} from 'node:crypto';
import {ApiError,authenticate,canUseApp,respond,readJson,onlyKeys} from '../garageBuilding/core.mjs';
import {decodeProof,cleanFileName} from './investorActivation.mjs';

export const SCOPE='booking_fee';
const BODY_MAX=4096,UPLOAD_BODY_MAX=2_100_000;
export const FIELDS={list:[],waiting:[],open_slip:['customerId'],submit:['customerId','amountCents','paidOn','method','requestId','fileName','mimeType','base64'],
 ask:['customerId','kind','reason','bankName','accountNo','accountName'],unask:['customerId'],
 confirm:['customerId','lineId','bankAccountId'],match:['customerId','lineId'],send_back:['customerId','reason'],
 approve:['customerId','state'],reject:['customerId','reason'],paid:['customerId','lineId'],undo:['customerId','state','reason']};
const READ=new Set(['list','waiting','open_slip']),DIRECTOR=new Set(['confirm','match','send_back','approve','reject','paid','undo']);
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const line=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(v);
const invalid=m=>new ApiError(400,'INVALID',m);
const ERRORS={
 NOT_ALLOWED:[403,'You can only do this for your own customers.'],
 CUSTOMER_NOT_FOUND:[409,'This customer no longer exists.'],
 CUSTOMER_NOT_ACTIVE:[409,'This customer is in the bin or delivered.'],
 CUSTOMER_IN_BIN:[409,'This customer is in the bin. Take them out first.'],
 BOOKING_EXISTS:[409,'This customer already has a booking fee.'],
 BOOKING_NOT_READY:[409,'The Director must confirm the booking fee first.'],
 BOOKING_DELIVERED:[409,'This car is delivered. Use the refund on the car.'],
 DEAL_FIRST:[409,'There is a confirmed deal. Revert the deal first.'],
 DUPLICATE_SLIP:[409,'This receipt was already used.'],
 UPLOAD_MISSING:[503,'The receipt did not finish uploading. Send it again.'],
 NO_SLIP:[409,'No receipt for this one.'],
 REQUEST_CHANGED:[409,'Send the same booking fee again before changing it.'],
 NOT_WAITING:[409,'Already answered. Reload the page.'],
 REASON_REQUIRED:[400,'Write a reason.'],
 INVALID_DATE:[400,'Choose the date paid (not in the future).'],
 BANK_REQUIRED:[400,'Choose the bank.'],
 LINE_NOT_MONEY_IN:[409,'That bank line is not this money. Pick another one.'],
 LINE_NOT_MONEY_OUT:[409,'That bank line is not this refund. Pick another one.'],
 LINE_TOO_SMALL:[409,'That bank line is already used. Pick another one.'],
 LINES_DO_NOT_ADD_UP:[409,'That bank line is a different amount.'],
 ALREADY_ANSWERED:[409,'That bank line is already answered. Reload the page.'],
 MONEY_ALREADY_MATCHED:[409,'This money is already used on a car.'],
 MONEY_HAS_NOTES:[409,'This money has a note from the admin. Undo it on the car.'],
 NOT_CONFIRMED:[409,'The Director must confirm the booking fee first.'],
 HAS_MONEY_IN:[409,'Money in is tied to this refund. Undo that first in Tally.'],
};
export function bookingError(error){
 const message=String(error?.message??'');
 for(const [code,[status,t]] of Object.entries(ERRORS))if(message.includes(code))return new ApiError(status,code,t);
 if(['PGRST202','42883','42P01'].includes(error?.code))return new ApiError(503,'SETUP','Booking fees is not switched on yet.');
 if(message.includes('INVALID')||['22007','22008','22P02','23514','22003'].includes(error?.code))return invalid('Check the details and try again.');
 return new ApiError(503,'UNAVAILABLE','Could not save. Try again.');
}
export function validateBooking(user,action,d){
 if(!['director','admin','salesperson'].includes(user.role))throw new ApiError(403,'FORBIDDEN','You cannot open booking fees.');
 if(DIRECTOR.has(action)&&user.role!=='director')throw new ApiError(403,'FORBIDDEN','Only the Director can do this.');
 if(action==='waiting'&&user.role==='salesperson')throw new ApiError(403,'FORBIDDEN','Only the Director or admin can see this.');
 if(!['list','waiting'].includes(action)&&(typeof d.customerId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(d.customerId)))throw invalid('Open the customer again.');
 if(action==='submit'){
  if(!Number.isSafeInteger(d.amountCents)||d.amountCents<=0||d.amountCents>999999999)throw invalid('Enter the amount.');
  if(typeof d.paidOn!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d.paidOn))throw invalid(ERRORS.INVALID_DATE[1]);
  if(!['transfer','card','cash'].includes(d.method))throw invalid('Choose how the customer paid.');
  if(typeof d.requestId!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(d.requestId))throw invalid('A save reference is required.');
  if(!['image/png','image/jpeg','application/pdf'].includes(d.mimeType))throw invalid('Upload a PNG, JPG or PDF.');
  return {...d,fileName:cleanFileName(d.fileName)};
 }
 if(['ask','send_back','reject','undo'].includes(action)&&!text(d.reason,300))throw invalid('Write a reason.');
 if(action==='ask'){
  if(!['refund','keep'].includes(d.kind))throw invalid('Choose refund or keep.');
  const bank=[[d.bankName,80],[d.accountNo,60],[d.accountName,120]];
  if(d.kind==='refund'&&!bank.every(([v,m])=>text(v,m)))throw invalid("Fill in the customer's bank.");
  if(d.kind==='keep'&&bank.some(([v])=>v!==undefined))throw invalid('Reload the page.');
 }
 if(['match','paid'].includes(action)&&!line(d.lineId)||d.lineId!==undefined&&!line(d.lineId))throw invalid('Pick the bank line.');
 if(d.bankAccountId!==undefined&&!uuid(d.bankAccountId))throw invalid(ERRORS.BANK_REQUIRED[1]);
 if(['approve','undo'].includes(action)&&!/^[a-z_]{1,20}$/.test(d.state??''))throw invalid('Reload the page.');
 return d;
}
async function call(ctx,actor,action,data){
 let out;
 try{out=await ctx.repo.rpc('uc_booking_action',{p_actor:actor,p_action:action,p_data:data});}
 catch{throw new ApiError(503,'UNAVAILABLE','Could not save. Try again.');}
 if(out?.error)throw bookingError(out.error);
 return out?.data;
}
export async function handleBookingFee(req,deps){return respond(req,deps,['POST'],async(ctx,res)=>{
 const {user}=await authenticate(req,ctx,res,canUseApp);
 if(!['used_car','both'].includes(user.business_access)||user.registration_status!=='active')throw new ApiError(403,'FORBIDDEN','Used Car access is required.');
 const body=readJson(req,UPLOAD_BODY_MAX);
 if(body.scope!==SCOPE||typeof body.action!=='string'||!Object.hasOwn(FIELDS,body.action))throw invalid('Choose a valid action.');
 if(body.action!=='submit'&&Buffer.byteLength(JSON.stringify(body))>BODY_MAX)throw new ApiError(413,'INVALID','Request is too large.');
 onlyKeys(body,['scope','action',...FIELDS[body.action]]);
 const {scope:_,action,...input}=body,data=validateBooking(user,action,input);
 if(deps.env.USED_CAR_PRIVATE_FINANCE_ONLINE!=='1')throw new ApiError(503,'SETUP','Booking fees is not switched on yet.');
 const read=READ.has(action);
 const hit=await ctx.repo.throttleHit('booking:'+createHash('sha256').update((read?'read':'write')+'\n'+user.id).digest('hex'),read?600:120,900);
 if(!hit.allowed)throw new ApiError(429,'RATE_LIMITED','Wait a moment and try again.');
 if(action==='submit'){
  if(typeof ctx.repo.uploadInvestorProof!=='function')throw new ApiError(503,'SETUP','Receipt storage is not ready. Nothing was saved.');
  const {bytes,digest}=decodeProof(data.mimeType,data.base64);
  const {base64:__,...rest}=data;
  const path=`payment-claims/${data.customerId}/${digest}.${data.mimeType==='application/pdf'?'pdf':data.mimeType==='image/jpeg'?'jpg':'png'}`;
  // A second press of the same send finds its own booking; anything else is checked before the file is stored.
  try{await call(ctx,user.id,'submit_check',{customerId:data.customerId});}
  catch(e){if(e.code!=='BOOKING_EXISTS')throw e;return {status:200,body:await call(ctx,user.id,'submit',{...rest,path})};}
  try{await ctx.repo.uploadInvestorProof(path,bytes,data.mimeType);}
  catch{throw new ApiError(503,'UNAVAILABLE','The receipt could not be stored. Send it again.');}
  return {status:200,body:await call(ctx,user.id,'submit',{...rest,path})};
 }
 if(action==='open_slip'){
  const out=await call(ctx,user.id,'slip_read',data);
  let url;try{url=await ctx.repo.investorProofUrl(out.path);}catch{}
  if(typeof url!=='string'||!url.startsWith('https://'))throw new ApiError(503,'UNAVAILABLE','Could not open the receipt. Try again.');
  return {status:200,body:{url,name:out.fileName}};
 }
 return {status:200,body:await call(ctx,user.id,action,data)};
});}
