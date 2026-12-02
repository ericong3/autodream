// Real React Team page + browser clicks, with sample staff only.
// Every save and login call is intercepted; nothing leaves this computer.
// TEAM_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.TEAM_SHOTS;
const shot=(page,name)=>shots?page.screenshot({path:join(shots,name),fullPage:true}):null;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},define:{'import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE':JSON.stringify('1')},logLevel:'error'});
const account=(id,name,role,extra={})=>({id,name,username:id,email:null,verified:true,role,businessAccess:'used_car',enabled:true,status:'active',...extra});
const accounts=[
 account('dir','Director Sample','director',{businessAccess:'both'}),account('aiman','Aiman Hakim','salesperson'),account('jason','Jason Lim','salesperson',{email:'jason@example.com'}),
 account('daniel','Daniel Wong','salesperson',{verified:false,status:'pending'}),account('mei','Mei Ling Tan','admin'),
 account('farid','Farid Ismail','',{verified:false,existingOnly:true,businessAccess:''}),account('share','Shareholder Sample','shareholder',{businessAccess:'both'}),
];
let browser;
async function open(width,height,hash=''){
 const page=await browser.newPage({viewport:{width,height}});
 await page.clock.install({time:new Date('2026-12-02T10:00:00+08:00')});
 const calls=[];
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 await page.route('**/api/auth/session',route=>route.fulfill({json:{user:{id:'dir',name:'Director Sample',username:'dir',role:'director',businessAccess:'both'}}}));
 await page.route('**/api/auth/accounts',route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{accounts,invitations:[]}});
  const b=route.request().postDataJSON();calls.push({accounts:b});
  return route.fulfill({json:b.action==='invite'?{link:'https://example.test/setup/sample-link'}:{ok:true}});
 });
 await page.route('**/api/garage/sales',route=>{
  const b=route.request().postDataJSON();calls.push(b);
  const rows=Array.isArray(b.data)?b.data:b.data?[b.data]:[];
  return route.fulfill({json:{data:rows}});
 });
 await page.goto(server.resolvedUrls.local[0]+'tests/team-ui/index.html'+hash);
 await page.getByRole('heading',{name:'Team',exact:true}).waitFor();
 return {page,calls};
}
const userSave=(calls)=>calls.filter(c=>c.table==='users'&&c.operation==='update').map(c=>c.data);
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});

 // PC: list, Profile, Pay, Login.
 const {page,calls}=await open(1440,1000);
 for(const g of ['Directors','Shareholders','Sales','Office and workshop'])await page.getByRole('group',{name:g}).waitFor();
 assert.equal(await page.getByText('Investor',{exact:true}).count(),0);
 await page.getByRole('button',{name:/Jason Lim/}).click();
 const person=page.getByRole('region',{name:'Jason Lim'});
 await person.getByRole('heading',{name:'Jason Lim'}).waitFor();
 await person.getByText('5123 •••• 8890',{exact:true}).waitFor();
 assert.equal(await person.getByText('512300008890').count(),0,'bank number is partly hidden');
 assert.equal(await page.getByText(/IC no/).count(),0,'no IC field');
 await person.getByText('2 cars',{exact:true}).waitFor(); // this year
 await person.getByText('1 car',{exact:true}).waitFor(); // November
 await shot(page,'1-pc-profile.png');

 await person.getByRole('tab',{name:'Pay'}).click();
 await person.getByText('November 2026 pay',{exact:true}).waitFor();
 await person.getByText('Draft',{exact:true}).waitFor();
 await person.getByText('Oct 2026',{exact:true}).waitFor();
 await person.getByText('RM 1,500.00',{exact:true}).last().waitFor(); // paid this year
 await shot(page,'2-pc-pay.png');
 await person.getByRole('button',{name:'Edit'}).click();
 await page.getByRole('heading',{name:'Jason Lim · Pay settings'}).waitFor();
 await page.getByLabel('Allowance (RM/mo)').fill('250');
 const ded=page.getByRole('group',{name:'EPF · SOCSO · EIS · PCB'});
 assert.equal(await ded.getByRole('button',{name:'Off'}).getAttribute('aria-pressed'),'true','salesman default is off');
 await shot(page,'6-pc-pay-settings.png');
 await ded.getByRole('button',{name:'On'}).click();
 await page.getByRole('button',{name:'Save'}).click();
 await page.getByRole('heading',{name:'Jason Lim · Pay settings'}).waitFor({state:'detached'});
 assert.equal(userSave(calls).at(-1).allowance,250);
 assert.equal(userSave(calls).at(-1).statutory_deductions,true);

 await person.getByRole('tab',{name:'Login'}).click();
 await person.getByText('@jason',{exact:true}).waitFor();
 assert.ok(await person.getByRole('button',{name:'Save'}).isDisabled(),'nothing changed yet');
 await shot(page,'3-pc-login.png');

 // Missing staff ID: the chip, and Add staff ID saves it.
 await page.getByRole('button',{name:/Mei Ling Tan/}).click();
 const mei=page.getByRole('region',{name:'Mei Ling Tan'});
 await mei.getByText('No staff ID',{exact:true}).waitFor();
 await mei.getByRole('tab',{name:'Profile'}).click();
 await mei.getByRole('button',{name:'Add staff ID'}).click();
 await page.getByLabel('Staff ID').fill('ADU-0020');
 await page.getByRole('button',{name:'Save'}).click();
 await page.getByRole('heading',{name:'Mei Ling Tan · Work'}).waitFor({state:'detached'});
 assert.equal(userSave(calls).at(-1).employee_id,'ADU-0020');

 // Shareholder: no salary.
 await page.getByRole('button',{name:/Shareholder Sample/}).click();
 const sh=page.getByRole('region',{name:'Shareholder Sample'});
 await sh.getByRole('tab',{name:'Pay'}).click();
 await sh.getByText('Not in Payroll.',{exact:true}).waitFor();

 // Login not set up: a new setup link.
 await page.getByRole('button',{name:/Daniel Wong/}).click();
 const dan=page.getByRole('region',{name:'Daniel Wong'});
 await dan.getByRole('tab',{name:'Login'}).click();
 await dan.getByRole('button',{name:'New setup link'}).click();
 await dan.getByLabel('Setup link').waitFor();
 assert.deepEqual(calls.at(-1).accounts,{action:'invite',targetId:'daniel'});

 // Add person.
 await page.getByRole('button',{name:'Add person'}).click();
 await page.getByRole('button',{name:'Create setup link'}).click();
 await page.getByLabel('Setup link').last().waitFor();
 assert.deepEqual(calls.at(-1).accounts,{action:'invite',role:'salesperson',businessAccess:'used_car'});
 await page.close();

 // Payroll's "Add ID" lands here with the Work form open.
 const fromPayroll=await open(1440,1000,'#/team?person=mei&tab=profile&edit=work');
 await fromPayroll.page.getByRole('heading',{name:'Mei Ling Tan · Work'}).waitFor();
 await fromPayroll.page.close();

 // Phone: list first, then the person.
 const phone=await open(390,844);
 await phone.page.getByRole('group',{name:'Sales'}).waitFor();
 assert.equal(await phone.page.getByRole('tab',{name:'Pay'}).isVisible(),false,'no person until one is picked');
 await shot(phone.page,'4-phone-list.png');
 await phone.page.getByRole('button',{name:/Jason Lim/}).click();
 await phone.page.getByRole('tab',{name:'Pay'}).click();
 await phone.page.getByText('November 2026 pay',{exact:true}).waitFor();
 assert.equal(await phone.page.getByRole('group',{name:'Sales'}).isVisible(),false,'list hides behind the person');
 assert.ok(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no sideways scroll');
 await shot(phone.page,'5-phone-pay.png');
 await phone.page.getByRole('button',{name:'Edit'}).click();
 await phone.page.getByRole('group',{name:'EPF · SOCSO · EIS · PCB'}).waitFor();
 await phone.page.waitForTimeout(300);
 await phone.page.screenshot(shots?{path:join(shots,'7-phone-pay-settings.png')}:{});
 await phone.page.getByRole('button',{name:'Cancel'}).click();
 await phone.page.getByRole('button',{name:'Team',exact:true}).click();
 await phone.page.getByRole('group',{name:'Sales'}).waitFor();
 await phone.page.close();
 console.log('PASS isolated real-browser Team page: groups, profile, pay settings save, staff ID save, shareholder no salary, setup links, Payroll link-in, phone list and person. All calls intercepted.');
}finally{await browser?.close();await server.close();}
