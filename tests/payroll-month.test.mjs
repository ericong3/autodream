import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as consignmentRules from '../shared/consignmentRules.mjs';
import bcrypt from 'bcryptjs';
import {handlePrivateFinance} from '../server/usedCar/privateFinance.mjs';
import {privateFinanceQuery} from '../server/usedCar/privateFinanceRepo.mjs';
import {handleAppSession,COOKIE_NAME} from '../server/garageBuilding/core.mjs';

const cache=new Map();
function load(path){
 const url=new URL(path,import.meta.url);if(cache.has(url.href))return cache.get(url.href);
 const module={exports:{}};cache.set(url.href,module.exports);
 const code=ts.transpileModule(readFileSync(url,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,require:n=>n.endsWith('consignmentRules.mjs')?consignmentRules:load(new URL(n+'.ts',url).href),Date,Math,crypto:{randomUUID:()=>String(Math.random())}});
 return module.exports;
}
const P=load('../src/utils/payrollMonth.ts');
// Arrays made inside the loaded module come from another realm.
const plain=v=>JSON.parse(JSON.stringify(v));

// Sample people and cars only.
const users=[
 {id:'sp1',name:'Aiman',role:'salesperson',employmentType:'full_time',basicSalary:1500,allowance:200,employeeId:'ADU-0011'},
 {id:'sp2',name:'Daniel',role:'salesperson',employmentType:'commission_only'},
 {id:'adm',name:'Mei',role:'admin',employmentType:'full_time',basicSalary:2800,allowance:200},
 {id:'sh',name:'Share',role:'shareholder'},
];
const car=(id,o={})=>({id,year:2022,make:'Toyota',model:'Vios',carPlate:'S '+id,status:'delivered',sellingPrice:70000,dateAdded:'2026-01-01',assignedSalesperson:'sp1',...o});
const buyer=(carId,deliveredAt,o={})=>({id:'c-'+carId,interestedCarId:carId,cashWorkOrder:{sellingPrice:70000},delivered:true,deliveredAt,...o});
const draft=(o)=>P.draftPayroll({users,payments:[],payslips:[],locked:[],customers:[],cars:[],...o});
const lockOf=(month,people)=>({id:month,month,mode:'confirmed',total:0,people,paymentIds:[],lockedBy:'d',lockedAt:''});

test('a draft month adds salary, allowance and each delivered car',()=>{
 const d=draft({month:'2026-11',cars:[car('a'),car('b',{assignedSalesperson:'sp2'})],customers:[buyer('a','2026-11-04T02:00:00Z'),buyer('b','2026-11-20T02:00:00Z')]});
 const aiman=d.people.find(p=>p.userId==='sp1');
 assert.equal(aiman.basic,1500);assert.equal(aiman.allowance,200);assert.equal(aiman.commission,1500);assert.equal(aiman.total,3200);
 assert.equal(d.people.find(p=>p.userId==='sp2').commission,1500);
 assert.equal(d.people.some(p=>p.userId==='sh'),false,'shareholders are not in payroll');
 assert.equal(d.total,3200+1500+3000);
});

test('an unpaid bill shows the keyed-in amount; a paid bill keeps its own',()=>{
 const bill={id:'bill-a',type:'salesman_commission',carId:'a',recipientId:'sp1',amount:1000,status:'pending'};
 const d=draft({month:'2026-11',cars:[car('a',{salesCommission:1500})],customers:[buyer('a','2026-11-04T02:00:00Z')],payments:[bill]});
 const line=d.people.find(p=>p.userId==='sp1').lines[0];
 assert.equal(line.amount,1500);assert.equal(line.billId,'bill-a');assert.equal(line.paid,false);
 const paid=draft({month:'2026-11',cars:[car('a',{salesCommission:1500})],customers:[buyer('a','2026-11-04T02:00:00Z')],payments:[{...bill,status:'transferred'}]});
 const pl=paid.people.find(p=>p.userId==='sp1').lines[0];
 assert.equal(pl.amount,1000);assert.equal(pl.paid,true);
});

test('a car found after its month is locked is paid late in the next open month, once',()=>{
 const cars=[car('late',{assignedSalesperson:''})];const customers=[buyer('late','2026-11-18T02:00:00Z')];
 // No salesperson at lock time: November flags it.
 assert.equal(draft({month:'2026-11',cars,customers}).noSalesperson.length,1);
 const nov=lockOf('2026-11',[]);
 const set=[car('late')];
 const dec=draft({month:'2026-12',cars:set,customers,locked:[nov]});
 const line=dec.people.find(p=>p.userId==='sp1').lines[0];
 assert.equal(line.key,'deal:late');assert.equal(line.late,true);assert.equal(line.month,'2026-11');
 // With December locked too, it moves on to January instead.
 assert.equal(draft({month:'2027-01',cars:set,customers,locked:[nov,lockOf('2026-12',[])]}).people.find(p=>p.userId==='sp1').lines.length,1);
 assert.equal(draft({month:'2027-01',cars:set,customers,locked:[nov]}).people.find(p=>p.userId==='sp1').lines.length,0,'January waits while December is open');
 // Once saved in December it never shows again.
 const decSaved=lockOf('2026-12',[{userId:'sp1',lines:[line]}]);
 assert.equal(draft({month:'2027-01',cars:set,customers,locked:[nov,decSaved]}).people.find(p=>p.userId==='sp1').lines.length,0);
});

test('a car saved in a locked month is never counted again',()=>{
 const saved=lockOf('2026-11',[{userId:'sp1',lines:[{key:'deal:a',kind:'deal',carId:'a',userId:'sp1',month:'2026-11',amount:1500,label:'x'}]}]);
 const d=draft({month:'2026-12',cars:[car('a',{commissionCreditedEarly:true,commissionCreditedMonth:'2026-12'})],customers:[buyer('a','2026-11-04T02:00:00Z')],locked:[saved]});
 assert.equal(d.commission,0);
});

