// Pay box › From bank statement: pick the money-out line of the month that paid this bill.
// Saves as a Tally answer (Director): the bill is paid on the bank date and the line is done in Tally.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { claimRequest } from '../lib/paymentClaims';
import { loadLines } from '../lib/bankCheckLines';
import type { OutAnswer } from '../lib/tallyOut';
import { billsFor, freeOutLines, monthLines, startMonth } from '../lib/payFromBank';

const monthName = (m: string) => new Date(m + '-01T12:00:00').toLocaleDateString('en-MY', { month: 'short', year: 'numeric' });
const day = (d: string) => new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });
type Paid = { payments?: Record<string, unknown>[]; journals?: Record<string, unknown>[]; cars?: { id: string; misc_costs: unknown }[] };

export default function PayFromBank({ actorId, bills, onDone }: { actorId: string; bills: { id: string; cents: number }[]; onDone: () => void }) {
  const ansQ = useInvestorQuery(`tally-out:${actorId}`, () => claimRequest<{ answers: OutAnswer[] }>('out_list'));
  const linesQ = useInvestorQuery(`tally-lines:${actorId}`, async () => { const r = await loadLines(); return [...r.history, ...r.lines]; });
  const total = bills.reduce((s, b) => s + b.cents, 0);
  const free = useMemo(() => freeOutLines(linesQ.data ?? [], new Set((ansQ.data?.answers ?? []).map((a) => a.lineId))), [linesQ.data, ansQ.data]);
  const months = useMemo(() => [...new Set(free.map((l) => l.date.slice(0, 7)))].sort(), [free]);
  const [month, setMonth] = useState(''), [pick, setPick] = useState(''), [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (!month && free.length) setMonth(startMonth(free, total)); }, [month, free, total]);
  const rows = monthLines(free, month, total);
  const shown = all ? rows : rows.slice(0, 8);
  const line = free.find((l) => l.id === pick);
  const pays = line ? billsFor(line, bills) : null;
  const i = months.indexOf(month);
  const move = (d: number) => { const m = months[i + d]; if (m) { setMonth(m); setPick(''); setAll(false); } };
  const save = async () => {
    if (!line || !pays) return;
    setBusy(true); setError('');
    try {
      const r = await claimRequest<{ answer: OutAnswer } & Paid>('out_mark', { lineId: line.id, kind: 'car', bills: pays });
      useStore.getState().applyTallyPay(actorId, r);
      await Promise.all([ansQ.reload(), linesQ.reload()]);
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not pay.'); } finally { setBusy(false); }
  };

  if (ansQ.error || linesQ.error) return <p role="alert" className="text-xs text-red-400">{(ansQ.error ?? linesQ.error)?.message}</p>;
  if (!ansQ.data || !linesQ.data) return <p className="text-xs text-gray-500">Loading bank lines…</p>;
  if (!free.length) return <p className="text-xs text-gray-500">Every money-out line is already tallied.</p>;
  return <div className="space-y-3" aria-label="Bank statement lines">
    <div className="flex items-center justify-center gap-4">
      <button type="button" aria-label="Previous month" className="w-9 h-9 rounded-xl border border-white/15 bg-white/5 disabled:opacity-30" disabled={i <= 0} onClick={() => move(-1)}>‹</button>
      <div className="text-center"><div className="text-sm text-white">{month ? monthName(month) : '…'}</div><div className="text-[11px] text-gray-500">{rows.length} not tallied</div></div>
      <button type="button" aria-label="Next month" className="w-9 h-9 rounded-xl border border-white/15 bg-white/5 disabled:opacity-30" disabled={i >= months.length - 1} onClick={() => move(1)}>›</button>
    </div>
    <div className="space-y-2" role="radiogroup">
      {shown.map((l) => {
        const on = l.id === pick, same = l.cents === total, ok = !!billsFor(l, bills);
        return <button type="button" role="radio" aria-checked={on} key={l.id} disabled={!ok || busy} onClick={() => setPick(on ? '' : l.id)}
          className={`w-full flex items-center gap-3 text-left rounded-2xl px-3 py-2.5 border transition ${on ? 'border-[#EAB820]/70 bg-[#EAB820]/10' : 'border-white/10 bg-white/[0.03]'} disabled:opacity-40`}>
          <span className={`shrink-0 w-5 h-5 rounded-full grid place-items-center text-[11px] ${on ? 'bg-[#EAB820] text-black' : 'border border-white/35'}`}>{on ? '✓' : ''}</span>
          <span className="flex-1 min-w-0"><span className="block text-sm text-white truncate">{day(l.date)} · {l.who ?? l.text.slice(0, 40)}</span>
            <span className="block text-[11px] text-gray-500 truncate">{!ok ? 'Bigger than this bill · answer it in Tally' : l.cents < total ? `Part of the bill · ${formatCents(total - l.cents)} stays to pay` : same ? <span className="text-emerald-300">Same amount · {l.text}</span> : l.text}</span></span>
          <span className="shrink-0 text-sm text-gray-200 tabular-nums">{formatCents(l.cents)}</span>
        </button>;
      })}
      {!rows.length && <p className="text-xs text-gray-500 text-center">No money out left in {monthName(month)}</p>}
      {!all && rows.length > shown.length && <button type="button" className="w-full text-xs text-gray-400 py-1" onClick={() => setAll(true)}>Show all {rows.length} ›</button>}
    </div>
    {line && pays && <div className="rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.07] px-3 py-2 text-xs text-emerald-100 space-y-1">
      <div className="flex justify-between"><span>● Bill paid on</span><b>{day(line.date)}</b></div>
      <div className="flex justify-between"><span>● Tally · {monthName(line.date.slice(0, 7))}</span><b>line done</b></div>
    </div>}
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    <button type="button" className="btn-gold w-full px-4 py-3 rounded-2xl text-sm disabled:opacity-40" disabled={!pays || busy} onClick={() => void save()}>{busy ? 'Paying…' : line ? `Pay · ${formatCents(line.cents)}` : 'Pick the bank line'}</button>
  </div>;
}
