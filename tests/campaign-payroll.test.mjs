import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import * as consignmentRules from '../shared/consignmentRules.mjs';
const modules=new Map();
function load(path){const url=new URL(path,import.meta.url);if(modules.has(url.href))return modules.get(url.href);const module={exports:{}};modules.set(url.href,module.exports);vm.runInNewContext(ts.transpileModule(readFileSync(url,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{module,exports:module.exports,Date,Math,Map,crypto:{randomUUID:()=>String(Math.random())},require:n=>n.endsWith('consignmentRules.mjs')?consignmentRules:load(new URL(n+'.ts',url).href)});return module.exports;}
const {campaignBonusFor}=load('../src/utils/campaignPayroll.ts'),{computePayslipDraft}=load('../src/utils/payslip.ts');
test('late background finance responses cannot remove a posted bonus or revert recorded payment',()=>{
 const {mergeBonusRows}=load('../src/utils/campaignPayroll.ts');
 const paid={id:'bonus',type:'campaign_bonus',status:'transferred',amount:750};
 const protectedRow=p=>p.type==='campaign_bonus';
 assert.equal(mergeBonusRows([], [paid],protectedRow).length,1);
 assert.equal(mergeBonusRows([{...paid,status:'pending'}],[paid],protectedRow)[0].status,'transferred');
 assert.equal(mergeBonusRows([], [{id:'unrelated',type:'salary'}],protectedRow).length,0);
});
test('campaign payroll earnings use frozen payments for the right staff and month, once per ID',()=>{
 const p={id:'one',type:'campaign_bonus',recipientId:'a',bonusMonth:'2026-10',amount:750,status:'pending'};
 assert.equal(campaignBonusFor([p,p,{...p,id:'two',amount:100,status:'transferred'},{...p,id:'other-person',recipientId:'b'},{...p,id:'other-month',bonusMonth:'2026-11'},{...p,id:'per-car',type:'salesman_commission'}],'a','2026-10'),850);
});
test('new payslip draft adds campaign bonus separately from basic/commission, without prorating its earned share',()=>{
 const user={id:'a',role:'salesperson',employmentType:'commission_only'};
 const plain=computePayslipDraft({user,month:'2026-10',salesCommission:2000});
 const withBonus=computePayslipDraft({user,month:'2026-10',salesCommission:2000,campaignBonus:750});
 assert.equal(withBonus.basicSalary,plain.basicSalary);assert.equal(withBonus.salesCommission,2000);assert.equal(withBonus.performanceBonus,750);
 const fullTime={...user,employmentType:'full_time',basicSalary:2000,salaryIncrement:100,joiningDate:'2026-10-16'};
 const base=computePayslipDraft({user:fullTime,month:'2026-10',salesCommission:0});
 const bonus=computePayslipDraft({user:fullTime,month:'2026-10',salesCommission:0,campaignBonus:750});
 assert.equal(bonus.performanceBonus-base.performanceBonus,750);assert.equal(bonus.basicSalary,base.basicSalary);
});
test('salesmen have no EPF, SOCSO, EIS or PCB; other full-time staff still do',()=>{
 const sales={id:'s',role:'salesperson',employmentType:'full_time',basicSalary:1700,allowance:300};
 const slip=computePayslipDraft({user:sales,month:'2026-11',salesCommission:7000,campaignBonus:875});
 for(const k of ['epfEmployee','socsoEmployee','eisEmployee','epfEmployer','socsoEmployer','eisEmployer','pcbTax'])assert.equal(slip[k],0,k);
 assert.equal(slip.basicSalary,1700);assert.equal(slip.performanceBonus,875);
 const admin=computePayslipDraft({user:{...sales,id:'a',role:'admin'},month:'2026-11',salesCommission:0});
 assert.ok(admin.epfEmployee>0&&admin.socsoEmployee>0&&admin.eisEmployee>0&&admin.epfEmployer>0);
 // The person's own switch wins over the default, both ways.
 const on=computePayslipDraft({user:{...sales,statutoryDeductions:true},month:'2026-11',salesCommission:7000});
 assert.ok(on.epfEmployee>0&&on.pcbTax>0);
 const off=computePayslipDraft({user:{...sales,id:'a',role:'admin',statutoryDeductions:false},month:'2026-11',salesCommission:0});
 assert.equal(off.epfEmployee+off.socsoEmployee+off.eisEmployee+off.pcbTax,0);
});
test('before the joining month a full-time person is freelance: no salary, allowance or deductions',()=>{
 const u={id:'s',role:'salesperson',employmentType:'full_time',basicSalary:1700,allowance:300,joiningDate:'2026-07-01',statutoryDeductions:true};
 const june=computePayslipDraft({user:u,month:'2026-06',salesCommission:4300});
 assert.equal(june.basicSalary,0);assert.equal(june.allowance,0);assert.equal(june.salesCommission,4300);
 // Even with the switch on: freelance has no EPF, SOCSO, EIS or PCB.
 for(const k of ['epfEmployee','socsoEmployee','eisEmployee','epfEmployer','socsoEmployer','eisEmployer','pcbTax'])assert.equal(june[k],0,k);
 assert.equal(june.payPeriodStart,'2026-06-01');assert.equal(june.payPeriodEnd,'2026-06-30');
 assert.equal(computePayslipDraft({user:u,month:'2028-02',salesCommission:0}).payPeriodEnd,'2028-02-29');
 const july=computePayslipDraft({user:u,month:'2026-07',salesCommission:0});
 assert.equal(july.basicSalary,1700);assert.equal(july.allowance,300);
});
