// Isolated "Who brought the car in?" spotter section as used in Add car / Edit car. Sample data only.
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {SpotterSection, type SpotterFields} from '../../src/components/carForm/Spotter';
import {useStore} from '../../src/store';
import '../../src/index.css';
const w=window as any;w.saved=[];w.fail=false;w.closedOuter=0;
const staff=[{id:'u1',name:'AARON',role:'salesperson'},{id:'u2',name:'VOON',role:'salesperson'}] as any;
useStore.setState({externalSalesmen:[{id:'a1',name:'AH KEONG',ic:'880101-13-5555',createdAt:'x'}],
 addExternalSalesman:async(s:any)=>{if(w.fail)throw new Error('No permission');await new Promise(r=>setTimeout(r,150));const real={...s,id:'real-'+(w.saved.length+1)};w.saved.push(real);
  useStore.setState(st=>({externalSalesmen:[...st.externalSalesmen,real]}));return real.id;}} as any);
window.addEventListener('keydown',e=>{if(e.key==='Escape')w.closedOuter++;});
function Form(){
 const [f,setF]=useState<SpotterFields & {make?:string}>({make:'Toyota'});
 w.form=f;
 return <div className="g-sheet p-6 min-h-screen"><form onSubmit={e=>{e.preventDefault();w.submitted=true;}}>
  <SpotterSection value={f} salespeople={staff} onChange={p=>setF({...f,...p})}/>
 </form></div>;
}
createRoot(document.getElementById('root')!).render(<Form/>);
