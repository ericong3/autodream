// Isolated Payments page (Not paid list) with sample payees and bills only. No real data.
import {createRoot} from 'react-dom/client';
import {HashRouter} from 'react-router-dom';
import Payments from '../../src/pages/Payments';
import ToastContainer from '../../src/components/Toast';
import {useStore} from '../../src/store';
import '../../src/index.css';

const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const cars=[
 {id:'c1',carPlate:'WQK 4471',make:'Honda',model:'City',year:2022,status:'available',sellingPrice:70000,dateAdded:'2026-06-01'},
 {id:'c2',carPlate:'JTT 3051',make:'Toyota',model:'Vios',year:2021,status:'available',sellingPrice:60000,dateAdded:'2026-06-01'},
 {id:'c3',carPlate:'QAB 6892',make:'Perodua',model:'Bezza',year:2020,status:'available',sellingPrice:35000,dateAdded:'2026-06-01'},
];
let n=0;
const bill=(day:string,name:string,amount:number,type='repair',carId='c1',what='Service')=>({id:'b'+(++n),type,carId,recipientType:type==='repair'?'workshop':'merchant',recipientId:name,recipientName:name,
 amount,description:what,status:'pending',createdAt:day+'T03:00:00Z'});
const old=[];
// Many older bills, keyed May to October: the ones Bank check still has to clear.
for(const [m,k] of [['05',2],['06',2],['07',9],['08',8],['09',14],['10',7]] as [string,number][])
 for(let i=0;i<k;i++)old.push(bill(`2026-${m}-${String(3+i).padStart(2,'0')}`,i%3?'Bengkel Sinar Jaya':'Kedai Tayar Maju',900+i*55,i%3?'repair':'misc_cost',['c1','c2','c3'][i%3],i%3?'Gearbox service':'Tyres'));
const recent=[
 bill('2026-11-06','Bengkel Sinar Jaya',1250,'repair','c2','Aircond repair'),
 bill('2026-11-18','Cuci Kereta Kilat',60,'misc_cost','c3','Car wash'),
 bill('2026-11-27','Kedai Tayar Maju',820,'misc_cost','c1','Tyres'),
 bill('2026-12-01','Cuci Kereta Kilat',60,'misc_cost','c1','Car wash'),
 bill('2026-12-02','Bengkel Sinar Jaya',2380,'repair','c1','Brake pads and discs'),
 bill('2026-12-03','Puspakom runner',150,'misc_cost','c2','Inspection'),
];
// Staff car commission: paid on the payslip, so not listed one by one here.
const staff=[
 {...bill('2026-11-20','Sample Salesman',1500,'salesman_commission','c1','Commission — 2022 Honda City'),recipientType:'user',recipientId:'sp1'},
 {...bill('2026-11-25','Sample Salesman',1000,'source_commission','c2','Source comm. — 2021 Toyota Vios'),recipientType:'user',recipientId:'sp1'},
];
useStore.setState({
 currentUser:boss as any,users:[boss] as any,cars:cars as any,customers:[],payments:[...old,...recent,...staff] as any,
 workshops:[],dealers:[],merchants:[],externalSalesmen:[],repairs:[],journalEntries:[],ledgerAccounts:[],
 financeLoaded:true,phase2Loaded:true,loaded:true,
} as any);
createRoot(document.getElementById('root')!).render(<HashRouter><main className="min-h-screen bg-obsidian-950"><Payments/></main><ToastContainer/></HashRouter>);
