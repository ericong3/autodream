// Real React sold-car page, Money in step, with a sample car only.
// The loan money came in with a bank fee taken off; it must tick the bank loan,
// not fill the deposit line. Every outside call is blocked; nothing leaves this computer.
// CAR_MONEY_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.CAR_MONEY_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
const entry={id:'m1',carId:'c1',amountCents:5303000,receivedOn:'2026-11-03',bankName:'Sample Bank',bankReference:'',beforeOpening:false,note:'Bank loan · Sample Bank',state:'to_match',hasSlip:true,recordedAt:'2026-12-04T02:00:00Z',
 loanPaymentId:'loan_disbursement_c1',deductionsCents:17000,deductions:[{label:'Bank fee',group:'bank_fee',amountCents:17000}]};
const carCase={state:'active',missingDocs:0,toPay:0,toPayCents:0,toCollectCents:200000,moneyNoSlip:0,agreementMissing:false,dealerNotApproved:false,sentBack:0,investorOpen:false};
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const body=route.request().postDataJSON()??{};
   if(body.scope==='money_received'&&body.action==='list')return route.fulfill({json:{entries:[entry]}});
   if(body.scope==='doc_todo'&&body.action==='cases')return route.fulfill({json:{cars:{c1:carCase}}});
   if(body.scope==='doc_todo')return route.fulfill({json:{items:[],total:0}});
   return route.fulfill({json:{data:[]}});
  });
  await page.goto(server.resolvedUrls.local[0]+'tests/car-money-in-ui/index.html');
  await page.getByText('Recorded in the bank for this car').waitFor();
  const row=name=>page.locator('.cs-row').filter({has:page.getByText(name,{exact:true})});
  // The bank loan is received; the deposit line still waits for its own money.
  await row('Bank loan · Sample Bank').getByText('Received',{exact:true}).waitFor();
  assert.equal(await row('Bank loan · Sample Bank').getByRole('button',{name:'Mark received'}).count(),0,'no second loan form');
  await row('Deposit').getByText('Waiting',{exact:true}).waitFor();
  assert.equal(await row('Deposit').getByRole('button',{name:'Mark received'}).count(),1);
  await page.getByText('RM 2,000.00 to collect').first().waitFor();
  await page.getByText('1 of 2 in').waitFor();
  assert.equal(await page.getByRole('button',{name:'Undo'}).count(),0,'money with loan deductions has no Undo');
  // The Delivered tab is told the loan is in, with the bank date.
  await page.waitForFunction(()=>window.received.length===1);
  assert.deepEqual(await page.evaluate(()=>window.received),['2026-11-03']);
  if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
  if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?1:2}-${tag}-money-in.png`),fullPage:true});
  await page.close();
  // Disbursed on a short PC screen: the loan box opens under the bank loan line, in view, ready to type.
  const short=await browser.newPage({viewport:{width:w,height:tag==='pc'?640:h}});
  await short.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
  await short.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await short.route('**/api/**',route=>{const body=route.request().postDataJSON()??{};
   if(body.scope==='doc_todo'&&body.action==='cases')return route.fulfill({json:{cars:{c1:carCase}}});
   if(body.scope==='money_received'&&body.action==='list')return route.fulfill({json:{entries:[]}});
   return route.fulfill({json:{items:[],total:0,claims:[]}});});
  await short.goto(server.resolvedUrls.local[0]+'tests/car-money-in-ui/index.html?case=waiting');
  await short.getByRole('button',{name:'Disbursed'}).click();
  const amount=short.getByLabel('Loan approved by the bank (RM)');
  await amount.waitFor();
  await short.waitForTimeout(600);
  assert.ok(await amount.evaluate(el=>el===document.activeElement),'the amount box is ready to type');
  assert.equal(await amount.inputValue(),'53200.00');
  const inView=async loc=>loc.evaluate(el=>{const r=el.getBoundingClientRect();let p=el.parentElement;while(p){const s=getComputedStyle(p);if(/(auto|scroll)/.test(s.overflowY)&&p.scrollHeight>p.clientHeight){const q=p.getBoundingClientRect();if(r.top<q.top-1||r.bottom>q.bottom+1)return false;}p=p.parentElement;}return r.top>=0&&r.bottom<=window.innerHeight+1;});
  assert.ok(await inView(short.getByRole('button',{name:'Continue'})),'Continue is on screen');
  if(shots)await short.screenshot({path:join(shots,`${tag==='pc'?3:4}-${tag}-disbursed.png`)});
  await short.close();
 }
 // Disbursed after the loan line was already saved on the Delivered tab: use the saved line, no error.
 {
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  await page.clock.install({time:new Date('2026-12-08T15:30:00+08:00')});
  const saved={id:'loan_disbursement_c1',type:'loan_disbursement',car_id:'c1',recipient_type:'customer',recipient_id:'c1',recipient_name:'Bank — Honda City',amount:53200,description:'Bank loan receivable',status:'pending',created_at:'2026-12-08T07:29:45Z'};
  // The loan line insert is refused as a duplicate (direct or private-finance route); reading it back finds the saved one.
  await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname==='127.0.0.1')return route.continue();
   if(u.pathname.endsWith('/rest/v1/payments'))return route.request().method()==='POST'?route.fulfill({status:409,json:{code:'23505',message:'duplicate key value violates unique constraint "payments_pkey"'}}):route.fulfill({json:[saved]});
   return route.abort();});
  await page.route('**/api/**',route=>{const body=route.request().postDataJSON()??{};
   if(body.scope==='private_finance'&&body.table==='payments'&&body.operation==='insert')return route.fulfill({status:503,json:{error:'Could not confirm this finance change. Refresh before trying again.'}});
   if(body.scope==='private_finance'&&body.table==='payments')return route.fulfill({json:{data:[saved]}});
   if(body.scope==='doc_todo'&&body.action==='cases')return route.fulfill({json:{cars:{c1:carCase}}});
   if(body.scope==='money_received'&&body.action==='list')return route.fulfill({json:{entries:[]}});
   return route.fulfill({json:{items:[],total:0,claims:[],data:[]}});});
  await page.goto(server.resolvedUrls.local[0]+'tests/car-money-in-ui/index.html?case=waiting');
  await page.getByRole('button',{name:'Disbursed'}).click();
  await page.getByRole('button',{name:'Continue'}).click();
  await page.getByLabel('Loan approved by the bank (RM)').waitFor({state:'detached'});
  assert.equal(await page.getByText('Could not confirm this finance change').count(),0,'no error');
  assert.equal(await page.getByRole('button',{name:'Disbursed'}).count(),0,'the saved loan line is used');
  if(shots)await page.screenshot({path:join(shots,'6-pc-loan-already-saved.png')});
  await page.close();
 }
 // Undo: Disbursed pressed too fast. The Director says why; the money goes; the list reloads empty.
 {
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  await page.clock.install({time:new Date('2026-12-07T17:00:00+08:00')});
  const sent=[];let gone=false;
  const plain={...entry,id:'00000000-0000-4000-8000-0000000000aa',amountCents:3360000,loanPaymentId:null,deductionsCents:0,deductions:[],hasSlip:false};
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{const body=route.request().postDataJSON()??{};
   if(body.scope==='money_received'&&body.action==='undo'){sent.push(body);gone=true;return route.fulfill({json:{undone:{moneyId:body.id,carId:'c1',amountCents:3360000,loanLineRemoved:true,carReset:true}}});}
   if(body.scope==='money_received'&&body.action==='list')return route.fulfill({json:{entries:gone?[]:[plain]}});
   if(body.scope==='doc_todo'&&body.action==='cases')return route.fulfill({json:{cars:{c1:carCase}}});
   return route.fulfill({json:{items:[],total:0,claims:[],data:[]}});});
  await page.goto(server.resolvedUrls.local[0]+'tests/car-money-in-ui/index.html');
  await page.getByText('Recorded in the bank for this car').waitFor();
  await page.getByRole('button',{name:'Undo'}).click();
  const why=page.getByLabel('Why');await why.waitFor();
  const confirm=page.getByRole('button',{name:'Undo',exact:true});
  assert.equal(await confirm.isDisabled(),true,'a reason is needed');
  await why.fill('Pressed Disbursed too fast');await confirm.click();
  await page.getByText('Recorded in the bank for this car').waitFor({state:'detached'});
  assert.deepEqual(sent.map(b=>({id:b.id,reason:b.reason})),[{id:plain.id,reason:'Pressed Disbursed too fast'}]);
  if(shots)await page.screenshot({path:join(shots,'5-pc-undone.png')});
  await page.close();
 }
 console.log('PASS isolated real-browser Money in: loan money with a bank fee ticks the bank loan, deposit still waits, Delivered tab gets 3 Nov; Disbursed box opens in view on a short screen; Undo with a reason removes the money; Disbursed reuses a loan line saved elsewhere; phone. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
