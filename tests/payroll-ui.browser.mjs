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
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},define:{'import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE':JSON.stringify('1')},logLevel:'error'});
let browser;
async function open(width,height,role='director'){
 const page=await browser.newPage({viewport:{width,height}});
 await page.clock.install({time:new Date('2026-12-02T10:00:00+08:00')});
 const calls=[];
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 await page.route('**/rest/v1/cars**',route=>{calls.push({table:'cars',method:route.request().method(),data:route.request().postDataJSON()});return route.fulfill({status:204,body:''});});
 await page.route('**/api/garage/sales',route=>{
  const b=route.request().postDataJSON();calls.push(b);
  const rows=b.operation==='delete'?[{id:b.filters[0].value}]:Array.isArray(b.data)?b.data:b.data?[b.data]:[];
  return route.fulfill({json:{data:rows}});
 });
 await page.goto(server.resolvedUrls.local[0]+'tests/payroll-ui/index.html?role='+role);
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
 assert.ok(saves.find(c=>c.table==='journal_entries'&&c.operation==='insert').data.every(j=>['salary','allowance','salesman_commission'].includes(j.source_type)),'pay entries only');
 assert.equal(saves.filter(c=>c.table==='payslips').length,3,'Mei has no staff ID yet');
 const month=saves.find(c=>c.table==='payroll_months').data;
 assert.equal(month.id,'2026-11');assert.equal(month.mode,'confirmed');
 assert.ok(month.people.find(p=>p.userId==='jason').lines.some(l=>l.carId==='c7'));
 assert.ok(saves.findIndex(c=>c.table==='payroll_months')>saves.findIndex(c=>c.table==='payslips'),'the month locks last');
 await page.getByRole('button',{name:/^Pay 5 people · RM/}).waitFor();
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

 // Shareholders can look but not confirm.
 const share=await open(1440,1000,'shareholder');
 await share.page.getByText('November 2026',{exact:true}).waitFor();
 assert.equal(await share.page.getByRole('button',{name:'Confirm payroll',exact:true}).count(),0);
 await share.page.close();
 console.log('PASS isolated real-browser payroll: check, count in month, confirm and lock (bills, pay entries, payslips, then lock), unlock, phone sheet, shareholder view. All saves intercepted.');
}finally{await browser?.close();await server.close();}
