// Real React Accounting > To check > Money in, with browser clicks.
// Sample payments only. Every outside call is blocked; nothing leaves this computer.
// MONEYIN_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {PDFDocument,StandardFonts} from 'pdf-lib';
const shots=process.env.MONEYIN_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
const id=n=>`00000000-0000-4000-8000-0000000000${String(n).padStart(2,'0')}`;
const BANK='11111111-1111-4111-8111-111111111111';
const k=(n,car,plate,piece,cents,paidOn,sentAt,extra={})=>({id:id(n),carId:car,piece,amountCents:cents,paidOn,method:'transfer',note:'',slipName:'slip.png',submittedBy:'Sample Salesman',submittedAt:sentAt,
 state:'waiting',reviewedBy:null,reviewedAt:null,reason:null,moneyId:null,carPlate:plate,carName:'Sample Car',...extra});
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
// A one-page sample PDF slip.
const pdfDoc=await PDFDocument.create();const pg=pdfDoc.addPage([300,400]);pg.drawText('SAMPLE BANK SLIP RM 1,000',{x:20,y:350,size:14,font:await pdfDoc.embedFont(StandardFonts.Helvetica)});
const PDF=Buffer.from(await pdfDoc.save());
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  await page.clock.install({time:new Date('2026-12-13T10:00:00+08:00')});
  const calls=[];let slipAsks=0;
  // AAA 1: the same amount twice (both real) + one payment dated on the day it was sent. BBB 2: one plain payment, no deal.
  let waiting=[k(1,'c1','AAA 1','deposit',450000,'2026-12-09','2026-12-09T02:00:00Z'),k(2,'c1','AAA 1','down',450000,'2026-12-09','2026-12-09T02:05:00Z'),
   k(3,'c1','AAA 1','balance',85000,'2026-12-09','2026-12-09T03:00:00Z',{slipName:'photo-named.pdf'}),k(4,'c2','BBB 2','deposit',100000,'2026-11-20','2026-11-21T03:00:00Z',{slipName:'slip.pdf'})];
  const all=[...waiting];
  // Like the real storage: each slip link works once here (real links expire after 60 s).
  const used=new Set();
  await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname==='slips.example'&&!u.searchParams.has('open')){if(used.has(u.href))return route.fulfill({status:400,body:'expired'});used.add(u.href);}
   if(u.hostname==='slips.example')return route.fulfill({headers:{'access-control-allow-origin':'*'},contentType:u.pathname.endsWith('.pdf')?'application/pdf':'image/png',body:u.pathname.endsWith('.pdf')?PDF:PNG});return u.hostname==='127.0.0.1'?route.continue():route.abort();});
  await page.route('**/api/**',route=>{
   const b=route.request().postDataJSON()??{};
   if(b.scope==='company_bank_payments'&&b.action==='banks')return route.fulfill({json:{banks:[{id:BANK,name:'Sample Bank',openingDate:'2026-11-01',openingCents:0}]}});
   if(b.scope==='company_bank_receipts'&&b.action==='balance')return route.fulfill({json:{carId:b.carId,customerCoveredCents:b.carId==='c1'?1000000:0,loanCoveredCents:0}});
   if(b.scope!=='payment_claims')return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
   if(b.action==='waiting')return route.fulfill({json:{claims:waiting}});
   // The car's money due and money recorded: AAA 1 owes 20,000, 10,000 already in.
   if(b.action==='car_money')return route.fulfill({json:{carId:b.carId,owed:b.carId==='c1'?[{id:'p1',type:'customer_collection',amountCents:2000000,leftCents:1000000}]:[],money:[]}});
   if(b.action==='open_slip'){const pdf=b.id!==id(3)&&waiting.concat(all).find(x=>x.id===b.id)?.slipName.endsWith('.pdf');slipAsks++;return route.fulfill({json:{url:'https://slips.example/'+b.id+(pdf?'.pdf':'.png')+'?t='+slipAsks,name:pdf?'slip.pdf':'slip.png'}});}
   calls.push({action:b.action,id:b.id,...(b.receivedOn?{receivedOn:b.receivedOn}:{}),...(b.reason?{reason:b.reason}:{}),...(b.bankAccountId?{bank:b.bankAccountId}:{})});
   if(b.action==='confirm'||b.action==='send_back'){waiting=waiting.filter(x=>x.id!==b.id);return route.fulfill({json:{claim:{id:b.id,state:b.action==='confirm'?'confirmed':'sent_back'}}});}
   if(b.action==='undo'){waiting=all.filter(x=>waiting.includes(x)||x.id===b.id);return route.fulfill({json:{claim:{id:b.id,state:'waiting'}}});}
   return route.fulfill({status:400,json:{error:{code:'INVALID',message:'unexpected'}}});
  });
  await page.goto(server.resolvedUrls.local[0]+'tests/money-in-ui/index.html');
  await page.getByText('cars · 4 payments').waitFor();
  if(shots)await page.screenshot({path:join(shots,`moneyin-${tag}-home.png`)});
  await page.getByRole('button',{name:'Start'}).click();
  // Oldest money first: BBB 2 (20 Nov) before AAA 1 (9 Dec). Skip it.
  await page.getByText('BBB 2',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:/Check & save/}).isDisabled(),true);
  // Its PDF slip shows right on the page (drawn, no click needed).
  await page.locator('.mi-slipbox .mi-pdf-pages canvas').first().waitFor();
  assert.ok(await page.locator('.mi-slipbox .mi-pdf-pages canvas').first().evaluate(c=>c.width>100&&c.height>100));
  if(shots)await page.screenshot({path:join(shots,`moneyin-${tag}-pdf.png`),fullPage:true});
  // No deal keyed in: no total, never a made-up number.
  await page.getByText('Deal missing').waitFor();
  await page.getByRole('button',{name:'Skip car'}).click();
  await page.getByText('AAA 1',{exact:true}).waitFor();
  // Same amount twice is NOT a double: each slip is its own line.
  assert.equal(await page.getByText('3 to answer').count(),1,'every slip is its own line');
  assert.equal(await page.getByText(/Keep this|Sent twice|All are real/).count(),0);
  // Customer pays 20,000 · in bank 10,000 · these slips 9,850 → short 150.
  const sumBox=page.getByLabel('Customer money');
  await sumBox.getByText('RM 20,000.00').waitFor();
  await sumBox.getByText('RM 10,000.00').waitFor();
  await sumBox.getByText('RM 9,850.00').waitFor();
  await sumBox.getByText('Short').waitFor();
  await sumBox.getByText('RM 150.00').waitFor();
  // Both RM 4,500 are real: In the bank, one after the other. The slip box follows the open payment.
  await page.waitForFunction(n=>document.querySelector('.mi-slipbox img')?.dataset.slip===n,id(1));
  assert.match(await page.locator('.mi-slipbox img').getAttribute('src'),/^blob:/,'the slip file is kept in the tab, not the short link');
  await page.getByRole('button',{name:'In the bank',exact:true}).click();
  await page.waitForFunction(n=>document.querySelector('.mi-slipbox img')?.dataset.slip===n,id(2));
  // Open asks for a fresh link at the click.
  const before=slipAsks;
  const [tab]=await Promise.all([page.waitForEvent('popup'),page.getByRole('button',{name:'Open slip'}).click()]);
  await page.waitForFunction(()=>true);assert.ok(slipAsks>before,'a fresh link was asked for');await tab.close();
  // Going back to the first payment: still shows (kept file), even though its link was used.
  await page.getByRole('button',{name:/^Deposit/}).click();
  await page.waitForFunction(n=>document.querySelector('.mi-slipbox img')?.dataset.slip===n&&document.querySelector('.mi-slipbox img').naturalWidth>0,id(1));
  await page.getByRole('button',{name:/^Down payment/}).click();
  await page.getByRole('button',{name:'In the bank',exact:true}).click();
  // The balance: dated the day it was sent → flagged; a mis-click "Send back" is changed to In the bank with the slip date.
  await page.getByText(/Date = the day it was sent/).waitFor();
  // Its slip is a photo the phone named ".pdf": shown as a picture, not sent to the PDF viewer.
  await page.waitForFunction(n=>document.querySelector('.mi-slipbox img')?.dataset.slip===n,id(3));
  assert.equal(await page.locator('.mi-slipbox .mi-pdf').count(),0);
  await page.getByRole('button',{name:'Send back'}).click();
  await page.getByRole('button',{name:'Wrong amount'}).click();
  assert.equal(calls.length,0,'ticks only: nothing saved yet');
  // Sent back, it no longer counts: short 150 + 850.
  await sumBox.getByText('RM 1,000.00').waitFor();
  await page.getByRole('button',{name:/Balance/}).click();
  await page.getByLabel('In bank on').fill('2026-10-14');
  await page.getByRole('button',{name:'In the bank',exact:true}).click();
  if(shots)await page.screenshot({path:join(shots,`moneyin-${tag}-car.png`),fullPage:true});
  await page.getByRole('button',{name:/Check & save/}).click();
  await page.getByText('Check before saving').waitFor();
  assert.equal(await page.getByText('RM 9,850.00').count(),2,'into the bank: RM 4,500 + RM 4,500 + RM 850 (and the same in these slips)');
  await page.getByLabel('Customer money').getByText('Short').waitFor();
  if(shots)await page.screenshot({path:join(shots,`moneyin-${tag}-review.png`),fullPage:true});
  assert.equal(calls.length,0,'still nothing saved before Save car');
  await page.getByRole('button',{name:'Save car'}).click();
  await page.getByText(/Saved AAA 1/).waitFor();
  assert.deepEqual(calls,[
   {action:'confirm',id:id(1),receivedOn:'2026-12-09',bank:BANK},
   {action:'confirm',id:id(2),receivedOn:'2026-12-09',bank:BANK},
   {action:'confirm',id:id(3),receivedOn:'2026-10-14',bank:BANK},
  ]);
  // Undo from the green note: all three undone (last first), back to the check screen.
  await page.getByRole('status').getByRole('button',{name:'Undo'}).click();
  await page.getByText('Check before saving').waitFor();
  assert.deepEqual(calls.slice(3).map(c=>[c.action,c.id,c.reason]),[['undo',id(3),'Undo from Money in'],['undo',id(2),'Undo from Money in'],['undo',id(1),'Undo from Money in']]);
  // Stop: today's list shows it undone.
  await page.getByRole('button',{name:'Stop'}).click();
  await page.getByText('Nothing saved').waitFor();
  await page.getByText('Undone').waitFor();
  await page.close();
 }
 console.log('PASS isolated real-browser Money in: car by car, oldest first, same amount twice kept as real lines, customer sum (pays / in bank / slips / short), deal missing shown, upload-day date flagged, ticks only until Save car, send-backs then money with the bank date, Undo of the whole car. All saves intercepted.');
}finally{await browser?.close();await server.close();}
