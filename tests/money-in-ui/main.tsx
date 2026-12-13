// Isolated Accounting > To check > Money in. Sample payments only. No real data.
import {createRoot} from 'react-dom/client';
import MoneyIn from '../../src/components/MoneyIn';
import {useStore} from '../../src/store';
import '../../src/index.css';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
useStore.setState({currentUser:boss as any,users:[boss] as any,cars:[],customers:[],payments:[],financeLoaded:true} as any);
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950 p-3 sm:p-6"><MoneyIn/></main>);
