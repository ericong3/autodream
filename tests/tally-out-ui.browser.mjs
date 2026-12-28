// Real React Tally > Money out and Accounting > General expenses, with browser clicks on computer and phone.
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
const uid=n=>'00000000-0000-4000-8000-0000000000'+String(n).padStart(2,'0');
const row=(lid,date,rm,text,seq,extra={},direction='debit')=>({id:lid,upload_id:'u',txn_date:date,description:text,amount:rm,direction,status:'unmatched',details:{bankId:BANK,seq,history:true,...extra}});
let browser;
try{
 await server.listen();
 const base=server.resolvedUrls.local[0];
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let pages=0;page.context().on('page',()=>pages++);
  const rows=[
   row('O1','2026-07-03',1850,'DUITNOW TRSF DR 0703 KEDAI TAYAR AH SENG QAB1234',1,{who:'KEDAI TAYAR AH SENG'}),
   row('O2','2026-07-05',40000,'IBG TRSF DR',2,{who:'SAMPLE SELLER',answer:{kind:'car_purchase',car:'QCD5678',at:'x',by:'dir'}}),
   row('O3','2026-07-08',2430,'DUITNOW TRSF DR JUN BILL',3,{who:'BENGKEL JAYA MOTOR',billIds:['p3','p4','p5']}),
   row('O4','2026-07-10',3500,'DUITNOW TRSF DR SEWA KEDAI JUL',4,{who:'SAMPLE LANDLORD'}),
   row('O5','2026-07-12',0.5,'DUITNOW SERVICE CHARGE',5),
   row('O6','2026-07-15',680,'DUITNOW TRSF DR KILAT POLISH QEF9012',6,{who:'KILAT POLISH'}),
   row('O7','2026-07-16',1000,'DUITNOW TRSF DR WINDSCREEN',7,{who:'KACA AUTO'}),
   row('I1','2026-07-10',500,'DUITNOW TRSF CR SOMEONE',8,{},'credit'),
   row('I2','2026-07-14',100,'DUITNOW TRSF CR QGH3456 TOP UP',10,{who:'MYVI OWNER'},'credit'),
   row('I3','2026-07-17',120,'DUITNOW TRSF CR QGH3456 BAL',11,{who:'MYVI OWNER'},'credit'),
   row('O8','2026-08-02',100,'AUG LINE',9),
   row('O9','2026-08-05',318,'TSFR FUND DR QAB1234 TRAILER',12,{who:'KM TRANSPORT',toAdd:[{plate:'QAB1234',what:'Trailer Fee',cents:31800}]}),
   row('O10','2026-08-06',95.71,'DUITNOW TRSF DR PETROL',13,{who:'SAMPLE STAFF PETROL',toAdd:[{plate:'QAB1234',what:'Petrol',cents:9571}]}),
   row('O11','2026-09-05',2300,'DUITNOW TRSF DR VOON SALARY JUL',14,{who:'SAMPLE VOON',answer:{kind:'salary',at:'x',by:'dir'}})];
  const answers=[];const sent=[],paidBy=new Map();let n=0;
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const b=route.request().postDataJSON()??{};
   if(b.scope==='private_finance'&&b.table==='bank_transactions'&&b.operation==='select')return route.fulfill({json:{data:rows}});
   if(b.scope==='payment_claims'){
    sent.push(b);
    if(b.action==='out_list')return route.fulfill({json:{answers}});
    if(b.action==='gaps')return route.fulfill({json:{cars:[{carId:'c5',owed:[{id:'pc5',type:'customer_collection',amountCents:2000000,leftCents:0}],money:[{amountCents:50000,state:'to_match'}],waitingCents:0,answer:null}]}});
    if(b.action==='out_mark'){const a={id:uid(50+ ++n),lineId:b.lineId,kind:b.kind,bills:b.bills??[],adds:b.adds??[],overCents:b.overCents??0,overKind:b.overKind,group:b.group??null,note:b.note??null,why:b.why??null,by:'Sample Director',at:'x'};answers.push(a);
     // Like the server: every ticked bill / car cost is paid on the bank date (not the car price).
     const paid=(a.bills).filter(x=>!x.id.startsWith('buy:'));
     const journals=paid.map(x=>({id:'tp-'+a.id+'-'+x.id,date:'2026-07-01',description:'Paid',lines:[{accountId:'acct-ap',debit:x.cents/100,credit:0},{accountId:'acct-opening-review',debit:0,credit:x.cents/100}],source_type:'tally',source_id:x.id,voided:false}));
     const payments=paid.filter(x=>/^p\d/.test(x.id)).map(x=>({id:x.id,car_id:{p1:'c1',p3:'c3',p4:'c1',p5:'c4',p6:'c3'}[x.id],type:'repair',status:'transferred',amount:x.cents/100,recipient_name:'x',description:'x',created_at:'2026-06-20T02:00:00Z'}));
     paidBy.set(a.id,{journals,payments});
     return route.fulfill({json:{answer:a,journals,payments}});}
    if(b.action==='out_undo'){const i=answers.findIndex(a=>a.id===b.id);if(i>=0)answers.splice(i,1);const p=paidBy.get(b.id)??{journals:[],payments:[]};return route.fulfill({json:{undone:true,id:b.id,journals:p.journals.map(j=>({...j,voided:true})),payments:p.payments.map(x=>({...x,status:'pending'}))}});}
   }
   return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
  });
  const shot=async name=>{if(shots){await page.waitForTimeout(450);await page.screenshot({path:join(shots,`out-${tag}-${name}.png`),fullPage:true});}};
  const sheet=page.locator('.tl-sheet');
  const store=(fn,arg)=>page.evaluate(fn,arg);
  const last=()=>sent.filter(s=>s.action==='out_mark').at(-1);
  await page.goto(base+'tests/tally-out-ui/index.html');
  await page.getByText('Jul 2026',{exact:true}).waitFor();
  await page.getByText('payments left · 0 of 7 checked').waitFor();
  assert.equal(await page.getByText('SOMEONE').count(),0,'money in is not here');

  // Switch to Money in.
  await page.getByRole('button',{name:'Money in'}).click();
  assert.deepEqual(await page.evaluate(()=>window.sides),['in']);

  // 1) Tyres: the plate on the line + one bill of that amount -> suggested.
  await page.getByText('KEDAI TAYAR AH SENG',{exact:true}).waitFor();
  await page.getByText('QAB 1234 · Honda City 2019').waitFor();
  await page.getByText('Tyres',{exact:true}).waitFor();
  await page.getByText('Same amount').waitFor();
  await shot('1-suggested');
  // Next / Prev move without saving.
  await page.getByRole('button',{name:'Next ›'}).click();
  await page.getByText('SAMPLE SELLER').waitFor();
  await page.getByText('1 of 7').count().then(c=>assert.equal(c,0));
  await page.getByText('2 of 7').waitFor();
  // Part of the purchase price: price, paid before, this payment, left.
  const left=page.locator('.tl-rest');
  await left.getByText('42,000.00').waitFor();
  await left.getByText('− 40,000.00').waitFor();
  await left.getByText('2,000.00',{exact:true}).waitFor();
  await shot('1b-part-left');
  await page.getByRole('button',{name:'‹ Prev'}).click();
  await page.getByText('KEDAI TAYAR AH SENG',{exact:true}).waitFor();
  assert.equal(sent.filter(s=>s.action==='out_mark').length,0,'moving saves nothing');
  await page.getByRole('button',{name:'✓ Same'}).click();
  await page.getByText('payments left · 1 of 7 checked').waitFor();
  assert.deepEqual(last(),{scope:'payment_claims',action:'out_mark',lineId:'O1',kind:'car',bills:[{id:'p1',cents:185000}]});
  // Tally = paid: the bill shows paid at once, with its books entry.
  assert.equal(await store(()=>window.store.getState().payments.find(p=>p.id==='p1').status),'transferred');
  assert.equal(await store(()=>window.store.getState().journalEntries.filter(j=>j.sourceId==='p1'&&!j.voided).length),1);
  await page.locator('.tl-toast').getByText('paid').waitFor();

  // 2) Car bought, from the Bank check draft: its purchase price.
  await page.getByText('SAMPLE SELLER').waitFor();
  await page.getByText('From Bank check').waitFor();
  await page.getByText('Buy car',{exact:true}).waitFor();
  await page.getByRole('button',{name:'✓ Same'}).click();
  await page.getByText('payments left · 2 of 7 checked').waitFor();
  assert.deepEqual(last().bills,[{id:'buy:c2',cents:4000000}]);

  // 3) Three bills of the workshop add up (draft).
  await page.getByText('BENGKEL JAYA MOTOR',{exact:true}).waitFor();
  await page.getByText('3 bills add up').waitFor();
  await page.getByText('QGH 3456 · Service').waitFor();
  await shot('3-three-bills');
  await page.getByRole('button',{name:'✓ Same'}).click();
  await page.getByText('payments left · 3 of 7 checked').waitFor();
  assert.deepEqual(last().bills.map(b=>b.id),['p3','p4','p5']);

  // 4) Rent: nothing in the app -> Car / General. General -> Rent.
  await page.getByText('SAMPLE LANDLORD').waitFor();
  await page.getByText('What was it?').waitFor();
  await shot('4-car-or-general');
  await page.locator('.tl-big2',{hasText:'General'}).click();
  await sheet.getByText('Likely').waitFor();
  await sheet.getByRole('radio',{name:'Rent',exact:true}).click();
  await shot('4b-group-list');
  await sheet.getByPlaceholder('Note (optional)').fill('July');
  await sheet.getByRole('button',{name:'Save · Rent'}).click();
  await page.getByText('payments left · 4 of 7 checked').waitFor();
  assert.deepEqual(last(),{scope:'payment_claims',action:'out_mark',lineId:'O4',kind:'general',group:'Rent',note:'July'});

  // 5) 0.50 charge: Not sure yet, then Undo from the Waiting list, then General > Bank charges.
  await page.getByText('DUITNOW SERVICE CHARGE').first().waitFor();
  await page.getByRole('button',{name:'Not sure yet'}).click();
  await sheet.getByRole('radio',{name:'Ask accountant'}).click();
  await sheet.getByRole('button',{name:'Keep waiting'}).click();
  await page.getByText('payments left · 5 of 7 checked').waitFor();
  await page.getByRole('button',{name:/Waiting 1/}).click();
  await sheet.getByText('Ask accountant').waitFor();
  await sheet.getByRole('button',{name:'Undo'}).click();
  await page.getByText('payments left · 4 of 7 checked').waitFor();
  // The 0.50 line is back; Next to it if needed.
  await page.getByText('DUITNOW SERVICE CHARGE').first().waitFor();
  await page.locator('.tl-big2',{hasText:'General'}).click();
  await sheet.getByRole('radio',{name:'Bank charges'}).click();
  await sheet.getByRole('button',{name:'Save · Bank charges'}).click();
  await page.getByText('payments left · 5 of 7 checked').waitFor();

  // 6) Polish not in the app: Car > QEF > Add bill (amount filled) > Use > Same.
  await page.getByText('KILAT POLISH',{exact:true}).waitFor();
  await page.locator('.tl-big2',{hasText:'Car'}).click();
  await sheet.getByPlaceholder('Search plate, car or shop').fill('qef');
  await sheet.getByRole('button',{name:/QEF 9012/}).click();
  await sheet.getByText('All costs · 55,200.00').waitFor();
  await sheet.getByText('Buy car',{exact:true}).waitFor();
  await shot('6-car-bills');
  // The buyer is owed 500 back and there is no refund bill: it can be ticked (made and paid on save).
  await sheet.locator('.tl-row',{hasText:'Refund to customer'}).getByText('Sample Buyer').waitFor();
  await sheet.getByRole('button',{name:'＋ Add cost to QEF 9012'}).click();
  assert.equal(await sheet.locator('input[inputmode=decimal]').inputValue(),'680.00');
  await sheet.getByRole('radio',{name:'Polish'}).click();
  await sheet.getByRole('button',{name:'Add cost · Polish'}).click();
  await sheet.getByText('Ticked 680.00 of 680.00').waitFor();
  await sheet.getByRole('button',{name:'Use this bill'}).click();
  await page.getByText('QEF 9012 · Polish').waitFor();
  await page.getByText('Not on the car yet · add it').waitFor();
  await page.getByText('You picked').waitFor();
  await page.getByRole('button',{name:'Add 680.00'}).click();
  await sheet.getByText('Add to the car').waitFor();
  assert.equal(await sheet.getByLabel('Name').inputValue(),'Polish');
  await sheet.getByRole('button',{name:'Add 680.00'}).click();
  await page.getByText('payments left · 6 of 7 checked').waitFor();
  {const m=await page.evaluate(()=>window.calls.find(c=>c[0]==='addMiscCost'&&c[1]==='c5')[2]);
   assert.deepEqual([m.description,m.amount,m.category,m.merchant,m.paidOn,m.tallyLineId],['Polish',680,'Polish',undefined,'2026-07-15','O6']);
   assert.deepEqual(last(),{scope:'payment_claims',action:'out_mark',lineId:'O6',kind:'car',bills:[{id:'cost:'+m.id,cents:68000}]});
   // The books entry comes from the server with the answer (the app makes none itself).
   assert.equal(await page.evaluate(()=>window.calls.filter(c=>c[0]==='addJournalEntry').length),0);
   assert.equal(await store(id=>window.store.getState().journalEntries.filter(j=>j.sourceId===id&&!j.voided).length,'cost:'+m.id),1);}

  // 7) Paid 1,000 for a 780 bill: 220 to get back.
  await page.getByText('KACA AUTO').waitFor();
  await page.locator('.tl-big2',{hasText:'Car'}).click();
  await sheet.getByPlaceholder('Search plate, car or shop').fill('myvi');
  await sheet.getByRole('button',{name:/QGH 3456/}).click();
  await sheet.getByText('✓ bank 8 Jul').waitFor();
  await sheet.getByRole('button',{name:/Windscreen/}).click();
  await sheet.getByText('220.00 short').waitFor();
  assert.equal(await sheet.getByRole('button',{name:'Use this bill'}).isDisabled(),true);
  await shot('7-short');
  await sheet.getByText('Extra 220.00 is').waitFor();
  // Top up: each money in that makes it up, line by line (100 + 120 = 220).
  await sheet.getByRole('button',{name:/Top up/}).click();
  const tu=page.locator('.tl-topup');
  await tu.getByText('Money in · 14 Jul · MYVI OWNER').waitFor();
  await tu.getByText('Money in · 17 Jul · MYVI OWNER').waitFor();
  assert.deepEqual(await tu.locator('.tl-tusrc .tl-a').allTextContents(),['100.00','120.00']);
  await shot('7-topup');
  // General part: the rest is a company cost (e.g. a cancellation charge).
  await page.getByRole('button',{name:'No'}).click();
  await sheet.locator('.tl-opt',{hasText:'Find the car'}).click();
  if(!(await sheet.getByText('220.00 short').count())){await sheet.getByPlaceholder('Search plate, car or shop').fill('myvi');await sheet.getByRole('button',{name:/QGH 3456/}).click();if(!(await sheet.getByText('220.00 short').count()))await sheet.getByRole('button',{name:/Windscreen/}).click();}
  await sheet.getByText('220.00 short').waitFor();
  await sheet.getByRole('button',{name:/^General/}).click();
  await sheet.getByText('General part').waitFor();
  assert.equal(await sheet.getByRole('button',{name:'Pick a group'}).isDisabled(),true);
  await sheet.getByRole('radio',{name:/^Other/}).click();
  assert.equal(await sheet.getByRole('button',{name:/Use · Other/}).isDisabled(),true,'Other needs a note');
  await sheet.getByPlaceholder('What was it?').fill('Cancellation charge');
  await sheet.getByRole('button',{name:/Use · Other 220.00/}).click();
  await page.getByText('General · Other').waitFor();
  await page.locator('.tl-card').getByText('Cancellation charge').waitFor();
  await shot('7-general-part');
  await page.getByRole('button',{name:'No'}).click();
  await sheet.locator('.tl-opt',{hasText:'Find the car'}).click();
  if(!(await sheet.getByText('220.00 short').count())){await sheet.getByPlaceholder('Search plate, car or shop').fill('myvi');await sheet.getByRole('button',{name:/QGH 3456/}).click();if(!(await sheet.getByText('220.00 short').count()))await sheet.getByRole('button',{name:/Windscreen/}).click();}
  await sheet.getByText('220.00 short').waitFor();
  await sheet.getByRole('button',{name:/Paid too much/}).click();
  await page.getByText('To get back',{exact:true}).waitFor();
  await page.locator('.tl-tags').getByText('Adds up').waitFor();
  assert.equal(await page.locator('.tl-card .tl-amt').nth(1).textContent(),'1,000.00','in the app = the whole bank line');
  await page.getByRole('button',{name:'✓ Same'}).click();
  await page.getByText('Jul 2026 money out is done').waitFor();
  assert.deepEqual(last(),{scope:'payment_claims',action:'out_mark',lineId:'O7',kind:'car',bills:[{id:'p6',cents:78000}],overCents:22000,overKind:'back'});
  await page.getByText('5 car · 2 general · 0 waiting').waitFor();
  await shot('8-done');

  // Lists and Undo.
  await page.getByRole('button',{name:/General 2/}).click();
  await sheet.getByText('Rent · July').waitFor();
  await page.mouse.click(5,5);
  await page.getByRole('button',{name:'General expenses ›'}).click();
  assert.equal(await page.evaluate(()=>window.general),1);

  // Next month.
  await page.getByRole('button',{name:'Next month'}).click();
  await page.getByText('AUG LINE').first().waitFor();

  // 8) KM Transport 318: Bank check said "add", but QAB 1234 already has it (a cost with no bill) -> Link.
  await page.getByRole('button',{name:'Next ›'}).click();
  await page.getByText('KM TRANSPORT',{exact:true}).waitFor();
  await page.locator('.tl-tags').getByText('Already in the app').waitFor();
  await page.getByText('KM Transport',{exact:true}).waitFor();
  assert.equal(await page.getByText('Not on the car yet').count(),0);
  await shot('10-already');
  await page.getByRole('button',{name:'Link'}).click();
  await page.getByText('payments left · 1 of 3 checked').waitFor();
  assert.deepEqual(last(),{scope:'payment_claims',action:'out_mark',lineId:'O9',kind:'car',bills:[{id:'cost:m1',cents:31800}]});

  // 9) Petrol 95.71: not on the car -> Add here, with a new shop.
  await page.getByText('SAMPLE STAFF PETROL').waitFor();
  await page.getByText('QAB 1234 · Petrol').waitFor();
  await page.getByRole('button',{name:'Add 95.71'}).click();
  await sheet.getByRole('button',{name:'Transport'}).click();
  assert.equal(await sheet.getByLabel('Name').inputValue(),'Transport','name follows the type until typed');
  await sheet.getByRole('button',{name:'Petrol'}).click();
  await sheet.getByLabel('Name').fill('Petrol for Alza');
  assert.equal(await sheet.getByLabel('Shop',{exact:true}).inputValue(),'','shop empty');
  { const opts = await sheet.getByLabel('Shop',{exact:true}).locator('option').allTextContents(); assert.ok(opts.includes('Ah Seng Workshop'), 'workshops from Data are in the Shop list'); assert.equal(opts.filter((o) => o.toLowerCase() === 'petronas test').length, 1, 'same name once'); }
  await sheet.getByRole('button',{name:'＋ New shop'}).click();
  await sheet.getByLabel('Shop name').fill('Shell Kuching');
  await sheet.getByLabel('Bank',{exact:true}).fill('Maybank');
  await shot('11-new-shop');
  await sheet.getByRole('button',{name:'Save shop'}).click();
  assert.equal(await sheet.getByLabel('Shop',{exact:true}).inputValue(),'Shell Kuching');
  await sheet.getByRole('button',{name:'Add 95.71'}).click();
  await page.getByText('payments left · 2 of 3 checked').waitFor();
  await page.locator('.tl-toast').getByText('added to QAB 1234').waitFor();
  // Undo (from the message): the cost comes off the car and its books entry is cancelled.
  await page.locator('.tl-toast').getByRole('button',{name:'Undo'}).click({timeout:4000});
  await page.getByText('payments left · 1 of 3 checked').waitFor();
  {const shop=await page.evaluate(()=>window.calls.find(c=>c[0]==='addMerchant')[1]);
   assert.deepEqual([shop.name,shop.bankName,shop.category],['Shell Kuching','Maybank','Supplier']);
   const m=await page.evaluate(()=>window.calls.filter(c=>c[0]==='addMiscCost'&&c[1]==='c1').at(-1)[2]);
   assert.deepEqual([m.description,m.merchant,m.paidOn,m.tallyLineId],['Petrol for Alza','Shell Kuching','2026-08-06','O10']);
   assert.deepEqual(last().bills,[{id:'cost:'+m.id,cents:9571}]);
   const after=await page.evaluate(()=>window.calls.slice(-3).map(c=>c[0]));
   assert.deepEqual(after.slice(-1),['deleteMiscCost']);
   assert.equal(await store(id=>window.store.getState().journalEntries.find(j=>j.sourceId===id).voided,'cost:'+m.id),true);
   assert.equal(sent.at(-2).action,'out_undo');}

  // Pay: Voon's salary line = his July payslip (salary + allowance), same amount.
  await page.getByRole('button',{name:'Next month'}).click();
  await page.getByText(/^Sept? 2026$/).waitFor();
  await page.getByText('SAMPLE VOON',{exact:true}).waitFor();
  await page.locator('.tl-tags').getByText('Payslip · July 2026').waitFor();
  await shot('10-payslip');
  await page.getByRole('button',{name:'No'}).click();
  await sheet.getByRole('button',{name:/^Pay/}).click();
  // Only one month shows at a time: the month this line most likely pays.
  assert.equal(await sheet.getByRole('button',{name:'Jul 26'}).getAttribute('aria-pressed'),'true');
  await sheet.getByRole('button',{name:/Sample Voon/}).click();
  await sheet.getByText('Payslip · July 2026').waitFor();
  await sheet.getByText('2,300.00 ✓').waitFor();
  await shot('11-pay-sheet');
  await sheet.getByRole('button',{name:'Link · paid'}).click();
  await page.getByText(/Sept? 2026 money out is done/).waitFor();
  assert.deepEqual(last().bills,[{id:'sal7',cents:200000},{id:'alw7',cents:30000}]);
  assert.equal(last().overCents,undefined);

  // No sideways scroll; nothing opened in another tab.
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true,'no sideways scroll');

  // A saved answer whose car price went down below what was paid gets a red warning (it never changes by itself).
  // (The Polish cost lived only in the page, so a reload would show it as gone: take that answer out.)
  answers.splice(answers.findIndex(x=>x.lineId==='O6'),1);
  answers.push({id:uid(99),lineId:'O8',kind:'car',bills:[{id:'buy:c5',cents:6000000}],adds:[],overCents:0,group:null,note:null,why:null,by:'Sample Director',at:'x'});
  await page.goto(base+'tests/tally-out-ui/index.html');
  const warn=page.locator('.tl-stale');
  await warn.getByText('1 answer no longer matches').waitFor();
  await warn.getByText('QEF 9012 · Buy car · Car price now 55,200.00 · paid 60,000.00 · Undo and answer again').waitFor();
  await warn.getByRole('button',{name:'Show'}).click();
  await page.getByText('Aug 2026',{exact:true}).waitFor();
  await page.locator('.tl-row.tl-bad').getByText('Car price now 55,200.00 · paid 60,000.00 · Undo and answer again').waitFor();
  await shot('8-stale');
  answers.pop();

  // Accounting > General expenses: month total, groups, payments.
  await page.goto(base+'tests/tally-out-ui/index.html?ge=1');
  await page.getByText('2 payments · Jul 2026').waitFor();
  await page.getByText('3,500.50').waitFor();
  await page.getByText('2 payments · Jul 2026').waitFor();
  await page.getByRole('button',{name:/Rent/}).click();
  await page.getByText('“July”').waitFor();
  await shot('9-general');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true,'no sideways scroll (general)');
  assert.equal(pages,0,'nothing opens in another tab');
  assert.deepEqual(errors,[]);
  console.log(tag,'ok');
  await page.close();
 }
 console.log('tally money out browser test: pass');
}finally{await browser?.close();await server.close();}
