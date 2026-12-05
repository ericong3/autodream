// Real React customer page (salesman), with a sample customer and car only.
// "+ Add Booking Fee": amount, photo, date paid and how paid; "Send to director"
// sends the booking fee as a payment proof (piece deposit) and marks the customer
// so the photo alone no longer counts as money in. Every outside call is answered
// here or blocked; nothing leaves this computer.
// BOOKING_SHOTS=<folder> also saves PC and phone screenshots there.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.BOOKING_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error'});
// A real 1x1 PNG, so the page can shrink and preview it.
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 for(const [w,h,tag] of [[1440,1000,'pc'],[390,844,'phone']]){
  const page=await browser.newPage({viewport:{width:w,height:h}});
  await page.clock.install({time:new Date('2026-12-04T10:00:00+08:00')});
  const claims=[],saves=[];
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  // Stand-ins for photo storage and the customer save (never the real service).
  await page.route(u=>u.pathname.includes('/storage/v1/object/'),route=>route.request().method()==='GET'
   ?route.fulfill({contentType:'image/png',body:PNG}):route.fulfill({json:{Key:'car-photos/sample',Id:'sample'}}));
  await page.route(u=>u.pathname.includes('/rest/v1/customers'),route=>{
   if(route.request().method()==='PATCH'){saves.push(route.request().postDataJSON());return route.fulfill({json:[{id:'b1'}]});}
   return route.fulfill({json:[]});
  });
  await page.route('**/api/**',route=>{
   const body=route.request().postDataJSON()??{};
   if(body.scope==='payment_claims'&&body.action==='submit'){claims.push(body);return route.fulfill({json:{claim:{id:'00000000-0000-4000-8000-000000000001',state:'waiting'}}});}
   return route.fulfill({json:{data:[]}});
  });
  await page.goto(server.resolvedUrls.local[0]+'tests/booking-fee-claim-ui/index.html');
  await page.getByRole('button',{name:/Add Booking Fee/}).click();
  const send=page.getByRole('button',{name:'Send to director'});
  await send.waitFor();
  await page.getByPlaceholder('0').first().fill('1000');
  await page.locator('input[type=file][accept="image/png,image/jpeg"]').setInputFiles({name:'booking.png',mimeType:'image/png',buffer:PNG});
  await page.getByAltText('Receipt').waitFor();
  assert.equal(await page.getByLabel('Date paid').inputValue(),'2026-12-04');
  await page.getByLabel('Date paid').fill('2026-12-03');
  await page.getByRole('radio',{name:'Cash'}).click();
  assert.ok(await send.isEnabled());
  // The booking fee form fits the phone (the page's own tab bar is checked elsewhere).
  if(tag==='phone')for(const el of [page.getByLabel('Date paid'),page.getByRole('radio',{name:'Cash'}),send]){const box=await el.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=w+1,'form fits the phone');}
  if(shots)await page.screenshot({path:join(shots,`${tag==='pc'?1:2}-${tag}-booking-fee.png`)});
  await send.click();
  await page.getByLabel('Date paid').waitFor({state:'detached'}); // the form closes once the customer is saved
  assert.equal(claims.length,1);
  const {requestId,base64,fileName,mimeType,...rest}=claims[0];
  assert.match(requestId,/^booking_[0-9a-f]{32}$/);assert.ok(base64.length>0);assert.match(mimeType,/^image\/(png|jpeg)$/);
  assert.deepEqual(rest,{scope:'payment_claims',action:'submit',carId:'c1',piece:'deposit',amountCents:100000,paidOn:'2026-12-03',method:'cash',note:'Booking fee'});
  const saved=saves.find(s=>'booking_fee' in s);
  assert.ok(saved,'customer saved');assert.equal(saved.booking_fee,1000);assert.equal(saved.booking_fee_claimed,true);assert.equal(saved.booking_fee_locked,true);
  await page.close();
 }
 console.log('PASS isolated real-browser booking fee: salesman keys amount, photo, date paid and how paid; it goes to the Director as a deposit proof and the customer is marked; PC and phone. All outside calls answered here or blocked.');
}finally{await browser?.close();await server.close();}
