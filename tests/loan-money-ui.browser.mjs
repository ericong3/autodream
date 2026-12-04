// Real React "Loan money received" form + browser clicks, with a sample car and bank only.
// Every outside call is blocked; nothing leaves this computer.
// LOAN_MONEY_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.LOAN_MONEY_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
  const sent=[];
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const body=route.request().postDataJSON()??{};
   if(body.scope==='company_bank_payments'&&body.action==='banks')return route.fulfill({json:{banks:[{id:'bank-1',name:'Sample Bank',openingDate:'2026-11-01',openingCents:0}]}});
   if(body.action==='record'){sent.push(body);return route.fulfill({json:{entry:{id:'m1',carId:'c1',amountCents:body.amountCents,receivedOn:body.receivedOn,bankName:'Sample Bank',bankReference:'',beforeOpening:false,note:'',state:'to_match',hasSlip:false,recordedAt:'2026-12-04T02:00:00Z'}}});}
   return route.fulfill({json:{data:[]}});
  });
  await page.goto(server.resolvedUrls.local[0]+'tests/loan-money-ui/index.html');
  const save=page.getByRole('button',{name:'Save money received'});
  await page.getByText('On your Sample Bank statement · goes into Sample Bank.').waitFor();

  // The case that got stuck: the whole loan keyed, plus a RM 170 bank fee with no name.
  await page.getByLabel(/Bank or panel transferred to us/).fill('53200.00');
  await page.getByLabel('Date received').fill('2026-11-03');
  await page.getByRole('button',{name:'+ Add deduction'}).click();
  await page.getByLabel('Deduction amount').fill('170');
  await page.getByLabel('Group').selectOption('bank_fee');
  // The name box has room again, and the group name stands in for a blank name.
  const nameBox=await page.getByLabel('Deduction name').boundingBox();
  assert.ok(nameBox.width>=100,`name box is ${nameBox.width}px wide`);
  assert.equal(await page.getByLabel('Deduction name').getAttribute('placeholder'),'Bank fee');
  // It says why it can't save, and offers the right amount.
  await page.getByText('RM 170.00 taken off, so the bank sent RM 53,030.00.').waitFor();
  assert.ok(await save.isDisabled(),'whole loan + a deduction does not add up');
  if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?1:3}-${tag}-stuck.png`),fullPage:true});
  await page.getByRole('button',{name:'Use RM 53,030.00'}).click();
  assert.equal(await page.getByLabel(/Bank or panel transferred to us/).inputValue(),'53030.00');
  await page.getByText('All RM 170.00 explained ✓').waitFor();
  assert.ok(await save.isEnabled(),'now it adds up');
  if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
  if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?2:4}-${tag}-ready.png`),fullPage:true});
  await save.click();
  await page.waitForFunction(()=>window.didClose===true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].amountCents,5303000);
  assert.deepEqual(sent[0].deductions,[{label:'Bank fee',group:'bank_fee',amountCents:17000}]);
  await page.close();
 }
 console.log('PASS isolated real-browser Loan money received: name box has room, blank name takes the group name, whole-loan amount shows what the bank sent, saves 53,030 + 170 bank fee, phone. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
