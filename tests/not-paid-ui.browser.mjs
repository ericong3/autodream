// Real React Payments page + browser clicks, with sample payees and bills only.
// Every outside call is blocked; nothing leaves this computer.
// NOT_PAID_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.NOT_PAID_SHOTS;
const shot=(page,name)=>shots?page.screenshot({path:join(shots,name),fullPage:true}):null;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
const allChip=page=>page.getByRole('button',{name:/^All \d+$/});
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>route.fulfill({json:{data:[]}}));
  await page.goto(server.resolvedUrls.local[0]+'tests/not-paid-ui/index.html');
  await page.getByText('Not paid, by the month the bill was keyed').waitFor();

  // Opens on bills keyed from 1 Nov: 6 bills, RM 4,720. The 42 older ones wait behind one button.
  await page.getByText('6 bills since 1 Nov, 4 payees').waitFor();
  // The Not paid total still counts the staff pay owed (4,720 + 2,500).
  await page.getByText('RM 7,220.00').first().waitFor();
  assert.equal((await allChip(page).innerText()).trim(),'All 6');
  // Staff car commission is not listed one by one: one line points to Payroll.
  await page.getByRole('link',{name:'Staff pay is on Payroll'}).waitFor();
  assert.equal(await page.getByText('Sample Salesman').count(),0,'no staff commission line on To pay');
  await page.getByText('Keyed before 1 Nov',{exact:true}).waitFor();
  await page.getByText('42 bills',{exact:true}).waitFor();
  await page.getByText('Not in the list until Bank check is done.').waitFor();
  if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
  await shot(page,`${tag==='pc'?1:3}-${tag}-not-paid.png`);

  // The older bills are still one tap away, and hide again.
  await page.getByRole('button',{name:'Show these bills'}).click();
  assert.equal((await allChip(page).innerText()).trim(),'All 42');
  await page.getByText('Paid already? Tick them and add the bank slip.').waitFor();
  await shot(page,`${tag==='pc'?2:4}-${tag}-older.png`);
  await page.getByRole('button',{name:'Hide them'}).click();
  assert.equal((await allChip(page).innerText()).trim(),'All 6');

  // A month bar still shows just that month; the link goes back to 1 Nov on.
  await page.getByRole('button',{name:/^September 2026: 14 bills/}).click();
  assert.equal((await allChip(page).innerText()).trim(),'All 14');
  await page.getByRole('button',{name:'Show from 1 Nov'}).click();
  assert.equal((await allChip(page).innerText()).trim(),'All 6');
  await page.close();
 }
 console.log('PASS isolated real-browser Not paid: opens on bills from 1 Nov, older ones behind one button, month bars still work, phone. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
