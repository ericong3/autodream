// Isolated "Loan money received" form with a sample car and bank only. No real data.
import {createRoot} from 'react-dom/client';
import {RecordMoney} from '../../src/components/MoneyReceivedPanel';
import {useStore} from '../../src/store';
import '../../src/index.css';

const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
useStore.setState({currentUser:boss as any,users:[boss] as any} as any);
const car={id:'c1',carPlate:'WQK 4471',make:'Honda',model:'City',year:2022,status:'delivered',sellingPrice:70000,dateAdded:'2026-06-01'};
const loan={paymentId:'loan_disbursement_c1',leftCents:5320000,bills:[],addOns:[]};
(window as any).saved=[];
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950">
 <RecordMoney car={car as any} actorId="dir" loan={loan} defaultAmountCents={5320000} defaultNote="Bank loan · Sample Bank" onClose={()=>(window as any).didClose=true} onSaved={()=>(window as any).saved.push(1)}/>
</main>);
