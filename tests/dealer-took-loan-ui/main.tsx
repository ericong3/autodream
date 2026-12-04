// Isolated sold-car page, Money in step, for a sample dealer-deal car whose bank
// loan was paid straight to the dealer. No real data.
// ?deal=closed: the dealer deal is not open yet.
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import CarSummary from '../../src/components/CarSummary';
import {useStore} from '../../src/store';
import '../../src/index.css';

const open=new URLSearchParams(location.search).get('deal')!=='closed';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const car={id:'c1',carPlate:'WXY 2021',make:'Mitsubishi',model:'Triton',year:2021,status:'delivered',sellingPrice:84891.52,dateAdded:'2026-06-01',photos:[],miscCosts:[],
 consignment:{dealer:'Sample Motor',terms:'fixed_amount',fixedAmount:76500},consignmentFinanceOpen:open,disbursementStatus:'processing'};
const payments=open?[
 {id:'consign-customer_collection:c1',type:'customer_collection',carId:'c1',recipientType:'customer',recipientId:'b1',recipientName:'Sample Buyer',amount:10100,description:'Consignment deal customer_collection',status:'pending',createdAt:'2026-10-20T02:00:00Z'},
 {id:'consign-loan_disbursement:c1',type:'loan_disbursement',carId:'c1',recipientType:'customer',recipientId:'b1',recipientName:'Customer bank loan',amount:74791.52,description:'Consignment deal loan_disbursement',status:'pending',createdAt:'2026-10-20T02:00:00Z'},
]:[];
useStore.setState({currentUser:boss as any,users:[boss] as any,cars:[car] as any,payments:payments as any,customers:[],dealers:[],financeLoaded:true} as any);
const moneyDeal={priceCents:8282076,addOns:[{label:'Insurance',cents:97924},{label:'Bank Product',cents:109152}],totalCents:8489152,depositCents:1010000,depositProof:false,downCents:0,
 loan:{bank:'Sample Capital',cents:7480000},trade:null,receiptUploaded:false,refundSent:false};
const moneyPlan=open?undefined:{kind:'loan',bank:'Sample Capital',status:'processing',received:false,expected:74800,onReceived:()=>{}};
function Page(){
 const c=useStore(s=>s.cars.find(x=>x.id==='c1'))??car;
 return <MemoryRouter><main className="min-h-screen bg-obsidian-950 p-3">
  <CarSummary car={c as any} actorId="dir" role="director" profit={null} costs={[]} onOpenMedia={()=>{}} moneyPlan={moneyPlan as any} moneyDeal={moneyDeal as any} buyerName="Sample Buyer"/>
 </main></MemoryRouter>;
}
createRoot(document.getElementById('root')!).render(<Page/>);