test('trade-in sourcing waits for the Director to pick its month, then locks with it',()=>{
 const trade=(id,o={})=>car(id,{status:'deal_pending',comingSoonType:'trade_in',tradeInSourceCarId:'x',sourceType:'internal',sourceSalesmanId:'sp2',sourceCommission:500,dateAdded:'2026-11-05',...o});
 const notIn=trade('t1');                                            // never had Car In
 const inDec=trade('t2',{status:'available',carInDate:'2026-12-02',dateAdded:'2026-11-27'});
 const inNov=trade('t3',{status:'available',carInDate:'2026-11-21'}); // already in November
 const later=trade('t4',{dateAdded:'2026-12-01'});                    // taken after November
 const cars=[notIn,inDec,inNov,later];
 const nov=draft({month:'2026-11',cars});
 assert.deepEqual(plain(nov.tradeIns.map(t=>[t.carId,t.currentMonth??null])),[['t1',null],['t2','2026-12']]);
 assert.equal(nov.people.find(p=>p.userId==='sp2').commission,500,'only the November Car In counts until a month is picked');
 assert.equal(draft({month:'2026-10',cars}).tradeIns.length,0,'not offered before it was taken');
 // Picking November counts both there; picking December keeps the Forte-like car in December.
 const picked=[{...notIn,sourceCreditedMonth:'2026-11'},{...inDec,sourceCreditedMonth:'2026-12'},inNov,later];
 const nov2=draft({month:'2026-11',cars:picked});
 assert.equal(nov2.tradeIns.length,0);
 const lines=nov2.people.find(p=>p.userId==='sp2').lines;
 assert.deepEqual(plain(lines.map(l=>[l.carId,l.kind,!!l.counted]).sort()),[['t1','sourcing',true],['t3','sourcing',false]]);
 const dec=draft({month:'2026-12',cars:picked}).people.find(p=>p.userId==='sp2').lines.filter(l=>l.kind==='sourcing');
 assert.deepEqual(plain(dec.map(l=>[l.carId,!!l.kept])),[['t2',true]]);
 // Once November is locked with it, the pick cannot change; a new pick cannot go into it.
 const saved=lockOf('2026-11',[{userId:'sp2',lines:plain(lines)}]);
 const lock=(before,after)=>P.payrollLockProblem({locked:[saved],carBefore:before,carAfter:after,customersBefore:[],customersAfter:[]});
 assert.equal(lock(picked[0],{...picked[0],sourceCreditedMonth:'2026-12'}),'November 2026 payroll is locked.');
 assert.equal(lock(picked[0],{...picked[0],sourceCreditedMonth:''}),'November 2026 payroll is locked.');
 assert.equal(lock(later,{...later,sourceCreditedMonth:'2026-11'}),'November 2026 payroll is locked.');
 assert.equal(lock(later,{...later,sourceCreditedMonth:'2026-12'}),null);
});

test('cars delivered in the first 7 days of next month are offered for this month',()=>{
 const cars=[car('d3'),car('d9'),car('counted',{commissionCreditedEarly:true,commissionCreditedMonth:'2026-12'})];
 const customers=[buyer('d3','2026-12-03T05:00:00Z'),buyer('d9','2026-12-09T05:00:00Z'),buyer('counted','2026-12-02T05:00:00Z')];
 assert.deepEqual(plain(draft({month:'2026-11',cars,customers}).early.map(l=>l.carId)),['d3']);
 // Counting it in November keeps the real delivery date and moves the pay.
 const moved=draft({month:'2026-11',cars:[car('d3',{commissionCreditedEarly:true,commissionCreditedMonth:'2026-11'})],customers:[customers[0]]});
 assert.equal(moved.people.find(p=>p.userId==='sp1').lines[0].counted,true);
 assert.equal(P.realDeliveryDate(car('d3'),customers),'2026-12-03T05:00:00Z');
 // "Keep in Dec" saves the choice: not offered again, and paid in December as normal.
 const kept=car('d3',{commissionCreditedEarly:false,commissionCreditedMonth:'2026-12'});
 assert.equal(draft({month:'2026-11',cars:[kept],customers:[customers[0]]}).early.length,0);
 const dec=draft({month:'2026-12',cars:[kept],customers:[customers[0]]}).people.find(p=>p.userId==='sp1').lines;
 assert.equal(dec.length,1);assert.equal(dec[0].counted,false);assert.equal(dec[0].kept,true);
});

test('the lock check blocks moves and pay changes, but allows price fixes and late deliveries',()=>{
 const customers=[buyer('a','2026-11-04T02:00:00Z')];
 const saved=lockOf('2026-11',[{userId:'sp1',lines:[{key:'deal:a',kind:'deal',carId:'a',userId:'sp1',month:'2026-11',amount:1500,label:'x'}]}]);
 const check=(before,after,cb=customers,ca=customers)=>P.payrollLockProblem({locked:[saved],carBefore:before,carAfter:after,customersBefore:cb,customersAfter:ca});
 const a=car('a');
 assert.equal(check(a,{...a,commissionCreditedEarly:true,commissionCreditedMonth:'2026-12'}),'November 2026 payroll is locked.');
 assert.equal(check(a,{...a,assignedSalesperson:'sp2'}),'November 2026 payroll is locked.');
 assert.equal(check(a,{...a,waiveCommission:true}),'November 2026 payroll is locked.');
 assert.equal(check(a,a,customers,[buyer('a','2026-12-02T02:00:00Z')]),'November 2026 payroll is locked.');
 assert.equal(check(a,{...a,sellingPrice:60000,priceFloor:65000}),null,'a price fix is allowed; saved pay stays');
 // Moving an unsaved car into the locked month is blocked.
 const b=car('b');const cb=[buyer('b','2026-12-02T02:00:00Z')];
 assert.equal(check(b,{...b,commissionCreditedEarly:true,commissionCreditedMonth:'2026-11'},cb,cb),'November 2026 payroll is locked.');
 // Counting a not-delivered car into the locked month is blocked.
 const u=car('u',{status:'deal_pending'});
 assert.equal(check(u,{...u,commissionCreditedEarly:true,commissionCreditedMonth:'2026-11'},[],[]),'November 2026 payroll is locked.');
 // A first delivery dated in the locked month, or a salesperson set late, is allowed: paid late.
 const n=car('n',{status:'deal_pending'});const cn=[buyer('n','2026-11-28T02:00:00Z')];
 assert.equal(check(n,{...n,status:'delivered'},cn,cn),null);
 const nobody=car('x',{assignedSalesperson:''});const cx=[buyer('x','2026-11-18T02:00:00Z')];
 assert.equal(check(nobody,{...nobody,assignedSalesperson:'sp1'},cx,cx),null);
 // Nothing locked: nothing checked.
 assert.equal(P.payrollLockProblem({locked:[],carBefore:a,carAfter:{...a,assignedSalesperson:'sp2'},customersBefore:customers,customersAfter:customers}),null);
});

