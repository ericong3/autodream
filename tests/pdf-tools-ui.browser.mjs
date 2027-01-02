// Real PDF tools page with sample files only. Every outside call is answered here or blocked.
// PDF_SHOTS=<folder> saves screenshots. PDF_TIMING=1 also times a normal and a big set.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const shots=process.env.PDF_SHOTS;
const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'error',optimizeDeps:{include:['pdf-lib','pdfjs-dist','@dnd-kit/core','@dnd-kit/sortable','@dnd-kit/utilities']}});
const statement=async(n,w=595)=>{const d=await PDFDocument.create(),f=await d.embedFont(StandardFonts.Helvetica);for(let i=1;i<=n;i++){const p=d.addPage([w+i,842]);p.drawText('Sample statement '+i,{x:50,y:780,size:24,font:f});for(let y=100;y<740;y+=16)p.drawText('01 Jan  Sample line  '+(y*i)+'.00',{x:50,y,size:10,font:f});}return Buffer.from(await d.save());};
// A small PDF locked with a password (40-bit), like the ones banks send.
function lockedPdf(password){
 const PAD=Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A','hex'),md5=b=>createHash('md5').update(b).digest(),pad=s=>Buffer.concat([Buffer.from(s),PAD]).subarray(0,32);
 const rc4=(k,d)=>{const s=[...Array(256).keys()];let j=0;for(let i=0;i<256;i++){j=(j+s[i]+k[i%k.length])&255;[s[i],s[j]]=[s[j],s[i]];}let a=0;j=0;return Buffer.from(d.map(x=>{a=(a+1)&255;j=(j+s[a])&255;[s[a],s[j]]=[s[j],s[a]];return x^s[(s[a]+s[j])&255];}));};
 const id=Buffer.alloc(16,7),P=Buffer.alloc(4);P.writeInt32LE(-4);
 const O=rc4(md5(pad('owner')).subarray(0,5),pad(password)),key=md5(Buffer.concat([pad(password),O,P,id])).subarray(0,5),U=rc4(key,PAD);
 const body=rc4(md5(Buffer.concat([key,Buffer.from([4,0,0,0,0])])).subarray(0,10),Buffer.from('0 0 0 rg 50 50 400 500 re f'));
 const obj=['<</Type/Catalog/Pages 2 0 R>>','<</Type/Pages/Kids[3 0 R]/Count 1>>','<</Type/Page/Parent 2 0 R/MediaBox[0 0 500 600]/Contents 4 0 R>>',null,`<</Filter/Standard/V 1/R 2/O<${O.toString('hex')}>/U<${U.toString('hex')}>/P -4>>`];
 let out=Buffer.from('%PDF-1.4\n');const at=[];
 obj.forEach((o,i)=>{at.push(out.length);out=Buffer.concat([out,Buffer.from(`${i+1} 0 obj\n`),o?Buffer.from(o):Buffer.concat([Buffer.from(`<</Length ${body.length}>>stream\n`),body,Buffer.from('\nendstream')]),Buffer.from('\nendobj\n')]);});
 const x=out.length;return Buffer.concat([out,Buffer.from(`xref\n0 6\n0000000000 65535 f \n${at.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<</Size 6/Root 1 0 R/Encrypt 5 0 R/ID[<${id.toString('hex')}><${id.toString('hex')}>]>>\nstartxref\n${x}\n%%EOF`)]);
}
const pdf=(name,buffer)=>({name,mimeType:'application/pdf',buffer});
let browser;
try{
 await server.listen();const root=server.resolvedUrls.local[0]+'tests/pdf-tools-ui/index.html';
 browser=await chromium.launch({headless:true,...(process.env.CONSIGNMENT_BROWSER_PATH?{executablePath:process.env.CONSIGNMENT_BROWSER_PATH}:{})});
 const open=async(w,h,query='')=>{
  const page=await browser.newPage({viewport:{width:w,height:h}}),log=[],errors=[],papers=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.route(u=>u.pathname.includes('/rest/v1/'),r=>{if(r.request().method()==='POST')log.push({table:new URL(r.request().url()).pathname.split('/').pop(),row:r.request().postDataJSON()});return r.fulfill({json:[]});});
  await page.route(u=>u.pathname.includes('/storage/v1/object/upload/sign/customer-papers/'),r=>{log.push({upload:new URL(r.request().url()).pathname});return r.fulfill({json:{Key:'x'}});});
  await page.route('**/api/**',r=>{const b=r.request().postDataJSON()??{};if(b.scope!=='customer_papers')return r.fulfill({json:{data:[]}});log.push(b);
   const id='77777777-7777-4777-8777-77777777777'+papers.length;
   if(b.action==='list')return r.fulfill({json:{papers}});
   if(b.action==='start'){papers.push({id,fileName:b.fileName,pages:b.pages??null,sizeBytes:b.sizeBytes,savedAt:'2027-01-02T02:00:00Z',by:'s1'});return r.fulfill({json:{id,path:`papers/${id}.pdf`,token:'t'}});}
   if(b.action==='remove'){papers.splice(papers.findIndex(p=>p.id===b.id),1);return r.fulfill({json:{removed:true}});}
   if(b.action==='copy')return r.fulfill({json:{files:b.papers.map(p=>({type:p.type,fileName:'IC.pdf',filePath:`${b.caseId}/${p.type}/${p.id}.pdf`}))}});
   return r.fulfill({json:{id:b.id,saved:true}});});
  await page.goto(root+query);return {page,log,errors,papers};
 };
 const photo=(page,w,h)=>page.evaluate(async([w,h])=>{const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.fillStyle='#dde';x.fillRect(0,0,w,h);for(let i=0;i<4000;i++){x.fillStyle=`hsl(${i*37%360} 50% 60%)`;x.fillRect(i*97%w,i*61%h,w/60,h/60);}const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.92));return btoa([...new Uint8Array(await b.arrayBuffer())].map(v=>String.fromCharCode(v)).join(''));},[w,h]).then(s=>({name:'IC front.jpg',mimeType:'image/jpeg',buffer:Buffer.from(s,'base64')}));
 const save=async page=>{const [d]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download'}).click()]);return {name:d.suggestedFilename(),pdf:await PDFDocument.load(readFileSync(await d.path()))};};
 for(const [w,h,tag] of [[1440,900,'pc'],[390,844,'phone']]){
  const {page,log,errors,papers}=await open(w,h);const shot=n=>shots&&page.screenshot({path:join(shots,`${tag}-${n}.png`)});
  await page.getByText('Nothing is saved').waitFor();await shot('1-add');
  await page.getByLabel('Files').setInputFiles([await photo(page,1600,1000),pdf('Statement.pdf',await statement(3)),pdf('Locked.pdf',lockedPdf('1234')),{name:'note.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not a photo')}]);
  // Locked PDF: asks, refuses a wrong password, opens with the right one.
  const pass=page.getByLabel('Locked.pdf');await pass.fill('9');await page.getByRole('button',{name:'Open',exact:true}).click();await page.getByText('Wrong password').waitFor();await shot('2-password');
  await pass.fill('1234');await page.getByRole('button',{name:'Open',exact:true}).click();
  await page.getByRole('heading',{name:'5 pages'}).waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('.pt-sheet img').length===5&&[...document.querySelectorAll('.pt-sheet img')].every(i=>i.complete&&i.naturalWidth));
  // Drag page 1 after page 3, turn page 1, remove page 2.
  if(tag==='pc'){const a=await page.getByLabel('Page 1',{exact:true}).boundingBox(),b=await page.getByLabel('Page 3',{exact:true}).boundingBox();await page.mouse.move(a.x+60,a.y+60);await page.mouse.down();await page.mouse.move(a.x+90,a.y+60,{steps:4});await page.mouse.move(b.x+70,b.y+60,{steps:10});await page.mouse.up();await page.waitForTimeout(350);}
  await page.getByLabel('Page 1',{exact:true}).click();await page.getByRole('button',{name:'Turn'}).click();await shot('3-pages');
  await page.getByLabel('Page 1',{exact:true}).click();await page.getByLabel('Page 2',{exact:true}).click();await page.getByRole('button',{name:'Remove'}).click();
  const make=page.getByRole('button',{name:'Make PDF'}),box=await make.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=w&&box.y+box.height<=h-(tag==='phone'?60:0),'main button is on the screen, above the phone menu');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no sideways scroll');
  await make.click();await page.getByRole('heading',{name:'Ready'}).waitFor();await shot('4-ready');
  await page.getByLabel('File name').fill('Ali: IC/payslip');
  const out=await save(page);assert.equal(out.name,'Ali IC payslip.pdf');
  const sizes=out.pdf.getPages().map(p=>[Math.round(p.getWidth()),p.getRotation().angle]);
  assert.deepEqual(sizes,tag==='pc'?[[596,90],[842,0],[598,0],[500,0]]:[[842,90],[597,0],[598,0],[500,0]],'order, turn and remove are in the file');
  assert.equal(log.length,0,'nothing left this page before Add to customer');
  // Add to customer: only own, active customers.
  await page.getByRole('button',{name:'Add to customer'}).click();
  assert.equal(await page.locator('.pt-row').count(),1);assert.ok(await page.getByRole('button',{name:'Add',exact:true}).isDisabled());
  await page.getByRole('button',{name:/Ali Sample/}).click();await shot('5-customer');await page.getByRole('button',{name:'Add',exact:true}).click();
  await page.getByRole('heading',{name:'Added'}).waitFor();await page.getByText('Ali IC payslip.pdf').waitFor();await shot('6-added');
  assert.deepEqual(log.map(l=>l.action??'upload'),['start','upload','finish','list']);assert.equal(log[0].customerId,'b1');assert.equal(log[0].pages,4);
  // Delete asks first.
  await page.getByRole('button',{name:'Delete Ali IC payslip.pdf'}).click();assert.equal(papers.length,1);await page.getByRole('button',{name:'Delete',exact:true}).click();await page.getByText('None yet').waitFor();
  assert.deepEqual(errors,[]);await page.close();
  // Customer page: Papers box without a loan case; a photo is added as a PDF.
  const c=await open(w,h,'?at='+encodeURIComponent('/customers?id=b1'));await c.page.getByText('None yet').first().waitFor();
  await c.page.getByLabel('Add papers').first().setInputFiles([await photo(c.page,800,500)]);await c.page.getByText('IC front.pdf').first().waitFor();
  if(shots)await c.page.screenshot({path:join(shots,`${tag}-7-customer-page.png`)});
  // Loan form: a ticked paper is copied for the bank and counts as the applicant document.
  const f=await open(w,h,'?at=/loan');f.papers.push({id:'77777777-7777-4777-8777-777777777779',fileName:'IC.pdf',pages:1,sizeBytes:9,savedAt:'2027-01-02T02:00:00Z',by:'s1'});await f.page.reload();
  await f.page.getByLabel('IC.pdf',{exact:true}).check();if(shots)await f.page.screenshot({path:join(shots,`${tag}-8-loan.png`)});
  await f.page.getByRole('button',{name:/^Submit|Submit to|Save/}).last().click();await f.page.waitForFunction(()=>document.title==='closed');
  const copy=f.log.find(l=>l.action==='copy'),kase=f.log.find(l=>l.table==='loan_cases'),doc=f.log.find(l=>l.table==='loan_case_documents');
  assert.ok(f.log.indexOf(copy)<f.log.indexOf(kase),'copied before the case is saved');assert.equal(copy.caseId,kase.row.id);assert.equal(doc.row.case_id,kase.row.id);assert.equal(doc.row.type,'applicant');
  await c.page.close();await f.page.close();
 }
 const m=await open(390,844,'?role=mechanic');await m.page.getByLabel('Files').setInputFiles([pdf('a.pdf',await statement(1))]);await m.page.getByRole('button',{name:'Make PDF'}).click();await m.page.getByRole('heading',{name:'Ready'}).waitFor();
 assert.equal(await m.page.getByRole('button',{name:'Add to customer'}).count(),0,'mechanic: no customers');await m.page.close();
 if(process.env.PDF_TIMING){
  const t0=await open(390,844),pic=await photo(t0.page,4000,3000);await t0.page.close();
  const big=await PDFDocument.create();for(let i=0;i<120;i++){const im=await big.embedJpg((i%2?pic:pic).buffer),p=big.addPage([595,842]);p.drawImage(im,{x:0,y:0,width:595,height:446});if(big.getPageCount()*pic.buffer.length>36e6)break;}
  const scans=Buffer.from(await big.save());
  for(const [label,slow,set] of [['normal, computer',1,'n'],['normal, slow phone (4x slower)',4,'n'],['big, computer',1,'b'],['big, slow phone (4x slower)',4,'b']]){
   const {page}=await open(390,844);await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate',{rate:slow});
   const files=set==='n'?[pic,{...pic,name:'IC back.jpg'},pdf('Payslip.pdf',await statement(1)),pdf('Statement.pdf',await statement(10))]:[pdf('Scans.pdf',scans),pdf('Long.pdf',await statement(100))];
   let t=Date.now();await page.getByLabel('Files').setInputFiles(files);await page.getByRole('heading',{name:set==='n'?'13 pages':/\d{3} pages/}).waitFor();const opened=Date.now()-t;
   t=Date.now();await page.getByRole('button',{name:'Make PDF'}).click();await page.getByRole('heading',{name:'Ready'}).waitFor({timeout:60000});
   console.log(`${label}: ${(files.reduce((n,f)=>n+f.buffer.length,0)/1048576).toFixed(1)} MB in, open ${(opened/1000).toFixed(1)}s, make ${((Date.now()-t)/1000).toFixed(1)}s, ${await page.locator('.pt-card .pt-sub').innerText()}`);await page.close();
  }
 }
 console.log('PASS PDF tools: merge, photo, locked PDF, move, turn, remove, download, add to own active customer, papers box, loan form copy');
}finally{await browser?.close();await server.close();}
