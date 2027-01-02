import { useRef, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import Modal from './Modal';
import { bookingAct, canCancel, openReceipt, sendBooking, STATE, type Booking } from '../lib/bookingFee';
import { CLAIM_METHODS, METHOD_LABEL, type ClaimMethod } from '../lib/paymentClaims';
import { toast } from '../utils/toast';
import type { Customer } from '../types';
import '../pages/pdf-tools.css';
import './bookingFee.css';

export const rm = (cents: number) => 'RM ' + (cents / 100).toLocaleString('en-MY', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const shortDay = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });
export const Dot = ({ kind }: { kind: string }) => <i className={`bf-dot ${kind}`} aria-hidden="true" />;
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

type Done = (b: Booking | null) => void;
function useAct() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await job(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { busy, error, run };
}

/** Key the booking fee with the receipt. */
export function AddBooking({ customer, old, onClose, onDone }: { customer: Customer; old?: Booking; onClose: () => void; onDone: (b: Booking | null, amount: number) => Promise<void> | void }) {
  const [amount, setAmount] = useState(old ? String(old.amountCents / 100) : '');
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState<ClaimMethod>('transfer');
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAct();
  const cents = Math.round(Number(amount) * 100);
  const details = `${cents}|${paidOn}|${method}|${file?.name}|${file?.size}`;
  const ref = useRef({ details: '', id: '' });
  const send = () => run(async () => {
    // Pressed again after a lost connection: the same save, not a second one.
    if (ref.current.details !== details) ref.current = { details, id: 'booking_' + crypto.randomUUID().replace(/-/g, '') };
    const b = await sendBooking(customer.id, { amountCents: cents, paidOn, method, requestId: ref.current.id }, file!);
    toast.success('Sent to Director');
    await onDone(b, cents / 100);
  });
  return (
    <Modal isOpen onClose={onClose} title="Booking fee" maxWidth="max-w-sm">
      <div className="pt bf-form">
        <input className="pt-input bf-amount" type="number" inputMode="decimal" min="0" aria-label="Amount" placeholder="RM" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        <input className="pt-input" type="date" aria-label="Date paid" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        <div className="bf-tabs" role="radiogroup" aria-label="How paid">
          {CLAIM_METHODS.map((m) => <button key={m.id} type="button" role="radio" aria-checked={method === m.id} onClick={() => setMethod(m.id)}>{m.id === 'cash' ? 'Cash, banked in' : m.label}</button>)}
        </div>
        <button type="button" className="pt-row" onClick={() => input.current?.click()}><span>{file ? file.name : 'Receipt'}</span>{file ? <Dot kind="ok" /> : <Plus size={16} />}</button>
        <input ref={input} type="file" hidden accept="image/png,image/jpeg,application/pdf" aria-label="Receipt file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setFile(f); }} />
        {error && <p role="alert" className="pt-bad">{error}</p>}
        <button type="button" className="pt-btn pt-gold" disabled={busy || !(cents > 0) || !paidOn || paidOn > today() || !file} onClick={() => void send()}>{busy ? <Loader2 size={18} className="animate-spin" /> : 'Send to Director'}</button>
      </div>
    </Modal>
  );
}

/** Ask the Director: refund all, or the company keeps it. */
export function CancelBooking({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: Done }) {
  const [kind, setKind] = useState<'refund' | 'keep'>('refund');
  const [reason, setReason] = useState('');
  const [bank, setBank] = useState({ bankName: '', accountNo: '', accountName: '' });
  const { busy, error, run } = useAct();
  const ready = !!reason.trim() && (kind === 'keep' || Object.values(bank).every((v) => v.trim()));
  return (
    <Modal isOpen onClose={onClose} title={`Cancel · ${rm(booking.amountCents)}`} maxWidth="max-w-sm">
      <div className="pt bf-form">
        <div role="radiogroup" aria-label="What happens to the money">
          {([['refund', 'Full refund'], ['keep', 'Company keeps it']] as const).map(([k, word]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={`pt-row ${kind === k ? 'is-on' : ''}`} onClick={() => setKind(k)}><span>{word}</span>{kind === k && '✓'}</button>))}
        </div>
        <input className="pt-input" aria-label="Reason" placeholder="Reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        {kind === 'refund' && ([['bankName', 'Customer bank', 80], ['accountNo', 'Account number', 60], ['accountName', 'Account name', 120]] as const).map(([k, word, max]) => (
          <input key={k} className="pt-input" aria-label={word} placeholder={word} maxLength={max} value={bank[k]} onChange={(e) => setBank({ ...bank, [k]: e.target.value })} />))}
        {error && <p role="alert" className="pt-bad">{error}</p>}
        <button type="button" className="pt-btn pt-gold" disabled={busy || !ready} onClick={() => void run(async () => {
          const b = await bookingAct('ask', booking.customerId, { kind, reason: reason.trim(), ...(kind === 'refund' ? { bankName: bank.bankName.trim(), accountNo: bank.accountNo.trim(), accountName: bank.accountName.trim() } : {}) });
          toast.success('Sent to Director'); onDone(b);
        })}>{busy ? <Loader2 size={18} className="animate-spin" /> : 'Send to Director'}</button>
      </div>
    </Modal>
  );
}

