// Salesman: cars with customer money not proven yet, from the booking fee on.
// Key what the customer paid (part payments too) with the slip; the Director confirms it.
import { useMemo, useRef, useState } from 'react';
import type { Car, Customer } from '../types';
import { useStore } from '../store';
import { formatCents, parseRinggit, useInvestorQuery } from '../lib/investorFinance';
import { customerMoneyLeft, moneyInCheck } from '../lib/soldCarPage';
import { bookingCustomerOf, bookingDealOf, dealCustomerOf, moneyDealOf } from '../lib/customerMoney';
import { CLAIM_METHODS, METHOD_LABEL, PIECE_LABEL, claimRequest, submitClaim, type ClaimMethod, type ClaimPiece, type MyClaimCar, type PaymentClaim } from '../lib/paymentClaims';
import './carSummary.css';

const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });

export type ProofCar = { car: Car; buyer: string; left: { id: ClaimPiece; label: string; cents: number }[]; leftCents: number; waitingCents: number; claims: PaymentClaim[] };

/** The salesman's cars with customer money still to prove, most urgent first. */
export function proofCars(mine: MyClaimCar[], cars: Car[], customers: Customer[]): ProofCar[] {
  const out: ProofCar[] = [];
  for (const m of mine) {
    const car = cars.find((c) => c.id === m.carId);
    if (!car) continue;
    const customer = dealCustomerOf(car, customers);
    const booked = customer ? undefined : bookingCustomerOf(car, customers);
    const deal = customer ? moneyDealOf(car, customer, false) : booked ? bookingDealOf(booked) : null;
    if (!deal) continue;
    const check = moneyInCheck(deal, m.owed, m.money, !!car.moneyReceived || car.disbursementStatus === 'disbursed');
    const left = customerMoneyLeft(check).map((p) => ({ id: p.id as ClaimPiece, label: p.label, cents: p.cents }));
    const leftCents = left.reduce((s, p) => s + p.cents, 0);
    if (leftCents <= 0) continue;
    const waitingCents = m.claims.filter((k) => k.state === 'waiting').reduce((s, k) => s + k.amountCents, 0);
    out.push({ car, buyer: (customer ?? booked)?.name ?? '', left, leftCents, waitingCents, claims: m.claims });
  }
  const rank = (p: ProofCar) => p.claims.some((k) => k.state === 'sent_back') && p.waitingCents < p.leftCents ? 0 : p.waitingCents < p.leftCents ? 1 : 2;
  return out.sort((a, b) => rank(a) - rank(b) || b.leftCents - a.leftCents);
}

const stateChip = (k: PaymentClaim) => k.state === 'confirmed' ? <span className="cs-chip cs-chip-green">Confirmed</span>
  : k.state === 'sent_back' ? <span className="cs-chip cs-chip-red">Sent back</span> : <span className="cs-chip cs-chip-blue">Waiting for director</span>;

