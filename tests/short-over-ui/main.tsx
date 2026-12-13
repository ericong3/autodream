// Isolated Accounting > To check > Short and over (and its box on the To check start). Sample data only.
import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {MemoryRouter} from 'react-router-dom';
import MoneyIn from '../../src/components/MoneyIn';
import ShortOver from '../../src/components/ShortOver';
import {useStore} from '../../src/store';
import '../../src/index.css';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const sales={id:'s1',name:'Sample Salesman',username:'s1',password:'x',role:'salesperson',phone:'',monthlyTarget:0,carsInMonth:0};
// Three delivered cash deals of RM 20,000 each: SHORT 1, OVER 2, EXACT 3.
const car=(id:string,plate:string)=>({id,carPlate:plate,make:'Sample',model:'Car',status:'delivered',sellingPrice:20000,purchasePrice:15000,photos:[],assignedSalesperson:'s1',createdAt:'2026-11-01T00:00:00Z'});
const buyer=(id:string)=>({id:'u'+id,name:'Buyer '+id,phone:'',interestedCarId:id,cashWorkOrder:{sellingPrice:20000,discount:0,bookingFee:0,insurance:0,bankProduct:0,additionalItems:[],hasTradeIn:false,tradeInPrice:0}});
useStore.setState({currentUser:boss as any,users:[boss,sales] as any,cars:[car('c1','SHORT 1'),car('c2','OVER 2'),car('c3','EXACT 3')] as any,
 customers:[buyer('c1'),buyer('c2'),buyer('c3')] as any,payments:[],financeLoaded:true} as any);
function Page(){const [see,setSee]=useState(false);return see?<ShortOver onClose={()=>setSee(false)}/>:<MoneyIn onGaps={()=>setSee(true)}/>;}
createRoot(document.getElementById('root')!).render(<MemoryRouter><main className="min-h-screen bg-obsidian-950 p-3 sm:p-6"><Page/></main></MemoryRouter>);
