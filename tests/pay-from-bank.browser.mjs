// Real React car page › Pay › From bank statement, with browser clicks on computer and phone.
// Sample data only. Every outside call is blocked; nothing leaves this computer.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},define:{'import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE':JSON.stringify('1'),'import.meta.env.VITE_USED_CAR_BANK_PAYMENTS':JSON.stringify('1')},logLevel:'error'});
const BANK='11111111-1111-4111-8111-111111111111';
const row=(id,date,rm,text,who,direction='debit')=>({id,upload_id:'u',txn_date:date,description:text,amount:rm,direction,status:'unmatched',details:{bankId:BANK,seq:1,history:true,...(who?{who}:{})}});
let browser;
try{
 await server.listen();
 const base=server.resolvedUrls.local[0];
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const rows=[row('A','2026-07-14',6986.65,'DUITNOW TRSF DR 959960','THEN YIN LING'),row('B','2026-07-15',1000,'WINDSCREEN','KACA AUTO'),row('C','2026-07-16',9000,'BIG ONE','SOMEONE'),
   row('D','2026-08-02',500,'AUG PART','PART PAY'),row('E','2026-07-20',6986.65,'ALREADY DONE','X'),row('F','2026-07-21',300,'IN','Y','credit')];
  const answers=[{id:'00000000-0000-4000-8000-000000000001',lineId:'E',kind:'general',bills:[],adds:[],overCents:0,group:'Rent',note:null,why:null,by:'d',at:'x'}];
  const sent=[];
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/api/**',route=>{
   const b=route.request().postDataJSON()??{};
   if(b.scope==='private_finance'&&b.table==='bank_transactions'&&b.operation==='select')return route.fulfill({json:{data:rows}});
   if(b.scope==='company_bank_payments')return route.fulfill({json:{banks:[]}});
   if(b.scope==='payment_claims'){
    sent.push(b);
    if(b.action==='out_list')return route.fulfill({json:{answers}});
    if(b.action==='out_mark'){const a={id:'00000000-0000-4000-8000-000000000002',lineId:b.lineId,kind:b.kind,bills:b.bills,adds:[],overCents:0,group:null,note:null,why:null,by:'d',at:'x'};answers.push(a);
     return route.fulfill({json:{answer:a,payments:[{id:'set1',car_id:'c1',type:'purchase_settlement',status:'transferred',amount:6986.65,recipient_name:'Ambank',description:'x',created_at:'2026-08-15T02:00:00Z'}],journals:[]}});}
   }
   return route.fulfill({status:404,json:{error:{code:'SETUP',message:'not in test'}}});
  });
  await page.goto(base+'tests/pay-from-bank-ui/index.html');

  const tabs=page.getByRole('tab');
  await tabs.first().waitFor();
  assert.deepEqual(await tabs.allTextContents(),['From bank statement','Bank slip']);
  // Opens on July (same amount), same amount first; money in and tallied lines are not shown.
  await page.getByText('Jul 2026').waitFor();
  const radios=page.getByRole('radio');
  await radios.first().waitFor();
  const texts=await radios.allTextContents();
  assert.equal(texts.length,3,'3 free money-out lines in July: '+texts.join(' | '));
  assert.match(texts[0],/THEN YIN LING.*Same amount/s);
  assert.ok(!texts.some(t=>/ALREADY DONE/.test(t)),'no tallied lines');
  assert.equal(await page.getByRole('radio',{name:/SOMEONE/}).isDisabled(),true,'bigger than the bill');
  assert.equal(await page.getByRole('button',{name:'Pick the bank line'}).isDisabled(),true);
  // Part pay from a smaller line, in August.
  await page.getByRole('button',{name:'Next month'}).click();
  await page.getByText('Aug 2026').waitFor();
  await page.getByRole('radio',{name:/PART PAY/}).click();
  await page.getByText(/6,486.65 stays to pay/).waitFor();
  await page.getByRole('button',{name:'Previous month'}).click();
  await page.getByRole('radio',{name:/THEN YIN LING/}).click();
  await page.getByText('line done').waitFor();
  if(process.env.PAY_SHOTS)await page.screenshot({path:process.env.PAY_SHOTS+'/pay-'+tag+'.png',fullPage:true});
  assert.equal(sent.filter(s=>s.action==='out_mark').length,0,'picking saves nothing');
  await page.getByRole('button',{name:/^Pay ·/}).click();
  await page.waitForFunction(()=>window.shut===1);
  assert.deepEqual(sent.filter(s=>s.action==='out_mark'),[{scope:'payment_claims',action:'out_mark',lineId:'A',kind:'car',bills:[{id:'set1',cents:698665}]}]);
  assert.equal(await page.evaluate(()=>window.store.getState().payments.find(p=>p.id==='set1').status),'transferred','bill paid in the app');
  // The old way is still there.
  await page.getByRole('tab',{name:'Bank slip'}).click();
  await page.getByText('Bank receipt (required)').waitFor();
  assert.deepEqual(errors,[]);
  console.log(tag,'ok');
  await page.close();
 }
 console.log('pay from bank statement browser test: pass');
}finally{await browser?.close();await server.close();}
