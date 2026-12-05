// Isolated customer page for a salesman: a sample customer who booked a sample car.
// "+ Add Booking Fee" now also sends the proof to the Director. No real data.
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import Customers from '../../src/pages/Customers';
import {useStore} from '../../src/store';
import '../../src/index.css';

const sales={id:'s1',name:'Sample Salesman',username:'s1',password:'x',role:'salesperson',phone:'',monthlyTarget:0,carsInMonth:0};
const car={id:'c1',carPlate:'BKD 1122',make:'Honda',model:'City',year:2022,status:'available',sellingPrice:60000,dateAdded:'2026-06-01',photos:[],miscCosts:[]};
const buyer={id:'b1',name:'Sample Buyer',phone:'012-0000000',source:'walk_in',leadStatus:'follow_up',assignedSalesId:'s1',interestedCarId:'c1',createdAt:'2026-11-20T02:00:00Z'};
useStore.setState({currentUser:sales as any,users:[sales] as any,cars:[car] as any,customers:[buyer] as any,payments:[],financeLoaded:true} as any);
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/customers?id=b1']}><main className="min-h-screen bg-obsidian-950"><Customers/></main></MemoryRouter>);
