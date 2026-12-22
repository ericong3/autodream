// Bank statement (Director): every bank line, what the app says it is, what it is linked to,
// and its trail. Look only: answering is done in Tally (a button takes you there).
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { claimRequest, type PaymentClaim } from '../lib/paymentClaims';
import { loadLines } from '../lib/bankCheckLines';
import type { OutAnswer } from '../lib/tallyOut';
import type { InAnswer } from '../lib/tallyIn';
import type { TallyMark } from '../lib/tally';
import { statementMonths, statementRows, type Row, type RowState } from '../lib/bankStatement';
import '../components/bankStatement.css';

const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });
const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-MY', { month: 'short', year: '2-digit' });
type Filter = 'all' | 'open' | 'problem';

export default function BankStatement({ embedded = false }: { embedded?: boolean }) {
  const me = useStore((s) => s.currentUser);
  const cars = useStore((s) => s.cars), payments = useStore((s) => s.payments), repairs = useStore((s) => s.repairs);
  const loaded = useStore((s) => s.phase2Loaded && s.financeLoaded);
  const linesQ = useInvestorQuery(me ? `tally-lines:${me.id}` : null, async () => { const r = await loadLines(); return [...r.history, ...r.lines]; });
  const outQ = useInvestorQuery(me ? `tally-out:${me.id}` : null, () => claimRequest<{ answers: OutAnswer[]; heldTies?: { outId: string; inId: string; cents: number }[] }>('out_list'));
  const inQ = useInvestorQuery(me ? `tally-in-other:${me.id}` : null, () => claimRequest<{ answers: InAnswer[]; receiptLines: string[] }>('oin_list'));
  const recQ = useInvestorQuery(me ? `tally:${me.id}` : null, () => claimRequest<{ claims: PaymentClaim[]; marks: TallyMark[] }>('tally'));
  const [month, setMonth] = useState(''), [filter, setFilter] = useState<Filter>('all'), [q, setQ] = useState(''), [open, setOpen] = useState<string | null>(null);

  const rows = useMemo<Row[]>(() => {
    if (!linesQ.data || !outQ.data || !inQ.data || !recQ.data) return [];
    const costIds = new Map<string, string[]>();
    for (const r of repairs) costIds.set(r.carId, [...(costIds.get(r.carId) ?? []), 'rep:' + r.id]);
    const lines = linesQ.data.map((l) => { const d = l.details as { who?: string; memo?: string }; return { id: l.id, date: l.date, cents: l.cents, text: [l.text, d.memo].filter((x) => typeof x === 'string' && x.trim()).join(' '), who: typeof d.who === 'string' ? d.who.trim() : undefined }; });
    return statementRows({
      lines, outs: outQ.data.answers, ins: inQ.data.answers, marks: recQ.data.marks, heldTies: outQ.data.heldTies,
      claims: recQ.data.claims.map((c) => ({ id: c.id, carId: c.carId, carPlate: c.carPlate })),
      payments: payments.map((p) => ({ id: p.id, type: p.type, status: p.status, amount: p.amount, carId: p.carId, recipientName: p.recipientName, description: p.description })),
      cars: cars.map((c) => ({ id: c.id, plate: (c.carPlate ?? '').toUpperCase(), name: [c.make, c.model, c.year].filter(Boolean).join(' '), purchaseCents: Math.round((c.purchasePrice || 0) * 100),
        costIds: [...(c.miscCosts ?? []).map((m) => 'cost:' + m.id), ...(costIds.get(c.id) ?? [])] })),
    }).sort((a, b) => a.date.localeCompare(b.date));
  }, [linesQ.data, outQ.data, inQ.data, recQ.data, payments, cars, repairs]);

  const months = useMemo(() => statementMonths(rows), [rows]);
  const m = month && months.includes(month) ? month : months[months.length - 1] ?? '';
  const inMonth = useMemo(() => rows.filter((r) => r.date.startsWith(m)), [rows, m]);
  const monthState = (mm: string): RowState => { const xs = rows.filter((r) => r.date.startsWith(mm)); return xs.some((r) => r.state === 'problem') ? 'problem' : xs.some((r) => r.state === 'open') ? 'open' : 'ok'; };
  const count = (s: RowState) => inMonth.filter((r) => r.state === s).length;
  const words = q.trim().toLowerCase();
  const shown = inMonth.filter((r) => (filter === 'all' || r.state === filter) && (!words || `${r.text} ${r.says} ${r.linked} ${(Math.abs(r.cents) / 100).toFixed(2)}`.toLowerCase().includes(words)));
  const inCents = inMonth.filter((r) => r.cents > 0).reduce((s, r) => s + r.cents, 0), outCents = inMonth.filter((r) => r.cents < 0).reduce((s, r) => s - r.cents, 0);
  const error = linesQ.error || outQ.error || inQ.error || recQ.error;
  const loading = !error && (!loaded || !linesQ.data || !outQ.data || !inQ.data || !recQ.data);
  const tallyLink = (r: Row) => `/finance?tab=check&see=${r.cents < 0 ? 'tally-out' : 'tally-other'}`;

  return (
    <div className="bs">
      {!embedded && <h1>Bank statement</h1>}
      {error ? <p className="bs-err">Could not load. Refresh the page.</p> : loading ? <p className="bs-empty">Loading…</p> : !rows.length ? <p className="bs-empty">No bank lines yet.</p> : (
        <div className="bs-glass">
          <div className="bs-bar">
            <div className="bs-months">{months.map((x) => <button key={x} type="button" className={`bs-chip ${x === m ? 'on' : ''}`} onClick={() => { setMonth(x); setOpen(null); }}><span className={`bs-dot ${monthState(x)}`} />{monthName(x)}</button>)}</div>
          </div>
          <div className="bs-bar">
            <button type="button" className={`bs-chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>All {inMonth.length}</button>
            <button type="button" className={`bs-chip ${filter === 'open' ? 'on' : ''}`} onClick={() => setFilter('open')}><span className="bs-dot open" />Not linked {count('open')}</button>
            <button type="button" className={`bs-chip ${filter === 'problem' ? 'on' : ''}`} onClick={() => setFilter('problem')}><span className="bs-dot problem" />Problem {count('problem')}</button>
            <span className="bs-sp" />
            <input className="bs-search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          </div>
          <p className="bs-sum"><span>In <b>{formatCents(inCents)}</b></span><span>Out <b>{formatCents(outCents)}</b></span><span><span className="bs-dot ok" /> <b>{count('ok')}</b> linked</span></p>
          <div className="bs-row bs-head" role="presentation"><span className="d">Date</span><span className="t">Bank line</span><span className="bs-amt">Amount</span><span className="s">The app says</span><span>Linked to</span></div>
          {!shown.length && <p className="bs-empty">{filter === 'all' ? 'Nothing here.' : 'None ✓'}</p>}
          {shown.map((r) => (
            <div key={r.id}>
              <button type="button" className={`bs-row ${open === r.id ? 'sel' : ''}`} aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                <span className="d bs-mut">{day(r.date)}</span>
                <span className="t bs-cut" title={r.text}>{r.text || '—'}</span>
                <span className={`bs-amt ${r.cents > 0 ? 'bs-in' : ''}`}>{r.cents < 0 ? '−' : '+'}{formatCents(Math.abs(r.cents))}</span>
                <span className={`s bs-cut ${r.state === 'open' && !r.linked ? 'bs-mut' : ''}`}>{r.says}</span>
                <span className="bs-link"><span className={`bs-dot ${r.state}`} /><span className="bs-cut">{r.state === 'ok' ? r.linked || '—' : r.why ?? (r.linked || r.says)}</span></span>
              </button>
              {open === r.id && (
                <div className="bs-trail">
                  {r.trail.map((s, i) => (
                    <div key={i} className="bs-step"><span className="k">{s.k}</span><span className={`bs-dot ${s.state}`} /><span>{s.carId ? <Link to={`/${cars.find((c) => c.id === s.carId)?.status === 'delivered' ? 'history' : 'inventory'}/${s.carId}`} className="hover:text-[#EAB820]">{s.text}</Link> : s.text}</span></div>
                  ))}
                  <Link to={tallyLink(r)} className={r.state === 'ok' ? 'bs-ghost' : 'bs-go'}>{r.state === 'ok' ? 'See in Tally' : 'Answer in Tally'}</Link>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
