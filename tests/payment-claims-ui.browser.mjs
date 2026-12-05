// Real React "Prove payments" (salesman) and "Payments to confirm" (Director) cards + browser clicks.
// Sample cars, buyers and staff only. Every outside call is blocked; nothing leaves this computer.
// CLAIMS_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.CLAIMS_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
const PNG=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]);
const id=n=>`00000000-0000-4000-8000-00000000000${n}`;
const claim=(n,car,plate,name,piece,cents,method,state,extra={})=>({id:id(n),carId:car,piece,amountCents:cents,paidOn:'2026-11-28',method,note:'',slipName:'slip.png',submittedBy:'Sample Salesman',submittedAt:'2026-12-01T03:00:00Z',state,reviewedBy:null,reviewedAt:null,reason:null,moneyId:null,carPlate:plate,carName:name,...extra});
const mineCars=sent=>[
 {carId:'c1',owed:[{id:'cc1',type:'customer_collection',amountCents:200000,leftCents:200000},{id:'loan1',type:'loan_disbursement',amountCents:5320000,leftCents:5320000}],
  money:[{amountCents:5303000,deductionsCents:17000,loanPaymentId:'loan1',state:'to_match'}],claims:sent?[claim(9,'c1','WQK 4471','Honda City','deposit',200000,'cash','waiting')]:[]},
 {carId:'c2',owed:[],money:[{amountCents:3750000,deductionsCents:0,loanPaymentId:null,state:'to_match'}],claims:[claim(2,'c2','VBN 2208','Perodua Myvi','balance',100000,'transfer','waiting')]},
 {carId:'c3',owed:[{id:'loan3',type:'loan_disbursement',amountCents:5300000,leftCents:5300000}],money:[{amountCents:5300000,state:'to_match'}],
  claims:[claim(3,'c3','PKA 9015','Toyota Vios','down',500000,'transfer','sent_back',{reason:'Slip shows RM 4,500. Send the other slip too.',reviewedAt:'2026-12-02T03:00:00Z'})]},
 {carId:'c4',owed:[],money:[{amountCents:8900000,state:'to_match'}],claims:[]},
];
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  // ── Salesman ──
  {
   const page=await browser.newPage({viewport:{width:w,height:h}});
   await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
   const sent=[];
   await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
   await page.route('**/api/**',route=>{
    const body=route.request().postDataJSON()??{};
    if(body.scope==='payment_claims'&&body.action==='mine')return route.fulfill({json:{cars:mineCars(sent.length>0)}});
    if(body.scope==='payment_claims'&&body.action==='submit'){sent.push(body);return route.fulfill({json:{claim:{id:id(9)}}});}
    return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
   });
   await page.goto(server.resolvedUrls.local[0]+'tests/payment-claims-ui/index.html?view=sales');
   const card=page.getByRole('region',{name:'Prove payments'});
   await card.getByText('2 to prove').waitFor();
   // Sent back first, then money to prove, then waiting; fully proven cars are not listed.
   const rows=await card.locator('button[aria-expanded]').allInnerTexts();
   assert.deepEqual(rows.map(t=>t.split('·')[0].trim()),['PKA 9015','WQK 4471','VBN 2208']);
   assert.equal(await card.getByText('JTR 330').count(),0);
   assert.match(rows[0],/RM 8,000\.00\s+to prove/);assert.match(rows[1],/RM 2,000\.00\s+to prove/);assert.match(rows[2],/RM 1,000\.00\s+waiting/);
   // Key the deposit for WQK 4471, paid in cash, with the receipt photo.
   await card.getByRole('button',{name:/WQK 4471/}).click();
   assert.equal(await card.getByLabel('Amount (RM)').inputValue(),'2000.00');
   const send=card.getByRole('button',{name:'Send to director'});
   assert.ok(await send.isDisabled(),'slip is required');
   await card.getByRole('radio',{name:'Cash'}).click();
   await card.getByLabel('Slip').setInputFiles({name:'receipt.png',mimeType:'image/png',buffer:PNG});
   await card.getByLabel('Date paid').fill('2026-11-28');
   assert.ok(await send.isEnabled());
   await send.click();
   await card.getByText('Waiting for director').waitFor();
   assert.equal(sent.length,1);
   const {requestId,base64,...rest}=sent[0];
   assert.match(requestId,/^claim_[0-9a-f]{32}$/);assert.equal(base64,PNG.toString('base64'));
   assert.deepEqual(rest,{scope:'payment_claims',action:'submit',carId:'c1',piece:'deposit',amountCents:200000,paidOn:'2026-11-28',method:'cash',fileName:'receipt.png',mimeType:'image/png'});
   // The sent-back car shows why, and offers both pieces.
   await card.getByRole('button',{name:/PKA 9015/}).click();
   await card.getByText('Slip shows RM 4,500. Send the other slip too.').waitFor();
   await card.getByRole('radio',{name:'Down payment · RM 5,000.00'}).click();
   assert.equal(await card.getByLabel('Amount (RM)').inputValue(),'5000.00');
   if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
   if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?1:3}-${tag}-salesman.png`),fullPage:true});
   await page.close();
  }
  // ── Salesman, before delivery: booking fee, loan down payment, cash part payments ──
  {
   const page=await browser.newPage({viewport:{width:w,height:h}});
   await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
   const sent=[];
   await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
   await page.route('**/api/**',route=>{
    const body=route.request().postDataJSON()??{};
    if(body.scope==='payment_claims'&&body.action==='mine')return route.fulfill({json:{cars:[
     {carId:'c5',owed:[],money:[],claims:[]},
     {carId:'c6',owed:[],money:[],claims:[claim(5,'c6','CSH 5050','Toyota Vios','balance',2500000,'transfer','waiting'),...(sent.length?[claim(6,'c6','CSH 5050','Toyota Vios','balance',1000000,'cash','waiting')]:[])]},
     {carId:'c7',owed:[],money:[],claims:[]},
     {carId:'c8',owed:[],money:[],claims:[]}]}});
    if(body.scope==='payment_claims'&&body.action==='submit'){sent.push(body);return route.fulfill({json:{claim:{id:id(6)}}});}
    return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
   });
   await page.goto(server.resolvedUrls.local[0]+'tests/payment-claims-ui/index.html?view=sales&case=early');
   const card=page.getByRole('region',{name:'Prove payments'});
   await card.getByText('3 to prove').waitFor();
   const rows=await card.locator('button[aria-expanded]').allInnerTexts();
   assert.deepEqual(rows.map(t=>t.split('·')[0].trim()),['CSH 5050','LNA 3030','BKD 1122']);
   assert.equal(await card.getByText('OLD 7788').count(),0,'an old booking fee with its photo stays as it is');
   // Cash deal 50,000, 25,000 already sent: 25,000 left to prove.
   assert.match(rows[0],/RM 25,000\.00\s+to prove/);assert.match(rows[1],/RM 7,000\.00\s+to prove/);assert.match(rows[2],/RM 1,000\.00\s+to prove/);
   // Loan deal: booking fee and the down payment (what is left besides the loan).
   await card.getByRole('button',{name:/LNA 3030/}).click();
   await card.getByRole('radio',{name:'Deposit · RM 2,000.00'}).waitFor();
   await card.getByRole('radio',{name:'Down payment · RM 5,000.00'}).click();
   assert.equal(await card.getByLabel('Amount (RM)').inputValue(),'5000.00');
   if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?5:7}-${tag}-early-loan.png`),fullPage:true});
   // Booked car still for sale: only the booking fee.
   await card.getByRole('button',{name:/BKD 1122/}).click();
   assert.equal(await card.getByLabel('Amount (RM)').inputValue(),'1000.00');
   // Cash car: the form starts at what is left; the salesman keys a smaller part.
   await card.getByRole('button',{name:/CSH 5050/}).click();
   assert.equal(await card.getByLabel('Amount (RM)').inputValue(),'25000.00');
   await card.getByLabel('Amount (RM)').fill('10000');
   await card.getByRole('radio',{name:'Cash'}).click();
   await card.getByLabel('Slip').setInputFiles({name:'receipt.png',mimeType:'image/png',buffer:PNG});
   await card.getByRole('button',{name:'Send to director'}).click();
   await card.getByText('RM 15,000.00').first().waitFor();
   const {requestId,base64,...rest}=sent[0];
   assert.deepEqual(rest,{scope:'payment_claims',action:'submit',carId:'c6',piece:'balance',amountCents:1000000,paidOn:'2026-12-04',method:'cash',fileName:'receipt.png',mimeType:'image/png'});
   assert.equal(await card.getByLabel('Amount (RM)').inputValue(),'15000.00','next part starts at what is left');
   if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
   if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?6:8}-${tag}-early-part.png`),fullPage:true});
   await page.close();
  }
  // ── Director ──
  {
   const page=await browser.newPage({viewport:{width:w,height:h}});
   await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
   const acts=[];let waiting=[claim(1,'c1','WQK 4471','Honda City','deposit',200000,'cash','waiting',{note:'Paid at showroom'}),claim(2,'c2','VBN 2208','Perodua Myvi','balance',100000,'transfer','waiting')];
   await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
   await page.route('**/api/**',route=>{
    const body=route.request().postDataJSON()??{};
    if(body.scope==='company_bank_payments'&&body.action==='banks')return route.fulfill({json:{banks:[{id:'bank-1',name:'Sample Bank',openingDate:'2026-11-01',openingCents:0}]}});
    if(body.scope==='payment_claims'&&body.action==='waiting')return route.fulfill({json:{claims:waiting}});
    if(body.scope==='payment_claims'&&body.action==='open_slip')return route.fulfill({json:{url:'https://storage.example/slip.png',name:'slip.png'}});
    if(body.scope==='payment_claims'&&['confirm','send_back'].includes(body.action)){acts.push(body);waiting=waiting.filter(k=>k.id!==body.id);return route.fulfill({json:{claim:{id:body.id}}});}
    return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
   });
   await page.goto(server.resolvedUrls.local[0]+'tests/payment-claims-ui/index.html?view=director');
   const card=page.getByRole('region',{name:'Payments to confirm'});
   await card.getByText('2 waiting').waitFor();
   await card.getByRole('button',{name:'View slip'}).first().click();
   await card.getByRole('link',{name:'Open slip ↗'}).waitFor();
   const first=card.locator('.cs-row').filter({hasText:'WQK 4471'});
   assert.equal(await first.getByLabel('Bank',{exact:true}).inputValue(),'bank-1','one bank is picked for you');
   // Cash reached the bank a day later.
   await first.getByLabel('In bank on').fill('2026-11-29');
   if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
   if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?2:4}-${tag}-director.png`),fullPage:true});
   await first.getByRole('button',{name:'Confirm'}).click();
   await card.getByText('1 waiting').waitFor();
   const second=card.locator('.cs-row').filter({hasText:'VBN 2208'});
   await second.getByRole('button',{name:'Send back'}).click();
   const reasonBox=second.getByLabel('Why send back');
   const sendBack=second.getByRole('button',{name:'Send back'});
   assert.ok(await sendBack.isDisabled(),'a reason is required');
   await reasonBox.fill('Slip is for another car');
   await sendBack.click();
   await card.getByText('Nothing waiting ✓').waitFor();
   assert.deepEqual(acts.map(({scope,...a})=>a),[{action:'confirm',id:id(1),bankAccountId:'bank-1',receivedOn:'2026-11-29'},{action:'send_back',id:id(2),reason:'Slip is for another car'}]);
   await page.close();
  }
 }
 console.log('PASS isolated real-browser payment proof: before delivery the salesman proves the booking fee, the loan down payment and cash part payments (what is left shows); salesman sees sent back / to prove / waiting, sends a cash deposit with its receipt; Director views the slip, confirms into the bank with the bank date, sends one back with a reason; PC and phone. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
