// Director: customer payments keyed by salesmen, waiting for a double-confirm.
// Confirm records the money in the chosen bank (with the salesman's slip);
// Send back returns it to the salesman with a reason.
import { useState } from 'react';
import { companyBankRequest } from '../lib/companyBankPayments';
import { formatCents, useInvestorQuery, type Bank } from '../lib/investorFinance';
import { METHOD_LABEL, PIECE_LABEL, claimRequest, type PaymentClaim } from '../lib/paymentClaims';
import './carSummary.css';

const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' });
const BANK_KEY = 'claims-last-bank';
const lastBank = () => { try { return localStorage.getItem(BANK_KEY) ?? ''; } catch { return ''; } };

export function ClaimRow({ claim, banks, showCar, onDone }: { claim: PaymentClaim; banks: Bank[]; showCar: boolean; onDone: () => void }) {
  const [picked, setBankId] = useState('');
  const remembered = lastBank();
  // Until one is picked: the bank used last time, or the only bank.
  const bankId = picked || (banks.some((b) => b.id === remembered) ? remembered : banks.length === 1 ? banks[0].id : '');
  const [inBank, setInBank] = useState(claim.paidOn);
  const [back, setBack] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [slip, setSlip] = useState<string | null>(null);
  const act = async (run: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await run(); onDone(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Try again.'); } finally { setBusy(false); }
  };
  const confirm = () => act(async () => {
    await claimRequest('confirm', { id: claim.id, bankAccountId: bankId, ...(inBank !== claim.paidOn ? { receivedOn: inBank } : {}) });
    try { localStorage.setItem(BANK_KEY, bankId); } catch { /* per-viewer convenience only */ }
  });
  const openSlip = async () => {
    setError('');
    try { const r = await claimRequest<{ url: string }>('open_slip', { id: claim.id }); setSlip(r.url); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not open the slip.'); }
  };
  return <div className="cs-row space-y-3">
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
      <div className="min-w-0 flex-1 basis-[180px]">
        {showCar && <p className="text-sm text-white truncate">{claim.carPlate || 'No plate'} · {claim.carName}</p>}
        <p className={showCar ? 'text-xs text-gray-400' : 'text-sm text-white'}>{PIECE_LABEL[claim.piece]} · {METHOD_LABEL[claim.method]} · {day(claim.paidOn)}</p>
        <p className="text-xs text-gray-400">By {claim.submittedBy ?? 'salesman'}{claim.note ? ` · ${claim.note}` : ''}</p>
      </div>
      <p className="cs-num text-lg font-semibold text-white whitespace-nowrap">{formatCents(claim.amountCents)}</p>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      {slip ? <a href={slip} target="_blank" rel="noopener noreferrer" className="cs-btn">Open slip ↗</a>
        : <button type="button" className="cs-btn" onClick={() => void openSlip()}>View slip</button>}
      <label className="text-xs text-gray-400 flex-1 min-w-[150px]">Bank<select aria-label="Bank" className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" value={bankId} onChange={(e) => setBankId(e.target.value)}>
        <option value="">Choose…</option>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label className="text-xs text-gray-400 w-[150px]">In bank on<input type="date" className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" value={inBank} onChange={(e) => setInBank(e.target.value)} /></label>
    </div>
    {back !== null && <input className="input w-full rounded-lg px-3 py-2 text-sm" autoFocus aria-label="Why send back" placeholder="Why? e.g. Slip shows RM 1,800" maxLength={300} value={back} onChange={(e) => setBack(e.target.value)} />}
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    <div className="flex gap-2 justify-end">
      {back === null
        ? <><button type="button" className="cs-btn cs-btn-danger" disabled={busy} onClick={() => setBack('')}>Send back</button>
          <button type="button" className="cs-btn-gold" disabled={busy || !bankId || !inBank} onClick={() => void confirm()}>{busy ? 'Saving…' : 'Confirm'}</button></>
        : <><button type="button" className="cs-btn" disabled={busy} onClick={() => setBack(null)}>Cancel</button>
          <button type="button" className="cs-btn cs-btn-danger" disabled={busy || !back.trim()} onClick={() => void act(() => claimRequest('send_back', { id: claim.id, reason: back.trim() }))}>{busy ? 'Sending…' : 'Send back'}</button></>}
    </div>
  </div>;
}

function useBanks(actorId: string, on: boolean) {
  return useInvestorQuery<{ banks: Bank[] }>(on ? `company-banks:${actorId}` : null, () => companyBankRequest('banks'));
}

/** Dashboard card: every payment waiting for the Director. */
export function ClaimsToConfirm({ actorId, director }: { actorId: string; director: boolean }) {
  const waiting = useInvestorQuery<{ claims: PaymentClaim[] }>(`payment-claims-waiting:${actorId}`, () => claimRequest('waiting'));
  const banks = useBanks(actorId, director);
  const claims = waiting.data?.claims ?? [];
  if (!waiting.data && !waiting.error) return null;
  return <section className="cs-page cs-glass p-4 sm:p-5 space-y-3" aria-label="Payments to confirm">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-base font-semibold text-white">Payments to confirm</h2>
      <span className={`cs-chip ${claims.length ? 'cs-chip-gold' : 'cs-chip-green'}`}>{claims.length ? `${claims.length} waiting` : 'None'}</span>
    </div>
    {(waiting.error || banks.error) && <p role="alert" className="text-sm text-red-400">{waiting.error?.message || banks.error?.message}</p>}
    {claims.length === 0 && !waiting.error && <p className="text-sm text-gray-400">Nothing waiting ✓</p>}
    {claims.map((k) => director
      ? <ClaimRow key={k.id} claim={k} banks={banks.data?.banks ?? []} showCar onDone={() => void waiting.reload()} />
      : <div key={k.id} className="cs-row flex items-center gap-3"><span className="text-sm text-white flex-1 truncate">{k.carPlate} · {PIECE_LABEL[k.piece]} · {k.submittedBy}</span><span className="cs-num text-sm text-white">{formatCents(k.amountCents)}</span></div>)}
  </section>;
}

/** Car page: this car's payments waiting for the Director. */
export function CarClaims({ actorId, carId, onConfirmed }: { actorId: string; carId: string; onConfirmed: () => void }) {
  const list = useInvestorQuery<{ claims: PaymentClaim[] }>(`payment-claims-car:${actorId}:${carId}`, () => claimRequest('list', { carId }));
  const waiting = (list.data?.claims ?? []).filter((k) => k.state === 'waiting' && !k.customerId);
  const banks = useBanks(actorId, waiting.length > 0);
  if (!waiting.length) return null;
  return <div className="space-y-2">
    <p className="text-xs text-[#F2CF5B]">From the salesman · confirm</p>
    {waiting.map((k) => <ClaimRow key={k.id} claim={k} banks={banks.data?.banks ?? []} showCar={false} onDone={() => { void list.reload(); onConfirmed(); }} />)}
  </div>;
}
