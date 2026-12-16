// "＋ New" beside the Agent list in Add car / Edit car: register an outside agent
// (saved in Data › Ext. Salesmen) without leaving the car form, then pick them.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store';
import { generateId } from '../../utils/format';
import { GField, GGrid, gInput } from './Glass';
import './carForm.css';

const EMPTY = { name: '', ic: '', phone: '', bank: '', bankAccount: '' };

export function NewAgentButton({ onAdded }: { onAdded: (id: string, name: string) => void }) {
  const addExternalSalesman = useStore((s) => s.addExternalSalesman);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const close = () => { if (!busy) { setOpen(false); setErr(''); } };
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
      onAdded(id, name);
      setF(EMPTY); setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally { setBusy(false); }
  };
  const field = (k: keyof typeof EMPTY, label: string, ph?: string) => (
    <GField label={label}><input className={gInput()} value={f[k]} placeholder={ph} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></GField>
  );
  return <>
    <button type="button" className="g-ghost na-btn" onClick={() => setOpen(true)}>＋ New</button>
    {open && createPortal(
      <div className="fixed inset-0 z-[600] overscroll-contain" role="dialog" aria-modal="true" aria-label="New agent"
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
        <div className="absolute inset-0 bg-black/70 modal-backdrop" onClick={close} />
        <div className="absolute inset-0 flex items-end sm:items-center justify-center sm:p-4 pointer-events-none">
          <div className="g-sheet na-sheet pointer-events-auto w-full sm:max-w-[440px] rounded-t-[28px] sm:rounded-[28px] p-5 sm:p-6 modal-enter"
            style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))' }}>
            <div className="flex items-start justify-between gap-3">
              <div><h3 className="g-h2">New agent</h3><p className="g-lede">Saved in Data · Ext. Salesmen</p></div>
              <button type="button" className="na-x" onClick={close}>Cancel</button>
            </div>
            <div className="flex flex-col gap-3 mt-1">
              <GField label="Name"><input autoFocus className={gInput()} value={f.name} placeholder="Full name as IC"
                onChange={(e) => setF({ ...f, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} /></GField>
              {field('ic', 'IC', 'e.g. 880101-13-5555')}
              {field('phone', 'Phone', '01x-xxx xxxx')}
              <GGrid>{field('bank', 'Bank', 'e.g. Maybank')}{field('bankAccount', 'Account no.')}</GGrid>
              {err && <p className="g-error" role="alert">{err}</p>}
              <button type="button" className="g-gold" style={{ background: 'var(--g-gold)', color: '#111', fontWeight: 600 }} disabled={!f.name.trim() || busy} onClick={save}>
                {busy ? 'Saving…' : 'Save agent'}
              </button>
            </div>
          </div>
        </div>
      </div>,
      document.body,
    )}
  </>;
}