test('Confirm makes the missing bills once, with the allowance prorated in the joining month',()=>{
 const joiner={...users[0],joiningDate:'2026-11-16'};
 const people=[joiner,users[1]];
 const cars=[car('a'),car('billed'),car('inv',{investorFunded:true}),car('out',{commissionSettledOutside:true})];
 const customers=cars.map(c=>buyer(c.id,'2026-11-10T02:00:00Z'));
 const existing=[{id:'old',type:'salesman_commission',carId:'billed',recipientId:'sp1',amount:1500,status:'pending'}];
 const d=P.draftPayroll({month:'2026-11',users:people,cars,customers,payments:existing,payslips:[],locked:[]});
 const bills=P.collectConfirmBills({month:'2026-11',draft:d,users:people,cars,customers,payments:existing});
 assert.deepEqual(plain(bills.map(b=>b.type+':'+(b.carId??'')).sort()),['allowance:','salary:','salesman_commission:a','salesman_commission:out'],'a car once marked paid outside is paid through the payslip too');
 const allowance=bills.find(b=>b.type==='allowance');assert.ok(allowance.amount>0&&allowance.amount<200,'prorated');
 const again=P.draftPayroll({month:'2026-11',users:people,cars,customers,payments:[...existing,...bills],payslips:[],locked:[]});
 assert.equal(P.collectConfirmBills({month:'2026-11',draft:again,users:people,cars,customers,payments:[...existing,...bills]}).length,0,'pressing again makes nothing new');
 assert.equal(again.people.find(p=>p.userId==='sp1').allowance,allowance.amount,'the draft shows the bill number');
});

test('Confirm posts books entries for pay bills only, dated in the pay month',()=>{
 const bills=[
  {id:'s1',type:'salary',recipientId:'sp1',recipientName:'Aiman',amount:1500,description:'Basic Salary — November 2026',status:'pending'},
  {id:'c1',type:'salesman_commission',carId:'a',recipientId:'sp1',recipientName:'Aiman',amount:1500,status:'pending'},
  {id:'uc_commission_x',type:'salesman_commission',carId:'inv',recipientId:'sp1',amount:500,status:'pending'},
  {id:'r1',type:'repair',carId:'a',amount:300,status:'pending'},
 ];
 const cars=[car('a'),car('inv',{investorFunded:true})];
 const out=P.collectPayrollJournal({month:'2026-11',bills,users,cars,journalEntries:[],createdBy:'d',today:'2026-12-02'});
 assert.deepEqual(plain(out.map(j=>j.sourceType+':'+j.sourceId)),['salary:s1','salesman_commission:a']);
 assert.ok(out.every(j=>j.date==='2026-11-30'));
 assert.ok(out.every(j=>j.lines.some(l=>l.accountId==='acct-ap'&&l.credit>0)));
 const again=P.collectPayrollJournal({month:'2026-11',bills,users,cars,journalEntries:out,createdBy:'d',today:'2026-12-02'});
 assert.equal(again.length,0);
 const voided=P.collectPayrollJournal({month:'2026-11',bills,users,cars,journalEntries:out.map(j=>({...j,voided:true})),createdBy:'d',today:'2026-12-02'});
 assert.equal(voided.length,2,'a voided entry does not count');
});

test('payslips are made for full-time staff with a staff ID, once',()=>{
 const d=draft({month:'2026-11'});
 const slips=P.collectConfirmPayslips({month:'2026-11',draft:d,users,payslips:[],createdBy:'d'});
 assert.deepEqual(plain(slips.map(s=>s.userId)),['sp1'],'Mei has no staff ID; Daniel is commission only');
 assert.equal(slips[0].payslipNo,'ADU-2026-11-0011');
 assert.equal(P.collectConfirmPayslips({month:'2026-11',draft:d,users,payslips:slips,createdBy:'d'}).length,0);
});

test('a saved month lists only people paid, and knows who is paid',()=>{
 const d=draft({month:'2026-11'});
 const snap=P.payrollSnapshot(d,'confirmed','d','2026-12-02T00:00:00Z');
 assert.deepEqual(plain(snap.people.map(p=>p.userId).sort()),['adm','sp1']);
 assert.equal(snap.total,3000+1700);
 const month={...snap,paymentIds:['s1','s2']};
 assert.equal(P.paidInMonth(month,[{id:'s1',status:'pending'},{id:'s2',status:'transferred'}]).length,1);
 assert.equal(P.shiftMonth('2026-12',1),'2027-01');assert.equal(P.shiftMonth('2027-01',-1),'2026-12');
});

