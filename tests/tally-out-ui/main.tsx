// Isolated Accounting > To check > Tally > Money out, and Accounting > General expenses. Sample data only.
import {createRoot} from 'react-dom/client';
import TallyOut from '../../src/components/TallyOut';
import GeneralExpenses from '../../src/components/GeneralExpenses';
import {useStore} from '../../src/store';
import '../../src/index.css';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const car=(id:string,plate:string,make:string,model:string,year:number,price:number)=>({id,carPlate:plate,make,model,year,purchasePrice:price,status:'in_stock'});
const pay=(id:string,carId:string|undefined,type:string,cents:number,description:string,to:string)=>({id,carId,type,amount:cents/100,description,recipientName:to,recipientType:'supplier',recipientId:'s',status:'pending',createdAt:'2026-06-20T02:00:00Z'});
useStore.setState({currentUser:boss as any,users:[boss] as any,
 cars:[{...car('c1','QAB 1234','Honda','City',2019,38500),miscCosts:[{id:'m1',description:'KM Transport',amount:318,createdAt:'2026-04-28T02:00:00Z'}]},car('c2','QCD 5678','Toyota','Vios',2020,42000),car('c3','QGH 3456','Perodua','Myvi',2021,31000),car('c4','QJK 7890','Proton','X50',2022,0),car('c5','QEF 9012','Mazda','CX-5',2018,55200)] as any,
 payments:[pay('p1','c1','repair',185000,'Tyres','Kedai Tayar Ah Seng'),pay('p3','c3','repair',120000,'Service','Bengkel Jaya Motor'),pay('p4','c1','repair',78000,'Paint','Bengkel Jaya Motor'),
  pay('p5','c4','repair',45000,'Aircon','Bengkel Jaya Motor'),pay('p6','c3','misc_cost',78000,'Windscreen','Kaca Auto'),pay('s1',undefined,'salary',300000,'Salary','Staff'),
  {...pay('sal7',undefined,'salary',200000,'Salary','Sample Voon'),recipientType:'user',recipientId:'v1'},{...pay('alw7',undefined,'allowance',30000,'Allowance','Sample Voon'),recipientType:'user',recipientId:'v1'}] as any,
 // QEF 9012's buyer paid 500 too much (the loan covered all): Refund to customer.
 // Voon's July payslip (Payroll confirmed): salary 2,000 + allowance 300.
 payrollMonths:[{id:'2026-07',month:'2026-07',mode:'confirmed',total:2300,people:[{userId:'v1',name:'Sample Voon',role:'salesperson',fullTime:true,basic:2000,allowance:300,bonus:0,commission:0,total:2300,lines:[],paymentIds:['sal7','alw7']}],paymentIds:['sal7','alw7'],lockedBy:'dir',lockedAt:'x'}],directorFees:[],payslips:[],
 customers:[{id:'cu5',name:'Sample Buyer',phone:'',interestedCarId:'c5',delivered:true,cashWorkOrder:{sellingPrice:20000,discount:0,bookingFee:0,insurance:0,bankProduct:0,additionalItems:[],hasTradeIn:false,tradeInPrice:0}}],repairs:[],merchants:[{id:'sh1',name:'Petronas Test'}],workshops:[{id:'ws1',name:'Ah Seng Workshop'},{id:'ws2',name:'petronas test'}],journalEntries:[],financeLoaded:true,phase2Loaded:true} as any);
// Store writes stay in this page: recorded on window, nothing is sent.
const W=window as any;W.calls=[];
const setCar=(carId:string,fn:(l:any[])=>any[])=>useStore.setState((s:any)=>({cars:s.cars.map((c:any)=>c.id===carId?{...c,miscCosts:fn(c.miscCosts??[])}:c)}));
useStore.setState({
 addMiscCost:async(carId:string,m:any)=>{W.calls.push(['addMiscCost',carId,m]);setCar(carId,(l)=>[...l,m]);return true;},
 deleteMiscCost:async(carId:string,id:string)=>{W.calls.push(['deleteMiscCost',carId,id]);setCar(carId,(l)=>l.filter((x)=>x.id!==id));return true;},
 addJournalEntry:async(e:any)=>{W.calls.push(['addJournalEntry',e]);useStore.setState((s:any)=>({journalEntries:[...s.journalEntries,e]}));},
 voidJournalEntry:async(id:string)=>{W.calls.push(['voidJournalEntry',id]);useStore.setState((s:any)=>({journalEntries:s.journalEntries.map((e:any)=>e.id===id?{...e,voided:true}:e)}));},
 restoreJournalEntry:async(id:string)=>{W.calls.push(['restoreJournalEntry',id]);},
 addMerchant:async(m:any)=>{W.calls.push(['addMerchant',m]);useStore.setState((s:any)=>({merchants:[...s.merchants,m]}));return true;},
} as any);
const w=window as any;w.sides=[];w.general=0;w.store=useStore;
const ge=new URLSearchParams(location.search).has('ge');
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950 p-3 sm:p-6">
 {ge?<GeneralExpenses onTally={()=>{w.general++;}}/>:<TallyOut onClose={()=>{}} onSide={(s)=>w.sides.push(s)} onGeneral={()=>{w.general++;}}/>}
</main>);
