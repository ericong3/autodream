// Isolated "＋ New" agent popup as used in Add car / Edit car. Sample data only.
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {NewAgentButton} from '../../src/components/carForm/NewAgent';
import {GField, gInput} from '../../src/components/carForm/Glass';
import {useStore} from '../../src/store';
import '../../src/index.css';
const w=window as any;w.saved=[];w.fail=false;w.closedOuter=0;
useStore.setState({externalSalesmen:[{id:'a1',name:'AH KEONG',ic:'880101-13-5555',createdAt:'x'}],
 addExternalSalesman:async(s:any)=>{if(w.fail)throw new Error('No permission');await new Promise(r=>setTimeout(r,150));const real={...s,id:'real-'+(w.saved.length+1)};w.saved.push(real);
  useStore.setState(st=>({externalSalesmen:[...st.externalSalesmen,real]}));return real.id;}} as any);
window.addEventListener('keydown',e=>{if(e.key==='Escape')w.closedOuter++;});
function Form(){
 const list=useStore(s=>s.externalSalesmen);
 const [f,setF]=useState<{externalSalesmanId?:string,sourceSalesman?:string}>({});
 return <div className="g-sheet p-6 min-h-screen"><form onSubmit={e=>{e.preventDefault();w.submitted=true;}}>
  <GField label="Agent"><div className="na-row"><select data-testid="agent" className={gInput()} value={f.externalSalesmanId??''} onChange={e=>setF({externalSalesmanId:e.target.value})}>
   <option value="">Choose an agent</option>{list.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
  </select><NewAgentButton onAdded={(id,name)=>setF({...f,externalSalesmanId:id,sourceSalesman:name})}/></div></GField>
  <p data-testid="picked">{f.sourceSalesman??''}</p>
 </form></div>;
}
createRoot(document.getElementById('root')!).render(<Form/>);
