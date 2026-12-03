// Isolated salesman dashboard (My pay) with sample staff and cars only. No real data.
import {createRoot} from 'react-dom/client';
import {HashRouter} from 'react-router-dom';
import SalesDashboard from '../../src/pages/SalesDashboard';
import ToastContainer from '../../src/components/Toast';
import {useStore} from '../../src/store';
import '../../src/index.css';

const jason={id:'jason',name:'Jason Lim',username:'jason',password:'sample-pass',role:'salesperson',phone:'',monthlyTarget:0,carsInMonth:0,
 employmentType:'full_time',basicSalary:1500,allowance:200,employeeId:'ADU-0014',joiningDate:'2026-07-01',position:'Sales Advisor',businessAccess:'used_car'};
const car=(id:string,plate:string,make:string,model:string,extra:object={})=>({id,carPlate:plate,make,model,year:2022,status:'delivered',sellingPrice:70000,dateAdded:'2026-06-01',assignedSalesperson:'jason',...extra});
const buyer=(carId:string,deliveredAt:string)=>({id:'c-'+carId,name:'Buyer',interestedCarId:carId,cashWorkOrder:{sellingPrice:70000},delivered:true,deliveredAt,assignedSalesId:'jason'});
const cars=[
 car('c1','WQK 4471','Honda','City'),car('c2','JTT 3051','Toyota','Vios'),
 // Sourcing: a car Jason brought in.
 car('c3','QAB 6892','Perodua','Bezza',{status:'available',assignedSalesperson:'',sourceType:'internal',sourceSalesmanId:'jason',sourceCommission:500,carInDate:'2026-11-20',dateAdded:'2026-11-20'}),
 // June: before Jason joined (freelance).
 car('c4','JSW 1188','Perodua','Ativa'),
];
const customers=[buyer('c1','2026-11-04T03:00:00Z'),buyer('c2','2026-11-14T03:00:00Z'),buyer('c4','2026-06-18T03:00:00Z')];
const bonus={id:'bonus-nov',type:'campaign_bonus',recipientType:'user',recipientId:'jason',recipientName:'Jason Lim',amount:875,bonusMonth:'2026-11',bonusCampaignId:'camp-1',
 description:'Year-end bonus — November 2026',status:'pending',createdAt:'2026-12-01T00:00:00Z'};
const slip={id:'ps-nov',userId:'jason',payslipNo:'ADU-2026-11-0014',payPeriodStart:'2026-11-01',payPeriodEnd:'2026-11-30',payDate:'2026-12-01',paymentMethod:'Bank Transfer',
 basicSalary:1500,salesCommission:3500,performanceBonus:875,allowance:200,epfEmployee:0,socsoEmployee:0,eisEmployee:0,pcbTax:0,otherDeduction:0,epfEmployer:0,socsoEmployer:0,eisEmployer:0,
 onProbation:false,createdAt:'2026-12-01T00:00:00Z',createdBy:'dir'};
useStore.setState({
 currentUser:{...jason} as any,users:[jason] as any,cars:cars as any,customers:customers as any,
 payments:[bonus] as any,payslips:[slip] as any,journalEntries:[],payrollMonths:[],payrollMonthsReady:true,phase2Loaded:true,loaded:true,
});
createRoot(document.getElementById('root')!).render(<HashRouter><main className="min-h-screen bg-obsidian-950 p-4 md:p-6"><SalesDashboard/></main><ToastContainer/></HashRouter>);
