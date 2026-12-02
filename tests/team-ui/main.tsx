// Isolated Team page with sample staff only. No real data.
import {createRoot} from 'react-dom/client';
import {HashRouter} from 'react-router-dom';
import Team from '../../src/pages/Team';
import ToastContainer from '../../src/components/Toast';
import {useStore} from '../../src/store';
import '../../src/index.css';

const sp=(id:string,name:string,extra:object={})=>({id,name,username:id,password:'',role:'salesperson',phone:'',monthlyTarget:0,carsInMonth:0,...extra});
const users=[
 sp('dir','Director Sample',{role:'director',businessAccess:'both'}),
 sp('aiman','Aiman Hakim',{employmentType:'full_time',basicSalary:1800,allowance:300,employeeId:'ADU-0011',businessAccess:'used_car'}),
 sp('jason','Jason Lim',{employmentType:'full_time',basicSalary:1500,allowance:200,employeeId:'ADU-0014',businessAccess:'used_car',phone:'012-000 1234',email:'jason@example.com',position:'Sales Advisor',joiningDate:'2024-03-03',bankName:'Sample Bank',bankAccountNumber:'512300008890',bankAccountHolder:'JASON LIM'}),
 sp('daniel','Daniel Wong',{employmentType:'commission_only',businessAccess:'used_car'}),
 sp('mei','Mei Ling Tan',{role:'admin',employmentType:'full_time',basicSalary:2800,allowance:200,businessAccess:'used_car'}),
 sp('farid','Farid Ismail',{role:'mechanic',employmentType:'full_time',basicSalary:2200,allowance:150,employeeId:'ADU-0007',businessAccess:'used_car'}),
 sp('share','Shareholder Sample',{role:'shareholder',businessAccess:'both'}),
];
const car=(id:string,plate:string,make:string,model:string,who:string)=>({id,carPlate:plate,make,model,year:2022,status:'delivered',sellingPrice:70000,dateAdded:'2026-09-01',assignedSalesperson:who});
const buyer=(carId:string,deliveredAt:string)=>({id:'c-'+carId,name:'Buyer',interestedCarId:carId,cashWorkOrder:{sellingPrice:70000},delivered:true,deliveredAt,assignedSalesId:''});
const cars=[car('c1','WQK 4471','Honda','City','jason'),car('c2','JTT 3051','Toyota','Vios','jason'),car('c3','BKR 5520','Honda','HR-V','aiman')];
const customers=[buyer('c1','2026-11-04T03:00:00Z'),buyer('c2','2026-10-09T03:00:00Z'),buyer('c3','2026-11-17T03:00:00Z')];
const slip={id:'ps-1',userId:'jason',payslipNo:'ADU-0014-2026-10',payPeriodStart:'2026-10-01',payPeriodEnd:'2026-10-31',payDate:'2026-11-05',paymentMethod:'Bank Transfer',
 basicSalary:1500,salesCommission:1500,performanceBonus:0,allowance:200,epfEmployee:187,socsoEmployee:8.5,eisEmployee:3.4,pcbTax:0,otherDeduction:0,epfEmployer:221,socsoEmployer:29.75,eisEmployer:3.4,onProbation:false,createdAt:'2026-11-05T00:00:00Z',createdBy:'dir'};
const paid={id:'pay-1',type:'salary',recipientType:'user',recipientId:'jason',recipientName:'Jason Lim',amount:1500,description:'Basic Salary — October 2026',status:'transferred',createdAt:'2026-11-01T00:00:00Z',transferredAt:'2026-11-05T04:00:00Z'};
useStore.setState({
 currentUser:{...users[0]} as any,users:users as any,cars:cars as any,customers:customers as any,
 payments:[paid] as any,payslips:[slip] as any,journalEntries:[],payrollMonths:[],payrollMonthsReady:true,phase2Loaded:true,loaded:true,
 loadPayrollMonths:async()=>true,
});
createRoot(document.getElementById('root')!).render(<HashRouter><main className="min-h-screen bg-obsidian-950 p-4 md:p-6"><Team/></main><ToastContainer/></HashRouter>);