/** Any step that needs a reason (send back, reject, undo). */
export function AskReason({ title, button, onClose, onSave }: { title: string; button: string; onClose: () => void; onSave: (reason: string) => Promise<unknown> }) {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAct();
  return (
    <Modal isOpen onClose={onClose} title={title} maxWidth="max-w-sm">
      <div className="pt bf-form">
        <input className="pt-input" autoFocus aria-label="Reason" placeholder="Reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        {error && <p role="alert" className="pt-bad">{error}</p>}
        <button type="button" className="pt-btn pt-gold" disabled={busy || !reason.trim()} onClick={() => void run(() => onSave(reason.trim()))}>{busy ? <Loader2 size={18} className="animate-spin" /> : button}</button>
      </div>
    </Modal>
  );
}

/** The bin is closed while we hold the customer's money. */
export function MoneyHeld({ booking, amountCents, onClose, onCancel }: { booking?: Booking; amountCents: number; onClose: () => void; onCancel: () => void }) {
  return (
    <Modal isOpen onClose={onClose} title="Not yet" maxWidth="max-w-sm">
      <div className="pt bf-form">
        <div className="pt-glass bf-held"><span className="pt-sub">We still hold</span><div className="bf-num">{rm(booking?.amountCents ?? amountCents)}</div>{booking && <span><Dot kind={STATE[booking.state].dot} />{STATE[booking.state].word}</span>}</div>
        {booking && canCancel(booking)
          ? <button type="button" className="pt-btn pt-gold" onClick={onCancel}>Cancel booking</button>
          : <button type="button" className="pt-btn pt-plain" onClick={onClose}>OK</button>}
      </div>
    </Modal>
  );
}

/** Customer page: the booking fee and where it stands. */
export default function BookingBox({ customer, booking, director, canAdd, off, onChange, onSent }: {
  customer: Customer; booking?: Booking; director: boolean; canAdd: boolean; off: boolean; onChange: Done; onSent: (b: Booking | null, amount: number) => Promise<void> | void;
}) {
  const [sheet, setSheet] = useState<'' | 'add' | 'cancel' | 'undo'>('');
  const [busy, setBusy] = useState(false);
  const b = booking;
  const past = !b || ['refunded', 'kept', 'sent_back'].includes(b.state);
  const close = () => setSheet('');
  const go = async (job: () => Promise<unknown>) => { setBusy(true); try { await job(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); } };
  const oldPhoto = customer.bookingFeeReceiptUrl, paper = customer.bookingFeeDepositReceiptUrl;
  const undoable = director && !!b && !customer.delivered && ['confirmed', 'in_bank', 'refund_to_pay', 'refunded', 'kept'].includes(b.state);
  return (
    <section className="pt pt-glass pt-papers" aria-label="Booking fee">
      <div className="pt-papers-head">
        <h3>Booking fee</h3>
        {b && <span className="bf-state"><Dot kind={STATE[b.state].dot} />{past && b.state !== 'sent_back' ? `${rm(b.amountCents)} ` : ''}{STATE[b.state].word}</span>}
        {past && canAdd && !off && !customer.bookingFee && <button type="button" className="pt-round" onClick={() => setSheet('add')}><Plus size={15} />Add</button>}
      </div>
      {(!past || !!customer.bookingFee) && <div className="bf-num">{rm(b && !past ? b.amountCents : Math.round((customer.bookingFee ?? 0) * 100))}</div>}
      {b && !past && (b.paidOn || b.reason) && <p className="pt-sub">{[b.paidOn && shortDay(b.paidOn), b.method && METHOD_LABEL[b.method], b.reason].filter(Boolean).join(' · ')}</p>}
      {b?.state === 'sent_back' && <p className="pt-bad">{b.sentBack}</p>}
      {b?.rejected && <p className="pt-bad">Not approved: {b.rejected}</p>}
      <div className="bf-row">
        {b?.claimId && <button type="button" className="pt-round" disabled={busy} onClick={() => void go(() => openReceipt(customer.id))}>Receipt</button>}
        {!b?.claimId && oldPhoto && <a className="pt-round" href={oldPhoto} target="_blank" rel="noopener noreferrer">Receipt</a>}
        {!past && paper && <a className="pt-round" href={paper} target="_blank" rel="noopener noreferrer">For customer</a>}
        {b?.state === 'old' && canAdd && !off && <button type="button" className="pt-round" onClick={() => setSheet('add')}><Plus size={15} />Add receipt</button>}
        {b && canCancel(b) && canAdd && <button type="button" className="pt-round pt-red" onClick={() => setSheet('cancel')}>Cancel</button>}
        {b && ['refund_asked', 'keep_asked'].includes(b.state) && canAdd && <button type="button" className="pt-round" disabled={busy} onClick={() => void go(async () => onChange(await bookingAct('unask', customer.id)))}>Stop</button>}
        {undoable && <button type="button" className="pt-round" onClick={() => setSheet('undo')}>Undo</button>}
      </div>
      {sheet === 'add' && <AddBooking customer={customer} old={b?.state === 'old' ? b : undefined} onClose={close} onDone={async (x, amount) => { close(); onChange(x); await onSent(x, amount); }} />}
      {sheet === 'cancel' && b && <CancelBooking booking={b} onClose={close} onDone={(x) => { close(); onChange(x); }} />}
      {sheet === 'undo' && b && <AskReason title={`Undo · ${STATE[b.state].word}`} button="Undo" onClose={close} onSave={async (reason) => { const x = await bookingAct('undo', customer.id, { state: b.state, reason }); close(); onChange(x); }} />}
    </section>
  );
}
