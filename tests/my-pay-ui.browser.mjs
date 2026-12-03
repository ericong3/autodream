// Real React salesman dashboard + browser clicks, with sample staff and cars only.
// Every outside call is blocked; nothing leaves this computer.
// MY_PAY_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.MY_PAY_SHOTS;
const shot=(page,name)=>shots?page.screenshot({path:join(shots,name),fullPage:true}):null;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},define:{'import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE':JSON.stringify('1')},logLevel:'error'});
let browser;
async function open(width,height){
 const page=await browser.newPage({viewport:{width,height}});
 await page.clock.install({time:new Date('2026-12-02T10:00:00+08:00')});
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 await page.route('**/api/**',route=>route.fulfill({json:{data:[]}}));
 await page.goto(server.resolvedUrls.local[0]+'tests/my-pay-ui/index.html');
 const card=page.getByRole('region',{name:'My pay'});
 await card.waitFor();
 return {page,card};
}
async function reveal(page,card){
 await card.getByRole('button',{name:'Show my pay'}).click();
 await page.getByPlaceholder('••••••••').fill('sample-pass');
 await page.getByRole('button',{name:'Reveal'}).click();
 await card.getByRole('button',{name:'Hide my pay'}).waitFor();
}
const lineValue=async(card,label)=>(await card.locator('.pr-line',{hasText:label}).locator('b').innerText()).trim();
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});

 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const {page,card}=await open(w,h);
  await card.getByRole('button',{name:'Previous month'}).click();
  await card.getByText('November 2026',{exact:true}).waitFor();
  assert.equal((await card.locator('.pr-big').innerText()).trim(),'RM ****','hidden until the password');
  await reveal(page,card);
  // Same as Payroll: 1,500 salary + 200 allowance + 3,500 commission + 875 bonus.
  assert.equal((await card.locator('.pr-big').innerText()).trim(),'RM 6,075.00');
  assert.equal(await lineValue(card,'Basic Salary'),'RM 1,500.00');
  assert.equal(await lineValue(card,'Allowance'),'RM 200.00');
  assert.equal(await lineValue(card,'Commission · 3 cars'),'RM 3,500.00');
  assert.equal(await lineValue(card,'Bonus'),'RM 875.00');
  await card.getByText('Not paid yet',{exact:true}).waitFor();
  // PC shows the cars beside the pay; a phone opens them with the Cars button.
  if(tag==='phone')await card.getByRole('button',{name:/Cars · 3/}).click();
  else assert.equal(await card.getByRole('button',{name:/Cars · 3/}).isVisible(),false);
  await card.getByText('WQK 4471',{exact:true}).waitFor();
  await card.locator('.pr-car',{hasText:'QAB 6892'}).getByText('Sourcing',{exact:true}).waitFor();
  if(tag==='phone')assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no sideways scroll');
  await shot(page,`${tag==='pc'?1:3}-${tag}-my-pay.png`);

  // Their own payslip for the month.
  await card.getByRole('button',{name:'Payslip'}).click();
  await page.getByText('ADU-2026-11-0014',{exact:true}).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot(shots?{path:join(shots,`${tag==='pc'?2:4}-${tag}-payslip.png`)}:{});
  await page.getByRole('button',{name:'Close'}).click();

  // June: before joining, freelance. Commission only, no payslip.
  for(let i=0;i<5;i++)await card.getByRole('button',{name:'Previous month'}).click();
  await card.getByText('June 2026',{exact:true}).waitFor();
  await card.getByText('Freelance',{exact:true}).waitFor();
  assert.equal(await lineValue(card,'Basic Salary'),'–');
  assert.equal(await lineValue(card,'Commission · 1 car'),'RM 1,500.00');
  assert.ok(await card.getByRole('button',{name:'No payslip yet'}).isDisabled());
  if(tag==='phone')await shot(page,'5-phone-june.png');
  await page.close();
 }
 console.log('PASS isolated real-browser My pay: password, salary + allowance + commission + bonus like Payroll, cars, own payslip, freelance June, phone. All outside calls blocked.');
}finally{await browser?.close();await server.close();}
