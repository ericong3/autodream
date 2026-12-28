// Isolated car page › Pay › From bank statement. Sample data only.
import {createRoot} from 'react-dom/client';
import CompanyBankPaymentDialog from '../../src/components/CompanyBankPaymentDialog';
import {useStore} from '../../src/store';
import '../../src/index.css';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const bill={id:'set1',carId:'c1',type:'purchase_settlement',amount:6986.65,description:'Settlement — 2019 Perodua Axia',recipientName:'Ambank',recipientType:'merchant',recipientId:'m',status:'pending',createdAt:'2026-08-15T02:00:00Z'};
useStore.setState({currentUser:boss as any,users:[boss] as any,cars:[{id:'c1',carPlate:'QAA1823Y',make:'Perodua',model:'Axia',year:2019,status:'delivered'}] as any,payments:[bill] as any,journalEntries:[],financeLoaded:true,phase2Loaded:true} as any);
const w=window as any;w.shut=0;w.store=useStore;
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950 p-3">
 <CompanyBankPaymentDialog payments={[bill as any]} actorId="dir" onClose={()=>{w.shut++;}}/>
</main>);
