import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useStore } from '../store';
import { bookingAct, bookingRequest, openReceipt, type BookingItem, type Waiting } from '../lib/bookingFee';
import { AskReason, Dot, rm, shortDay } from '../components/BookingFee';
import { METHOD_LABEL } from '../lib/paymentClaims';
import { toast } from '../utils/toast';

const TITLE: Record<string, string> = { checking: 'Booking in', confirmed: 'Match bank line', refund_asked: 'Full refund', keep_asked: 'Company keeps', refund_to_pay: 'Refund to pay' };

function Item({ x, banks, director, onDone }: { x: BookingItem; banks: Waiting['banks']; director: boolean; onDone: () => Promise<void> }) {
  const [line, setLine] = useState('');
  const [bank, setBank] = useState('');
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<'' | 'send_back' | 'reject'>('');
  const act = async (action: string, data: Record<string, unknown> = {}) => {
    setBusy(true);
    try { await bookingAct(action, x.customerId, data); await onDone(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const out = x.state === 'refund_to_pay', asked = x.state === 'refund_asked' || x.state === 'keep_asked';
  const account = x.kind === 'refund' && [x.bankName, x.accountNo, x.accountName].filter(Boolean).join(' · ');
  const askBank = x.state === 'checking' && banks.length > 1;
  return (
    <article className="pt-glass bf-card" aria-label={`${TITLE[x.state]} ${x.customerName}`}>
      <div className="bf-top"><Dot kind="wait" /><h3>{TITLE[x.state]}</h3><span className="pt-sub">{x.salesman}</span></div>
      <div className="bf-num">{rm(x.amountCents)}</div>
      <div><Link to={`/customers?id=${encodeURIComponent(x.customerId)}`}>{x.customerName}</Link><div className="pt-sub">{x.car || 'No car yet'}</div></div>
      <div className="bf-top"><span className="pt-sub" style={{ flex: 1 }}>{asked ? x.reason : out ? account : [x.paidOn && shortDay(x.paidOn), x.method && METHOD_LABEL[x.method]].filter(Boolean).join(' · ')}</span>
        {x.claimId && <button type="button" className="pt-round" onClick={() => void openReceipt(x.customerId).catch((e) => toast.error(e.message))}>Receipt</button>}</div>
      {asked && account && <p className="pt-sub">{account}</p>}
      {!asked && x.lines.map((l) => (
        <button key={l.id} type="button" disabled={!director} aria-pressed={line === l.id} className={`pt-row ${line === l.id ? 'is-on' : ''}`} onClick={() => setLine(line === l.id ? '' : l.id)}>
          <span>{shortDay(l.on)}<small>{l.text}</small></span>{out ? '− ' : ''}{rm(x.amountCents)}{line === l.id && ' ✓'}</button>))}
      {!asked && !x.lines.length && <p className="pt-sub">No bank line yet</p>}
      {askBank && <select className="pt-input" aria-label="Bank" value={bank} onChange={(e) => setBank(e.target.value)}><option value="">Bank</option>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
      {director && <div className="bf-acts">
        {x.state === 'checking' && <><button type="button" className="pt-btn pt-gold" disabled={busy || (askBank && !bank)} onClick={() => void act('confirm', { ...(line ? { lineId: line } : {}), ...(bank ? { bankAccountId: bank } : {}) })}>{line ? 'Confirm' : 'Confirm, match later'}</button>
          <button type="button" className="pt-round" disabled={busy} onClick={() => setWhy('send_back')}>Send back</button></>}
        {x.state === 'confirmed' && <button type="button" className="pt-btn pt-gold" disabled={busy || !line} onClick={() => void act('match', { lineId: line })}>Match</button>}
        {asked && <><button type="button" className="pt-btn pt-gold" disabled={busy} onClick={() => void act('approve', { state: x.state })}>Approve</button>
          <button type="button" className="pt-round" disabled={busy} onClick={() => setWhy('reject')}>Reject</button></>}
        {out && <button type="button" className="pt-btn pt-gold" disabled={busy || !line} onClick={() => void act('paid', { lineId: line })}>Done</button>}
      </div>}
      {why && <AskReason title={why === 'reject' ? 'Reject' : 'Send back'} button={why === 'reject' ? 'Reject' : 'Send back'} onClose={() => setWhy('')}
        onSave={async (reason) => { await bookingAct(why, x.customerId, { reason }); setWhy(''); await onDone(); }} />}
    </article>
  );
}

/** Director: every booking fee that waits for an answer. Admin can look. */
export default function BookingFees() {
  const user = useStore((s) => s.currentUser);
  const [data, setData] = useState<Waiting | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(async () => {
    try { setData(await bookingRequest<Waiting>('waiting')); setProblem(''); } catch (e) { setProblem((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="pt pt-page">
      <div className="pt-head"><h1>Booking fees</h1>{data && <span className="bf-big">{data.items.length}</span>}</div>
      {problem && <p role="alert" className="pt-bad">{problem}</p>}
      {!data && !problem && <Loader2 className="animate-spin" aria-label="Loading" />}
      {data && <div className="bf-grid">
        {data.items.map((x) => <Item key={x.customerId + x.state} x={x} banks={data.banks} director={user?.role === 'director'} onDone={load} />)}
        {!data.items.length && <div className="pt-glass bf-card"><span><Dot kind="ok" />All done</span></div>}
      </div>}
    </div>
  );
}

/** Dashboard: one line with the count. */
export function BookingFeesCard() {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => { let on = true; bookingRequest<Waiting>('waiting').then((w) => { if (on) setN(w.items.length); }).catch(() => {}); return () => { on = false; }; }, []);
  if (n === null) return null;
  return <Link to="/booking-fees" className="pt pt-glass bf-card" style={{ flexDirection: 'row', alignItems: 'center' }}><Dot kind={n ? 'wait' : 'ok'} /><h3>Booking fees</h3><span className="bf-big">{n}</span></Link>;
}
