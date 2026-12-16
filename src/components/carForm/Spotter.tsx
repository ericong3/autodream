// Spotter for Add car / Edit car: "＋ Add spotter" → In-house or Outside agent →
// pick (or register a new outside agent, saved in Data › Ext. Salesmen) → commission.
// One spotter per car: the same car fields as before (sourceType, ids, sourceCommission, intakeCommission).
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store';
import { generateId } from '../../utils/format';
import type { Car, User } from '../../types';
import { GField, GGrid, Seg, gInput } from './Glass';
import './carForm.css';

export type SpotterFields = Pick<Car, 'sourceType' | 'sourceSalesmanId' | 'externalSalesmanId' | 'sourceSalesman' | 'sourceCommission' | 'intakeCommission'>;
export const NO_SPOTTER: SpotterFields = { sourceType: undefined, sourceSalesmanId: undefined, externalSalesmanId: undefined, sourceSalesman: undefined, sourceCommission: undefined, intakeCommission: undefined };

const EMPTY = { name: '', ic: '', phone: '', bank: '', bankAccount: '' };
const money = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function NewAgentFields({ onSaved }: { onSaved: (id: string, name: string) => void }) {
  const addExternalSalesman = useStore((s) => s.addExternalSalesman);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    const name = f.name.trim();
    if (!name || busy) return;
    setBusy(true); setErr('');
    try {
      const id = await addExternalSalesman({
        id: generateId(), name,
        ic: f.ic.trim() || undefined, phone: f.phone.trim() || undefined,
        bank: f.bank.trim() || undefined, bankAccount: f.bankAccount.trim() || undefined,
        createdAt: new Date().toISOString(),
      });
      onSaved(id, name);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
      setBusy(false);
    }
  };
  const field = (k: keyof typeof EMPTY, label: string, ph?: string) => (
    <GField label={label}><input className={gInput()} value={f[k]} placeholder={ph} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></GField>
  );
  return <div className="flex flex-col gap-3">
    <GField label="Name"><input autoFocus className={gInput()} value={f.name} placeholder="Full name as IC"
      onChange={(e) => setF({ ...f, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} /></GField>
    {field('ic', 'IC', 'e.g. 880101-13-5555')}
    {field('phone', 'Phone', '01x-xxx xxxx')}
    <GGrid>{field('bank', 'Bank', 'e.g. Maybank')}{field('bankAccount', 'Account no.')}</GGrid>
    {err && <p className="g-error" role="alert">{err}</p>}
    <button type="button" className="g-gold sp-go" disabled={!f.name.trim() || busy} onClick={save}>{busy ? 'Saving…' : 'Save agent'}</button>
  </div>;
}

type Step = 'kind' | 'internal' | 'external' | 'new';

export function SpotterSection({ value, salespeople, onChange, changed }: {
  value: SpotterFields; salespeople: User[]; onChange: (patch: SpotterFields) => void; changed?: boolean;
}) {
  const agents = useStore((s) => s.externalSalesmen);
  const [step, setStep] = useState<Step | null>(null);
  const [pick, setPick] = useState<string>('');
  const [amt, setAmt] = useState('');
  const [bonus, setBonus] = useState<0 | 500 | 1000>(0);
  const [q, setQ] = useState('');

  const has = !!value.sourceType;
  const who = value.sourceType === 'internal'
    ? (salespeople.find((u) => u.id === value.sourceSalesmanId)?.name ?? value.sourceSalesman)
    : (agents.find((a) => a.id === value.externalSalesmanId)?.name ?? value.sourceSalesman);

  const open = (s: Step) => {
    const same = value.sourceType === (s === 'internal' ? 'internal' : 'external');
    setPick(same ? (s === 'internal' ? value.sourceSalesmanId : value.externalSalesmanId) ?? '' : '');
    setAmt(same && value.sourceCommission != null ? String(value.sourceCommission) : '');
    setBonus(same && s === 'external' ? ((value.intakeCommission ?? 0) as 0 | 500 | 1000) : 0);
    setQ(''); setStep(s);
  };
  const close = () => setStep(null);
  // Esc closes only this popup, never the car form behind it.
  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setStep(null); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [step]);
  const done = () => {
    if (!pick || amt === '' || !(Number(amt) >= 0)) return;
    if (step === 'internal') {
      const u = salespeople.find((x) => x.id === pick);
      onChange({ ...NO_SPOTTER, sourceType: 'internal', sourceSalesmanId: pick, sourceSalesman: u?.name, sourceCommission: Number(amt) });
    } else {
      const a = agents.find((x) => x.id === pick);
      onChange({ ...NO_SPOTTER, sourceType: 'external', externalSalesmanId: pick, sourceSalesman: a?.name, sourceCommission: Number(amt), intakeCommission: bonus });
    }
    close();
  };
  const ql = q.trim().toLowerCase();
  const shown = agents.filter((a) => !ql || `${a.name} ${a.ic ?? ''}`.toLowerCase().includes(ql));

  const top = (title: string, back?: Step) => <>
    {back && <button type="button" className="sp-back" onClick={() => setStep(back)}>‹ Back</button>}
    <div className="flex items-start justify-between gap-3 mb-3">
      <div><h3 className="g-h2">{title}</h3>{step === 'new' && <p className="g-lede" style={{ margin: '2px 0 0' }}>Saved in Data · Ext. Salesmen</p>}</div>
      <button type="button" className="na-x" onClick={close}>Cancel</button>
    </div>
  </>;
  const amount = <GField label="Their commission (RM)"><input type="number" inputMode="decimal" className={`${gInput()} g-num`} value={amt} placeholder="e.g. 500" onChange={(e) => setAmt(e.target.value)} /></GField>;
  const addBtn = <button type="button" className="g-gold sp-go" disabled={!pick || amt === '' || !(Number(amt) >= 0)} onClick={done}>{has ? 'Save spotter' : 'Add spotter'}</button>;

  return <section className="g-card p-5 sm:p-[26px]">
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <h3 className="g-h2">Who brought the car in?</h3>
      {!has && <button type="button" className="sp-add" onClick={() => setStep('kind')}>＋ Add spotter</button>}
    </div>
    <p className="g-lede">Only if someone gets a spotter's commission.</p>
    {!has ? <div className="sp-empty">No spotter</div> : (
      <div className={`sp-row${changed ? ' is-changed' : ''}`}>
        <div className="min-w-0 flex-1">
          <b>{who || 'Not chosen'}</b>
          <small>{value.sourceType === 'internal' ? 'In-house' : 'Outside agent'}{value.sourceType === 'external' && value.intakeCommission ? ` · bonus ${money(value.intakeCommission)}` : ''}</small>
        </div>
        <div className="sp-amt">{value.sourceCommission != null ? money(value.sourceCommission) : '—'}</div>
        <button type="button" className="sp-e" onClick={() => open(value.sourceType === 'internal' ? 'internal' : 'external')}>Edit</button>
        <button type="button" className="sp-e" aria-label="Remove spotter" onClick={() => onChange({ ...NO_SPOTTER })}>✕</button>
      </div>
    )}
    {step && createPortal(
      <div className="fixed inset-0 z-[600] overscroll-contain" role="dialog" aria-modal="true" aria-label="Spotter">
        <div className="absolute inset-0 bg-black/70 modal-backdrop" onClick={close} />
        <div className="absolute inset-0 flex items-end sm:items-center justify-center sm:p-4 pointer-events-none">
          <div className="g-sheet na-sheet pointer-events-auto w-full sm:max-w-[440px] max-h-[92vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] p-5 sm:p-6 modal-enter"
            style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))' }}>
            {step === 'kind' && <>
              {top('Add spotter')}
              <div className="grid grid-cols-2 gap-2.5">
                <button type="button" className="sp-big" onClick={() => open('internal')}><b>In-house</b><small>Our salesperson</small></button>
                <button type="button" className="sp-big" onClick={() => open('external')}><b>Outside agent</b><small>Not our staff</small></button>
              </div>
            </>}
            {step === 'internal' && <>
              {top('In-house', 'kind')}
              <span className="g-label">Salesperson</span>
              <div className="sp-list" role="radiogroup" aria-label="Salesperson">
                {salespeople.map((u) => <button key={u.id} type="button" role="radio" aria-checked={pick === u.id} className="sp-opt" onClick={() => setPick(u.id)}>{u.name}</button>)}
                {salespeople.length === 0 && <div className="sp-none">No salespeople</div>}
              </div>
              <div className="flex flex-col gap-3">{amount}{addBtn}</div>
            </>}
            {step === 'external' && <>
              {top('Outside agent', 'kind')}
              <input className={gInput()} value={q} placeholder="Search name or IC" aria-label="Search agent" onChange={(e) => setQ(e.target.value)} />
              <div className="sp-list" role="radiogroup" aria-label="Agent">
                {shown.map((a) => <button key={a.id} type="button" role="radio" aria-checked={pick === a.id} className="sp-opt" onClick={() => setPick(a.id)}>{a.name}{a.ic && <small>{a.ic}</small>}</button>)}
                <button type="button" className="sp-opt sp-new" onClick={() => setStep('new')}>＋ New agent</button>
              </div>
              <div className="flex flex-col gap-3">
                {amount}
                <GField label="Bonus for our salesperson who took the car in" group>
                  <Seg label="Intake bonus" value={String(bonus) as '0' | '500' | '1000'} onChange={(v) => setBonus(Number(v) as 0 | 500 | 1000)}
                    options={[{ value: '0', label: 'None' }, { value: '500', label: 'RM 500' }, { value: '1000', label: 'RM 1,000' }]} />
                </GField>
                {addBtn}
              </div>
            </>}
            {step === 'new' && <>
              {top('New agent', 'external')}
              <NewAgentFields onSaved={(id) => { setStep('external'); setQ(''); setPick(id); }} />
            </>}
          </div>
        </div>
      </div>,
      document.body,
    )}
  </section>;
}
