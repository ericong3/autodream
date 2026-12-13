// Real React Accounting > To check > Short and over, with browser clicks.
// Sample data only. Every outside call is blocked; nothing leaves this computer.
// SHORTOVER_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.SHORTOVER_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
const paid=(left)=>[{id:'p1',type:'customer_collection',amountCents:2000000,leftCents:left}];
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const calls=[];
  // SHORT 1: 860 still owed (40 of it on a waiting slip). OVER 2: 922 too much. EXACT 3: adds up.
  const answers={};
  const rows=()=>[
   {carId:'c1',owed:paid(90000),money:[],waitingCents:4000,answer:answers.c1??null},
   {carId:'c2',owed:paid(0),money:[{amountCents:92200,state:'to_match',receivedOn:'2026-11-03'}],waitingCents:0,answer:answers.c2??null},
   {carId:'c3',owed:paid(0),money:[],waitingCents:0,answer:null}];
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const b=route.request().postDataJSON()??{};
   if(b.scope==='company_bank_payments'&&b.action==='banks')return route.fulfill({json:{banks:[]}});
   if(b.scope!=='payment_claims')return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
   if(b.action==='waiting')return route.fulfill({json:{claims:[]}});
   if(b.action==='gaps')return route.fulfill({json:{cars:rows()}});
   calls.push(b);
   if(b.action==='gap_answer'){answers[b.carId]={kind:b.kind,note:b.note??null,leftCents:b.leftCents,by:'Sample Director',at:'2026-12-13T02:00:00Z'};return route.fulfill({json:{carId:b.carId,answer:answers[b.carId]}});}
   if(b.action==='gap_undo'){delete answers[b.carId];return route.fulfill({json:{carId:b.carId,undone:true}});}
   return route.fulfill({status:400,json:{error:{code:'INVALID',message:'unexpected'}}});
  });
  await page.goto(server.resolvedUrls.local[0]+'tests/short-over-ui/index.html');
  // The To check start shows the box: 2 cars, 2 to answer.
  await page.getByText('2 cars · 2 to answer').waitFor();
  if(shots)await page.screenshot({path:join(shots,`shortover-${tag}-home.png`)});
  await page.getByRole('button',{name:'Open'}).click();
  // The scale: owe us 860.00 on the left, too much 922.00 on the right; the exact car is not there.
  await page.getByRole('heading',{name:'Short and over'}).waitFor();
  await page.getByText('2 to answer').waitFor();
  assert.equal(await page.locator('.so-tot.o b').innerText(),'860.00');
  assert.equal(await page.locator('.so-tot.r b').innerText(),'922.00');
  assert.equal(await page.getByText('EXACT 3').count(),0);
  assert.equal(await page.locator('.so-car.l').count(),1);
  assert.equal(await page.locator('.so-car.r').count(),1);
  if(shots)await page.screenshot({path:join(shots,`shortover-${tag}-scale.png`)});
  // Nothing on the page sticks out past the screen (names shorten, bars shrink).
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.so *')].filter(e=>e.getBoundingClientRect().right>window.innerWidth+1).map(e=>e.className)),[]);
  // Open the short car: pays 20,000 − in the bank 19,100 − waiting 40 = short 860. Only short answers.
  await page.getByRole('button',{name:/SHORT 1 owes RM 860\.00/}).click();
  const sheet=page.getByRole('dialog',{name:'SHORT 1 customer money'});
  await sheet.waitFor();
  assert.equal(await sheet.locator('.so-res b').innerText(),'860.00');
  await sheet.getByText('Slips waiting').waitFor();
  for(const n of ['Remind salesman','Paying monthly','Fix the deal'])await sheet.getByRole('button',{name:n}).waitFor();
  assert.equal(await sheet.getByRole('button',{name:'Refund'}).count(),0);
  assert.equal(await sheet.getByRole('button',{name:'Save'}).isDisabled(),true,'nothing saved until an answer is picked');
  await sheet.getByRole('button',{name:'Paying monthly'}).click();
  if(shots)await page.screenshot({path:join(shots,`shortover-${tag}-sheet.png`)});
  await sheet.getByRole('button',{name:'Save'}).click();
  // Saved for this amount; the next car (OVER 2) opens by itself.
  const over=page.getByRole('dialog',{name:'OVER 2 customer money'});
  await over.waitFor();
  assert.deepEqual(calls[0],{scope:'payment_claims',action:'gap_answer',carId:'c1',kind:'monthly',leftCents:86000});
  for(const n of ['Wrong slip','Fix the deal','Refund','Keep it'])await over.getByRole('button',{name:n}).waitFor();
  // Keep it needs a reason.
  await over.getByRole('button',{name:'Keep it'}).click();
  await over.getByRole('button',{name:'Save'}).click();
  await over.getByRole('alert').getByText('Say why the money is kept.').waitFor();
  assert.equal(calls.length,1);
  await over.getByRole('textbox',{name:'Note'}).fill('for service');
  await over.getByRole('button',{name:'Save'}).click();
  await page.getByRole('dialog').waitFor({state:'detached'});
  assert.deepEqual(calls[1],{scope:'payment_claims',action:'gap_answer',carId:'c2',kind:'keep',leftCents:-92200,note:'for service'});
  // Both answered: green, pale, still on the scale.
  await page.getByText('All answered').waitFor();
  assert.equal(await page.locator('.so-car.is-done').count(),2);
  // Undo an answer: back to waiting.
  await page.getByRole('button',{name:/OVER 2 paid too much RM 922\.00, answered/}).click();
  await page.getByRole('dialog').getByText('Keep it · for service',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Undo answer'}).click();
  await page.getByText('1 to answer').waitFor();
  assert.deepEqual(calls[2],{scope:'payment_claims',action:'gap_undo',carId:'c2'});
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'detached'});
  // Back to To check.
  await page.getByRole('button',{name:'‹ To check'}).click();
  await page.getByText('2 cars · 1 to answer').waitFor();
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('PASS isolated real-browser Short and over: To check box, scale (owe us / too much), exact cars left out, waiting slips counted, short-only and over-only answers, Save then next car, Keep it needs a reason, answered cars stay (green), Undo answer. All saves intercepted.');
}finally{await browser?.close();await server.close();}
