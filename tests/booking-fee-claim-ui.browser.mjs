// Real React pages with made-up data: a salesman keys a booking fee for a customer with no car, the bin stays shut while
// we hold the money, cancel (refund / company keeps), and the Director's Booking fees page. Nothing leaves this computer.
// BOOKING_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.BOOKING_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
const base={customerId:'b1',held:true,amountCents:50000,claimId:'k1',paidOn:'2026-12-03',method:'cash',sentBack:null,rejected:null,cancelId:null,kind:null,reason:null,bankName:null,accountNo:null,accountName:null};
let browser;
async function open(w,h,query,{bookings=[],waiting=[]}={}){
 const ctx=await browser.newContext({viewport:{width:w,height:h}}),page=await ctx.newPage(),calls=[],saves=[],errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.route(u=>u.pathname.includes('/storage/v1/object/'),r=>r.fulfill({json:{Key:'car-photos/sample',Id:'sample'}}));
 await page.route(u=>u.pathname.includes('/rest/v1/customers'),r=>{if(r.request().method()==='PATCH'){saves.push(r.request().postDataJSON());return r.fulfill({json:[{id:'b1'}]});}return r.fulfill({json:[]});});
 const state={waiting};
 await page.route('**/api/**',r=>{
  const b=r.request().postDataJSON()??{};
  if(b.scope!=='booking_fee')return r.fulfill({json:{data:[],papers:[]}});
  if(b.action==='list')return r.fulfill({json:{bookings}});
  if(b.action==='waiting')return r.fulfill({json:{items:state.waiting,banks:[{id:'00000000-0000-4000-8000-000000000001',name:'Bank'}]}});
  calls.push(b);
  const next={submit:{...base,state:'checking'},ask:{...base,state:b.kind==='keep'?'keep_asked':'refund_asked',kind:b.kind,reason:b.reason}}[b.action]??{...base,state:'in_bank'};
  if(['confirm','match','approve','paid','send_back','reject'].includes(b.action))state.waiting=state.waiting.filter(x=>x.customerId!==b.customerId);
  return r.fulfill({json:{booking:next}});
 });
 await page.goto(server.resolvedUrls.local[0]+'tests/booking-fee-claim-ui/index.html?'+query);
 const shot=async n=>{if(!shots)return;await new Promise(r=>setTimeout(r,500));await page.screenshot({path:join(shots,`${w>800?'pc':'phone'}-${n}.png`)});};
 const fits=async()=>assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.bf-form *,.bf-card *,.bf-row *')].every(e=>{const b=e.getBoundingClientRect();return !b.width||e.closest('[hidden]')||(b.left>=-1&&b.right<=innerWidth+1);})),'fits the screen');
 return {page,calls,saves,errors,shot,fits,ctx};
}
async function salesman(w,h){
 const {page,calls,saves,errors,shot,fits,ctx}=await open(w,h,'');
 const box=page.getByRole('region',{name:'Booking fee'});
 await box.getByRole('button',{name:'Add'}).click();
 const send=page.getByRole('button',{name:'Send to Director'});assert.ok(await send.isDisabled());
 await page.getByLabel('Amount').fill('500');await page.getByLabel('Date paid').fill('2026-12-03');await page.getByRole('radio',{name:/Cash/}).click();
 await page.getByLabel('Receipt file').setInputFiles({name:'booking.png',mimeType:'image/png',buffer:PNG});
 await fits();await shot('1-add');await send.click();await box.getByText('Checking').waitFor();
 const {requestId,base64,fileName,mimeType,...rest}=calls[0];assert.match(requestId,/^booking_[0-9a-f]{32}$/);assert.ok(base64.length>0);
 assert.deepEqual(rest,{scope:'booking_fee',action:'submit',customerId:'b1',amountCents:50000,paidOn:'2026-12-03',method:'cash'},'no car needed');
 assert.ok(!saves.some(s=>'booking_fee' in s),'only the server writes the booking fee');
 await box.getByText('RM 500').waitFor();assert.equal(await box.getByRole('button',{name:'Cancel'}).count(),0,'no cancel before the Director confirms');
 await shot('2-checking');assert.deepEqual(errors,[]);await ctx.close();
}
async function cancel(w,h){
 const {page,calls,saves,errors,shot,fits,ctx}=await open(w,h,'',{bookings:[{...base,state:'in_bank'}]});
 const box=page.getByRole('region',{name:'Booking fee'});await box.getByText('In bank').waitFor();await shot('3-in-bank');
 await box.getByRole('button',{name:'Cancel'}).click();
 const send=page.getByRole('button',{name:'Send to Director'});
 await page.getByLabel('Reason').fill('Loan rejected');assert.ok(await send.isDisabled(),'refund needs the customer bank');
 await page.getByLabel('Customer bank').fill('Sample Bank');await page.getByLabel('Account number').fill('123');await page.getByLabel('Account name').fill('Sample Buyer');
 await fits();await shot('4-cancel');
 await page.getByRole('radio',{name:'Company keeps it'}).click();assert.equal(await page.getByLabel('Account number').count(),0);assert.ok(await send.isEnabled());
 await send.click();await box.getByText('Company keeps, asked').waitFor();
 assert.deepEqual(calls.at(-1),{scope:'booking_fee',action:'ask',customerId:'b1',kind:'keep',reason:'Loan rejected'});
 assert.ok(!saves.some(s=>s.is_trashed),'a cancel never bins the customer');assert.deepEqual(errors,[]);await ctx.close();
}
async function bin(w,h){
 const {page,saves,errors,shot,ctx}=await open(w,h,'',{bookings:[{...base,state:'in_bank'}]});
 await page.getByRole('region',{name:'Booking fee'}).getByText('In bank').waitFor();
 const menu=page.getByRole('button',{name:/Bin|Dead/i});
 if(!await menu.first().isVisible().catch(()=>false))await page.locator('[data-testid=lead-menu], button[aria-label="More"], button:has(svg.lucide-ellipsis-vertical), button:has(svg.lucide-more-vertical)').last().click();
 await menu.last().click();
 await page.getByText('We still hold').waitFor();await shot('5-not-yet');
 assert.ok(!saves.some(s=>s.is_trashed),'not binned');
 await page.getByRole('button',{name:'Cancel booking'}).click();await page.getByLabel('Reason').waitFor();
 assert.deepEqual(errors,[]);await ctx.close();
}
async function director(w,h){
 const line=(id,on)=>({id,on,text:'SAMPLE TRANSFER'}),x=(id,state,more={})=>({...base,customerId:id,state,customerName:'Buyer '+id,salesman:'Sample Salesman',car:null,lines:[],...more});
 const bank={kind:'refund',reason:'Loan rejected',bankName:'Sample Bank',accountNo:'123',accountName:'Sample Buyer'};
 const {page,calls,errors,shot,fits,ctx}=await open(w,h,'director&page=/booking-fees',{waiting:[x('a','checking',{lines:[line('L1','2026-12-03')]}),x('b','confirmed',{lines:[line('L2','2026-12-03')]}),x('c','refund_asked',bank),x('d','keep_asked',{kind:'keep',reason:'Changed mind'}),x('e','refund_to_pay',{...bank,lines:[line('L5','2026-12-04')]}),x('f','checking')]});
 const card=n=>page.getByRole('article',{name:new RegExp('Buyer '+n+'$')});
 await card('a').waitFor();await fits();await shot('6-director');
 await card('f').getByRole('button',{name:'Confirm, match later'}).click();await card('f').waitFor({state:'detached'});
 assert.deepEqual(calls.at(-1),{scope:'booking_fee',action:'confirm',customerId:'f'});
 await card('a').getByRole('button',{name:/SAMPLE/}).click();await card('a').getByRole('button',{name:'Confirm',exact:true}).click();await card('a').waitFor({state:'detached'});
 assert.equal(calls.at(-1).lineId,'L1');
 assert.ok(await card('b').getByRole('button',{name:'Match'}).isDisabled());await card('b').getByRole('button',{name:/SAMPLE/}).click();await card('b').getByRole('button',{name:'Match'}).click();await card('b').waitFor({state:'detached'});
 await card('c').getByRole('button',{name:'Reject'}).click();await page.getByLabel('Reason').fill('Call first');await page.getByRole('dialog').or(page.locator('.bf-form')).getByRole('button',{name:'Reject'}).last().click();await card('c').waitFor({state:'detached'});
 assert.deepEqual(calls.at(-1),{scope:'booking_fee',action:'reject',customerId:'c',reason:'Call first'});
 await card('d').getByRole('button',{name:'Approve'}).click();await card('d').waitFor({state:'detached'});assert.equal(calls.at(-1).state,'keep_asked');
 assert.ok(await card('e').getByRole('button',{name:'Done'}).isDisabled(),'a refund needs its bank line');
 await card('e').getByRole('button',{name:/SAMPLE/}).click();await card('e').getByRole('button',{name:'Done'}).click();
 await page.getByText('All done').waitFor();assert.deepEqual(errors,[]);await ctx.close();
}
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 // The first page warms the dev server; the rest run side by side.
 await salesman(1440,1000);
 await Promise.all([salesman(390,844),...[[1440,1000],[390,844]].flatMap(([w,h])=>[cancel(w,h),bin(w,h),director(w,h)])]);
 console.log('PASS booking fee pages (PC and phone): add with no car, cancel, company keeps, bin shut, Director confirm / match / approve / reject / done');
}finally{await browser?.close();await server.close();}