// Server rules for saved months.
async function fixture(role){
 const user={id:'private-user',username:'staff',name:'Sample',password:bcrypt.hashSync('sample-password',4),role,business_access:'both',enabled:true,registration_status:'active'};
 const sessions=new Map(),calls=[];
 const repo={findUserByUsername:async()=>user,findUserById:async()=>user,createSession:async s=>sessions.set(s.tokenHash,s),findSession:async h=>sessions.get(h),touchSession:async()=>{},deleteSession:async h=>sessions.delete(h),deleteExpiredSessions:async()=>{},throttleHit:async()=>({allowed:true}),throttleClear:async()=>{},privateFinance:async input=>{calls.push(input);return {data:[{id:'2026-11'}]};}};
 const origin='https://app.example';
 const deps={env:{USED_CAR_PRIVATE_FINANCE_ONLINE:'1',GARAGE_BUILDING_ONLINE:'1',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'not-real-service-key-123456789',GARAGE_SESSION_SECRET:'not-real-session-secret-123456789012345',GARAGE_ALLOWED_ORIGINS:origin},bcrypt,repo:()=>repo};
 const req=(body,cookie)=>({method:'POST',headers:{origin,'x-garage-building':'1','content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify({scope:'private_finance',...body})});
 const loginRequest=req({});loginRequest.body=JSON.stringify({username:'staff',password:'sample-password'});const login=await handleAppSession(loginRequest,deps);
 const cookie=[].concat(login.headers['Set-Cookie']).find(c=>c.startsWith(COOKIE_NAME+'=')&&!c.includes('Max-Age=0')).split(';')[0];
 return {user,repo,calls,run:async body=>{const r=await handlePrivateFinance(req(body,cookie),deps);return {...r,body:JSON.parse(r.body)};}};
}
const row={id:'2026-11',month:'2026-11',mode:'confirmed',total:100,people:[],payment_ids:['s1'],locked_by:'someone-else',locked_at:'1999-01-01'};

test('only the Director saves or unlocks a month; a saved month never changes',async()=>{
 for(const role of ['shareholder','admin','salesperson']){const f=await fixture(role);assert.equal((await f.run({table:'payroll_months',operation:'insert',data:row})).status,403);assert.equal(f.calls.length,0);}
 const d=await fixture('director');
 const saved=await d.run({table:'payroll_months',operation:'insert',data:row});
 assert.equal(saved.status,200);
 assert.equal(d.calls[0].data.locked_by,d.user.id,'the server records who locked it');
 assert.notEqual(d.calls[0].data.locked_at,'1999-01-01');
 assert.equal((await d.run({table:'payroll_months',operation:'update',data:{total:1},filters:[{op:'eq',column:'id',value:'2026-11'}]})).status,403);
 assert.equal((await d.run({table:'payroll_months',operation:'insert',data:{...row,id:'2026-13',month:'2026-13'}})).status,400);
 assert.equal((await d.run({table:'payroll_months',operation:'delete',filters:[{op:'eq',column:'id',value:'2026-11'}]})).status,200);
 d.repo.privateFinance=async()=>({data:null,error:{message:'PAYROLL_PAID',code:'P0001'}});
 const paid=await d.run({table:'payroll_months',operation:'delete',filters:[{op:'eq',column:'id',value:'2026-11'}]});
 assert.equal(paid.status,409);assert.equal(paid.body.error.code,'PAYROLL_PAID');
 d.repo.privateFinance=async()=>({data:null,error:{message:'duplicate key',code:'23505'}});
 const twice=await d.run({table:'payroll_months',operation:'insert',data:row});
 assert.equal(twice.status,409);assert.equal(twice.body.error.code,'ALREADY_LOCKED');
});

test('saved months are read by the Director and shareholders only',async()=>{
 for(const role of ['director','shareholder']){const f=await fixture(role);assert.deepEqual((await f.run({table:'payroll_months',operation:'select'})).body.data,[{id:'2026-11'}]);}
 for(const role of ['admin','salesperson','mechanic']){const f=await fixture(role);assert.deepEqual((await f.run({table:'payroll_months',operation:'select'})).body.data,[]);}
 let touched=false;const sb={from:()=>{touched=true;return {};}};
 assert.deepEqual(await privateFinanceQuery(sb,{table:'payroll_months',operation:'select',filters:[],orders:[],range:[0,10],policy:{manager:false}}),{data:[],error:null});
 assert.equal(touched,false);
});

test('a Coming Soon car sold before Car In gets that day as its Car In date',()=>{
 const G=load('../src/utils/generatePayments.ts');
 const soon=car('cs',{status:'coming_soon',carInDate:undefined});
 assert.equal(G.carInDateOnLeavingComingSoon(soon,{status:'deal_pending'},'2026-12-02'),'2026-12-02');
 assert.equal(G.carInDateOnLeavingComingSoon(soon,{status:'available'},'2026-12-02'),'2026-12-02');
 assert.equal(G.carInDateOnLeavingComingSoon(soon,{sellingPrice:1},'2026-12-02'),undefined,'no status change');
 assert.equal(G.carInDateOnLeavingComingSoon({...soon,carInDate:'2026-11-20'},{status:'deal_pending'},'2026-12-02'),undefined,'keeps a real Car In date');
 assert.equal(G.carInDateOnLeavingComingSoon(car('x',{status:'available'}),{status:'deal_pending'},'2026-12-02'),undefined,'only when leaving Coming Soon');
 // Then its sourcing counts in that month without anyone choosing.
 const sold={...soon,status:'deal_pending',carInDate:'2026-12-02',sourceType:'internal',sourceSalesmanId:'sp2',sourceCommission:500};
 assert.equal(G.getSourcingMonth(sold),'2026-12');
});

test('Confirm bills every car line once, including intake and trade-in sourcing',()=>{
 const cars=[car('a'),car('t',{status:'deal_pending',comingSoonType:'trade_in',sourceType:'internal',sourceSalesmanId:'sp2',sourceCommission:500,sourceCreditedMonth:'2026-11'}),
  car('i',{status:'available',assignedSalesperson:'sp1',intakeCommission:300,carInDate:'2026-11-10',dateAdded:'2026-11-10'}),
  car('v',{status:'available',investorId:'inv',sourceType:'internal',sourceSalesmanId:'sp2',sourceCommission:500,carInDate:'2026-11-12'})];
 const customers=[buyer('a','2026-11-04T02:00:00Z')];
 const d=draft({month:'2026-11',cars,customers});
 const bills=P.collectConfirmBills({month:'2026-11',draft:d,users,cars,customers,payments:[]});
 const car_=bills.filter(b=>b.carId).map(b=>[b.type,b.carId,b.recipientId,b.amount]).sort();
 assert.deepEqual(plain(car_),[['intake_bonus','i','sp1',300],['salesman_commission','a','sp1',1500],['source_commission','t','sp2',500]],'investor cars get their bills through their own approval');
 // Pressing Confirm again makes nothing new.
 const again=P.collectConfirmBills({month:'2026-11',draft:P.draftPayroll({users,cars,customers,payments:bills,payslips:[],locked:[],month:'2026-11'}),users,cars,customers,payments:bills});
 assert.equal(again.length,0);
});

test('the one-payment setup SQL only adds a condition where the salary rule stops a payment',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261202020000_payroll_one_payment.sql',import.meta.url),'utf8');
 const q=name=>{const head=name+' constant text := $q$';const at=sql.indexOf(head);assert.ok(at>=0,name);const from=at+head.length;return sql.slice(from,sql.indexOf('$q$',from));};
 const bank=readFileSync(new URL('../supabase/migrations/20261105030000_company_bank_payments.sql',import.meta.url),'utf8');
 // Same pattern the script uses (Postgres and JS read it the same way here).
 const pattern=String.raw`raise\s+exception\s+'SEPARATE_SALARY_PAYMENTS'\s*;`;
 assert.ok(sql.includes(pattern),'script uses this pattern');
 const stop=new RegExp(pattern,'i');
 assert.equal(bank.match(new RegExp(pattern,'gi')).length,1);
 assert.match(bank,/\bids\s+text\[\]/);
 const line=bank.split(/\r?\n/).find(l=>stop.test(l));
 const patched=line.replace(stop,q('only_others'));
 assert.ok(patched.startsWith(line.slice(0,line.search(/raise\s+exception/))),'the old check stays as it was');
 assert.ok(patched.includes(q('done_mark')),'a second run sees it is done');
 const ends=(patched.match(/end if/g)||[]).length;
 assert.equal((patched.match(/\bif\b/g)||[]).length-ends,ends,'every if has its end if');
 assert.match(q('only_others'),/recipient_type='user'/);
 assert.match(sql,/uc_company_evidence_allows_before_one_payment\(p_tier,p_actor,p_type,p_recipient,p_kind\)\s+and not \(p_tier='admin'/,'admin only loses access, nobody gains');
 assert.match(sql,/acct-exp-source-comm/);
});

test('bonus investor-car fix adds one condition to the latest bonus count',()=>{
 const src=readFileSync(new URL('../supabase/migrations/20261101020000_bonus_early_commission_units.sql',import.meta.url),'utf8');
 const start=src.indexOf('create or replace function public.used_car_bonus_preview');
 const fn=src.slice(start,src.indexOf('$$;',start));
 const fix=readFileSync(new URL('../supabase/migrations/20261202030000_bonus_skip_investor_cars.sql',import.meta.url),'utf8');
 assert.ok(fix.includes(String.raw`from\s+cars\s+c\s+where\s+`),'script uses this pattern');
 assert.equal(fn.match(/from\s+cars\s+c\s+where\s+/gi).length,1);
 const patched=fn.replace(/from\s+cars\s+c\s+where\s+/i,'from cars c where not uc_bonus_investor_car(c.id::text) and ');
 assert.match(patched,/where not uc_bonus_investor_car\(c\.id::text\) and \(c\.consignment is null/);
 assert.match(fn,/units>=campaign\.minimum_units/,'at least the minimum units qualifies');
});

test('months before the joining date are freelance: commission only, no salary, payslip only with pay',()=>{
 const joined=users.map(u=>u.id==='sp1'?{...u,joiningDate:'2026-07-01'}:u);
 const june=P.draftPayroll({users:joined,payments:[],payslips:[],locked:[],month:'2026-06',cars:[car('a')],customers:[buyer('a','2026-06-10T02:00:00Z')]});
 const aiman=june.people.find(p=>p.userId==='sp1');
 assert.equal(aiman.fullTime,false);assert.equal(aiman.basic,0);assert.equal(aiman.allowance,0);
 assert.equal(aiman.commission,1500);assert.equal(aiman.total,1500);
 const slips=P.collectConfirmPayslips({month:'2026-06',draft:june,users:joined,payslips:[],createdBy:'d'});
 assert.equal(slips.length,1);assert.equal(slips[0].userId,'sp1');
 assert.equal(slips[0].basicSalary,0);assert.equal(slips[0].salesCommission,1500);assert.equal(slips[0].pcbTax,0);
 const empty=P.draftPayroll({users:joined,payments:[],payslips:[],locked:[],month:'2026-05',cars:[],customers:[]});
 assert.equal(P.collectConfirmPayslips({month:'2026-05',draft:empty,users:joined,payslips:[],createdBy:'d'}).length,0,'no pay, no payslip');
 const july=P.draftPayroll({users:joined,payments:[],payslips:[],locked:[],month:'2026-07',cars:[],customers:[]});
 const july1=july.people.find(p=>p.userId==='sp1');
 assert.equal(july1.fullTime,true);assert.equal(july1.basic,1500);assert.equal(july1.allowance,200);
});

test('a payslip already made takes the locked numbers; its number and other deduction stay',()=>{
 const d=draft({month:'2026-11',cars:[car('a')],customers:[buyer('a','2026-11-04T02:00:00Z')]});
 const [made]=P.collectConfirmPayslips({month:'2026-11',draft:draft({month:'2026-11'}),users,payslips:[],createdBy:'d'});
 const old={...made,otherDeduction:50};
 const fresh=P.collectPayslipRefresh({month:'2026-11',draft:d,users,payslips:[old]});
 assert.equal(fresh.length,1);assert.equal(fresh[0].id,old.id);assert.equal(fresh[0].payslipNo,old.payslipNo);
 assert.equal(fresh[0].salesCommission,1500);assert.equal(fresh[0].otherDeduction,50);
 assert.equal(P.collectPayslipRefresh({month:'2026-11',draft:d,users,payslips:fresh}).length,0,'already the same');
});

// Director pay: a typed used car part and garage part per month (sample people only).
const dirs=[...users,{id:'d1',name:'Dir One',role:'director',employeeId:'ADU-0001',basicSalary:2000},{id:'d2',name:'Dir Two',role:'director'}];
const fee=(month,userId,usedCar,garage)=>({id:month+':'+userId,month,userId,usedCar,garage});

test('director pay: own month, typed amounts carried forward, staff payroll leaves directors out',()=>{
 const fees=[fee('2026-10','d1',3000,4000),fee('2026-11','d2',4000,4000)];
 const staffDraft=P.draftPayroll({users:dirs,payments:[],payslips:[],locked:[],customers:[],cars:[],month:'2026-11',directorFees:fees});
 assert.ok(!staffDraft.people.some(p=>p.role==='director'),'directors are not in staff payroll');
 assert.ok(!plain(P.collectConfirmBills({month:'2026-11',draft:staffDraft,users:dirs,cars:[],customers:[],payments:[]})).some(b=>b.recipientId.startsWith('d')),'staff Confirm makes no director pay');
 const card=plain(P.directorMonth({month:'2026-11',users:dirs,fees,payslips:[]}));
 const one=card.find(p=>p.userId==='d1'),two=card.find(p=>p.userId==='d2');
 assert.equal(one.basic,3000,'October carries into November');assert.equal(one.garage,4000);assert.equal(one.confirmed,false);
 assert.equal(two.basic,4000);assert.equal(two.garage,4000);
 assert.equal(P.directorFeeFor([],dirs.find(u=>u.id==='d2'),'2026-11').usedCar,0,'no amount typed and no rate: nothing');
});

test('Confirm director pay: one used car pay line each, books entry, payslip; garage never billed; pressing again makes nothing new',()=>{
 const fees=[fee('2026-01','d1',2000,4000),fee('2026-01','d2',0,5000)];
 const withId=dirs.map(u=>u.id==='d2'?{...u,employeeId:'ADU-0002'}:u);
 const card=P.directorMonth({month:'2026-01',users:withId,fees,payslips:[]});
 const plan=plain(P.collectDirectorConfirm({month:'2026-01',directors:card,users:withId,payments:[],journalEntries:[],payslips:[],createdBy:'d',today:'2026-12-12'}));
 assert.deepEqual(plan.bills.map(b=>[b.recipientId,b.type,b.amount,b.description]),[['d1','salary',2000,'Director Fee — January 2026']]);
 assert.equal(plan.entries.length,1);assert.equal(plan.entries[0].date,'2026-01-31','dated in the pay month');
 assert.ok(plan.entries[0].lines.some(l=>l.accountId==='acct-exp-director-fee'&&l.debit===2000),'used car books: director fee only');
 assert.deepEqual(plan.links.map(l=>[l.userId,l.paymentId===plan.bills[0].id?'bill':l.paymentId,l.garage]),[['d1','bill',4000],['d2',null,5000]]);
 const s1=plan.slips.find(x=>x.userId==='d1'),s2=plan.slips.find(x=>x.userId==='d2');
 assert.equal(s1.basicSalary,2000);assert.equal(s1.garageFee,4000);assert.equal(s2.basicSalary,0);assert.equal(s2.garageFee,5000);
 // A retry after a failure reuses the saved pay line and books entry.
 const again=plain(P.collectDirectorConfirm({month:'2026-01',directors:card,users:withId,payments:plan.bills,journalEntries:plan.entries,payslips:plan.slips,createdBy:'d',today:'2026-12-12'}));
 assert.equal(again.bills.length,0);assert.equal(again.entries.length,0);assert.equal(again.slips.length,0);assert.equal(again.links[0].paymentId,plan.bills[0].id);
 // An old Director Fee with a different amount is never silently changed.
 assert.throws(()=>P.collectDirectorConfirm({month:'2026-01',directors:card,users:withId,payments:[{...plan.bills[0],amount:1500}],journalEntries:[],payslips:[],createdBy:'d'}),/already has a January 2026 Director Fee/);
 // Confirmed: locked amounts and the pay line.
 const done=plain(P.directorMonth({month:'2026-01',users:withId,fees:[{...fees[0],confirmedAt:'x',paymentId:plan.bills[0].id},{...fees[1],confirmedAt:'x'}],payslips:plan.slips}));
 assert.ok(done.every(p=>p.confirmed));assert.deepEqual(done.find(p=>p.userId==='d1').paymentIds,[plan.bills[0].id]);
 assert.equal(P.collectDirectorConfirm({month:'2026-01',directors:done,users:withId,payments:[],journalEntries:[],payslips:[],createdBy:'d'}).links.length,0);
});

test('director pay is saved by the Director only, read by managers only, with valid amounts',async()=>{
 const ok={id:'2026-11:d1',month:'2026-11',user_id:'d1',used_car:4000,garage:4000};
 for(const role of ['shareholder','admin','salesperson']){const f=await fixture(role);assert.equal((await f.run({table:'director_fees',operation:'insert',data:ok})).status,403);assert.equal(f.calls.length,0);}
 const d=await fixture('director');
 assert.equal((await d.run({table:'director_fees',operation:'insert',data:ok})).status,200);
 assert.equal(d.calls[0].data.updated_by,d.user.id);
 for(const bad of [{...ok,id:'2026-11:d2'},{...ok,used_car:-1},{...ok,garage:'4000'},{...ok,used_car:1.234},{...ok,extra:1},{...ok,month:'2026-13',id:'2026-13:d1'}])
  assert.equal((await d.run({table:'director_fees',operation:'insert',data:bad})).status,400,JSON.stringify(bad));
 const upd=await d.run({table:'director_fees',operation:'update',data:{used_car:3000,garage:5000},filters:[{op:'eq',column:'id',value:'2026-11:d1'}]});
 assert.equal(upd.status,200);assert.deepEqual(Object.keys(d.calls.at(-1).data).sort(),['garage','updated_at','updated_by','used_car']);
 assert.equal((await d.run({table:'director_fees',operation:'update',data:{used_car:1,garage:1,month:'2026-10'},filters:[{op:'eq',column:'id',value:'2026-11:d1'}]})).status,400);
 assert.equal((await d.run({table:'director_fees',operation:'delete',filters:[{op:'eq',column:'id',value:'2026-11:d1'}]})).status,403);
 const conf=await d.run({table:'director_fees',operation:'update',data:{confirmed:true,payment_id:'bill-1'},filters:[{op:'eq',column:'id',value:'2026-11:d1'}]});
 assert.equal(conf.status,200);const cd=d.calls.at(-1).data;assert.equal(cd.confirmed_by,d.user.id);assert.equal(cd.payment_id,'bill-1');assert.ok(cd.confirmed_at);
 await d.run({table:'director_fees',operation:'update',data:{confirmed:false,payment_id:null},filters:[{op:'eq',column:'id',value:'2026-11:d1'}]});
 assert.deepEqual(d.calls.at(-1).data,{confirmed_at:null,confirmed_by:null,payment_id:null});
 for(const bad of [{confirmed:false,payment_id:'bill-1'},{confirmed:'yes',payment_id:null},{confirmed:true,payment_id:null,used_car:1}])
  assert.equal((await d.run({table:'director_fees',operation:'update',data:bad,filters:[{op:'eq',column:'id',value:'2026-11:d1'}]})).status,400,JSON.stringify(bad));
 d.repo.privateFinance=async()=>({data:null,error:{message:'DIRECTOR_FEE_LOCKED',code:'P0001'}});
 const locked=await d.run({table:'director_fees',operation:'update',data:{used_car:1,garage:1},filters:[{op:'eq',column:'id',value:'2026-11:d1'}]});
 assert.equal(locked.status,409);assert.equal(locked.body.error.code,'DIRECTOR_FEE_LOCKED');
 for(const role of ['admin','salesperson']){const f=await fixture(role);assert.deepEqual((await f.run({table:'director_fees',operation:'select'})).body.data,[]);}
 let touched=false;const sb={from:()=>{touched=true;return {};}};
 assert.deepEqual(await privateFinanceQuery(sb,{table:'director_fees',operation:'select',filters:[],orders:[],range:[0,10],policy:{manager:false}}),{data:[],error:null});
 assert.equal(touched,false);
});

test('director allowances: used car allowance is its own Allowance pay line in the used car books; garage allowance is payslip only',()=>{
 const fees=[{...fee('2026-11','d1',4000,4000),usedCarAllowance:500,garageAllowance:300},{...fee('2026-11','d2',0,0),usedCarAllowance:0,garageAllowance:200}];
 const withId=dirs.map(u=>({...u,employeeId:u.id==='d1'?'D5051':'D5052'}));
 const card=plain(P.directorMonth({month:'2026-11',users:withId,fees,payslips:[]}));
 const one=card.find(p=>p.userId==='d1');
 assert.equal(one.allowance,500);assert.equal(one.garageAllowance,300);assert.equal(one.total,4500,'used car total = salary + allowance (what Pay pays)');
 // Carried into the next month like the salary.
 assert.equal(P.directorFeeFor(fees,withId.find(u=>u.id==='d1'),'2026-12').usedCarAllowance,500);
 const plan=plain(P.collectDirectorConfirm({month:'2026-11',directors:card,users:withId,payments:[],journalEntries:[],payslips:[],createdBy:'d',today:'2026-12-12'}));
 assert.deepEqual(plan.bills.map(b=>[b.recipientId,b.type,b.amount,b.description]),[['d1','salary',4000,'Director Fee — November 2026'],['d1','allowance',500,'Allowance — November 2026']]);
 assert.ok(plan.entries.some(e=>e.lines.some(l=>l.accountId==='acct-exp-allowance'&&l.debit===500)),'allowance goes to Allowances');
 assert.ok(plan.entries.some(e=>e.lines.some(l=>l.accountId==='acct-exp-director-fee'&&l.debit===4000)));
 const l1=plan.links.find(l=>l.userId==='d1'),l2=plan.links.find(l=>l.userId==='d2');
 assert.equal(l1.allowancePaymentId,plan.bills[1].id);assert.equal(l2.paymentId,null);assert.equal(l2.allowancePaymentId,null,'garage allowance only: no pay line');
 const s1=plan.slips.find(s=>s.userId==='d1'),s2=plan.slips.find(s=>s.userId==='d2');
 assert.deepEqual([s1.basicSalary,s1.allowance,s1.garageFee,s1.garageAllowance],[4000,500,4000,300]);
 assert.deepEqual([s2.basicSalary,s2.allowance,s2.garageFee,s2.garageAllowance],[0,0,0,200]);
 // Confirmed: both pay lines belong to the director's month.
 const done=plain(P.directorMonth({month:'2026-11',users:withId,fees:[{...fees[0],confirmedAt:'x',paymentId:plan.bills[0].id,allowancePaymentId:plan.bills[1].id}],payslips:plan.slips}));
 assert.deepEqual(done.find(p=>p.userId==='d1').paymentIds,[plan.bills[0].id,plan.bills[1].id]);
 assert.throws(()=>P.collectDirectorConfirm({month:'2026-11',directors:card,users:withId,payments:[{...plan.bills[1],amount:100}],journalEntries:[],payslips:[],createdBy:'d'}),/already has a November 2026 Allowance/);
});

test('director allowances: server takes the two allowance amounts and the allowance pay line',async()=>{
 const d=await fixture('director');
 const ok={id:'2026-11:d1',month:'2026-11',user_id:'d1',used_car:4000,garage:4000,used_car_allowance:500,garage_allowance:300};
 assert.equal((await d.run({table:'director_fees',operation:'insert',data:ok})).status,200);
 assert.equal(d.calls.at(-1).data.used_car_allowance,500);assert.equal(d.calls.at(-1).data.garage_allowance,300);
 for(const bad of [{...ok,used_car_allowance:-1},{...ok,garage_allowance:'1'},{...ok,used_car_allowance:0.001}])
  assert.equal((await d.run({table:'director_fees',operation:'insert',data:bad})).status,400,JSON.stringify(bad));
 assert.equal((await d.run({table:'director_fees',operation:'update',data:{confirmed:true,payment_id:'b1',allowance_payment_id:'b2'},filters:[{op:'eq',column:'id',value:'2026-11:d1'}]})).status,200);
 assert.equal(d.calls.at(-1).data.allowance_payment_id,'b2');
 assert.equal((await d.run({table:'director_fees',operation:'update',data:{confirmed:false,payment_id:null,allowance_payment_id:null},filters:[{op:'eq',column:'id',value:'2026-11:d1'}]})).status,200);
 assert.deepEqual(d.calls.at(-1).data,{confirmed_at:null,confirmed_by:null,payment_id:null,allowance_payment_id:null});
 assert.equal((await d.run({table:'director_fees',operation:'update',data:{confirmed:false,payment_id:null,allowance_payment_id:'b2'},filters:[{op:'eq',column:'id',value:'2026-11:d1'}]})).status,400);
});

test('the app reads director pay within the server page limit',async()=>{
 const src=readFileSync(new URL('../src/store/index.ts',import.meta.url),'utf8');
 const m=src.match(/financeFrom\('director_fees'\)\.select\('\*'\)[^;]*\.range\((\d+), (\d+)\)/);
 assert.ok(m,'director pay read found');
 const d=await fixture('director');
 const res=await d.run({table:'director_fees',operation:'select',orders:[{column:'id',ascending:false}],range:[Number(m[1]),Number(m[2])]});
 assert.equal(res.status,200,'server accepts the read the app makes');
});

test('director commission: cars a director sold count in their commission month, go to the books on Confirm, and stay out of staff payroll',()=>{
 const cars=[car('dc1',{assignedSalesperson:'d1',salesCommission:1500}),car('dc2',{assignedSalesperson:'d1',salesCommission:1500,commissionSettledOutside:true}),car('sc1')];
 const customers=[buyer('dc1','2026-03-10'),buyer('dc2','2026-04-05'),buyer('sc1','2026-03-12')];
 const fees=[fee('2026-03','d1',2000,0)];
 const staff=draft({month:'2026-03',users:dirs,cars,customers});
 assert.ok(!staff.people.some(p=>p.userId==='d1'),'not in staff payroll');
 assert.ok(!staff.noSalesperson.some(l=>l.carId==='dc1'));
 const card=plain(P.directorMonth({month:'2026-03',users:dirs,fees,payslips:[],cars,customers,payments:[]}));
 const one=card.find(p=>p.userId==='d1');
 assert.equal(one.commission,1500);assert.deepEqual(one.lines.map(l=>l.carId),['dc1'],'only the March car');assert.equal(one.total,3500);
 assert.equal(card.find(p=>p.userId==='d2').commission,0);
 const april=plain(P.directorMonth({month:'2026-04',users:dirs,fees,payslips:[],cars,customers,payments:[]}));
 assert.equal(april.find(p=>p.userId==='d1').commission,1500,'a car once marked paid outside is still paid through payroll');
 const plan=plain(P.collectDirectorConfirm({month:'2026-03',directors:card,users:dirs,payments:[],journalEntries:[],payslips:[],createdBy:'d',today:'2026-12-12',cars}));
 const comm=plan.bills.find(b=>b.type==='salesman_commission');
 assert.ok(comm);assert.equal(comm.carId,'dc1');assert.equal(comm.recipientId,'d1');assert.equal(comm.amount,1500);
 assert.ok(plan.entries.some(e=>e.sourceType==='salesman_commission'&&e.sourceId==='dc1'),'commission in the used car books');
 assert.equal(plan.slips.find(s=>s.userId==='d1').salesCommission,1500,'on the payslip');
 // Confirmed: the commission bill is part of what Pay pays.
 const done=plain(P.directorMonth({month:'2026-03',users:dirs,fees:[{...fees[0],confirmedAt:'x',paymentId:plan.bills.find(b=>b.type==='salary').id}],payslips:plan.slips,cars,customers,payments:plan.bills}));
 assert.ok(done.find(p=>p.userId==='d1').paymentIds.includes(comm.id));
 // Commission only, nothing typed: still confirmable.
 const only=P.directorMonth({month:'2026-04',users:dirs,fees:[],payslips:[],cars,customers,payments:[]});
 assert.equal(plain(P.collectDirectorConfirm({month:'2026-04',directors:only,users:dirs,payments:[],journalEntries:[],payslips:[],createdBy:'d',today:'2026-12-12',cars})).bills.filter(b=>b.type==='salesman_commission').length,1);
 // An old commission bill for someone else is never silently taken over.
 assert.throws(()=>P.collectDirectorConfirm({month:'2026-03',directors:card,users:dirs,payments:[{...comm,id:'old',recipientId:'sp1',recipientName:'Aiman'}],journalEntries:[],payslips:[],createdBy:'d',cars}),/already has a commission record/);
});
