// Isolated Accounting > To check > Money in. Sample payments only. No real data.
import {createRoot} from 'react-dom/client';
import MoneyIn from '../../src/components/MoneyIn';
import {useStore} from '../../src/store';
import '../../src/index.css';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
// AAA 1 has a cash deal of RM 20,000; BBB 2 has no deal keyed in.
const car={id:'c1',carPlate:'AAA 1',make:'Sample',model:'Car',status:'delivered',sellingPrice:20000,purchasePrice:15000,photos:[],createdAt:'2026-11-01T00:00:00Z'};
const buyer={id:'u1',name:'Sample Buyer',phone:'',interestedCarId:'c1',cashWorkOrder:{sellingPrice:20000,discount:0,bookingFee:0,insurance:0,bankProduct:0,additionalItems:[],hasTradeIn:false,tradeInPrice:0}};
useStore.setState({currentUser:boss as any,users:[boss] as any,cars:[car] as any,customers:[buyer] as any,payments:[],financeLoaded:true} as any);
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950 p-3 sm:p-6"><MoneyIn/></main>);
