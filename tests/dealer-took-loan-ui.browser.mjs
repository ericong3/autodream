// Real React sold-car page, Money in step, for a sample dealer-deal car.
// The bank paid the loan straight to the dealer and kept a charge: "Dealer took it"
// sends the loan, the charge and the date, and the loan line then shows who got it.
// Every outside call is blocked; nothing leaves this computer.
// DEALER_LOAN_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.DEALER_LOAN_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
const carCase={state:'active',missingDocs:0,toPay:0,toPayCents:0,toCollectCents:8489152,moneyNoSlip:0,agreementMissing:false,dealerNotApproved:true,sentBack:0,investorOpen:false};
const dealCase={car_id:'c1',customer_id:'b1',terms:'fixed_amount',dealer_basis_points:null,capital_cents:7650000,fixed_cents:7650000,revenue_cents:8489152,loan_cents:7479152,lender_cents:0,
 dealer:{name:'Sample Motor'},customer_payment_id:'consign-customer_collection:c1',loan_payment_id:'consign-loan_disbursement:c1',lender_payment_id:null,dealer_payment_id:null,recovery_payment_id:null,opened_at:'2026-11-01T02:00:00Z',approved_at:null,settlement:null};
const savedLoan={loanCents:7480000,lineCents:7479152,chargeCents:150000,dealerCents:7330000,refundCents:848,chargeLabel:'Loan charge · Sample Capital',takenOn:'2026-11-08'};
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
  const sent=[];let taken=false;
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const body=route.request().postDataJSON()??{};
   if(body.scope==='money_received'&&body.action==='list')return route.fulfill({json:{entries:[]}});
   if(body.scope==='doc_todo'&&body.action==='cases')return route.fulfill({json:{cars:{c1:carCase}}});
   if(body.scope==='doc_todo')return route.fulfill({json:{items:[],total:0}});
   if(body.scope==='consignment_finance'&&body.action==='snapshot')return route.fulfill({json:{carId:'c1',case:dealCase,payments:[],dealerLoan:taken?savedLoan:null}});
   if(body.scope==='consignment_finance'&&body.action==='dealer_took_loan'){
    sent.push(body);taken=true;
    return route.fulfill({json:{carId:'c1',case:dealCase,dealerLoan:savedLoan,journals:[],
     car:{id:'c1',car_plate:'WXY 2021',make:'Mitsubishi',model:'Triton',year:2021,status:'delivered',selling_price:84891.52,date_added:'2026-06-01',photos:[],misc_costs:[],
      consignment:{dealer:'Sample Motor',terms:'fixed_amount',fixedAmount:76500},consignment_finance_open:true,money_received:true,disbursement_status:'disbursed',disbursement_amount:74800,disbursement_date:'2026-11-08'},
     payments:[{id:'consign-loan_disbursement:c1',car_id:'c1',type:'loan_disbursement',status:'transferred',amount:74791.52,bank_paid_cents:7479152,recipient_type:'customer',recipient_id:'b1',recipient_name:'Customer bank loan',description:'Consignment deal loan_disbursement',created_at:'2026-10-20T02:00:00Z'}]}});
   }
   return route.fulfill({json:{data:[]}});
  });

  // Deal not open yet: no "Dealer took" in the loan form (the deal must be open first).
  await page.goto(server.resolvedUrls.local[0]+'tests/dealer-took-loan-ui/index.html?deal=closed');
  const row=name=>page.locator('.cs-row').filter({has:page.getByText(name,{exact:true})});
  assert.equal(await page.getByRole('button',{name:'Dealer took it'}).count(),0,'no separate Dealer took it button');

  // Deal open: Mark received → the loan form → "Sample Motor took" chip.
  // Sample Capital lent 74,800 (8.48 above the deal), kept 1,500; Sample Motor got 73,300; nothing came to us.
  await page.goto(server.resolvedUrls.local[0]+'tests/dealer-took-loan-ui/index.html');
  const loanRow=row('Bank loan · Sample Capital');
  await loanRow.getByRole('button',{name:'Mark received'}).click();
  await page.getByLabel('Amount received').fill('0');
  await page.getByRole('button',{name:'+ Sample Motor took'}).click();
  await page.getByLabel('Amount for Sample Motor took').fill('73300');
  await page.getByRole('button',{name:'+ Bank fee'}).click();
  await page.getByLabel('Amount for Bank fee').fill('1500');
  await page.getByText('RM 8.48 above the deal · customer refund').waitFor();
  if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
  if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?1:3}-${tag}-dealer-took-form.png`),fullPage:tag==='phone'});
  await page.getByRole('button',{name:/^Save/}).click();
  await loanRow.getByText('Taken by Sample Motor · 8 Nov 2026').waitFor();
  await loanRow.getByText('Sample Motor got RM 73,300.00 · bank took RM 1,500.00').waitFor();
  assert.equal(await loanRow.getByRole('button').count(),0,'no more loan buttons');
  assert.equal(sent.length,1);
  const {requestId,takenOn,...rest}=sent[0];
  assert.match(requestId,/^dealer_took_[0-9a-f]{32}$/);
  assert.deepEqual(rest,{scope:'consignment_finance',action:'dealer_took_loan',carId:'c1',loanCents:7480000,chargeCents:150000,usCents:0,chargeLabel:'Bank fee'});
  if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?2:4}-${tag}-dealer-took-saved.png`),fullPage:tag==='phone'});
  await page.close();
 }
 console.log('PASS isolated real-browser dealer took the loan: no separate button; Mark received form has the dealer chip; sends loan 74,800 (8.48 refund), charge 1,500, nothing to us; the loan line shows Taken by the dealer with what it got; PC and phone. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
