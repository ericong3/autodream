// Isolated "Loan money received" form with a sample car and bank only. No real data.
// ?dealer=1 opens a dealer car (87,000 loan) where the dealer may have taken some of it.
import {createRoot} from 'react-dom/client';
import {RecordMoney} from '../../src/components/MoneyReceivedPanel';
import {useStore} from '../../src/store';
import '../../src/index.css';

const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
useStore.setState({currentUser:boss as any,users:[boss] as any} as any);
const dealer=new URLSearchParams(location.search).has('dealer');
const car={id:'c1',carPlate:'WQK 4471',make:'Honda',model:'City',year:2022,status:'delivered',sellingPrice:70000,dateAdded:'2026-06-01',...(dealer?{consignment:{dealer:'Sample Dealer'},consignmentFinanceOpen:true}:{})};
const loan={paymentId:'loan_disbursement_c1',leftCents:dealer?8700000:5320000,bills:[],addOns:[],...(dealer?{dealer:{name:'Sample Dealer',onSaved:()=>(window as any).dealerSaved=true}}:{})};
(window as any).saved=[];
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950">
 <RecordMoney car={car as any} actorId="dir" loan={loan} defaultAmountCents={loan.leftCents} defaultNote="Bank loan · Sample Bank" onClose={()=>(window as any).didClose=true} onSaved={()=>(window as any).saved.push(1)}/>
</main>);
