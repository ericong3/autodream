// Isolated PDF tools page, customer page and loan form. Sample people only, no real data.
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import PdfTools from '../../src/pages/PdfTools';
import Customers from '../../src/pages/Customers';
import LoanSubmitModal from '../../src/pages/LoanSubmitModal';
import {useStore} from '../../src/store';
import '../../src/index.css';
const q=new URLSearchParams(location.search),role=q.get('role')??'salesperson';
const me={id:'s1',name:'Sample Salesman',username:'s1',password:'',role,phone:'',monthlyTarget:0,carsInMonth:0,businessAccess:'used_car'};
const car={id:'c1',carPlate:'BKD 1122',make:'Honda',model:'City',year:2022,status:'available',sellingPrice:60000,dateAdded:'2026-06-01',photos:[],miscCosts:[]};
const base={phone:'012-0000000',source:'walk_in',leadStatus:'follow_up',assignedSalesId:'s1',interestedCarId:'c1',createdAt:'2026-11-20T02:00:00Z'};
const customers=[{...base,id:'b1',name:'Ali Sample'},{...base,id:'b2',name:'Other Salesman Buyer',assignedSalesId:'s2'},{...base,id:'b3',name:'Dead Buyer',isDead:true},{...base,id:'b4',name:'Delivered Buyer',delivered:true}];
useStore.setState({currentUser:me,users:[me],cars:[car],customers,payments:[],loanCases:[],loanCaseDocuments:[],bankers:[{id:'k1',name:'Sample Banker',bank:'Maybank',phone:'0'}],financeLoaded:true} as any);
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={[q.get('at')??'/pdf-tools']}><main className="h-screen overflow-auto p-4 md:p-6 bg-obsidian-950" style={{paddingBottom:'6rem'}}><Routes>
 <Route path="/pdf-tools" element={<PdfTools/>}/><Route path="/customers" element={<Customers/>}/>
 <Route path="/loan" element={<LoanSubmitModal customer={customers[0] as any} initialCarId="c1" initialBanks={['Maybank']} onClose={()=>{document.title='closed';}}/>}/>
</Routes></main></MemoryRouter>);
