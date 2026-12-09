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
 case:{car_id:'test-car',dealer:{name:'2TN',bankName:'Maybank',accountNumber:'7665',accountHolder:'2TN'},terms:'fixed_amount',fixed_cents:2494478,capital_cents:2494478,lender_cents:0,dealer_basis_points:null,opened_at:'2026-12-04T00:00:00Z',approved_at:null,settlement:null},
 review:{sourceRevision:'a'.repeat(32),costCents:594496,companyResultCents:-48974,dealerPayableCents:2494478,dealerOwesCompanyCents:0},documents:[],
 payments:[pay('loan','loan_disbursement',29500,{recipient_type:'customer'}),pay('payout','consignment_payout',24044.78,{recipient_type:'dealer',recipient_name:'2TN'}),pay('bill','repair',38,{recipient_name:'Tai Hon'}),pay('paid-bill','misc_cost',200,{status:'transferred'})]};
let browser;
try{
 await server.listen();const base=server.resolvedUrls.local[0];
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')?{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'}:{})});
 const open=async(query,snap=snapshot,ready='Undo this deal')=>{const page=await browser.newPage({viewport:{width:1280,height:900}});const calls=[];
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',async route=>{const body=route.request().postDataJSON();calls.push(body);await route.fulfill({json:snap});});
  await page.goto(base+'tests/consignment-ui/index.html?role=director&embedded=1'+query);await page.getByRole('button',{name:ready}).first().waitFor();return {page,calls};};
 // Only the dealer payout is listed; the bank loan and car bills are not repeated here.
 const {page,calls}=await open('');
 await page.getByText('2TN',{exact:true}).first().waitFor();
 assert.equal(await page.getByText('Payout',{exact:false}).count()>0||await page.getByText('Dealer payout',{exact:true}).count()>0,true);
 for(const gone of ['Money & bills','Tai Hon','Correct bill','Correct terms','History (1)'])assert.equal(await page.getByText(gone,{exact:true}).count(),0,gone+' is not on the dealer step');
 assert.equal(await page.getByRole('button',{name:'Mark received'}).count(),0,'no second Mark received for the bank loan');
 if(process.env.DEALER_SHOT)await page.screenshot({path:process.env.DEALER_SHOT,fullPage:true});
 // Opened: the same screen as before opening, locked, with the projection and Undo this deal.
 const amount=page.getByLabel('Take back (RM)',{exact:true});assert.equal(await amount.inputValue(),'24944.78');assert.equal(await amount.getAttribute('readonly'),'');
 await page.getByText('Projection',{exact:true}).waitFor();await page.getByText('We lose',{exact:true}).waitFor();await page.getByText('Dealer gets',{exact:true}).waitFor();
 assert.equal(await page.getByRole('tab',{name:'Profit sharing'}).isDisabled(),true,'locked until Undo');
 assert.equal(await page.getByLabel('Why the change').count(),0,'no reason box');
 // Undo this deal: choose again, then Open this deal saves it.
 await page.getByRole('button',{name:'Undo this deal'}).click();
 await amount.fill('21000');
 if(process.env.DEALER_SHOT)await page.screenshot({path:process.env.DEALER_SHOT.replace(/.png$/,'-edit.png'),fullPage:true});
 await page.getByRole('button',{name:'Open this deal'}).click();await new Promise(r=>setTimeout(r,800));
 const sent=calls.find(c=>c.action==='set_terms');assert.ok(sent,'deal saved');assert.equal(sent.terms,'fixed_amount');assert.equal(sent.fixedAmountCents,2100000);assert.equal(sent.reason,undefined);
 // Switch to Profit sharing the same way.
 calls.length=0;
 await page.getByRole('button',{name:'Undo this deal'}).click();
 await page.getByRole('tab',{name:'Profit sharing'}).click();
 const share=page.getByLabel('Dealer share (%)',{exact:true});await share.fill('40');
 const price=page.getByLabel('Purchase price (RM)',{exact:true});assert.equal(await price.inputValue(),'24944.78','same number as the take back');
 await price.fill('21000');await page.getByText('Dealer 40%',{exact:true}).waitFor();
 if(process.env.DEALER_SHOT)await page.screenshot({path:process.env.DEALER_SHOT.replace(/.png$/,'-share.png'),fullPage:true});
 await page.getByRole('button',{name:'Open this deal'}).click();await new Promise(r=>setTimeout(r,800));
 const sw=calls.find(c=>c.action==='set_terms');assert.ok(sw,'switch sent');assert.equal(sw.terms,'profit_split');assert.equal(sw.dealerBasisPoints,4000);assert.equal(sw.capitalCents,2100000);
 // Cancel puts it back and sends nothing.
 calls.length=0;await page.getByRole('button',{name:'Undo this deal'}).click();await page.getByRole('button',{name:'Cancel'}).click();assert.equal(calls.filter(c=>c.action==='set_terms').length,0);
 await page.close();
 // Approved, dealer not paid: Undo this deal, confirmed once.
 const approvedSnap={...snapshot,case:{...snapshot.case,approved_at:'2026-12-09T00:00:00Z',settlement:snapshot.review,dealer_payment_id:'payout'}};
 const un=await open('',approvedSnap);
 await un.page.getByRole('button',{name:'Undo this deal'}).click();
 if(process.env.DEALER_SHOT)await un.page.screenshot({path:process.env.DEALER_SHOT.replace(/.png$/,'-undo.png'),fullPage:true});
 await un.page.getByRole('button',{name:'Undo deal'}).last().click();await new Promise(r=>setTimeout(r,800));
 const u=un.calls.find(c=>c.action==='undo_approve');assert.ok(u,'undo sent');assert.equal(u.reason,undefined);
 await un.page.close();
 // Dealer already paid: no Undo.
 const paidSnap={...approvedSnap,payments:approvedSnap.payments.map(p=>p.id==='payout'?{...p,status:'transferred'}:p)};
 const pd=await open('',paidSnap,'Change amount');assert.equal(await pd.page.getByRole('button',{name:'Undo this deal'}).count(),0,'no undo once the dealer is paid');await pd.page.close();
 // "Correct bill" picked on the Bills step opens the correction here; a paid bill is refused.
 const fix=await open('&fix=bill',snapshot,'Undo this deal');await fix.page.getByText('Correct unpaid bill',{exact:true}).waitFor();await fix.page.close();
 const paid=await open('&fix=paid-bill');await paid.page.getByText(/cannot be corrected/).waitFor();await paid.page.close();
 console.log('PASS dealer step: only the deal and dealer payout (no repeated bills or bank loan), same screen as before opening with Undo this deal / Open this deal (no reason), switch to Profit sharing, Undo after Approve while the dealer is unpaid (hidden once paid), Correct bill from the Bills step opens here, paid bill refused. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
