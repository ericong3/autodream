// Real React Accounting > To check > Bank tally, with browser clicks.
// Sample data only. Every outside call is blocked; nothing leaves this computer.
// BANKTALLY_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.BANKTALLY_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},define:{'import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE':JSON.stringify('1'),'import.meta.env.VITE_USED_CAR_BANK_PAYMENTS':JSON.stringify('1')},logLevel:'error'});
const BANK='11111111-1111-4111-8111-111111111111';
const row=(id,date,rm,text,seq)=>({id,upload_id:'u',txn_date:date,description:text,amount:rm,direction:'credit',status:'unmatched',details:{bankId:BANK,seq}});
const money=(id,date,cents,plate,slip)=>({moneyId:id,journalId:'money-received:'+id,carId:'c-'+id,amountCents:cents,receivedOn:date,bankId:BANK,plate,carName:'Sample Car',
 slips:slip?[{id:'00000000-0000-4000-8000-0000000000'+id.slice(1).padStart(2,'0'),piece:'deposit',method:slip,amountCents:cents,paidOn:date,note:'',slipName:'s.png',submittedBy:'Sample Salesman'}]:[]});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  // Bank lines: a QR transfer (same day, same amount as m1), a cash deposit of 10,000 (= m2 + m3),
  // a card payment with no app money, and loan money from a dealer.
  const rows=[row('L1','2026-11-03',400,'DUITNOW QR CR- NO:012702SAMPLE PERSON AUTODREAMQR REF NO:5993',1),
   row('L2','2026-11-03',10000,'DEP-CASH- NO:019626',2),
   row('L3','2026-11-14',1881,'DEP-MERCHANT PYMT- NO:000000VISA CARD PAYMNT 3332503936250528 1881.00',3),
   row('L4','2026-11-02',24317.32,'TSFR FUND CR-ATM/EFT- NO:770774XXXXXX4112 SYARIKAT L.M. MOTORPROTON X50',4)];
  const updates=[];
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const b=route.request().postDataJSON()??{};
   if(b.scope==='company_bank_payments'&&b.action==='banks')return route.fulfill({json:{banks:[{id:BANK,name:'Sample Bank',openingDate:'2026-11-01',openingCents:0}]}});
   if(b.scope==='private_finance'&&b.table==='bank_transactions'&&b.operation==='select')return route.fulfill({json:{data:rows}});
   if(b.scope==='private_finance'&&b.table==='bank_transactions'&&b.operation==='update'){
    const id=b.filters.find(f=>f.column==='id').value;const r=rows.find(x=>x.id===id);Object.assign(r,b.data);updates.push({id,...JSON.parse(JSON.stringify(b.data))});return route.fulfill({json:{data:[r]}});}
   if(b.scope==='payment_claims'&&b.action==='bank_money')return route.fulfill({json:{money:[money('m1','2026-11-03',40000,'AAA 1','transfer'),money('m2','2026-11-03',400000,'BBB 2','cash'),
    money('m3','2026-11-03',600000,'CCC 3','cash'),money('m4','2026-11-12',150000,'DDD 4','card')]}});
   return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
  });
  await page.goto(server.resolvedUrls.local[0]+'tests/bank-tally-ui/index.html');
  await page.getByRole('heading',{name:'Bank tally'}).waitFor();
  // Customer money: 3 lines to do; loan money 1; the 2,500 card money has no bank line.
  await page.getByRole('button',{name:'Customer money · 3'}).waitFor();
  await page.getByRole('button',{name:'Loan money · 1'}).waitFor();
  const side=page.getByRole('complementary',{name:'App money with no bank line'});
  await side.getByText('Slips, not in this bank · 1').waitFor();
  await side.getByText('DDD 4 · 1,500.00').waitFor();
  if(shots)await page.screenshot({path:join(shots,`banktally-${tag}-list.png`),fullPage:tag==='pc'});
  // L1: same day, same amount: suggested and ticked; nothing saved until Match.
  await page.getByRole('button',{name:/SAMPLE PERSON/}).click();
  await page.getByText('Exact ✓').waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'AAA 1 400.00'}).isChecked(),true);
  assert.equal(updates.length,0);
  await page.getByRole('button',{name:'Match',exact:true}).click();
  await page.getByRole('button',{name:'Customer money · 2'}).waitFor();
  assert.equal(updates[0].id,'L1');assert.equal(updates[0].status,'matched');
  assert.deepEqual(updates[0].details.done.journalIds,['money-received:m1']);assert.equal(updates[0].details.done.from,'tally');
  // L2: a 10,000 cash deposit = two slips the same day (4,000 + 6,000), both ticked.
  await page.getByRole('button',{name:/Cash deposit/}).click();
  assert.equal(await page.getByRole('checkbox',{name:'BBB 2 4,000.00'}).isChecked(),true);
  assert.equal(await page.getByRole('checkbox',{name:'CCC 3 6,000.00'}).isChecked(),true);
  // Untick one: the difference shows and Match is off.
  await page.getByRole('checkbox',{name:'CCC 3 6,000.00'}).uncheck();
  await page.getByText('Bank has 6,000.00 more').waitFor();
  assert.equal(await page.getByRole('button',{name:'Match',exact:true}).isDisabled(),true);
  await page.getByRole('checkbox',{name:'CCC 3 6,000.00'}).check();
  if(shots)await page.screenshot({path:join(shots,`banktally-${tag}-open.png`),fullPage:tag==='pc'});
  await page.getByRole('button',{name:'Match',exact:true}).click();
  await page.getByRole('button',{name:'Customer money · 1'}).waitFor();
  assert.deepEqual(updates[1].details.done.journalIds,['money-received:m2','money-received:m3']);
  // L3: card money with no slip: wait for the salesman; card swap goes to Bank check.
  await page.getByRole('button',{name:/Visa card/}).click();
  // Card money can come days later: the 1,500 card money of 12 Nov is offered, not ticked (amounts differ).
  await page.getByText('App money around 14 Nov · tick what this is').waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'DDD 4 1,500.00'}).isChecked(),false);
  await page.getByText('(2 days before)').waitFor();
  assert.match(await page.getByRole('link',{name:'Garage money (card swap)'}).getAttribute('href'),/#\/bank-check\?line=L3/);
  await page.getByRole('button',{name:'Waiting for salesman slip'}).click();
  await page.waitForFunction(()=>true);await page.getByText('Waiting for salesman slip').first().waitFor();
  assert.equal(updates[2].id,'L3');assert.equal(updates[2].details.answer.kind,'ask_slip');assert.equal(updates[2].status,undefined,'an answer is not a match');
  // Done list: undo the first match.
  await page.getByRole('button',{name:/^Done · 2/}).click();
  await page.getByRole('button',{name:/SAMPLE PERSON/}).click();
  await page.getByRole('button',{name:'Undo match'}).click();
  await page.getByRole('button',{name:/^Done · 1/}).waitFor();
  assert.equal(updates[3].id,'L1');assert.equal(updates[3].status,'unmatched');assert.equal(updates[3].details.done,undefined);
  // Loan money shows its own list (next step), with a link to Bank check.
  await page.getByRole('button',{name:'Loan money · 1'}).click();
  await page.getByRole('button',{name:/To do · 1/}).click();
  await page.getByRole('button',{name:/SYARIKAT L\.M\. MOTORPROTON/}).click();
  await page.getByText('Loan money: next step.').waitFor();
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.bt *')].filter(e=>e.getBoundingClientRect().right>window.innerWidth+1).map(e=>e.className)),[]);
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('PASS isolated real-browser Bank tally: customer / loan / other lists, same day + same amount suggested, a cash deposit made of two slips, difference shown and Match off until exact, Match saved on the bank line (tally), waiting-for-slip answer, card swap sent to Bank check, app money with no bank line, Undo match. All saves intercepted.');
}finally{await browser?.close();await server.close();}
