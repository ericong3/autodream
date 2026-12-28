// Accounting > General expenses: money out that was not for a car, month by month, from the
// Director's Tally answers (Money out > General). Total of the month, the months side by side,
// and each group with its payments. Answers only: these are not in the books until they are rebuilt.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { claimRequest } from '../lib/paymentClaims';
import { loadLines } from '../lib/bankCheckLines';
import { generalByMonth, outMonths, type OutAnswer, type OutLine } from '../lib/tallyOut';
import './tally.css';

const rm = (c: number) => formatCents(Math.abs(c)).replace('RM ', '');
const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });

export default function GeneralExpenses({ onTally }: { onTally: () => void }) {
  const me = useStore((s) => s.currentUser);
  const ansQ = useInvestorQuery(me ? `tally-out:${me.id}` : null, () => claimRequest<{ answers: OutAnswer[] }>('out_list'));
  const linesQ = useInvestorQuery(me ? `tally-lines:${me.id}` : null, async () => { const r = await loadLines(); return [...r.history, ...r.lines]; });
  const months = useMemo(() => outMonths(new Date().toISOString().slice(0, 10)), []);
  const [month, setMonth] = useState('');
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  const lines = useMemo(() => new Map<string, OutLine>((linesQ.data ?? []).filter((l) => l.cents < 0).map((l) => {
    const d = l.details as { who?: string };
    return [l.id, { id: l.id, date: l.date, cents: -l.cents, text: l.text, who: typeof d.who === 'string' && d.who.trim() ? d.who.trim() : undefined }];
  })), [linesQ.data]);
  const byMonth = useMemo(() => generalByMonth(ansQ.data?.answers ?? [], lines), [ansQ.data, lines]);
  const totalOf = (m: string) => [...(byMonth.get(m)?.values() ?? [])].flat().reduce((s, x) => s + x.cents, 0);

  // Open on the newest month that has general expenses.
  useEffect(() => {
    if (month || !ansQ.data || !linesQ.data) return;
    setMonth([...months].reverse().find((m) => byMonth.has(m)) ?? months[months.length - 1]);
  }, [month, ansQ.data, linesQ.data, months, byMonth]);

  if (ansQ.error) return <div className="tl"><p className="tl-err" role="alert">{ansQ.error.message}</p></div>;
  if (!ansQ.data || !linesQ.data || !month) return <div className="tl"><p className="tl-mut tl-center">Loading…</p></div>;

  const groups = [...(byMonth.get(month)?.entries() ?? [])].map(([g, rows]) => ({ g, rows: [...rows].sort((a, b) => a.line.date.localeCompare(b.line.date)), cents: rows.reduce((s, x) => s + x.cents, 0) })).sort((a, b) => b.cents - a.cents);
  const total = groups.reduce((s, g) => s + g.cents, 0), count = groups.reduce((s, g) => s + g.rows.length, 0);
  const i = months.indexOf(month), shown = months.slice(Math.max(0, i - 5), i + 1), most = Math.max(1, ...shown.map(totalOf));
  const move = (d: number) => { const n = months[i + d]; if (n) { setMonth(n); setOpenGroup(null); } };

  return <div className="tl tl-ge">
    <div className="tl-gtop">
      <div className="tl-mnav">
        <button type="button" className="tl-glass tl-arr" aria-label="Previous month" disabled={i <= 0} onClick={() => move(-1)}>‹</button>
        <span className="tl-mname">{monthName(month)}</span>
        <button type="button" className="tl-glass tl-arr" aria-label="Next month" disabled={i >= months.length - 1} onClick={() => move(1)}>›</button>
      </div>
    </div>
    <div className="tl-left"><b>{rm(total)}</b><span>{count} payment{count === 1 ? '' : 's'} · {monthName(month)}</span></div>
    <div className="tl-bars" aria-hidden="true">{shown.map((m) => <button type="button" key={m} className={m === month ? 'on' : ''} onClick={() => { setMonth(m); setOpenGroup(null); }}>
      <i style={{ height: `${Math.max(4, Math.round(totalOf(m) / most * 56))}px` }} />{monthName(m).slice(0, 3)}</button>)}</div>
    <div className="tl-one">
      {groups.map(({ g, rows, cents }) => {
        const on = openGroup === g;
        return <div key={g} className="tl-glass tl-geg">
          <button type="button" aria-expanded={on} onClick={() => setOpenGroup(on ? null : g)}>
            <span><b>{g}</b><small>{rows.length} payment{rows.length === 1 ? '' : 's'}</small></span><span className="tl-a">{rm(cents)} {on ? '▴' : '▾'}</span>
          </button>
          {on && <div className="tl-gein">{rows.map(({ line, note, cents: c }) => <div key={line.id}>
            <span>{day(line.date)} · <small>{line.who ?? line.text.slice(0, 40)}{note ? ` · “${note}”` : ''}{c !== line.cents ? ` · part of ${rm(line.cents)}` : ''}</small></span><span>{rm(c)}</span>
          </div>)}</div>}
        </div>;
      })}
      {!groups.length && <p className="tl-mut tl-center">None yet in {monthName(month)}</p>}
      <p className="tl-mut tl-center tl-small-note">From your Tally answers · <button type="button" className="tl-link" onClick={onTally}>Open Tally ›</button></p>
    </div>
  </div>;
}
