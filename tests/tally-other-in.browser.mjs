// Real React Tally > Money in > Other, with browser clicks on computer and phone.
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
const row=(lid,date,rm,text,seq,extra={},direction='credit')=>({id:lid,upload_id:'u',txn_date:date,description:text,amount:rm,direction,status:'unmatched',details:{bankId:BANK,seq,history:true,...extra}});
let browser;
try{
 await server.listen();
 const base=server.resolvedUrls.local[0];
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const rows=[
   row('I1','2026-01-13',1500,'DUITNOW TRSF CR 551204 QS5092N BAL',1,{who:'MUHAMMAD HAZIQ'}),
   row('I2','2026-01-15',30000,'IBG CR MAYBANK LOAN',2,{who:'MAYBANK',answer:{kind:'loan_in',car:'QCD5678',at:'x',by:'dir'}}),
   row('I3','2026-01-18',5000,'DUITNOW TRSF CR ERIC',3,{who:'ERIC'}),
   row('I4','2026-01-20',800,'SLIP MONEY',4,{who:'SALES CUSTOMER'}),
   row('O1','2026-01-14',43500,'DUITNOW TRSF DR QS5092N SETTLEMENT',5,{who:'ABDUL AZIZ BIN BRAHIM'},'debit')];
  const outs=[{id:uid(1),lineId:'O1',kind:'car',bills:[{id:'buy:c1',cents:4200000}],adds:[],overCents:150000,overKind:'customer',group:null,note:null,why:null,by:'x',at:'x'}];
  const answers=[];const sent=[];let n=0;
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const b=route.request().postDataJSON()??{};
   if(b.scope==='private_finance'&&b.table==='bank_transactions'&&b.operation==='select')return route.fulfill({json:{data:rows}});
   // The car's money received: QCD 5678 already has the 30,000 loan money (pressed Disbursed before).
   if(b.scope==='money_received'&&b.action==='list'){sent.push(b);return route.fulfill({json:{carId:b.carId,entries:b.carId==='c2'?[{id:uid(90),carId:'c2',amountCents:3000000,receivedOn:'2026-01-15',bankName:'Public Bank',bankReference:'x',beforeOpening:true,note:'Disbursed',state:'to_match',hasSlip:false}]:[]}});}
   if(b.scope==='payment_claims'){
    sent.push(b);
    if(b.action==='out_list')return route.fulfill({json:{answers:outs}});
    if(b.action==='oin_list')return route.fulfill({json:{answers,receiptLines:['I4']}});
    if(b.action==='oin_mark'){const l=rows.find(r=>r.id===b.lineId);const a={id:uid(50+ ++n),lineId:b.lineId,kind:b.kind,carId:b.carId??null,tieId:b.tieId??null,cents:Math.round(l.amount*100),note:b.note??null,why:b.why??null,by:'Sample Director',at:'x',moneyId:b.money?.link??(b.money?uid(91):null),moneyMade:b.money?!!b.money.add:null};answers.push(a);return route.fulfill({json:{answer:a}});}
    if(b.action==='oin_undo'){const i=answers.findIndex(a=>a.id===b.id);if(i>=0)answers.splice(i,1);return route.fulfill({json:{undone:true,id:b.id}});}
   }
   return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
  });
  const shot=async name=>{if(shots){await page.waitForTimeout(450);await page.screenshot({path:join(shots,`oin-${tag}-${name}.png`),fullPage:true});}};
  const sheet=page.locator('.tl-sheet');
  const last=()=>sent.filter(s=>s.action==='oin_mark').at(-1);
  await page.goto(base+'tests/tally-other-in/index.html');
  await page.getByText('Jan 2026',{exact:true}).waitFor();
  await page.getByText('left · 0 of 3 checked').waitFor();
  assert.equal(await page.getByText('SALES CUSTOMER').count(),0,'a receipt line is not here');
  assert.equal(await page.getByText('ABDUL AZIZ BIN BRAHIM',{exact:true}).count(),0,'money out is not here');
  await page.getByRole('button',{name:'Receipts'}).click();
  assert.deepEqual(await page.evaluate(()=>window.parts),['receipts']);

  // 1) 1,500 from the customer = the 1,500 top up paid on to the seller.
  await page.getByText('MUHAMMAD HAZIQ').waitFor();
  await page.getByText('Ties to money out').waitFor();
  await page.locator('.tl-grp',{hasText:'Top up'}).waitFor();
  await page.locator('.tl-tie').getByText('QS 5092 N · ABDUL AZIZ BIN BRAHIM · 14 Jan').waitFor();
  await page.locator('.tl-tie').getByText('✓ 0.00').waitFor();
  await shot('1-passed-on');
  await page.getByRole('button',{name:'✓ Same'}).click();
  await page.getByText('left · 1 of 3 checked').waitFor();
  assert.deepEqual(last(),{scope:'payment_claims',action:'oin_mark',lineId:'I1',kind:'passed_on',tieId:uid(1)});

  // 2) Loan payout from the old Bank check answer.
  await page.getByText('MAYBANK',{exact:true}).waitFor();
  await page.getByText('You said before').waitFor();
  await page.getByText('Loan payout',{exact:true}).waitFor();
  // The loan money is already on the car: Link it (nothing new is made).
  await page.getByText('Which payment is this?').waitFor();
  await page.getByText('plate is on the bank line').or(page.getByText('old Bank check answer')).first().waitFor();
  await page.getByRole('button',{name:'Change car'}).waitFor();
  await shot('1b-link');
  await page.getByRole('button',{name:/^Link to QCD 5678 · /}).click();
  await page.getByText('left · 2 of 3 checked').waitFor();
  assert.deepEqual(last(),{scope:'payment_claims',action:'oin_mark',lineId:'I2',kind:'loan_payout',carId:'c2',money:{link:uid(90)}});
  await page.locator('.tl-toast').getByText('linked to QCD 5678').waitFor();

  // 3) No answer yet: Choose > Director put in.
  await page.getByText('ERIC',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Choose'}).click();
  await sheet.getByText('Owner & investors').waitFor();
  assert.equal(await sheet.getByRole('button',{name:'Save',exact:true}).isDisabled(),true);
  await sheet.getByRole('radio',{name:/Top up/}).click();
  await sheet.getByText(/None open/).waitFor();
  await sheet.getByRole('radio',{name:/Customer · car/}).click();
  assert.equal(await sheet.getByRole('button',{name:'Save · Customer · car'}).isDisabled(),true,'needs a car');
  // A car with no money for this line: Add it (money received on the bank date).
  await sheet.getByPlaceholder('Search plate or car').fill('hilux');
  await sheet.getByRole('button',{name:/QS 5092 N/}).click();
    await sheet.getByRole('button',{name:'Add 5,000.00 to QS 5092 N'}).waitFor();
  await shot('2a-add');
  // Loan ticked received on the car with no money record: Link the bank line to that loan (no new money).
  await sheet.getByRole('radio',{name:/Loan payout/}).click();
  await sheet.getByText('Bank loan · Chailease',{exact:true}).waitFor();
  assert.equal(await sheet.getByRole('button',{name:/^\S* ?Bank loan · Chailease/}).getAttribute('aria-pressed'),'true','the ticked loan is picked');
  await sheet.getByRole('button',{name:'Link to QS 5092 N · Bank loan · Chailease'}).waitFor();
  await shot('2b-flag');
  await sheet.getByRole('radio',{name:/Director put in/}).click();
  await sheet.getByPlaceholder('Note (optional)').fill('Top up');
  await shot('2-choose');
  await sheet.getByRole('button',{name:'Save · Director put in'}).click();
  await page.getByText('Jan 2026 other money in is done').waitFor();
  assert.deepEqual(last(),{scope:'payment_claims',action:'oin_mark',lineId:'I3',kind:'director_in',note:'Top up'});
  await page.getByText('3 answered · 0 waiting').waitFor();

  // Lists and Undo.
  await page.getByRole('button',{name:/Answered 3/}).click();
  await sheet.getByText('Director put in · Top up').waitFor();
  await shot('3-list');
  await sheet.locator('.tl-row',{hasText:'ERIC'}).getByRole('button',{name:'Undo'}).click();
  await page.getByText('left · 2 of 3 checked').waitFor();
  assert.equal(sent.filter(s=>s.action==='oin_undo').length,1);
  assert.deepEqual(errors,[]);
  console.log(tag,'ok');
  await page.close();
 }
 console.log('tally other money in browser test: pass');
}finally{await browser?.close();await server.close();}
