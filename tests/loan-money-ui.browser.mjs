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
  const amount=page.getByLabel('Amount received');
  const save=page.getByRole('button',{name:/^Save/});
  // Opens on the whole loan, the only bank picked: one press saves.
  await page.getByText('RM 53,200.00').first().waitFor();
  assert.equal(await amount.inputValue(),'53200.00');
  assert.equal(await page.getByLabel('Bank').inputValue(),'bank-1');
  assert.ok(await save.isEnabled(),'full loan saves as is');
  await save.getByText('Save · RM 53,200.00').waitFor();
  if(shots)await page.screenshot({path:join(shots,`${tag}-1-full.png`),fullPage:true});

  // Less came in: it must be explained, or left to come later.
  await amount.fill('53100.00');
  await page.getByText('RM 100.00 less than the loan').waitFor();
  await page.getByText('Not explained yet').waitFor();
  assert.ok(await save.isDisabled(),'gap not explained');
  await page.getByText('Explain the RM 100.00, or tap “rest comes later”').waitFor();
  // A chip fills the rest; the amount can be changed.
  await page.getByRole('button',{name:'+ Bank fee'}).click();
  assert.equal(await page.getByLabel('Amount for Bank fee').inputValue(),'100.00');
  await page.getByText('All explained ✓').waitFor();
  await page.getByLabel('Amount for Bank fee').fill('170');
  await page.getByText('RM 70.00 too much').waitFor();
  // The whole loan was keyed by mistake: it offers what the bank really sent.
  await page.getByText('RM 170.00 taken off, so the bank sent RM 53,030.00.').waitFor();
  await page.getByRole('button',{name:'Use RM 53,030.00'}).click();
  assert.equal(await amount.inputValue(),'53030.00');
  await page.getByText('All explained ✓').waitFor();
  assert.ok(await save.isEnabled(),'now it adds up');
  // Slip and More are optional, tucked away.
  await page.getByText('Optional · you can add it later').waitFor();
  await page.getByRole('button',{name:'More · reference, note'}).click();
  assert.equal(await page.getByLabel('Note').inputValue(),'Bank loan · Sample Bank');
  if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
  if(shots)await page.screenshot({path:join(shots,`${tag}-2-taken-off.png`),fullPage:true});

  // "Rest comes later" drops the lines and saves only the money in.
  await page.getByRole('button',{name:'Not taken off · rest comes later'}).click();
  await page.getByText('RM 170.00 stays to receive later.').waitFor();
  assert.ok(await save.isEnabled());
  await page.getByRole('button',{name:'Undo'}).click();
  await page.getByText('Not explained yet').waitFor();
  await page.getByRole('button',{name:'+ Bank fee'}).click();

  // More than the loan is stopped.
  await amount.fill('53300');
  await page.getByText('More than the loan still to receive. Check the amount.').waitFor();
  assert.ok(await save.isDisabled());
  await amount.fill('53030.00');
  await save.click();
  await page.waitForFunction(()=>window.didClose===true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].amountCents,5303000);
  assert.deepEqual(sent[0].deductions,[{label:'Bank fee',group:'bank_fee',amountCents:17000}]);
  await page.close();
 }
 console.log('PASS isolated real-browser Loan money received: opens on the full loan, gap must be explained or left for later, chip fills the rest, whole-loan mistake offers what the bank sent, more than the loan stopped, saves 53,030 + 170 bank fee, phone. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
