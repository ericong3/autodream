// Car page › Bills › Money in & out (Director only): a summary first — money in − money out = left —
// with Money in, Money out and each money-out group folded. Each line shows its bank line from Tally.
import { useMemo, useState } from 'react';
import type { Car } from '../types';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { financeFrom } from '../lib/privateFinance';
import { moneyRequest, type MoneyEntry } from '../lib/moneyReceived';
import { claimRequest } from '../lib/paymentClaims';
import { dealFor } from '../lib/moneyGaps';
import type { InAnswer } from '../lib/tallyIn';
import type { OutAnswer } from '../lib/tallyOut';
import { carTrail, trailLineIds, OUT_GROUPS, type TrailRow } from '../lib/carMoneyTrail';
import './carMoney.css';

const day = (iso: string) => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
const rm = (c: number) => formatCents(c).replace(/^RM\s?/, '');
const sum = (xs: TrailRow[]) => xs.reduce((s, r) => s + r.cents, 0);

function Line({ r }: { r: TrailRow }) {
  const ok = r.state === 'bank';
  const text = r.banks.length
    ? r.banks.map((b) => `✓ bank ${day(b.on)}${r.banks.length > 1 ? ' ' + rm(b.cents) : ''}`).join(' · ') + (r.state === 'part' ? ` · ${rm(r.cents - r.banks.reduce((s, b) => s + b.cents, 0))} no bank line` : '')
    : r.state === 'no_line' ? 'paid · no bank line yet' : 'to pay';
  return <div className="cm-item"><span>{r.title}{r.to ? <em> · {r.to}</em> : null}<small className={ok ? 'cm-ok' : 'cm-wait'}>{text}</small></span><b>{rm(r.cents)}</b></div>;
}

export default function CarMoneyTab({ car, actorId }: { car: Car; actorId: string }) {
  const payments = useStore((s) => s.payments), repairs = useStore((s) => s.repairs), customers = useStore((s) => s.customers);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [missing, setMissing] = useState(false);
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
  const depositCents = useMemo(() => dealFor(car, customers)?.deal.depositCents ?? 0, [car, customers]);
  if (money.error || inQ.error || outQ.error || dates.error) return <p className="text-sm text-red-300">Could not load the money. Reload the page.</p>;
  if (!(money.data && inQ.data && outQ.data && (!ids || dates.data))) return <p className="text-sm text-gray-400">Loading money…</p>;
  const t = carTrail({ car, payments, repairs, entries: money.data.entries, inAnswers: inQ.data.answers, outAnswers: outQ.data.answers, lineDate: (id) => dates.data?.[id], depositCents });
  const flip = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const dot = (xs: TrailRow[]) => <i className={`cm-dot ${xs.every((r) => r.state === 'bank') ? 'g' : 'o'}`} />;
  const head = (k: string, label: string, n: number, cents: number, out: boolean) =>
    <button type="button" className="cm-line" aria-expanded={!!open[k]} onClick={() => flip(k)}>
      <i className={`cm-chev${open[k] ? ' on' : ''}`}>›</i><span className="cm-lab">{label}<small>{n} {n === 1 ? 'payment' : 'payments'}</small></span>
      <span className="cm-amt">{out ? '− ' : ''}{rm(cents)}</span></button>;
  const todo = [...t.ins, ...t.outs].filter((r) => r.state !== 'bank');

  return <div className="cm" aria-label="Money in and out of this car">
    <div className="cm-sum">
      {head('in', 'Money in', t.ins.length, t.inCents, false)}
      {open.in && <div className="cm-kids">{t.ins.length ? t.ins.map((r) => <Line key={r.id} r={r} />) : <p className="cm-none">No money in yet.</p>}</div>}
      {head('out', 'Money out', t.outs.length, t.outCents, true)}
      {open.out && <div className="cm-kids">
        {OUT_GROUPS.map((g) => {
          const xs = t.outs.filter((r) => r.group === g); if (!xs.length) return null;
          const k = 'g:' + g;
          return <div key={g}>
            <button type="button" className="cm-grp" aria-expanded={!!open[k]} onClick={() => flip(k)}>
              <i className={`cm-chev sm${open[k] ? ' on' : ''}`}>›</i><b>{g}</b>{dot(xs)}<span>{rm(sum(xs))}</span></button>
            {open[k] && xs.map((r) => <Line key={r.id} r={r} />)}
          </div>;
        })}
      </div>}
      <div className={`cm-left${t.left < 0 ? ' neg' : ''}`}><div><p>Left on this car</p><strong>{rm(t.left)}</strong></div><p>RM</p></div>
    </div>
    <div className="cm-foot">
      <p><i className="cm-dot g" />{t.withLine} with bank line<i className="cm-dot o" />{t.noLine} no bank line</p>
      {todo.length > 0 && <button type="button" className="cm-go" aria-pressed={missing} onClick={() => setMissing((m) => !m)}>{missing ? 'Hide' : `Show ${todo.length} ›`}</button>}
    </div>
    {missing && <div className="cm-kids cm-todo">{todo.map((r) => <Line key={r.id} r={r} />)}</div>}
  </div>;
}
