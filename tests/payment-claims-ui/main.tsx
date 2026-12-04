// Isolated "Prove payments" (salesman) and "Payments to confirm" (Director) cards.
// Sample cars, buyers and staff only. No real data.
import {createRoot} from 'react-dom/client';
import ProvePayments from '../../src/components/ProvePayments';
import {ClaimsToConfirm} from '../../src/components/ClaimReview';
import {useStore} from '../../src/store';
import '../../src/index.css';

const view=new URLSearchParams(location.search).get('view')??'sales';
const sales={id:'s1',name:'Sample Salesman',username:'s1',password:'x',role:'salesperson',phone:'',monthlyTarget:0,carsInMonth:0};
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const car=(id:string,plate:string,make:string,model:string,price:number)=>({id,carPlate:plate,make,model,year:2022,status:'delivered',sellingPrice:price,dateAdded:'2026-06-01',photos:[],miscCosts:[],assignedSalesperson:'s1'});
const cars=[car('c1','WQK 4471','Honda','City',53368),car('c2','VBN 2208','Perodua','Myvi',38500),car('c3','PKA 9015','Toyota','Vios',61000),car('c4','JTR 330','Proton','X50',89000)];
const wo=(price:number,booking:number,extra:Record<string,unknown>={})=>({sellingPrice:price,discount:0,bookingFee:booking,insurance:0,bankProduct:0,additionalItems:[],hasTradeIn:false,...extra});
const customers=[
 {id:'b1',name:'Sample Buyer A',interestedCarId:'c1',assignedSalesId:'s1',loanWorkOrder:{...wo(53368,2000,{insurance:1832}),loanAmount:53200,bank:'Sample Bank'}},
 {id:'b2',name:'Sample Buyer B',interestedCarId:'c2',assignedSalesId:'s1',cashWorkOrder:wo(38500,1000)},
 {id:'b3',name:'Sample Buyer C',interestedCarId:'c3',assignedSalesId:'s1',loanWorkOrder:{...wo(61000,3000,{downpayment:5000}),loanAmount:53000,bank:'Sample Bank'}},
 {id:'b4',name:'Sample Buyer D',interestedCarId:'c4',assignedSalesId:'s1',cashWorkOrder:wo(89000,5000)},
];
useStore.setState({currentUser:(view==='sales'?sales:boss) as any,users:[sales,boss] as any,cars:cars as any,customers:customers as any,payments:[],financeLoaded:true} as any);
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950 p-3 sm:p-6"><div className="max-w-3xl mx-auto">
 {view==='sales'?<ProvePayments actorId="s1"/>:<ClaimsToConfirm actorId="dir" director/>}
</div></main>);
