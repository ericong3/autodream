// Real React Accounting > To check > Tally, with browser clicks on computer and phone.
// Sample data only. Every outside call is blocked; nothing leaves this computer.
// TALLY_SHOTS=<folder> also saves screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.TALLY_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},define:{'import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE':JSON.stringify('1'),'import.meta.env.VITE_USED_CAR_BANK_PAYMENTS':JSON.stringify('1')},logLevel:'error'});
const BANK='11111111-1111-4111-8111-111111111111';
const id=n=>'00000000-0000-4000-8000-0000000000'+String(n).padStart(2,'0');
const row=(lid,date,rm,text,seq,history=false)=>({id:lid,upload_id:'u',txn_date:date,description:text,amount:rm,direction:'credit',status:'unmatched',details:{bankId:BANK,seq,...(history?{history:true}:{})}});
const claim=(n,plate,cents,paidOn,method,at)=>({id:id(n),carId:'car-c'+n,piece:n%2?'down':'deposit',amountCents:cents,paidOn,method,note:n===1?'Customer paid at showroom':'',slipName:'slip.png',
 submittedBy:'Sample Salesman',submittedAt:paidOn+'T0'+at+':00:00Z',state:'confirmed',reviewedBy:'Sample Director',reviewedAt:null,reason:null,moneyId:null,carPlate:plate,carName:'Sample Car'});