function ProofForm({ item, onSent }: { item: ProofCar; onSent: () => void }) {
  // Prefill what is still to prove: a part payment already sent is taken off.
  const rest = item.leftCents - item.waitingCents;
  const fill = (c: number) => (Math.max(0, Math.min(c, rest)) / 100).toFixed(2);
  const first = item.left[0];
  const [piece, setPiece] = useState<ClaimPiece>(first?.id ?? 'other');
  const [amount, setAmount] = useState(first ? fill(first.cents) : '');
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState<ClaimMethod>('transfer');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const requestId = useRef('claim_' + crypto.randomUUID().replace(/-/g, ''));
  const cents = parseRinggit(amount);
  const ready = !!cents && cents > 0 && !!paidOn && paidOn <= today() && !!file && !busy;
  const pick = (p: { id: ClaimPiece; cents: number }) => { setPiece(p.id); setAmount(fill(p.cents)); };
  const send = async () => {
    if (!ready || !cents || !file) return;
    setBusy(true); setError('');
    try { await submitClaim({ carId: item.car.id, piece, amountCents: cents, paidOn, method, note, requestId: requestId.current }, file); onSent(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not send. Try again.'); }
    finally { setBusy(false); }
  };
  return <div className="space-y-3 pt-3 border-t border-white/[0.08]">
    {item.left.length > 1 && <div role="radiogroup" aria-label="What for" className="flex flex-wrap gap-2">
      {item.left.map((p) => <button key={p.id} type="button" role="radio" aria-checked={piece === p.id} onClick={() => pick(p)}
        className={`rounded-full px-3 min-h-[36px] text-sm border ${piece === p.id ? 'border-[#EAB820] bg-[#EAB820]/15 text-[#F2CF5B]' : 'border-white/10 text-gray-300'}`}>{p.label} · {formatCents(p.cents)}</button>)}
    </div>}
    <div className="grid grid-cols-2 gap-2">
      <label className="block text-xs text-gray-400">Amount (RM)<input className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="block text-xs text-gray-400">Date paid<input type="date" className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
    </div>
    <div role="radiogroup" aria-label="How paid" className="cs-tabs cs-tabs-fill">
      {CLAIM_METHODS.map((m) => <button key={m.id} type="button" role="radio" aria-checked={method === m.id} className="cs-tab" onClick={() => setMethod(m.id)}>{m.label}</button>)}
    </div>
    <label className={`flex items-center justify-between gap-3 rounded-xl border border-dashed px-3 min-h-[48px] cursor-pointer ${file ? 'border-emerald-400/50 text-emerald-200' : 'border-[#EAB820]/50 text-[#F2CF5B]'}`}>
      <span className="text-sm truncate">{file ? file.name : method === 'cash' ? 'Add receipt photo' : 'Add slip photo'}</span>
      <span className="text-xs text-gray-400 flex-shrink-0">{file ? 'Change' : 'Photo or PDF'}</span>
      <input type="file" accept="image/png,image/jpeg,application/pdf" className="sr-only" aria-label="Slip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
    </label>
    <input className="input w-full rounded-lg px-3 py-2 text-sm" placeholder="Note (optional)" aria-label="Note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    <button type="button" className="cs-btn-gold w-full" disabled={!ready} onClick={() => void send()}>{busy ? 'Sending…' : 'Send to director'}</button>
  </div>;
}

export default function ProvePayments({ actorId }: { actorId: string }) {
  const cars = useStore((s) => s.cars);
  const customers = useStore((s) => s.customers);
  const mine = useInvestorQuery<{ cars: MyClaimCar[] }>(`payment-claims-mine:${actorId}`, () => claimRequest('mine'));
  const [open, setOpen] = useState<string | null>(null);
  const list = useMemo(() => proofCars(mine.data?.cars ?? [], cars, customers), [mine.data, cars, customers]);
  const toProve = list.filter((p) => p.waitingCents < p.leftCents).length;
  if (!mine.data && !mine.error) return null;
  return <section className="cs-page cs-glass p-4 sm:p-5 space-y-3" aria-label="Prove payments">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-base font-semibold text-white">Prove payments</h2>
      {list.length > 0 && <span className={`cs-chip ${toProve ? 'cs-chip-gold' : 'cs-chip-blue'}`}>{toProve ? `${toProve} to prove` : 'All sent'}</span>}
    </div>
    {mine.error && <p role="alert" className="text-sm text-red-400">{mine.error.message}</p>}
    {mine.data && list.length === 0 && <p className="text-sm text-gray-400">All customer money proven ✓</p>}
    {list.map((p) => {
      const sentBack = p.claims.filter((k) => k.state === 'sent_back');
      const lastBack = sentBack[sentBack.length - 1];
      const rest = p.leftCents - p.waitingCents;
      const isOpen = open === p.car.id;
      return <div key={p.car.id} className="cs-row">
        <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.car.id)} className="w-full flex items-center gap-3 text-left min-h-[44px]">
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-white truncate">{p.car.carPlate || 'No plate'} · {p.car.make} {p.car.model}</span>
            <span className="block text-xs text-gray-400 truncate">{p.buyer || 'Customer'}{lastBack && rest > 0 ? ' · sent back' : ''}</span>
          </span>
          <span className="text-right flex-shrink-0">
            <span className={`block cs-num text-sm font-semibold ${rest > 0 ? 'text-[#F2CF5B]' : 'text-[#93CDFB]'}`}>{formatCents(rest > 0 ? rest : p.waitingCents)}</span>
            <span className="block text-xs text-gray-400">{rest > 0 ? 'to prove' : 'waiting'}</span>
          </span>
        </button>
        {isOpen && <div className="space-y-2 mt-2">
          {p.claims.slice().reverse().map((k) => <div key={k.id} className="cs-cell flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm text-white flex-1 min-w-[140px]">{PIECE_LABEL[k.piece]} · {METHOD_LABEL[k.method]} · {day(k.paidOn)}</span>
            <span className="cs-num text-sm text-white">{formatCents(k.amountCents)}</span>
            {stateChip(k)}
            {k.state === 'sent_back' && k.reason && <p className="basis-full text-xs text-[#FFB4A8]">{k.reason}</p>}
          </div>)}
          {rest > 0 && <ProofForm key={p.claims.length} item={{ ...p, left: p.left }} onSent={() => void mine.reload()} />}
        </div>}
      </div>;
    })}
  </section>;
}
