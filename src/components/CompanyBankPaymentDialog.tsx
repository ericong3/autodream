import { useState } from 'react';
import { useStore } from '../store';
import type { Payment } from '../types';
import { companyBankRequest, paymentBalanceCents, type CompanyBankSave } from '../lib/companyBankPayments';
import { uploadCompanyEvidence } from '../lib/companyEvidence';
import { useInvestorQuery, parseRinggit, formatCents, InvestorFinanceError, type Bank } from '../lib/investorFinance';
import { BankPaymentFields, bankPaymentReady, emptyBankPayment, CashConfirm, type PendingConfirm } from './InvestorFinanceCar';
import Modal from './Modal';
import CompanyPanelApproval from './CompanyPanelApproval';
import PayFromBank from './PayFromBank';

type Intent = { requestId: string; bankAccountId: string; bankReference: string; paidOn: string; notes: string; allocations: { paymentId: string; amountCents: number; documentId: string }[]; beforeOpening?: boolean };
// Salary can share one bank payment with staff members' own car pay
// (commission, intake bonus, sourcing), so a whole month is paid on one slip.
const SALARY_TYPES = ['salary', 'allowance', 'campaign_bonus'];
const STAFF_PAY_TYPES = ['salesman_commission', 'intake_bonus', 'source_commission'];
export const mixesSalaryWithOtherBills = (payments: Payment[]) =>
  payments.some((p) => SALARY_TYPES.includes(p.type))
  && payments.some((p) => !SALARY_TYPES.includes(p.type) && !(STAFF_PAY_TYPES.includes(p.type) && p.recipientType === 'user'));

