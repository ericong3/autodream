// Isolated Accounting > To check > Bank tally. Sample data only.
import {createRoot} from 'react-dom/client';
import BankTally from '../../src/components/BankTally';
import {useStore} from '../../src/store';
import '../../src/index.css';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const BANK_ACCT='acct-bank-uc-sample';
// Money confirmed in the app: each has its books entry 'money-received:<id>' into the bank.
const entry=(id:string,date:string,rm:number)=>({id:'money-received:'+id,date,description:'Money received - to match',createdAt:date+'T00:00:00Z',createdBy:'dir',
 lines:[{accountId:BANK_ACCT,debit:rm,credit:0},{accountId:'acct-money-to-match',debit:0,credit:rm}]});
useStore.setState({currentUser:boss as any,users:[boss] as any,cars:[],customers:[],payments:[],financeLoaded:true,phase2Loaded:true,
 ledgerAccounts:[{id:BANK_ACCT,name:'Sample Bank',type:'asset'}] as any,
 journalEntries:[entry('m1','2026-11-03',400),entry('m2','2026-11-03',4000),entry('m3','2026-11-03',6000),entry('m4','2026-11-12',1500)] as any} as any);
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950 p-3 sm:p-6"><BankTally onClose={()=>{}}/></main>);
