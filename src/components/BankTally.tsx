// Accounting > To check > Bank tally (Director). Each money-in line on the bank statement
// next to the money confirmed in the app. The app suggests (same amount, same day); the
// Director ticks and presses Match. A match is saved on the Bank check line (so Bank check
// shows it done); no money moves and the books are not touched (confirming the slip already
// wrote the books). Undo takes the match off the line again.
import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { formatCents, useInvestorQuery } from '../lib/investorFinance';
import { claimRequest, METHOD_LABEL, PIECE_LABEL } from '../lib/paymentClaims';
import { useBankBook } from '../lib/useBankBook';
import { saveLine } from '../lib/bankCheckLines';
import { kindLabel } from '../lib/bankCheckWords';
import type { BankCheckLine } from '../lib/bankCheckMatch';
import { candidates, daysApart, fit, lineGroup, lineHow, lineTitle, moneyWithoutLine, suggest, tallyState, type BankMoney, type LineGroup, type TallyState } from '../lib/bankTally';
import './bankTally.css';

const rm = (c: number) => formatCents(Math.abs(c)).replace('RM ', '');
const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
type Show = 'todo' | 'done' | 'all';
const GROUPS: [LineGroup, string][] = [['customer', 'Customer money'], ['loan', 'Loan money'], ['other', 'Other']];

