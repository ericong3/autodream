// Real React Payroll page + browser clicks, with sample staff and cars only.
// Every save is intercepted; nothing leaves this computer.
// PAYROLL_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.PAYROLL_SHOTS;
const shot=(page,name)=>shots?page.screenshot({path:join(shots,name),fullPage:true}):null;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},define:{'import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE':JSON.stringify('1'),'import.meta.env.VITE_USED_CAR_BANK_PAYMENTS':JSON.stringify('1')},logLevel:'error'});
let browser;
async function open(width,height,role='director',hash=''){
 const page=await browser.newPage({viewport:{width,height}});
 await page.clock.install({time:new Date('2026-12-02T10:00:00+08:00')});
 const calls=[];
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 await page.route('**/rest/v1/cars**',route=>{calls.push({table:'cars',method:route.request().method(),data:route.request().postDataJSON()});return route.fulfill({status:204,body:''});});
 await page.route('**/api/garage/sales',route=>{
  const b=route.request().postDataJSON();calls.push(b);
  if(b.scope==='company_evidence'&&b.action==='upload')return route.fulfill({json:{document:{documentId:'00000000-0000-4000-8000-'+String(calls.length).padStart(12,'0'),paymentId:b.paymentId}}});
  if(b.scope==='company_bank_payments'&&b.action==='record_before_opening')return route.fulfill({json:{beforeOpeningId:'00000000-0000-4000-8000-000000000999',paymentId:b.paymentId,payments:[{id:b.paymentId,status:'transferred'}],journals:[]}});
  if(b.scope==='company_bank_payments'&&b.action==='banks')return route.fulfill({json:{banks:[{id:'bank-1',name:'Sample Bank',openingDate:'2026-11-01',openingCents:0,balanceCents:0}],company:{}}});
  const rows=b.operation==='delete'?[{id:b.filters[0].value}]:Array.isArray(b.data)?b.data:b.data?[b.data]:[];
  return route.fulfill({json:{data:rows}});
 });
 await page.goto(server.resolvedUrls.local[0]+'tests/payroll-ui/index.html?role='+role+hash);
 await page.getByRole('heading',{name:'Payroll'}).waitFor();
 return {page,calls};
}
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});

 // PC: check, count an early car in, confirm and lock, then unlock.
 const {page,calls}=await open(1440,1000);
 await page.getByText('November 2026',{exact:true}).waitFor();
 await page.getByText('PMA 8812 · Proton X70',{exact:true}).waitFor();
 await page.getByText('NFA 1209 · Perodua Bezza',{exact:true}).waitFor();
 await page.getByText('QAB 6892 · Perodua Bezza',{exact:true}).waitFor();
 await page.getByText('QAC 9691 · Naza Forte',{exact:true}).waitFor();
 await page.getByText('No staff ID · no payslip',{exact:true}).waitFor();
 await page.getByText('BMS 7720 · Perodua Myvi',{exact:true}).waitFor();
 await shot(page,'1-pc-draft.png');
 // A or B: keep one early car in December, count the other in November.
 const need=plate=>page.locator('.pr-need',{hasText:plate});
 // The screen updates first; wait for the save to reach the (blocked) server.
 const carCall=async n=>{for(let i=0;i<50&&calls.filter(c=>c.table==='cars').length<=n;i++)await page.waitForTimeout(100);return calls.filter(c=>c.table==='cars')[n];};
 await need('NFA 1209').getByRole('button',{name:'Keep in Dec',exact:true}).click();
 await page.getByText('NFA 1209 · Perodua Bezza',{exact:true}).waitFor({state:'detached'});
 const kept=await carCall(0);
 assert.equal(kept.data.commission_credited_month,'2026-12');assert.equal(kept.data.commission_credited_early,false);
 await need('PMA 8812').getByRole('button',{name:'Count in Nov',exact:true}).click();
 await page.getByRole('button',{name:/Jason Lim/}).click();
 await page.getByText('Counted in Nov',{exact:true}).waitFor();
 const moved=await carCall(1);
 assert.equal(moved.data.commission_credited_month,'2026-11');assert.equal(moved.data.commission_credited_early,true);
 // Trade-in sourcing: count one in November, keep the other in its Car In month.
 await need('QAB 6892').getByRole('button',{name:'Count in Nov',exact:true}).click();
 await page.getByText('QAB 6892 · Perodua Bezza',{exact:true}).waitFor({state:'detached'});
 assert.equal((await carCall(2)).data.source_credited_month,'2026-11');
 await need('QAC 9691').getByRole('button',{name:'Keep in Dec',exact:true}).click();
 await page.getByText('QAC 9691 · Naza Forte',{exact:true}).waitFor({state:'detached'});
 assert.equal((await carCall(3)).data.source_credited_month,'2026-12');
 assert.ok(calls.filter(c=>c.table==='cars').every(c=>Object.keys(c.data).length<=2),'only the chosen fields are saved');
 assert.equal(await page.getByText('PMA 8812 · Proton X70',{exact:true}).count(),0,'the suggestion is gone once counted');
 await page.getByRole('button',{name:'Confirm payroll',exact:true}).click();
 await page.getByText('Confirm November 2026 payroll?',{exact:true}).waitFor();
 await shot(page,'2-pc-confirm.png');
 await page.getByRole('button',{name:'Confirm and lock',exact:true}).click();
 await page.getByText('Locked',{exact:true}).waitFor();
 const saves=calls.filter(c=>c.scope==='private_finance');
 const bills=saves.find(c=>c.table==='payments'&&c.operation==='insert').data;
 assert.equal(bills.filter(b=>b.type==='salary').length,4,'four full-time staff');
 assert.equal(bills.filter(b=>b.type==='salesman_commission').length,7,'every car with a salesperson, including the counted one');
 assert.deepEqual(bills.filter(b=>b.type==='source_commission').map(b=>[b.car_id,b.recipient_id]),[['c10','aiman']],'the trade-in counted in Nov gets its bill; the one kept in Dec does not');
 assert.ok(saves.find(c=>c.table==='journal_entries'&&c.operation==='insert').data.every(j=>['salary','allowance','salesman_commission','source_commission'].includes(j.source_type)),'pay entries only');
 assert.equal(saves.filter(c=>c.table==='payslips').length,3,'Mei has no staff ID yet');
 const month=saves.find(c=>c.table==='payroll_months').data;
 assert.equal(month.id,'2026-11');assert.equal(month.mode,'confirmed');
 assert.ok(month.people.find(p=>p.userId==='jason').lines.some(l=>l.carId==='c7'));
 assert.ok(saves.findIndex(c=>c.table==='payroll_months')>saves.findIndex(c=>c.table==='payslips'),'the month locks last');
 // Everything in the month is billed, so Pay covers the whole total.
 const totalPay=(await page.locator('.pr-stat').first().locator('.pr-stat-value').innerText()).trim();
 await page.getByRole('button',{name:`Pay 5 people · ${totalPay}`,exact:true}).waitFor();
 // One person's whole month on one slip: salary, allowance and car commission together.
 await page.getByRole('button',{name:/Jason Lim/}).click();
 await page.locator('.pr-detail').getByRole('button',{name:/^Pay RM/}).click();
 const head=page.getByRole('heading',{name:'Jason Lim · Nov pay',exact:true});
 await head.waitFor();
 await page.getByText(/RM 6,200.00 in this transfer · 5 of 5 items/).waitFor();
 assert.equal(await page.getByText(/Pay other bills separately/).count(),0,'salary and commission may share one slip');
 await shot(page,'6-pc-pay-person.png');
 await head.locator('xpath=following-sibling::button').click();
 await head.waitFor({state:'detached'});
 await page.getByText('No salesperson · goes to Dec when set',{exact:true}).waitFor();
 await shot(page,'3-pc-locked.png');
 await page.getByRole('button',{name:'Unlock',exact:true}).first().click();
 await page.getByText('Unlock November 2026?',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Unlock',exact:true}).last().click();
 await page.getByText('Draft',{exact:true}).first().waitFor();
 assert.equal(calls.filter(c=>c.table==='payroll_months'&&c.operation==='delete').length,1);
 await page.close();

 // Phone: list, then one person's pay as a bottom sheet.
 const phone=await open(390,844);
 await phone.page.getByRole('button',{name:'Confirm payroll',exact:true}).waitFor();
 await shot(phone.page,'4-phone-draft.png');
 await phone.page.getByRole('button',{name:/Jason Lim/}).click();
 await phone.page.getByRole('button',{name:'Close',exact:true}).waitFor();
 await shot(phone.page,'5-phone-person.png');
 const overflow=await phone.page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
 assert.ok(overflow<=1,'no sideways scroll on a phone');
 await phone.page.close();

 // Before the joining month: freelance, commission only, no salary.
 for(const [w,h,name] of [[1440,1000,'7-pc-june.png'],[390,844,'8-phone-june.png']]){
  const june=await open(w,h,'director','#/?month=2026-06');
  await june.page.getByText('June 2026',{exact:true}).waitFor();
  const row=june.page.getByRole('button',{name:/Jason Lim/}).first();
  const text=await row.innerText();
  // With salary the total would be RM 3,200.00 (1,500 salary + 200 allowance + 1,500 commission).
  assert.ok(text.includes('RM 1,500.00')&&!text.includes('3,200'),'June is commission only for Jason: '+text);
  assert.ok(text.includes('Freelance'),'June row says Freelance: '+text);
  await shot(june.page,name);
  // Freelance month still gets a payslip: commission only, no deductions.
  await row.click();
  const panel=june.page.getByRole('complementary',{name:'Jason Lim pay'});
  await panel.getByRole('button',{name:'Preview'}).click();
  await june.page.getByText('Freelance (before joining date) — no EPF / SOCSO / EIS / PCB.',{exact:true}).waitFor();
  await june.page.waitForTimeout(300);
  await june.page.screenshot(shots?{path:join(shots,name.replace('june','june-payslip'))}:{});
  await june.page.close();
 }

 // Sourcing: move one month back or forward from the person's pay.
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const oct=await open(w,h,'director','#/?month=2026-10');
  await oct.page.getByText('October 2026',{exact:true}).waitFor();
  await oct.page.getByRole('button',{name:/Aiman Hakim/}).first().click();
  const panel=oct.page.getByRole('complementary',{name:'Aiman Hakim pay'});
  const back=panel.getByRole('button',{name:/^Move to Sept?$/}),fwd=panel.getByRole('button',{name:'Move to Nov',exact:true});
  await back.waitFor();await fwd.waitFor();
  if(tag==='phone')for(const b of [back,fwd]){const box=await b.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=w+1,'buttons fit the phone');}
  await shot(oct.page,tag==='pc'?'9-pc-sourcing-move.png':'10-phone-sourcing-move.png');
  await (tag==='pc'?fwd:back).click();
  for(let i=0;i<50&&!oct.calls.some(c=>c.table==='cars');i++)await oct.page.waitForTimeout(100);
  assert.deepEqual(oct.calls.find(c=>c.table==='cars').data,{source_credited_month:tag==='pc'?'2026-11':'2026-09'});
  await oct.page.close();
 }

 // Change an amount right on Payroll: it saves on the car.
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const oct=await open(w,h,'director','#/?month=2026-10');
  await oct.page.getByText('October 2026',{exact:true}).waitFor();
  await oct.page.getByRole('button',{name:/Aiman Hakim/}).first().click();
  const panel=oct.page.getByRole('complementary',{name:'Aiman Hakim pay'});
  await panel.getByRole('button',{name:'Change sourcing RM 1,000.00'}).click();
  const box=panel.getByLabel('New sourcing (RM)');
  await box.fill('1200');
  if(tag==='phone'){const b=await panel.getByRole('button',{name:'Save amount'}).boundingBox();assert.ok(b&&b.x+b.width<=w+1,'save fits the phone');}
  await shot(oct.page,tag==='pc'?'11-pc-edit-amount.png':'12-phone-edit-amount.png');
  await panel.getByRole('button',{name:'Save amount'}).click();
  await box.waitFor({state:'detached'});
  for(let i=0;i<50&&!oct.calls.some(c=>c.table==='cars');i++)await oct.page.waitForTimeout(100);
  assert.deepEqual(oct.calls.find(c=>c.table==='cars').data,{source_commission:1200});
  await panel.getByRole('button',{name:'Change sourcing RM 1,200.00'}).waitFor();
  await oct.page.close();
 }

 // An old month (before 1 Nov) can be confirmed too, then paid with one slip.
 {
  const oct=await open(1440,1000,'director','#/?month=2026-10');
  await oct.page.getByText('October 2026',{exact:true}).waitFor();
  await oct.page.getByRole('button',{name:'Confirm payroll',exact:true}).click();
  await oct.page.getByRole('button',{name:'Confirm and lock',exact:true}).click();
  await oct.page.getByText('Locked',{exact:true}).waitFor();
  assert.ok(oct.calls.some(c=>c.table==='payslips'&&c.operation==='insert'),'payslips are made when October locks');
  await oct.page.getByRole('button',{name:/Aiman Hakim/}).first().click();
  await oct.page.locator('.pr-detail').getByRole('button',{name:/^Pay RM/}).click();
  const dlg=oct.page;
  const all=Number((await dlg.getByText(/in this transfer · \d+ of \d+ items/).innerText()).match(/(\d+) of/)[1]);
  assert.ok(all>2,'the whole month in one payment');
  // This slip paid all but the first item; that one stays to pay with the next slip.
  await dlg.getByRole('checkbox').first().uncheck();
  await dlg.getByText(/stays to pay with the next slip/).waitFor();
  const n=all-1;
  await dlg.getByText(new RegExp(`in this transfer · ${n} of ${all} items`)).waitFor();
  // The Pay box opens on From bank statement (28 Dec); this test pays with a bank slip.
  if(await dlg.getByRole('tab',{name:'Bank slip'}).count())await dlg.getByRole('tab',{name:'Bank slip'}).click();
  await dlg.getByLabel('Bank account').selectOption('bank-1');
  await dlg.getByLabel('Date paid').fill('2026-10-31');
  await dlg.getByLabel('Bank reference').fill('OCT-PAY-1');
  await dlg.locator('input[type=file]').setInputFiles({name:'slip.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64')});
  await dlg.getByText(/^Before /).first().waitFor();
  await shot(oct.page,'13-pc-pay-before-opening.png');
  await dlg.getByRole('button',{name:/^Mark as paid before/}).click();
  await oct.page.getByRole('button',{name:'Mark as paid',exact:true}).last().click();
  for(let i=0;i<80&&oct.calls.filter(c=>c.action==='record_before_opening').length<n;i++)await oct.page.waitForTimeout(100);
  const rec=oct.calls.filter(c=>c.action==='record_before_opening');
  assert.equal(rec.length,n,'every bill is recorded, one slip');
  assert.ok(rec.every(r=>r.paidOn==='2026-10-31'&&r.bankReference==='OCT-PAY-1'));
  assert.equal(new Set(rec.map(r=>r.requestId)).size,n,'each bill has its own request');
  await oct.page.close();
 }

 // Director pay: carousel, typed used car and garage parts, directors off the Used car list.
 {
  const dp=await open(1440,1000,'director','&fees=1');
  await dp.page.getByText('November 2026',{exact:true}).waitFor();
  const list=dp.page.locator('section[aria-label="Staff pay"]');
  await list.getByText('Aiman Hakim').waitFor();
  assert.equal(await list.getByText('Director Sample').count(),0,'directors are not on the Used car list');
  // ‹ › under the cards move one card and loop round.
  const picked=async()=>dp.page.locator('.pr-car-card[aria-selected=true] .pr-car-name').innerText();
  await dp.page.getByRole('button',{name:'Next',exact:true}).click();assert.equal(await picked(),'Garage');
  await dp.page.getByText('Garage payroll',{exact:true}).waitFor();
  await dp.page.getByRole('button',{name:'Next',exact:true}).click();assert.equal(await picked(),'Director');
  await dp.page.getByRole('button',{name:'Next',exact:true}).click();assert.equal(await picked(),'Used car','loops round');
  await dp.page.getByRole('button',{name:'Previous',exact:true}).click();assert.equal(await picked(),'Director');
  await dp.page.getByRole('button',{name:'Previous',exact:true}).click();assert.equal(await picked(),'Garage');
  const yOf=async(sel)=>dp.page.locator(sel).first().evaluate(e=>e.getBoundingClientRect().top);
  assert.ok(await yOf('.pr-monthnav')>await yOf('.pr-carousel'),'month picker under the cards');
  // Pull: a little springs back, past halfway rolls on; a tap on a side card rolls it in.
  {const bx=await dp.page.locator('.pr-carousel').boundingBox();const cx=bx.x+bx.width/2,cy=bx.y+bx.height/2;
   const pullBy=async(d)=>{await dp.page.mouse.move(cx,cy);await dp.page.mouse.down();await dp.page.mouse.move(cx+d,cy,{steps:8});await dp.page.mouse.up();await dp.page.waitForTimeout(600);};
   await pullBy(-40);assert.equal(await picked(),'Garage','small pull springs back');
   await pullBy(-220);assert.equal(await picked(),'Director','pull left: next card');
   await pullBy(220);assert.equal(await picked(),'Garage','pull right: card before');
   await dp.page.getByRole('tab',{name:/Used car/}).click();await dp.page.waitForTimeout(600);assert.equal(await picked(),'Used car','tap a side card');}
  await dp.page.getByRole('tab',{name:/Director/}).click();
  const card=dp.page.locator('section[aria-label="Director pay"]');
  const uc=card.getByLabel('Director Sample used car (RM)'),gar=card.getByLabel('Director Sample garage (RM)');
  assert.equal(await uc.inputValue(),'4000','October amount carried forward');
  assert.equal(await gar.inputValue(),'4000');
  assert.equal(await card.getByLabel('Second Director used car (RM)').inputValue(),'2000');
  await card.getByText('RM 17,500.00').waitFor();
  assert.equal(await card.locator('.pr-dir-comm').first().innerText().then(t=>t.includes('RM 1,500.00')),true,'commission column shows the car');
  await dp.page.waitForTimeout(700);await shot(dp.page,'20-pc-director.png');
  await uc.fill('3000');await uc.press('Enter');
  for(let i=0;i<50&&!dp.calls.some(c=>c.table==='director_fees');i++)await dp.page.waitForTimeout(100);
  const save=dp.calls.find(c=>c.table==='director_fees');
  assert.equal(save.operation,'insert');assert.deepEqual(save.data,{id:'2026-11:dir',month:'2026-11',user_id:'dir',used_car:3000,garage:4000});
  await card.getByText('RM 16,500.00').waitFor();
  await gar.fill('5000');await gar.press('Enter');
  for(let i=0;i<50&&dp.calls.filter(c=>c.table==='director_fees').length<2;i++)await dp.page.waitForTimeout(100);
  const upd=dp.calls.filter(c=>c.table==='director_fees')[1];
  assert.equal(upd.operation,'update');assert.deepEqual(upd.data,{used_car:3000,garage:5000});
  // Allowances: used car allowance 500 (books), garage allowance 250 (payslip only).
  const uca=card.getByLabel('Director Sample used car allowance (RM)'),ga=card.getByLabel('Director Sample garage allowance (RM)');
  await uca.fill('500');await uca.press('Enter');
  for(let i=0;i<50&&dp.calls.filter(c=>c.table==='director_fees').length<3;i++)await dp.page.waitForTimeout(100);
  assert.deepEqual(dp.calls.filter(c=>c.table==='director_fees')[2].data,{used_car:3000,garage:5000,used_car_allowance:500});
  await ga.fill('250');await ga.press('Enter');
  for(let i=0;i<50&&dp.calls.filter(c=>c.table==='director_fees').length<4;i++)await dp.page.waitForTimeout(100);
  assert.deepEqual(dp.calls.filter(c=>c.table==='director_fees')[3].data,{used_car:3000,garage:5000,used_car_allowance:500,garage_allowance:250});
  await card.getByText('RM 10,250.00').first().waitFor();
  await shot(dp.page,'20b-pc-director-allowance.png');
  await card.getByRole('button',{name:/Director Sample/}).click();
  await dp.page.locator('.pr-detail.is-open').getByText('RM 10,250.00').waitFor();
  await dp.page.locator('.pr-detail.is-open').getByText('Used car allowance',{exact:true}).waitFor();
  assert.equal(await dp.page.getByRole('button',{name:'Confirm payroll',exact:true}).count(),0,'staff buttons stay on Used car');
  // Confirm director pay: pay lines in the used car books, then the boxes lock.
  await card.getByRole('button',{name:'Confirm',exact:true}).click();
  await dp.page.getByText('Used car allowance → used car books',{exact:true}).waitFor();
  await shot(dp.page,'22-pc-director-confirm.png');
  await dp.page.getByRole('button',{name:'Confirm',exact:true}).last().click();
  await card.getByRole('button',{name:'Undo',exact:true}).waitFor();
  const bills=dp.calls.filter(c=>c.table==='payments'&&c.operation==='insert').flatMap(c=>[].concat(c.data));
  assert.deepEqual(bills.map(b=>[b.recipient_id,b.type,b.amount]).sort(),[['dir','allowance',500],['dir','salary',3000],['dir','salesman_commission',1500],['dir2','salary',2000]]);
  const books=dp.calls.filter(c=>c.table==='journal_entries'&&c.operation==='insert').flatMap(c=>[].concat(c.data));
  assert.equal(books.length,4);
  assert.equal(books.filter(e=>e.lines.some(l=>l.accountId==='acct-exp-salesman-comm')).length,1,'commission in the used car books');
  assert.equal(books.filter(e=>e.lines.some(l=>l.accountId==='acct-exp-director-fee')).length,2);
  assert.equal(books.filter(e=>e.lines.some(l=>l.accountId==='acct-exp-allowance')).length,1);
  const slips=dp.calls.filter(c=>c.table==='payslips'&&c.operation==='insert').map(c=>[].concat(c.data)[0]);
  assert.equal(slips.length,1,'payslip for the director with a staff ID');assert.equal(slips[0].garage_fee,6000);
  const confirms=dp.calls.filter(c=>c.table==='director_fees'&&c.data?.confirmed===true);
  assert.equal(confirms.length,2);
  const dirConfirm=confirms.find(c=>c.data.allowance_payment_id);assert.ok(dirConfirm,'allowance pay line linked');
  assert.equal(bills.find(b=>b.type==='allowance').id,dirConfirm.data.allowance_payment_id);
  await card.getByRole('button',{name:'Pay used car · RM 7,000.00'}).waitFor();
  assert.equal(await card.getByLabel('Director Sample used car (RM)').count(),0,'boxes lock once confirmed');
  await card.getByRole('button',{name:/Pay used car/}).waitFor();
  await shot(dp.page,'23-pc-director-confirmed.png');
  // Undo: books entries voided, pay lines and payslip removed, boxes open again.
  await card.getByRole('button',{name:'Undo',exact:true}).click();
  await dp.page.getByRole('button',{name:'Undo',exact:true}).last().click();
  await card.getByLabel('Director Sample used car (RM)').waitFor();await card.getByLabel('Second Director used car (RM)').waitFor();
  assert.equal(dp.calls.filter(c=>c.table==='journal_entries'&&c.operation==='update').length,4);
  assert.equal(dp.calls.filter(c=>c.table==='payments'&&c.operation==='delete').length,4);
  assert.ok(dp.calls.some(c=>c.table==='director_fees'&&c.data?.confirmed===false&&c.data.allowance_payment_id===null),'undo clears the allowance pay line');
  assert.equal(dp.calls.filter(c=>c.table==='payslips'&&c.operation==='delete').length,1);
  assert.equal(dp.calls.filter(c=>c.table==='director_fees'&&c.data?.confirmed===false).length,2);
  await dp.page.close();
  // The month, card and person stay in the web address, so a refresh keeps your place.
  const rf=await open(1440,1000,'director','&fees=1');
  await rf.page.getByRole('button',{name:'Previous month'}).click();
  await rf.page.getByRole('tab',{name:/Director/}).click();
  await rf.page.locator('section[aria-label="Director pay"]').getByRole('button',{name:/Second Director/}).click();
  const addr=new URL(rf.page.url()).hash;
  assert.match(addr,/month=2026-10/);assert.match(addr,/card=director/);assert.match(addr,/person=dir2/);
  await rf.page.reload();
  await rf.page.getByText('October 2026',{exact:true}).waitFor();
  assert.equal(await rf.page.locator('.pr-car-card[aria-selected=true] .pr-car-name').innerText(),'Director','same card after refresh');
  await rf.page.locator('.pr-detail').getByText('Second Director',{exact:true}).first().waitFor();
  await rf.page.close();
  // Delivered cars still loading: no Confirm yet, so commission is never left out.
  const ld=await open(1440,1000,'director','&fees=1&loading=1');
  await ld.page.getByRole('tab',{name:/Director/}).click();
  await ld.page.getByText('Loading cars…',{exact:true}).waitFor();
  assert.equal(await ld.page.locator('section[aria-label="Director pay"]').getByRole('button',{name:'Confirm',exact:true}).isDisabled(),true);
  await ld.page.close();
  const ph=await open(390,844,'director','&fees=1');
  await ph.page.getByRole('tab',{name:/Director/}).click();
  await ph.page.getByLabel('Second Director garage (RM)').waitFor();
  await ph.page.waitForTimeout(700);await shot(ph.page,'21-phone-director.png');
  await ph.page.close();
 }

 // Shareholders can look but not confirm.
 const share=await open(1440,1000,'shareholder');
 await share.page.getByText('November 2026',{exact:true}).waitFor();
 assert.equal(await share.page.getByRole('button',{name:'Confirm payroll',exact:true}).count(),0);
 await share.page.close();
 console.log('PASS isolated real-browser payroll: check, count in month, confirm and lock (bills, pay entries, payslips, then lock), unlock, phone sheet, shareholder view, director pay card with its own Confirm and Undo. All saves intercepted.');
}finally{await browser?.close();await server.close();}
