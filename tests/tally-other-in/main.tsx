// Isolated Accounting > To check > Tally > Money in > Other. Sample data only.
import {createRoot} from 'react-dom/client';
import TallyOtherIn from '../../src/components/TallyOtherIn';
import {useStore} from '../../src/store';
import '../../src/index.css';
const boss={id:'dir',name:'Sample Director',username:'dir',password:'x',role:'director',phone:'',monthlyTarget:0,carsInMonth:0};
const car=(id:string,plate:string,make:string,model:string,year:number,price:number)=>({id,carPlate:plate,make,model,year,purchasePrice:price,status:'in_stock'});
useStore.setState({currentUser:boss as any,users:[boss] as any,
 cars:[{...car('c1','QS 5092 N','Toyota','Hilux',2019,42000),disbursementStatus:'disbursed'},car('c2','QCD 5678','Toyota','Vios',2020,42000)] as any,
 payments:[],customers:[{id:'cu1',name:'Ahmad Ali',phone:'',interestedCarId:'c1',delivered:true,loanWorkOrder:{bank:'Chailease',loanAmount:30000,sellingPrice:30000,discount:0,bookingFee:0,insurance:0,bankProduct:0,additionalItems:[],downpayment:0,hasTradeIn:false,tradeInPrice:0}}],financeLoaded:true,phase2Loaded:true} as any);
const w=window as any;w.sides=[];w.parts=[];
createRoot(document.getElementById('root')!).render(<main className="min-h-screen bg-obsidian-950 p-3 sm:p-6">
 <TallyOtherIn onClose={()=>{}} onSide={(s)=>w.sides.push(s)} onPart={(p)=>w.parts.push(p)}/>
</main>);
