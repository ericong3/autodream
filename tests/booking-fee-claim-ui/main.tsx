// Isolated pages with made-up data only: the customer page (salesman or Director) and the Director's Booking fees page.
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import Customers from '../../src/pages/Customers';
import BookingFees from '../../src/pages/BookingFees';
import {useStore} from '../../src/store';
import '../../src/index.css';

const q=new URLSearchParams(location.search),director=q.has('director');
const sales={id:'s1',name:'Sample Salesman',username:'s1',password:'x',role:'salesperson',phone:'',monthlyTarget:0,carsInMonth:0};
const boss={...sales,id:'d1',name:'Sample Director',username:'d1',role:'director'};
const car={id:'c1',carPlate:'BKD 1122',make:'Honda',model:'City',year:2022,status:'available',sellingPrice:60000,dateAdded:'2026-06-01',photos:[],miscCosts:[]};
const buyer={id:'b1',name:'Sample Buyer',phone:'012-0000000',source:'walk_in',leadStatus:'follow_up',assignedSalesId:'s1',createdAt:'2026-11-20T02:00:00Z'};
useStore.setState({currentUser:(director?boss:sales) as any,users:[sales,boss] as any,cars:[car] as any,customers:[buyer] as any,payments:[],financeLoaded:true} as any);
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={[q.get('page')??'/customers?id=b1']}><main className="min-h-screen bg-obsidian-950 p-4 md:p-6"><Routes>
 <Route path="/customers" element={<Customers/>}/><Route path="/booking-fees" element={<BookingFees/>}/></Routes></main></MemoryRouter>);
