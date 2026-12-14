// Isolated Accounting > To check > Tally. Sample data only.
import {createRoot} from 'react-dom/client';
import Tally from '../../src/components/Tally';
import {useStore} from '../../src/store';
import '../../src/index.css';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
useStore.setState({currentUser:boss as any,users:[boss] as any,
 cars:[{id:'car-c1',carPlate:'QBE 3621',make:'Honda',model:'City',status:'delivered'}] as any,
 customers:[{id:'cu1',name:'Sample Lead',interestedCarId:'car-c1',loanWorkOrder:{customerName:'Sample Buyer'}}] as any,
 payments:[],financeLoaded:true,phase2Loaded:true} as any);
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950 p-3 sm:p-6"><Tally onClose={()=>{}}/></main>);
