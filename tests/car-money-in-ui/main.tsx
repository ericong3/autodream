// Isolated sold-car page, Money in step: a sample car with a deposit line and a bank loan
// whose money came in with a bank fee taken off. No real data.
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import CarSummary from '../../src/components/CarSummary';
import {useStore} from '../../src/store';
import '../../src/index.css';

const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const car={id:'c1',carPlate:'WQK 4471',make:'Honda',model:'City',year:2022,status:'delivered',sellingPrice:53368,dateAdded:'2026-06-01',photos:[],miscCosts:[],disbursementStatus:'processing'};
const payments=[
 {id:'company-cash:c1',type:'customer_collection',carId:'c1',recipientType:'customer',recipientId:'cu1',recipientName:'Sample Buyer',amount:2000,description:'Customer payment',status:'pending',createdAt:'2026-10-20T02:00:00Z'},
 {id:'loan_disbursement_c1',type:'loan_disbursement',carId:'c1',recipientType:'customer',recipientId:'c1',recipientName:'Sample Bank — Honda City',amount:53200,description:'Bank loan receivable',status:'pending',createdAt:'2026-12-04T02:00:00Z'},
];
// ?case=waiting: the bank has not paid yet and no loan line exists (the Disbursed button).
const waiting=new URLSearchParams(location.search).get('case')==='waiting';
useStore.setState({currentUser:boss as any,users:[boss] as any,payments:(waiting?payments.slice(0,1):payments) as any,customers:[],dealers:[],financeLoaded:true} as any);
(window as any).received=[];
const moneyDeal={priceCents:5336712,addOns:[{label:'Insurance',cents:183288}],totalCents:5520000,depositCents:200000,depositProof:false,downCents:0,loan:{bank:'Sample Bank',cents:5320000},trade:null,receiptUploaded:false,refundSent:false};
const moneyPlan={kind:'loan',bank:'Sample Bank',status:'processing',received:false,expected:53200,onReceived:(on?:string)=>(window as any).received.push(on??null)};
createRoot(document.getElementById('root')!).render(<MemoryRouter><main className="min-h-screen bg-obsidian-950 p-3">
 <CarSummary car={car as any} actorId="dir" role="director" profit={null} costs={[]} onOpenMedia={()=>{}} moneyPlan={moneyPlan as any} moneyDeal={moneyDeal as any} buyerName="Sample Buyer"/>
</main></MemoryRouter>);
