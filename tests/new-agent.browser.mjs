// "＋ New" agent popup in the car form, with browser clicks on computer and phone.
// Sample data only. Every outside call is blocked; nothing leaves this computer.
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
  const shot=async name=>{if(shots){await page.waitForTimeout(400);await page.screenshot({path:join(shots,`agent-${tag}-${name}.png`)});}};
  await page.goto(base+'tests/new-agent/index.html');
  const dlg=page.getByRole('dialog',{name:'New agent'});
  await page.getByRole('button',{name:'＋ New'}).click();
  await dlg.waitFor();
  const save=dlg.getByRole('button',{name:'Save agent'});
  assert.equal(await save.isDisabled(),true,'no name, no save');
  await shot('1-open');
  // Escape closes the popup only, not the car form behind it.
  await page.keyboard.press('Escape');
  await dlg.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.closedOuter),0,'car form stays open');
  // A failed save shows why and keeps what was typed.
  await page.getByRole('button',{name:'＋ New'}).click();
  await dlg.getByLabel('Name').fill('LIEW CHUEN YEW');
  await page.evaluate(()=>{window.fail=true;});
  await save.click();
  await dlg.getByText('No permission').waitFor();
  assert.equal(await dlg.getByLabel('Name').inputValue(),'LIEW CHUEN YEW');
  await page.evaluate(()=>{window.fail=false;});
  await dlg.getByLabel('IC').fill('900202-13-6666');
  await dlg.getByLabel('Bank').fill('Maybank');
  await dlg.getByLabel('Account no.').fill('1234567');
  await shot('2-filled');
  await save.click();
  await dlg.waitFor({state:'detached'});
  const saved=await page.evaluate(()=>window.saved);
  assert.equal(saved.length,1);
  assert.equal(saved[0].name,'LIEW CHUEN YEW');assert.equal(saved[0].ic,'900202-13-6666');assert.equal(saved[0].bank,'Maybank');assert.equal(saved[0].bankAccount,'1234567');assert.equal(saved[0].phone,undefined);
  assert.equal(await page.getByTestId('agent').inputValue(),'real-1','new agent is picked, with the saved id');
  assert.equal(await page.getByTestId('picked').textContent(),'LIEW CHUEN YEW');
  assert.notEqual(await page.evaluate(()=>window.submitted),true,'car form not submitted');
  // Opens empty next time.
  await page.getByRole('button',{name:'＋ New'}).click();
  assert.equal(await dlg.getByLabel('Name').inputValue(),'');
  await dlg.getByRole('button',{name:'Cancel'}).click();
  await dlg.waitFor({state:'detached'});
  await shot('3-picked');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log(`new agent ${tag}: ok`);
 }
}finally{await browser?.close();await server.close();}
