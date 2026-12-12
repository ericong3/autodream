// Isolated payroll screen with sample staff and cars only. No real data.
import {createRoot} from 'react-dom/client';
import {HashRouter} from 'react-router-dom';
import Payroll from '../../src/pages/Payroll';
import ToastContainer from '../../src/components/Toast';
import {useStore} from '../../src/store';
import '../../src/index.css';

const q=new URLSearchParams(location.search);
const role=q.get('role')||'director';
const sp=(id:string,name:string,extra:object={})=>({id,name,username:id,password:'',role:'salesperson',phone:'',monthlyTarget:0,carsInMonth:0,...extra});
const users=[
 {...sp('dir','Director Sample',{role:'director'})},
 ...(q.get('fees')?[sp('dir2','Second Director',{role:'director',employeeId:'ADU-0002'})]:[]),
 sp('aiman','Aiman Hakim',{employmentType:'full_time',basicSalary:1800,allowance:300,employeeId:'ADU-0011'}),
 sp('jason','Jason Lim',{employmentType:'full_time',basicSalary:1500,allowance:200,employeeId:'ADU-0014',joiningDate:'2026-07-01'}),
 sp('daniel','Daniel Wong',{employmentType:'commission_only'}),
 sp('mei','Mei Ling Tan',{role:'admin',employmentType:'full_time',basicSalary:2800,allowance:200}),
 sp('farid','Farid Ismail',{role:'mechanic',employmentType:'full_time',basicSalary:2200,allowance:150,employeeId:'ADU-0007'}),
 sp('share','Shareholder Sample',{role:'shareholder'}),
];
const car=(id:string,plate:string,make:string,model:string,who:string,extra:object={})=>({id,carPlate:plate,make,model,year:2022,status:'delivered',sellingPrice:70000,dateAdded:'2026-09-01',assignedSalesperson:who,...extra});
const buyer=(carId:string,deliveredAt:string)=>({id:'c-'+carId,name:'Buyer',interestedCarId:carId,cashWorkOrder:{sellingPrice:70000},delivered:true,deliveredAt,assignedSalesId:''});
const cars=[
 car('c1','WQK 4471','Honda','City','aiman'),car('c2','JTT 3051','Toyota','Vios','aiman'),car('c3','BKR 5520','Honda','HR-V','aiman'),
 car('c4','VBG 2290','Perodua','Myvi','jason'),car('c5','WMC 6318','Toyota','Yaris','jason'),
 car('c6','AMN 7034','Perodua','Axia','daniel'),
 car('c7','PMA 8812','Proton','X70','jason'),
 car('c8','BMS 7720','Perodua','Myvi',''),car('c9','NFA 1209','Perodua','Bezza','daniel'),
 // Trade-ins: one never had Car In, one came in on 2 Dec.
 car('c10','QAB 6892','Perodua','Bezza','',{status:'deal_pending',comingSoonType:'trade_in',tradeInSourceCarId:'c1',sourceType:'internal',sourceSalesmanId:'aiman',sourceCommission:500,dateAdded:'2026-11-05'}),
 // Freelance month for Jason (joined 1 Jul): a June sale.
 car('c12','JSW 1188','Perodua','Ativa','jason'),
 // October sourcing (not a trade-in) for Aiman: can move a month back or forward.
 car('c13','VSR 1000','Honda','City','',{status:'available',sourceType:'internal',sourceSalesmanId:'aiman',sourceCommission:1000,dateAdded:'2026-10-08',carInDate:'2026-10-10'}),
 // A car the director sold (with &fees=1): commission on the Director card.
 ...(q.get('fees')?[car('c14','QTT 8359','Honda','HR-V','dir')]:[]),
 car('c11','QAC 9691','Naza','Forte','',{status:'available',comingSoonType:'trade_in',tradeInSourceCarId:'c4',sourceType:'internal',sourceSalesmanId:'jason',sourceCommission:500,dateAdded:'2026-11-27',carInDate:'2026-12-02'}),
];
const customers=[
 buyer('c1','2026-11-04T03:00:00Z'),buyer('c2','2026-11-09T03:00:00Z'),buyer('c3','2026-11-17T03:00:00Z'),
 buyer('c4','2026-11-06T03:00:00Z'),buyer('c5','2026-11-14T03:00:00Z'),buyer('c6','2026-11-12T03:00:00Z'),
 buyer('c7','2026-12-02T03:00:00Z'),buyer('c14','2026-11-20T03:00:00Z'),buyer('c12','2026-06-18T03:00:00Z'),buyer('c8','2026-11-18T03:00:00Z'),buyer('c9','2026-12-03T03:00:00Z'),
];
useStore.setState({
 currentUser:{...users.find(u=>u.role===role)} as any,users:users as any,cars:cars as any,customers:customers as any,
 payments:[],payslips:[],journalEntries:[],payrollMonths:[],payrollMonthsReady:true,phase2Loaded:!q.get('loading'),loaded:true,
 loadPayrollMonths:async()=>true,
 directorFees:q.get('fees')?[{id:'2026-10:dir',month:'2026-10',userId:'dir',usedCar:4000,garage:4000},{id:'2026-11:dir2',month:'2026-11',userId:'dir2',usedCar:2000,garage:6000}]:[],
});
createRoot(document.getElementById('root')!).render(<HashRouter><main className="min-h-screen bg-obsidian-950 p-4 md:p-6"><Payroll/></main><ToastContainer/></HashRouter>);