let browser;
try{
 await server.listen();
 const base=server.resolvedUrls.local[0];
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let pages=0;page.context().on('page',()=>pages++);
  // Bank: 9,010 cash (one fits), two 500 transfers (app must not guess), 10,000 cash = 4,000 + 6,000 slips,
  // an older-statement line (history), and loan money.
  const rows=[row('L1','2026-07-06',9010,'DEP-CASH CDT 1854 019927',1,true),
   row('L2','2026-07-05',500,'DUITNOW QR CR 601830 SAMPLE PERSON AUTODREAM',2,true),
   row('L3','2026-07-07',500,'DUITNOW TRSF CR 075229 SAMPLE WELLINTON FUND TRANSFER',3,true),
   row('L4','2026-07-10',10000,'DEP-CASH CDT 1854 020001',4,true),
   row('L5','2026-07-16',39874.59,'DUITNOW TRSF CR 148402 SYARIKAT L M MOTOR',5,true),
   {...row('L6','2026-07-07',500,'DUITNOW TRSF CR 022413',6,true),details:{bankId:BANK,seq:6,history:true,who:'SAMPLE OLDSTYLE NAME',memo:'Booking'}},
   row('L7','2026-07-12',46000,'DEP-CASH CDT 9',7,true),row('L8','2026-07-12',47.58,'DUITNOW TRSF CR 040277 SAMPLE SALESMAN FORD RANGER',8,true)];
  const claims=[claim(1,'QBE 3621',901000,'2026-07-05','cash',1),claim(2,'QAA 1201',50000,'2026-07-05','transfer',2),claim(3,'BBB 4000',400000,'2026-07-09','cash',1),
   claim(4,'CCC 6000',600000,'2026-07-09','cash',2),claim(5,'QCL 2481',150000,'2026-07-08','card',1),claim(6,'SMD 7585',30000,'2026-07-11','transfer',1),claim(8,'QMY 3223',4604758,'2026-07-12','cash',1),claim(7,'AUG 1',20000,'2026-08-02','cash',1)];
  const marks=[];const sent=[];let n=0;
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const b=route.request().postDataJSON()??{};
   if(b.scope==='private_finance'&&b.table==='bank_transactions'&&b.operation==='select')return route.fulfill({json:{data:rows}});
   if(b.scope==='payment_claims'){
    sent.push(b);
    if(b.action==='tally')return route.fulfill({json:{claims,marks}});
    if(b.action==='open_slip')return route.fulfill({json:{url:base+'tests/tally-ui/slip.svg',name:'slip.png'}});
    if(b.action==='tally_mark'){const c=claims.find(x=>x.id===b.claimId);const ids=b.lineIds??(b.lineId?[b.lineId]:[]);const m={id:id(50+ ++n),claimId:b.claimId,kind:b.kind,lineId:ids[0]??null,lines:ids.map(l=>({lineId:l,cents:ids.length===1?c.amountCents:Math.round(rows.find(r=>r.id===l).amount*100)})),why:b.why??null,by:'Sample Director',at:'x'};marks.push(m);return route.fulfill({json:{mark:m}});}
    if(b.action==='tally_undo'){const i=marks.findIndex(m=>m.id===b.id);if(i>=0)marks.splice(i,1);return route.fulfill({json:{undone:true}});}
    if(b.action==='tally_reject'){const m={id:id(80+ ++n),claimId:b.claimId,kind:'reject',lineId:null,why:b.reason,by:'Sample Director',at:'x'};marks.push(m);claims.find(c=>c.id===b.claimId).state='sent_back';return route.fulfill({json:{mark:m}});}
   }
   return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
  });
  await page.goto(base+'tests/tally-ui/index.html');
  await page.getByText('Jul 2026',{exact:true}).waitFor();
  await page.getByText('receipts left · 0 of 7 checked').waitFor();
  // 1) 9,010: exactly one bank line fits -> suggested. Customer from the car, salesman's choices, slip in place.
  await page.getByText('QBE 3621 · Sample Car').waitFor();
  await page.getByText('Sample Buyer').waitFor();
  await page.getByText('Sample Salesman picked').waitFor();
  await page.getByText('“Customer paid at showroom”').waitFor();
  await page.getByText('Bank statement received').waitFor();
  await page.getByText('DEP-CASH CDT 1854 019927').waitFor();
  await page.getByText('1 day later').waitFor();
  await page.getByRole('img',{name:'Payment slip'}).waitFor();
  await page.getByRole('button',{name:'Zoom in'}).click();
  await page.getByText('150%').waitFor();
  if(shots)await page.screenshot({path:join(shots,`tally-${tag}-1.png`)});
  await page.getByRole('button',{name:'✓ Same'}).click();
  await page.getByRole('status').getByText('✓ QBE 3621 · 9,010.00 same').waitFor();
  assert.deepEqual(sent.find(s=>s.action==='tally_mark'),{scope:'payment_claims',action:'tally_mark',claimId:id(1),kind:'same',lineId:'L1'});
  // 2) 500: two lines have 500 -> no guess; Director picks.
  await page.getByText('QAA 1201 · Sample Car').waitFor();
  await page.getByText('100%').waitFor();
  await page.getByText('3 bank lines have 500.00').waitFor();
  await page.getByRole('button',{name:'Pick bank line'}).click();
  const dlg=page.getByRole('dialog');
  await dlg.getByRole('button',{name:/SAMPLE OLDSTYLE NAME/}).waitFor();
  await dlg.getByRole('button',{name:/SAMPLE WELLINTON/}).click();
  await dlg.getByRole('button',{name:'Use this line'}).click();
  await page.getByText('You picked').waitFor();
  await page.getByText('2 days later').waitFor();
  await page.getByRole('button',{name:'✓ Same'}).click();
  // 3) Card money not in this bank: waiting, with why.
  await page.getByText('QCL 2481 · Sample Car').waitFor();
  await page.getByRole('button',{name:'Other'}).click();
  await dlg.getByRole('button',{name:/Not in bank yet/}).click();
  await dlg.getByRole('button',{name:'Garage account'}).click();
  await dlg.getByRole('button',{name:'Keep waiting'}).click();
  // 4) 4,000 and 6,000 slips on one 10,000 cash deposit.
  await page.getByText('BBB 4000 · Sample Car').waitFor();
  await page.getByText('Not found in the bank').waitFor();
  await page.getByRole('button',{name:'Pick bank line'}).click();
  await dlg.getByRole('button',{name:/Cash deposit.*10 Jul/}).click();
  await dlg.getByRole('button',{name:'Use this line'}).click();
  await page.getByText('Part of 10,000.00 · 6,000.00 left after this').waitFor();
  await page.getByRole('button',{name:'✓ Same'}).click();
  await page.getByText('CCC 6000 · Sample Car').waitFor();
  await page.getByRole('button',{name:'Pick bank line'}).click();
  await dlg.getByText('6,000.00 left of 10,000.00').waitFor();
  await dlg.getByRole('button',{name:/6,000.00 left of 10,000/}).click();
  await dlg.getByRole('button',{name:'Use this line'}).click();
  await page.getByRole('button',{name:'✓ Same'}).click();
  // 5) Reject: back to the salesman with the reason.
  await page.getByText('SMD 7585 · Sample Car').waitFor();
  await page.getByRole('button',{name:'Other'}).click();
  await dlg.getByRole('button',{name:/Reject this payment/}).click();
  await dlg.getByText('comes off the car and its books entry is undone').waitFor();
  assert.equal(await dlg.getByRole('button',{name:'Reject · send back'}).isDisabled(),true,'needs a reason');
  await dlg.getByRole('button',{name:'Wrong amount'}).click();
  await dlg.getByRole('button',{name:'Reject · send back'}).click();
  // 6) One receipt, two bank lines: 46,000.00 cash + 47.58 transfer = 46,047.58 (the only pair that fits: suggested).
  await page.getByText('QMY 3223 · Sample Car').waitFor();
  await page.getByText('2 lines add up').waitFor();
  if(shots){await page.waitForTimeout(700);await page.screenshot({path:join(shots,`tally-${tag}-split.png`)});}
  await page.getByText('46,047.58').nth(1).waitFor();
  // Ticking by hand: one small line is not enough; both together are.
  await page.getByRole('button',{name:'No'}).click();
  await dlg.getByRole('button',{name:/Pick another bank line/}).click();
  await dlg.getByRole('button',{name:/SAMPLE SALESMAN/}).click();
  await dlg.getByText('too small').waitFor();
  assert.equal(await dlg.getByRole('button',{name:'Use this line'}).isDisabled(),true);
  await dlg.getByRole('button',{name:/Cash deposit.*46,000/}).click();
  await dlg.getByText('Ticked 46,047.58 of 46,047.58').waitFor();
  if(shots)await page.screenshot({path:join(shots,`tally-${tag}-ticks.png`)});
  await dlg.getByRole('button',{name:'Use 2 lines'}).click();
  await page.getByText('You picked').waitFor();
  await page.getByRole('button',{name:'✓ Same'}).click();
  await page.getByText('Jul 2026 is done').waitFor();
  await page.getByText('5 same · 1 waiting · 1 rejected').waitFor();
  assert.deepEqual(sent.find(s=>s.action==='tally_reject'),{scope:'payment_claims',action:'tally_reject',claimId:id(6),reason:'Wrong amount'});
  assert.deepEqual(sent.filter(s=>s.action==='tally_mark').map(s=>[s.claimId.slice(-2),s.kind,s.lineId??s.lineIds?.join()??s.why]),[['01','same','L1'],['02','same','L3'],['05','wait','Garage account'],['03','same','L4'],['04','same','L4'],['08','same','L8,L7']]);
  if(shots)await page.screenshot({path:join(shots,`tally-${tag}-2.png`)});
  // 7) Undo from the Same list puts it back in the pile.
  await page.getByRole('button',{name:'Same 5'}).click();
  await dlg.getByText('= Cash deposit · 6 Jul').waitFor();
  await dlg.getByText(/= .*SAMPLE SALESMAN.* · 12 Jul \+ Cash deposit · 12 Jul|= Cash deposit · 12 Jul \+ .* · 12 Jul/).waitFor();
  await dlg.getByRole('button',{name:'Undo'}).first().click();
  await page.getByText('QBE 3621 · Sample Car').waitFor();
  await page.getByText('receipts left · 6 of 7 checked').waitFor();
  // 8) Next month.
  await page.getByRole('button',{name:'Next month'}).click();
  await page.getByText('AUG 1 · Sample Car').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'page does not scroll sideways');
  const wide=await page.evaluate(()=>[...document.querySelectorAll('.tl *')].filter(e=>e.getBoundingClientRect().right>window.innerWidth+1).map(e=>(e.className||e.tagName)+':'+Math.round(e.getBoundingClientRect().right)).slice(0,6));
  assert.deepEqual(wide,[],'no sideways scroll on '+tag);
  assert.equal(pages,0,'nothing opens in another tab');
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('PASS isolated real-browser Tally: suggests only when one bank line (or one pair) fits, picks, one receipt on two lines, one line for two slips, waiting, reject back to salesman, Undo, months, slip zoom in place, PC and phone');
}finally{await browser?.close();await server.close();}