export default function BankTally({ onClose }: { onClose: () => void }) {
  const me = useStore((s) => s.currentUser);
  const director = me?.role === 'director';
  const book = useBankBook(true);
  const moneyQ = useInvestorQuery(me ? `bank-money:${me.id}` : null, () => claimRequest<{ money: BankMoney[] }>('bank_money'));
  const [group, setGroup] = useState<LineGroup>('customer');
  const [show, setShow] = useState<Show>('todo');
  const [openId, setOpenId] = useState<string | null>(null);
  const [ticks, setTicks] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const one = book.banks.find((b) => b.lines.length) ?? book.banks[0];
  const money = useMemo(() => (moneyQ.data?.money ?? []).filter((m) => !one || m.bankId === one.bank.id), [moneyQ.data, one]);
  const byJournal = useMemo(() => new Map(money.map((m) => [m.journalId, m])), [money]);
  const taken = useMemo(() => new Set([...(one?.matched.values() ?? [])].flat()), [one]);
  const inLines = useMemo(() => (one?.lines ?? []).filter((l) => l.cents > 0).sort((a, b) => a.date.localeCompare(b.date) || (a.details.seq ?? 0) - (b.details.seq ?? 0)), [one]);
  const lastDay = inLines[inLines.length - 1]?.date;
  const stateOf = (l: BankCheckLine): TallyState => tallyState(l, one?.matched.get(l.id));
  const groupOf = (l: BankCheckLine): LineGroup => {
    const ids = one?.matched.get(l.id) ?? [];
    if (ids.some((id) => byJournal.has(id))) return 'customer';
    if (l.details.answer && l.details.answer.kind !== 'ask_slip' && l.details.answer.kind !== 'car_sale' && l.details.answer.kind !== 'booking') return 'other';
    return lineGroup(l.text);
  };
  const isDone = (s: TallyState) => s === 'tally' || s === 'elsewhere';
  const lines = inLines.filter((l) => groupOf(l) === group);
  const shown = lines.filter((l) => show === 'all' || (show === 'done') === isDone(stateOf(l)));
  const count = (g: LineGroup) => inLines.filter((l) => groupOf(l) === g && !isDone(stateOf(l))).length;
  // Salesmen's slips only: money keyed on the car without a slip (mostly loan money) comes with the loan step.
  const orphans = moneyWithoutLine(money, taken, lastDay).filter((m) => m.slips.length > 0);
  const inCents = lines.reduce((s, l) => s + l.cents, 0);
  const done = lines.filter((l) => isDone(stateOf(l))).length;

  const nearFor = (l: BankCheckLine) => {
    const own = new Set(one?.matched.get(l.id) ?? []);
    return candidates(l, money, new Set([...taken].filter((id) => !own.has(id))));
  };
  const open = (l: BankCheckLine | null) => {
    setError('');
    if (!l || openId === l.id) { setOpenId(null); return; }
    setOpenId(l.id);
    if (!ticks[l.id]) {
      const own = (one?.matched.get(l.id) ?? []).filter((id) => byJournal.has(id));
      setTicks((t) => ({ ...t, [l.id]: own.length ? own : suggest(l, nearFor(l)) }));
    }
  };
  const tick = (lineId: string, journalId: string) => setTicks((t) => {
    const now = t[lineId] ?? [];
    return { ...t, [lineId]: now.includes(journalId) ? now.filter((x) => x !== journalId) : [...now, journalId] };
  });
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); await book.reload(); }
    catch (e) { setError(e instanceof Error && e.message ? e.message : 'Could not save. Try again.'); }
    finally { setBusy(false); }
  };
  const match = (l: BankCheckLine) => run(async () => {
    const ids = ticks[l.id] ?? [];
    if (!ids.length) throw new Error('Tick the money first.');
    const at = new Date().toISOString();
    await saveLine(l.id, { status: 'matched', details: { ...l.details, done: { how: 'marked', from: 'tally', journalIds: ids, at, by: me!.id } } });
    setOpenId(null);
  });
  const unmatch = (l: BankCheckLine) => run(async () => {
    const { done: _done, ...rest } = l.details;
    await saveLine(l.id, { status: 'unmatched', details: rest });
  });
  const ask = (l: BankCheckLine) => run(() => saveLine(l.id, { details: { ...l.details, answer: { kind: 'ask_slip', at: new Date().toISOString(), by: me!.id } } }));
  const unask = (l: BankCheckLine) => run(async () => { const { answer: _a, ...rest } = l.details; await saveLine(l.id, { details: rest }); });
  const openSlip = (id: string) => {
    const tab = window.open('about:blank', '_blank');
    claimRequest<{ url: string }>('open_slip', { id })
      .then((r) => { if (tab) tab.location.href = r.url; else window.location.assign(r.url); })
      .catch(() => { tab?.close(); setError('Could not open the slip. Try again.'); });
  };
  const bankCheck = (l: BankCheckLine) => `#/bank-check?line=${encodeURIComponent(l.id)}`;

  const moneyRow = (m: BankMoney, l?: BankCheckLine, on?: boolean) => {
    const s = m.slips[0];
    const gap = l ? daysApart(l.date, m.receivedOn) : 0;
    const body = <>
      <span className="bt-w"><b>{m.plate || 'No plate'} · {rm(m.amountCents)}</b>
        <small>{m.carName}{s ? ` · ${PIECE_LABEL[s.piece as keyof typeof PIECE_LABEL] ?? s.piece} · ${METHOD_LABEL[s.method as keyof typeof METHOD_LABEL] ?? s.method}${s.submittedBy ? ` · ${s.submittedBy}` : ''}` : ' · no slip (keyed on the car)'}
          {' · '}{day(m.receivedOn)}{l && gap !== 0 ? ` (${Math.abs(gap)} day${Math.abs(gap) > 1 ? 's' : ''} ${gap > 0 ? 'before' : 'after'})` : ''}{m.slips.length > 1 ? ` · ${m.slips.length} slips` : ''}</small></span>
    </>;
    return <div key={m.journalId} className={`bt-m ${on ? 'on' : ''}`}>
      {l && director ? <label className="bt-tick"><input type="checkbox" checked={!!on} onChange={() => tick(l.id, m.journalId)} aria-label={`${m.plate} ${rm(m.amountCents)}`} />{body}</label> : <div className="bt-tick">{body}</div>}
      {s && <button type="button" className="bt-slip" onClick={() => openSlip(s.id)}>Slip ↗</button>}
    </div>;
  };

  const lineEl = (l: BankCheckLine) => {
    const st = stateOf(l), isOpen = openId === l.id, how = lineHow(l.text);
    const ids = one?.matched.get(l.id) ?? [];
    const near = isOpen ? nearFor(l) : [];
    const picked = (ticks[l.id] ?? []).map((id) => byJournal.get(id)).filter((m): m is BankMoney => !!m);
    const f = fit(l, picked);
    const dot = st === 'tally' || st === 'elsewhere' ? 'g' : st === 'answered' ? 'b' : st === 'auto' ? 'o' : 'r';
    const hint = st === 'tally' ? `Matched · ${ids.map((id) => byJournal.get(id)?.plate ?? '').filter(Boolean).join(', ')}`
      : st === 'elsewhere' ? `Done in Bank check${l.details.answer ? ` · ${kindLabel(l.details.answer.kind)}` : ''}`
      : st === 'auto' ? 'Found by itself (same day) · check and Match'
      : st === 'answered' ? kindLabel(l.details.answer?.kind)
      : '';
    return <div key={l.id} className={`bt-ln ${isOpen ? 'is-open' : ''}`}>
      <button type="button" className="bt-lh" aria-expanded={isOpen} onClick={() => open(l)}>
        <i className={`bt-dot ${dot}`} />
        <span className="bt-w"><b>{lineTitle(l.text)}</b><small>{day(l.date)} · {l.text.replace(/\s+/g, ' ').slice(0, 70)}{hint ? ` · ${hint}` : ''}</small></span>
        <span className="bt-amt">+{rm(l.cents)}</span>
      </button>
      {isOpen && <div className="bt-body">
        {group !== 'customer' || st === 'elsewhere' ? <p className="bt-note">{st === 'elsewhere' ? 'Done in Bank check.' : group === 'loan' ? 'Loan money: next step.' : 'Not customer money.'} <a href={bankCheck(l)}>Open in Bank check</a></p>
          : st === 'tally' ? <>
            {ids.map((id) => byJournal.get(id)).filter((m): m is BankMoney => !!m).map((m) => moneyRow(m))}
            {director && <div className="bt-acts"><span className="bt-fit g">Matched ✓</span><span className="bt-sp" /><button type="button" className="bt-btn" disabled={busy} onClick={() => void unmatch(l)}>Undo match</button></div>}
          </> : <>
            <p className="bt-q">{near.length ? `App money around ${day(l.date)} · tick what this is` : `No app money around ${day(l.date)}`}</p>
            {near.map((m) => moneyRow(m, l, (ticks[l.id] ?? []).includes(m.journalId)))}
            {director && <>
              <div className="bt-acts">
                {f.state !== 'none' && <span className={`bt-fit ${f.state === 'exact' ? 'g' : 'o'}`}>{f.state === 'exact' ? 'Exact ✓' : f.state === 'bank_more' ? `Bank has ${rm(f.diffCents)} more` : `App has ${rm(f.diffCents)} more`}</span>}
                <span className="bt-sp" />
                <button type="button" className="bt-go" disabled={busy || f.state !== 'exact'} onClick={() => void match(l)}>Match</button>
              </div>
              <div className="bt-acts">
                {st === 'answered' && l.details.answer?.kind === 'ask_slip'
                  ? <button type="button" className="bt-btn" disabled={busy} onClick={() => void unask(l)}>Undo "waiting for slip"</button>
                  : st !== 'answered' && <button type="button" className="bt-btn" disabled={busy} onClick={() => void ask(l)}>Waiting for salesman slip</button>}
                {how === 'card' && <a className="bt-btn" href={bankCheck(l)}>Garage money (card swap)</a>}
                <a className="bt-btn" href={bankCheck(l)}>Not customer money</a>
              </div>
              {f.state !== 'none' && f.state !== 'exact' && <p className="bt-will">Match needs the ticks to add up exactly.</p>}
            </>}
          </>}
        {error && <p role="alert" className="bt-err">{error}</p>}
      </div>}
    </div>;
  };

  const loading = (book.loading && !one) || (!moneyQ.data && !moneyQ.error);
  return <div className="bt">
    <header className="bt-head">
      <button type="button" className="bt-back" onClick={onClose}>‹ To check</button>
      <h2>Bank tally</h2>
      <span className="bt-mut">{one ? `${one.bank.name}${lastDay ? ` · to ${day(lastDay)}` : ''}` : ''}</span>
    </header>
    {(book.error || moneyQ.error) && <p role="alert" className="bt-err">{book.error || moneyQ.error?.message} <button type="button" className="bt-link" onClick={() => { void book.reload(); void moneyQ.reload(); }}>Try again</button></p>}
    {loading ? <p className="bt-mut bt-center">Loading…</p> : <>
      <div className="bt-chips">
        {GROUPS.map(([g, name]) => <button key={g} type="button" className={`bt-chip ${group === g ? 'on' : ''}`} aria-pressed={group === g} onClick={() => { setGroup(g); setOpenId(null); }}>{name} · {count(g)}</button>)}
        <span className="bt-chip soon">Money out · later</span>
      </div>
      <div className="bt-tiles">
        <div className="bt-g bt-tile"><span>In the bank</span><b>{rm(inCents)}</b></div>
        <div className="bt-g bt-tile"><span><i className="bt-dot g" />Done</span><b>{done}</b></div>
        <div className="bt-g bt-tile"><span><i className="bt-dot r" />To do</span><b>{lines.length - done}</b></div>
        {group === 'customer' && <div className="bt-g bt-tile"><span><i className="bt-dot o" />Slips, no bank line</span><b>{orphans.length}</b></div>}
      </div>
      <div className="bt-chips">
        {(['todo', 'done', 'all'] as Show[]).map((s) => <button key={s} type="button" className={`bt-chip ${show === s ? 'on' : ''}`} aria-pressed={show === s} onClick={() => setShow(s)}>
          {s === 'todo' ? 'To do' : s === 'done' ? 'Done' : 'All'} · {s === 'all' ? lines.length : s === 'done' ? done : lines.length - done}</button>)}
      </div>
      <div className={`bt-cols ${group === 'customer' ? '' : 'one'}`}>
        <div className="bt-g bt-list">{shown.length ? shown.map(lineEl) : <p className="bt-mut bt-center">{show === 'todo' ? 'All done ✓' : 'Nothing here'}</p>}</div>
        {group === 'customer' && <aside className="bt-g bt-side" aria-label="App money with no bank line">
          <p className="bt-sideh"><i className="bt-dot o" />Slips, not in this bank · {orphans.length}</p>
          <p className="bt-mut bt-small">Confirmed salesman slips with no matching bank line yet (to {lastDay ? day(lastDay) : '—'}). Card money may be in the garage account.</p>
          {orphans.map((m) => moneyRow(m))}
          {!orphans.length && <p className="bt-mut bt-small">None ✓</p>}
        </aside>}
      </div>
      <p className="bt-foot">Ticks only until Match · Undo stays possible</p>
    </>}
  </div>;
}