export default function CompanyBankPaymentDialog({ payments: allPayments, actorId, onClose, title = 'Record bank payment' }: { payments: Payment[]; actorId: string; onClose: () => void; title?: string }) {
  // Every item is ticked. Untick some when this transfer paid only part of the
  // month; the rest stays to pay with the next slip.
  const [picked, setPicked] = useState<Set<string>>(() => new Set(allPayments.map((p) => p.id)));
  const payments = allPayments.filter((p) => picked.has(p.id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const key = `autodream-company-bank-payment:${actorId}`;
  const read = (): Intent | null => { try { const v = JSON.parse(sessionStorage.getItem(key) || 'null'); return v?.requestId && Array.isArray(v.allocations) ? v : null; } catch { return null; } };
  const [pending, setPending] = useState<Intent | null>(read), [payment, setPayment] = useState(emptyBankPayment), [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null), [amount, setAmount] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const banks = useInvestorQuery<{ banks: Bank[] }>(`company-banks:${actorId}`, () => companyBankRequest('banks'));
  const [approvedPanels,setApprovedPanels]=useState<Record<string,boolean>>({});
  const panelReady=payments.filter(p=>p.type==='panel_charge').every(p=>approvedPanels[p.id]);
  const total = payments.reduce((sum, p) => sum + paymentBalanceCents(p), 0);
  const cents = amount ? parseRinggit(amount) : total;
  const mixedPayroll = mixesSalaryWithOtherBills(payments);
  // Director: pay by picking the bank statement line (same as answering it in Tally), or with a bank slip.
  const director = useStore((s) => s.currentUser?.role === 'director');
  const canBank = director && !pending && !mixedPayroll && payments.length > 0 && !payments.some((p) => p.type === 'panel_charge');
  const [mode, setMode] = useState<'bank' | 'slip'>('bank');
  const fromBank = canBank && mode === 'bank';
  const bank = banks.data?.banks.find((b) => b.id === payment.bankAccountId);
  const beforeOpening = !!bank && /^\d{4}-\d{2}-\d{2}$/.test(payment.paidOn) && payment.paidOn < bank.openingDate;
  const openingLabel = bank ? new Date(bank.openingDate + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const ready = panelReady && !busy && !mixedPayroll && !!file && !!cents && cents <= total && bankPaymentReady(payment) && !!banks.data?.banks.some((b) => b.id === payment.bankAccountId);
  const save = async () => {
    setBusy(true); setError('');
    try {
      if (useStore.getState().currentUser?.id !== actorId) throw new Error('Your account changed. Reopen this payment.');
      let intent = read();
      if (!intent) {
        if (!ready || !file || !cents) throw new Error('Check the bank and receipt first.');
        const allocations: Intent['allocations'] = [];
        for (const p of payments) {
          const d = await uploadCompanyEvidence(p.id, 'payment', file);
          if (useStore.getState().currentUser?.id !== actorId) throw new Error('Your account changed. Reopen this payment.');
          allocations.push({ paymentId: p.id, amountCents: payments.length === 1 && !beforeOpening ? cents : paymentBalanceCents(p), documentId: d.document.documentId });
        }
        intent = { requestId: 'company_bank_' + crypto.randomUUID(), ...payment, notes, allocations, ...(beforeOpening ? { beforeOpening: true } : {}) };
        sessionStorage.setItem(key, JSON.stringify(intent)); setPending(intent);
      }
      if (useStore.getState().currentUser?.id !== actorId) throw new Error('Your account changed. Reopen this payment.');
      const { beforeOpening: early, ...body } = intent;
      if (early) {
        // Before the bank's opening date each bill is recorded on its own, all with
        // the same date, reference and slip. A retry repeats the same requests safely.
        for (const [i, a] of body.allocations.entries()) {
          const saved = await companyBankRequest<CompanyBankSave>('record_before_opening', { paymentId: a.paymentId, documentId: a.documentId, bankAccountId: body.bankAccountId, paidOn: body.paidOn, bankReference: body.bankReference, notes: body.notes, requestId: i ? `${body.requestId}_${i}` : body.requestId });
          useStore.getState().applyCompanyBankPayment(actorId, saved);
        }
      } else {
        useStore.getState().applyCompanyBankPayment(actorId, await companyBankRequest<CompanyBankSave>('record', body));
      }
      sessionStorage.removeItem(key); setPending(null); if (useStore.getState().currentUser?.id === actorId) onClose();
    } catch (e) {
      if (e instanceof InvestorFinanceError && !e.retryable && e.code !== 'REQUEST_CHANGED') { sessionStorage.removeItem(key); setPending(null); }
      setError(e instanceof Error ? e.message : 'Could not record payment.');
    } finally { setBusy(false); }
  };
  return <Modal isOpen title={title} onClose={onClose}>
    <div className="space-y-4">
      <p className="text-sm text-white">{formatCents(total)} in this transfer{allPayments.length > 1 ? ` · ${payments.length} of ${allPayments.length} items` : ''}</p>
      {allPayments.length > 1 && <ul aria-label="Bills in this payment" className="max-h-48 overflow-y-auto rounded-lg border border-white/[0.06] divide-y divide-white/[0.04] text-xs">{allPayments.map((p) => <li key={p.id}><label className="flex items-center justify-between gap-3 px-3 py-2 cursor-pointer"><span className="flex items-center gap-2 min-w-0"><input type="checkbox" className="shrink-0 accent-[#EAB820]" checked={picked.has(p.id)} disabled={!!pending || busy} onChange={() => toggle(p.id)} aria-label={`Pay ${p.description || p.recipientName}`} /><span className={`truncate ${picked.has(p.id) ? 'text-gray-300' : 'text-gray-500 line-through'}`}>{p.description || p.recipientName}</span></span><span className="shrink-0 text-gray-400 tabular-nums">{formatCents(paymentBalanceCents(p))}</span></label></li>)}</ul>}
      {allPayments.length > 1 && payments.length < allPayments.length && <p className="text-xs text-amber-300">{formatCents(allPayments.reduce((s, p) => s + paymentBalanceCents(p), 0) - total)} stays to pay with the next slip.</p>}
      {payments.filter(p=>p.type==='panel_charge').map(p=><CompanyPanelApproval key={actorId+':'+p.id} paymentId={p.id} actorId={actorId} onApproved={()=>setApprovedPanels(old=>old[p.id]?old:{...old,[p.id]:true})}/>)}
      {(error || banks.error) && <p role="alert" className="text-xs text-red-400">{error || banks.error?.message}</p>}
      {mixedPayroll && <p role="alert" className="text-xs text-amber-300">Salary can share a payment with staff commission only. Pay other bills separately.</p>}
      {canBank && <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white/5" role="tablist">
        {(['bank', 'slip'] as const).map((m) => <button type="button" role="tab" aria-selected={mode === m} key={m} onClick={() => setMode(m)} className={`py-2 rounded-xl text-sm ${mode === m ? 'bg-white/[0.12] text-white font-semibold' : 'text-gray-400'}`}>{m === 'bank' ? 'From bank statement' : 'Bank slip'}</button>)}
      </div>}
      {fromBank ? <PayFromBank key={payments.map((p) => p.id).join(',')} actorId={actorId} bills={payments.map((p) => ({ id: p.id, cents: paymentBalanceCents(p) }))} onDone={onClose} />
      : pending ? <div className="space-y-3"><p className="text-xs text-amber-300">An earlier payment save is waiting. Retry it before recording another payment.</p><p className="text-xs text-gray-400">{formatCents(pending.allocations.reduce((s, a) => s + a.amountCents, 0))} · {pending.paidOn} · {pending.bankReference}</p><button type="button" className="btn-gold px-4 py-2 rounded-lg text-xs" disabled={busy} onClick={() => void save()}>{busy ? 'Checking…' : 'Retry original payment'}</button></div> : <>
        <BankPaymentFields banks={banks.data?.banks ?? []} value={payment} onChange={setPayment} />
        {bank && /^\d{4}-\d{2}-\d{2}$/.test(payment.paidOn) && !beforeOpening && <p className="text-xs text-emerald-300">On your {bank.name} statement · paid out of {bank.name} on {new Date(payment.paidOn + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}</p>}
        {beforeOpening && <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200 space-y-1"><p className="font-semibold">Before {openingLabel} · not on your {bank?.name} statement</p><p>It is already in the starting balance, so nothing is taken from {bank?.name} again. Each ticked item is marked as paid with this slip and date.</p></div>}
        {payments.length === 1 && !beforeOpening && !['salary', 'allowance', 'campaign_bonus'].includes(payments[0].type) && <label className="block text-xs text-gray-400">Amount paid (RM)<input className="input block w-full rounded-lg px-3 py-2 mt-1 text-sm" inputMode="decimal" placeholder={(total / 100).toFixed(2)} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>}
        <label className="block text-xs text-gray-400">Bank receipt (required){payments.length > 1 && <span className="block text-gray-500">The same slip is saved on all {payments.length} items.</span>}<input type="file" accept="image/png,image/jpeg,application/pdf" className="block mt-2 text-xs" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label className="block text-xs text-gray-400">Note (optional)<input className="input block w-full rounded-lg px-3 py-2 mt-1 text-sm" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <p className="text-xs text-gray-500">This records money already paid. Any unpaid balance stays open.</p>
        <button type="button" className="btn-gold px-4 py-2 rounded-lg text-sm disabled:opacity-40" disabled={!ready} onClick={() => setConfirm(beforeOpening ? { title: `Mark as paid before ${openingLabel}?`, label: 'Mark as paid', message: `${formatCents(total)} paid on ${payment.paidOn}, before the bank's starting balance. No bank money moves. This cannot be undone.`, go: () => void save() } : { title: 'Record this bank payment?', label: 'Record payment', message: `${formatCents(cents)} paid from the selected company bank. The receipt and accounting entry will be saved together.`, go: () => void save() })}>{busy ? 'Saving…' : beforeOpening ? 'Mark as paid before ' + openingLabel : 'Record payment'}</button>
      </>}
    </div>
    <CashConfirm confirm={confirm} onClose={() => setConfirm(null)} />
  </Modal>;
}
