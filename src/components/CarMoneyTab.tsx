// Car page › Money tab (Director only): every money in and out of this car with its bank lines,
// and what is left on the car (bank lines only).
import { useMemo } from 'react';
import type { Car } from '../types';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { financeFrom } from '../lib/privateFinance';
import { moneyRequest, type MoneyEntry } from '../lib/moneyReceived';
import { claimRequest } from '../lib/paymentClaims';
import type { InAnswer } from '../lib/tallyIn';
import type { OutAnswer } from '../lib/tallyOut';
import { carTrail, trailLineIds, type TrailRow } from '../lib/carMoneyTrail';

const day = (iso: string) => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';

export default function CarMoneyTab({ car, actorId }: { car: Car; actorId: string }) {
  const payments = useStore((s) => s.payments), repairs = useStore((s) => s.repairs);
  const money = useInvestorQuery<{ entries: MoneyEntry[] }>(`money-received:${actorId}:${car.id}`, () => moneyRequest('list', { carId: car.id }));
  const inQ = useInvestorQuery<{ answers: InAnswer[] }>(`tally-in-other:${actorId}`, () => claimRequest('oin_list'));
  const outQ = useInvestorQuery<{ answers: OutAnswer[] }>(`tally-out:${actorId}`, () => claimRequest('out_list'));
  const billIds = useMemo(() => new Set(['buy:' + car.id, ...payments.filter((p) => p.carId === car.id).map((p) => p.id),
    ...(car.miscCosts ?? []).map((m) => 'cost:' + m.id), ...repairs.filter((r) => r.carId === car.id).map((r) => 'rep:' + r.id)]), [payments, repairs, car]);
  const ids = inQ.data && outQ.data ? trailLineIds(car.id, car, inQ.data.answers, outQ.data.answers, billIds).join(',') : '';
  const dates = useInvestorQuery<Record<string, string>>(ids ? `tally-line-dates:${ids}` : null, async () => {
    const { data, error } = await financeFrom('bank_transactions').select('id,txn_date').in('id', ids.split(','));
    if (error) throw new Error(error.message);
    return Object.fromEntries(((data ?? []) as { id: string; txn_date: string }[]).map((x) => [x.id, String(x.txn_date).slice(0, 10)]));
  });
  const ready = money.data && inQ.data && outQ.data && (!ids || dates.data);
  if (money.error || inQ.error || outQ.error || dates.error) return <p className="text-sm text-red-300">Could not load the money. Reload the page.</p>;
  if (!ready) return <p className="text-sm text-gray-400">Loading money…</p>;
  const t = carTrail({ car, payments, repairs, entries: money.data!.entries, inAnswers: inQ.data!.answers, outAnswers: outQ.data!.answers, lineDate: (id) => dates.data?.[id] });
  const total = (rows: TrailRow[]) => rows.reduce((s, r) => s + r.cents, 0);
  const row = (r: TrailRow, out: boolean) => <div key={r.id} className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
    <div className="flex-1 min-w-0"><p className="text-sm text-white truncate">{r.title}{r.to ? <span className="text-gray-400"> · {r.to}</span> : null}</p>
      <p className={`text-xs ${r.state === 'bank' ? 'text-emerald-300/90' : 'text-[#F3C969]'}`}>
        {r.banks.length ? r.banks.map((b) => `✓ bank ${day(b.on)}${r.banks.length > 1 ? ' ' + formatCents(b.cents) : ''}`).join(' · ') + (r.state === 'part' ? ` · ${formatCents(r.cents - r.banks.reduce((s, b) => s + b.cents, 0))} no bank line` : '')
          : r.state === 'no_line' ? 'paid · no bank line yet' : 'to pay'}</p></div>
    <p className="text-sm text-white whitespace-nowrap">{out ? '− ' : ''}{formatCents(r.cents)}</p>
  </div>;
  return <div className="space-y-2.5" aria-label="Money of this car">
    <div className="flex items-end justify-between gap-3">
      <div><p className="text-xs text-gray-400">Left on this car</p><p className={`text-3xl font-light ${t.left >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatCents(t.left)}</p></div>
      <p className="text-xs text-gray-400 text-right">in − out<br />bank lines only</p>
    </div>
    <p className="text-xs text-gray-400"><span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1.5 align-middle" />{t.withLine} with bank line
      <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 ml-3 mr-1.5 align-middle" />{t.noLine} no bank line</p>
    <div className="flex justify-between text-sm pt-2"><span className="font-semibold text-white">Money in</span><span className="text-gray-300">{formatCents(total(t.ins))}</span></div>
    {t.ins.length ? t.ins.map((r) => row(r, false)) : <p className="text-xs text-gray-400">No money in yet.</p>}
    <div className="flex justify-between text-sm pt-2"><span className="font-semibold text-white">Money out</span><span className="text-gray-300">− {formatCents(total(t.outs))}</span></div>
    {t.outs.length ? t.outs.map((r) => row(r, true)) : <p className="text-xs text-gray-400">No money out yet.</p>}
    <div className="pt-2.5 mt-1 border-t border-white/[0.08] space-y-1 text-sm">
      <div className="flex justify-between"><span className="text-gray-300">In with bank line</span><span className="text-white">{formatCents(t.inBank)}</span></div>
      <div className="flex justify-between"><span className="text-gray-300">Out with bank line</span><span className="text-white">− {formatCents(t.outBank)}</span></div>
      <div className="flex justify-between pt-1"><span className="font-semibold text-white">Left on this car</span><span className={`font-bold ${t.left >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatCents(t.left)}</span></div>
    </div>
  </div>;
}
