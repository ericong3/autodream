// "Who brought the car in?" → ＋ Add spotter → In-house / Outside agent (with ＋ New agent),
// with browser clicks on computer and phone. Sample data only; every outside call is blocked.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.TALLY_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
try{
 await server.listen();
 const base=server.resolvedUrls.local[0];
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,900,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  const shot=async name=>{if(shots){await page.waitForTimeout(400);await page.screenshot({path:join(shots,`spotter-${tag}-${name}.png`)});}};
  const form=()=>page.evaluate(()=>window.form);
  await page.goto(base+'tests/spotter/index.html');
  const dlg=page.getByRole('dialog',{name:'Spotter'});
  const add=page.getByRole('button',{name:'＋ Add spotter'});
  await page.getByText('No spotter').waitFor();
  await shot('0-empty');

  // 1) In-house: pick + amount, then Add.
  await add.click();
  await dlg.getByRole('button',{name:/In-house/}).click();
  const go=dlg.getByRole('button',{name:'Add spotter'});
  assert.equal(await go.isDisabled(),true,'nothing picked');
  await dlg.getByRole('radio',{name:'VOON'}).click();
  assert.equal(await go.isDisabled(),true,'no amount');
  await dlg.getByLabel('Their commission (RM)').fill('500');
  await shot('1-inhouse');
  await go.click();
  await dlg.waitFor({state:'detached'});
  let f=await form();
  assert.deepEqual([f.sourceType,f.sourceSalesmanId,f.sourceSalesman,f.sourceCommission,f.externalSalesmanId,f.intakeCommission,f.make],['internal','u2','VOON',500,undefined,undefined,'Toyota']);
  await page.locator('.sp-row').getByText('VOON').waitFor();
  await page.locator('.sp-row').getByText('RM 500.00').waitFor();
  assert.equal(await add.count(),0,'one spotter per car: button hides');
  await shot('2-row');

  // 2) Remove clears every spotter field.
  await page.getByRole('button',{name:'Remove spotter'}).click();
  await page.getByText('No spotter').waitFor();
  f=await form();
  assert.deepEqual([f.sourceType,f.sourceSalesmanId,f.sourceSalesman,f.sourceCommission],[undefined,undefined,undefined,undefined]);

  // 3) Escape closes only the popup.
  await add.click();await dlg.waitFor();
  await page.keyboard.press('Escape');
  await dlg.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.closedOuter),0,'car form stays open');

  // 4) Outside agent, not registered: ＋ New agent (failed save shows why), save, comes back picked.
  await add.click();
  await dlg.getByRole('button',{name:/Outside agent/}).click();
  await dlg.getByRole('radio',{name:/AH KEONG/}).waitFor();
  await dlg.getByLabel('Their commission (RM)').fill('2229.95');
  await dlg.getByRole('button',{name:'＋ New agent'}).click();
  const save=dlg.getByRole('button',{name:'Save agent'});
  assert.equal(await save.isDisabled(),true,'no name, no save');
  await dlg.getByLabel('Name').fill('LIEW CHUEN YEW');
  await page.evaluate(()=>{window.fail=true;});
  await save.click();
  await dlg.getByText('No permission').waitFor();
  await page.evaluate(()=>{window.fail=false;});
  await dlg.getByLabel('IC').fill('900202-13-6666');
  await dlg.getByLabel('Bank').fill('Maybank');
  await dlg.getByLabel('Account no.').fill('1234567');
  await shot('3-new-agent');
  await save.click();
  await dlg.getByRole('radio',{name:/LIEW CHUEN YEW/}).waitFor();
  assert.equal(await dlg.getByRole('radio',{name:/LIEW CHUEN YEW/}).getAttribute('aria-checked'),'true','new agent is picked');
  assert.equal(await dlg.getByLabel('Their commission (RM)').inputValue(),'2229.95','amount kept');
  const saved=await page.evaluate(()=>window.saved);
  assert.equal(saved.length,1);
  assert.deepEqual([saved[0].name,saved[0].ic,saved[0].bank,saved[0].bankAccount,saved[0].phone],['LIEW CHUEN YEW','900202-13-6666','Maybank','1234567',undefined]);
  await dlg.getByRole('button',{name:'RM 500'}).click();
  await shot('4-outside');
  await dlg.getByRole('button',{name:'Add spotter'}).click();
  await dlg.waitFor({state:'detached'});
  f=await form();
  assert.deepEqual([f.sourceType,f.externalSalesmanId,f.sourceSalesman,f.sourceCommission,f.intakeCommission,f.sourceSalesmanId],['external','real-1','LIEW CHUEN YEW',2229.95,500,undefined]);
  await page.locator('.sp-row').getByText('RM 2,229.95').waitFor();
  await page.locator('.sp-row').getByText('Outside agent · bonus RM 500.00').waitFor();

  // 5) Edit opens with what was there; change amount.
  await page.getByRole('button',{name:'Edit'}).click();
  assert.equal(await dlg.getByLabel('Their commission (RM)').inputValue(),'2229.95');
  await dlg.getByLabel('Their commission (RM)').fill('2000');
  await dlg.getByRole('button',{name:'Save spotter'}).click();
  await dlg.waitFor({state:'detached'});
  f=await form();
  assert.deepEqual([f.externalSalesmanId,f.sourceCommission,f.intakeCommission],['real-1',2000,500]);
  assert.notEqual(await page.evaluate(()=>window.submitted),true,'car form not submitted');
  await shot('5-done');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log(`spotter ${tag}: ok`);
 }
}finally{await browser?.close();await server.close();}
