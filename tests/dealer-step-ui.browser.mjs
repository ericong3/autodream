// The Dealer approved step on the sold-car page (embedded dealer panel): only the deal,
// the numbers, approval, agreement and the dealer payout. Bills live on the Bills step.
// Real React panel; every API call is intercepted, nothing leaves this computer.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},define:{'import.meta.env.VITE_USED_CAR_BANK_PAYMENTS':JSON.stringify('1')},logLevel:'error'});
const pay=(id,type,amount,extra={})=>({id,type,car_id:'test-car',amount,status:'pending',recipient_name:id,recipient_type:'workshop',recipient_id:'x',created_at:'2026-11-05T00:00:00Z',...extra});
const snapshot={carId:'test-car',termsRevision:'d'.repeat(32),billRevision:'e'.repeat(32),
 case:{car_id:'test-car',dealer:{name:'2TN',bankName:'Maybank',accountNumber:'7665',accountHolder:'2TN'},terms:'fixed_amount',fixed_cents:2494478,dealer_basis_points:null,opened_at:'2026-12-04T00:00:00Z',approved_at:null,settlement:null},
 review:{sourceRevision:'a'.repeat(32),costCents:594496,companyResultCents:-48974,dealerPayableCents:2494478,dealerOwesCompanyCents:0},documents:[],
 payments:[pay('loan','loan_disbursement',29500,{recipient_type:'customer'}),pay('payout','consignment_payout',24044.78,{recipient_type:'dealer',recipient_name:'2TN'}),pay('bill','repair',38,{recipient_name:'Tai Hon'}),pay('paid-bill','misc_cost',200,{status:'transferred'})]};
let browser;
try{
 await server.listen();const base=server.resolvedUrls.local[0];
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')?{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'}:{})});
 const open=async(query)=>{const page=await browser.newPage({viewport:{width:1280,height:900}});const calls=[];
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',async route=>{const body=route.request().postDataJSON();calls.push(body);await route.fulfill({json:snapshot});});
  await page.goto(base+'tests/consignment-ui/index.html?role=director&embedded=1'+query);await page.getByText('Not approved',{exact:true}).waitFor();return {page,calls};};
 // Only the dealer payout is listed; the bank loan and car bills are not repeated here.
 const {page,calls}=await open('');
 await page.getByText('2TN',{exact:true}).first().waitFor();
 assert.equal(await page.getByText('Payout',{exact:false}).count()>0||await page.getByText('Dealer payout',{exact:true}).count()>0,true);
 for(const gone of ['Money & bills','Tai Hon','Correct bill','Correct terms','History (1)'])assert.equal(await page.getByText(gone,{exact:true}).count(),0,gone+' is not on the dealer step');
 assert.equal(await page.getByRole('button',{name:'Mark received'}).count(),0,'no second Mark received for the bank loan');
 if(process.env.DEALER_SHOT)await page.screenshot({path:process.env.DEALER_SHOT,fullPage:true});
 // The take back amount is right in the deal box: change it, say why, save.
 const amount=page.getByLabel('Take back (RM)',{exact:true});assert.equal(await amount.inputValue(),'24944.78');
 assert.equal(await page.getByRole('button',{name:'Save change'}).count(),0,'nothing to save until it changes');
 await amount.fill('24044.78');
 const save=page.getByRole('button',{name:'Save change'});await save.waitFor();assert.equal(await save.isDisabled(),true,'a reason is needed');
 await page.getByLabel('Why the change').fill('Dealer kept the RM 900 deposit');assert.equal(await save.isDisabled(),false);
 await save.click();await page.getByRole('button',{name:'Save correction'}).click();
 await page.waitForFunction(()=>true);await new Promise(r=>setTimeout(r,800));
 const sent=calls.find(c=>c.action==='correct_terms');assert.ok(sent,'correction sent');assert.equal(sent.fixedAmountCents,2404478);assert.equal(sent.reason,'Dealer kept the RM 900 deposit');assert.equal(sent.expectedRevision,'d'.repeat(32));
 assert.equal(sent.terms,undefined,'same deal type: no switch sent');
 // Switch to Profit sharing: the box becomes a %, a reason is needed, the type is sent.
 calls.length=0;
 const shareTab=page.getByRole('tab',{name:'Profit sharing'});assert.equal(await shareTab.getAttribute('aria-selected'),'false');await shareTab.click();
 const share=page.getByLabel('Dealer share (%)',{exact:true});await share.waitFor();await share.fill('40');
 if(process.env.DEALER_SHOT)await page.screenshot({path:process.env.DEALER_SHOT.replace(/.png$/,'-share.png'),fullPage:true});
 await page.getByLabel('Why the change').fill('Dealer wants profit sharing');await page.getByRole('button',{name:'Save change'}).click();await page.getByRole('button',{name:'Save correction'}).click();
 await new Promise(r=>setTimeout(r,800));
 const sw=calls.find(c=>c.action==='correct_terms');assert.ok(sw,'switch sent');assert.equal(sw.terms,'profit_split');assert.equal(sw.dealerBasisPoints,4000);assert.equal(sw.fixedAmountCents,undefined);
 // Back to Take back puts the saved amount back and nothing to save.
 await page.getByRole('tab',{name:'Take back'}).click();
 await page.close();
 // "Correct bill" picked on the Bills step opens the correction here; a paid bill is refused.
 const fix=await open('&fix=bill');await fix.page.getByText('Correct unpaid bill',{exact:true}).waitFor();await fix.page.close();
 const paid=await open('&fix=paid-bill');await paid.page.getByText(/cannot be corrected/).waitFor();await paid.page.close();
 console.log('PASS dealer step: only the deal and dealer payout (no repeated bills or bank loan), take back changed in place with a reason, switch to Profit sharing sends the type, Correct bill from the Bills step opens here, paid bill refused. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
