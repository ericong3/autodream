import { useEffect, useRef, useState } from 'react';
import CompanyPot from '../components/CompanyPot';
import { companyBankPaymentsEnabled } from '../lib/companyBankPayments';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Link2, Copy, Users, ChevronLeft, Eye, Search } from 'lucide-react';
import { ConsignedTab, InvestorCard, rm } from '../components/InvestorTabs';
import { dealFig, investorCarFig } from '../lib/investorCards';
import { useStore } from '../store';
import { calcCarNetProfitBreakdown } from '../utils/generatePayments';
import InvestorMoneyDocuments, { type MoneyProofSelection } from '../components/InvestorMoneyDocuments';
import InvestorFinanceCar, {
  ActionErrorBox, BankPaymentFields, CarPhoto, CashConfirm, CASH_NOTE, Field, Figure, LoadState, PendingSaves,
  bankPaymentReady, emptyBankPayment, type BankPayment, type PendingConfirm,
} from '../components/InvestorFinanceCar';
import {
  basisPointsLabel, carTitle, entryLabel, formatCents, formatDay, investorRequest, parsePercentToBasisPoints, parseRinggit,
  useInvestorAction, useInvestorQuery, WITHDRAWAL_LABEL,
  type Bank, type InvestorProfile, type InvestorSnapshot, type ProfileList, type CarSummary, type Withdrawal, type WithdrawalDestination,
} from '../lib/investorFinance';

type Act = ReturnType<typeof useInvestorAction>;

export default function InvestorFinanceConsole() {
  const user = useStore((s) => s.currentUser);
  if (!user) return null;
  if (user.role === 'admin') return <AdminCarBills actorId={user.id} />;
  return <DirectorConsole key={user.id} actorId={user.id} canWrite={user.role === 'director'} />;
}

// Admin: record bills and attach receipts for one car only. No balances, salaries or bank statements.
function AdminCarBills({ actorId }: { actorId: string }) {
  const [params,setParams] = useSearchParams();
  const carId = params.get('carId') ?? '';
  const valid = /^[A-Za-z0-9_-]{1,100}$/.test(carId);
  const [page,setPage]=useState(0);
  const choices=useInvestorQuery<{cars:CarSummary[];hasMore:boolean}>(valid?null:actorId+':billing:'+page,()=>investorRequest('car_billing_list',{page}));
  return (
    <div className="space-y-5 max-w-2xl mx-auto">
      <div>
        <h1 className="font-display text-white font-bold text-xl">Investor car bills</h1>
        <p className="text-gray-500 text-sm mt-0.5">Record bills and attach receipts. The Director approves them.</p>
      </div>
      {valid ? <InvestorFinanceCar key={carId} carId={carId} actorId={actorId} mode="admin" onClose={()=>setParams({})} /> : (
        <LoadState loading={choices.loading} error={choices.error} onRetry={()=>void choices.reload()}>
          <div className="space-y-2">{choices.data?.cars.map(car=><button key={car.carId} className="w-full flex items-center gap-3 rounded-xl border border-white/10 p-3 text-left" onClick={()=>setParams({carId:car.carId})}><div className="w-20 shrink-0"><CarPhoto src={car.photo}/></div><div><p className="text-white text-sm">{carTitle(car)}</p><p className="text-gray-500 text-xs">{car.plate}{car.pendingBills?` · ${car.pendingBills} bills waiting`:''}</p></div></button>)}{choices.data&&!choices.data.cars.length&&<p className="py-8 text-gray-500 text-center">No investor cars waiting for bills.</p>}</div>
          <div className="flex gap-3 mt-3">{page>0&&<button className="text-gold-400 text-sm" onClick={()=>setPage(page-1)}>Previous</button>}{choices.data?.hasMore&&<button className="text-gold-400 text-sm" onClick={()=>setPage(page+1)}>More cars</button>}</div>
        </LoadState>
      )}
    </div>
  );
}

function DirectorConsole({ actorId, canWrite }: { actorId: string; canWrite: boolean }) {
  const list = useInvestorQuery<ProfileList>(actorId, () => investorRequest<ProfileList>('list_profiles', {}));
  const [params,setParams]=useSearchParams();
  const requestedCar=params.get('carId');
  const act = useInvestorAction(actorId);
  const [potId, setPotId] = useState<string | null>(null);
  const [view, setView] = useState<'investors' | 'company'>('investors');
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const data = list.data;
  const selected = data?.profiles.find((p) => p.potId === potId) ?? null;
  const banks = data?.banks ?? [];

  const run = async <T,>(slot: string, action: string, body: Record<string, unknown>, label: string) => {
    const result = await act.run<T>(slot, action, body, label);
    if (result) await list.reload();
    return result;
  };
  const retry = async (slot: string) => { if (await act.retry(slot)) await list.reload(); };
  const shared = { act, run, retry, canWrite, banks, setConfirm, errorBox: (slot: string) => <ActionErrorBox error={act.error} slot={slot} onRetry={() => void retry(slot)} onDismiss={act.clearError} /> };

  if(requestedCar&&data?.profiles.some(p=>p.cars.some(c=>c.carId===requestedCar)))return <div className="max-w-3xl mx-auto"><InvestorFinanceCar key={requestedCar} carId={requestedCar} actorId={actorId} mode={canWrite?'director':'viewer'} banks={banks} onClose={()=>setParams({})}/></div>;
  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-white font-bold text-xl">Investor accounts</h1>
          <p className="text-gray-500 text-sm mt-0.5">{canWrite ? 'Record money, cars and profit for each investor.' : 'View only. The Director makes changes.'}</p>
        </div>
        <div className="flex gap-2">
          {canWrite && companyBankPaymentsEnabled && <button type="button" aria-pressed={view==='company'} onClick={() => {setView('company');setPotId(null);}} className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${view==='company'?'bg-gold-500/15 text-gold-300 border-gold-500/40':'text-gray-400 border-obsidian-400/60'}`}>Company pot</button>}
          <button type="button" aria-pressed={view === 'investors'} onClick={() => { setView('investors'); setPotId(null); }} className={`px-3 py-1.5 rounded-full text-xs font-semibold border flex items-center gap-1.5 ${view === 'investors' ? 'bg-gold-500/15 text-gold-300 border-gold-500/40' : 'text-gray-400 border-obsidian-400/60'}`}><Users size={12} />Investors</button>
        </div>
      </div>

      <PendingSaves pending={act.pending.filter(p => p.slot !== 'save_bank')} busy={act.busy} onRetry={(s) => void retry(s)} onDiscard={act.discard} />
      {view==='company' && canWrite && <CompanyPot key={actorId} actorId={actorId} />}

      <LoadState loading={list.loading} error={list.error} onRetry={() => void list.reload()}>
        {data && view === 'investors' && !selected && (
          <>
            <div className="bg-gradient-to-br from-obsidian-800/80 to-obsidian-900/60 border border-gold-500/25 rounded-2xl p-5">
              <p className="text-gold-300 text-xs font-semibold uppercase tracking-wider">Company profit</p>
              <p className="text-white font-display font-bold text-3xl mt-1">{formatCents(data.companyProfitCents)}</p>
              <p className="text-gray-600 text-[11px] mt-1">Company share from cars with Director-confirmed profit.</p>
            </div>
            {canWrite && <CreateProfile {...shared} onCreated={(id) => setPotId(id)} />}
            {data.profiles.length === 0 ? <p className="text-gray-500 text-sm text-center py-8">No investor accounts yet.</p> : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {data.profiles.map((p) => (
                  <button key={p.potId} type="button" onClick={() => setPotId(p.potId)} className="text-left bg-card-gradient border border-obsidian-400/70 rounded-xl p-4 hover:border-gold-500/40 transition-colors space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-white font-semibold text-sm truncate">{p.name}</p>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border ${p.linkedStaffId ? 'text-emerald-300 border-emerald-500/30' : 'text-gray-500 border-obsidian-400/60'}`}>{p.linkedStaffId ? 'Has login' : 'No login yet'}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <Figure label="Available" value={formatCents(p.position.availableCents)} />
                      <Figure label="Cars" value={String(p.cars.filter((c) => c.state !== 'settled').length)} />
                      <Figure label="Requests" value={String(p.withdrawals.filter((w) => w.state === 'requested').length)} tone={p.withdrawals.some((w) => w.state === 'requested') ? 'text-amber-300' : 'text-white'} />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {data && view === 'investors' && selected && <Account key={selected.potId} profile={selected} actorId={actorId} onBack={() => setPotId(null)} onChanged={() => void list.reload()} {...shared} />}
      </LoadState>
      <CashConfirm confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

type Shared = {
  act: Act; canWrite: boolean; banks: Bank[]; setConfirm: (c: PendingConfirm) => void; errorBox: (slot: string) => JSX.Element; retry: (slot: string) => Promise<void>;
  run: <T>(slot: string, action: string, body: Record<string, unknown>, label: string) => Promise<T | null>;
};

function CreateProfile({ act, run, errorBox, onCreated }: Shared & { onCreated: (potId: string) => void }) {
  const [name, setName] = useState('');
  const ok = name.trim().length >= 2;
  return (
    <form className="bg-card-gradient border border-obsidian-400/70 rounded-xl p-4 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault(); if (!ok) return;
      const r = await run<{ profileId: string; potId: string }>('create_profile', 'create_profile', { name: name.trim() }, `New investor · ${name.trim()}`);
      if (r) { setName(''); onCreated(r.potId); }
    }}>
      <div className="flex-1 min-w-[200px]"><Field label="New investor's full name"><input className="input w-full px-3 py-2 rounded-lg text-sm" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field></div>
      <button type="submit" disabled={!ok || act.busy !== null} className="btn-gold text-xs px-4 py-2 rounded-lg flex items-center gap-1.5 disabled:opacity-40"><Plus size={13} />{act.busy === 'create_profile' ? 'Creating…' : 'Create account'}</button>
      <div className="w-full">{errorBox('create_profile')}</div>
    </form>
  );
}

function Account({ profile, actorId, onBack, onChanged, ...shared }: Shared & { profile: InvestorProfile; actorId: string; onBack: () => void; onChanged: () => void }) {
  const { canWrite, banks } = shared;
  const snap = useInvestorQuery<InvestorSnapshot>(`${actorId}:${profile.potId}`, () => investorRequest<InvestorSnapshot>('snapshot', { potId: profile.potId }));
  const deals = useInvestorQuery<{ deals: Deal[] }>(canWrite ? `deals:${actorId}:${profile.potId}` : null, () => investorRequest<{ deals: Deal[] }>('deals_list', { potId: profile.potId }));
  const [openCar, setOpenCar] = useState<string | null>(null);
  const storeCars = useStore((st) => st.cars), customers = useStore((st) => st.customers), repairs = useStore((st) => st.repairs);
  const [tab, setTab] = useState<'mine' | 'consigned'>('mine');
  const [panel, setPanel] = useState<null | 'money' | 'car' | 'out' | 'history' | 'sold'>(profile.withdrawals.some((w) => w.state === 'requested') ? 'out' : null);
  const pos = profile.position;
  const refresh = () => { onChanged(); void snap.reload(); };
  const run = async <T,>(slot: string, action: string, body: Record<string, unknown>, label: string) => { const r = await shared.run<T>(slot, action, body, label); if (r) void snap.reload(); return r; };
  const s = { ...shared, run };

  if (openCar) return (
    <div className="max-w-2xl mx-auto">
      <InvestorFinanceCar key={openCar} carId={openCar} actorId={actorId} mode={canWrite ? 'director' : 'viewer'} banks={banks} onChanged={refresh} onClose={() => setOpenCar(null)} />
    </div>
  );

  const first = profile.name.split(' ')[0] || profile.name;
  const askingOf = (id: string) => { const c = storeCars.find((x) => x.id === id); return c && c.sellingPrice > 0 ? Math.round(c.sellingPrice * 100) : null; };
  const dealRows = (deals.data?.deals ?? []).map((d) => {
    const sc = storeCars.find((c) => c.id === d.carId);
    const done = d.state === 'confirmed';
    return { d, fig: dealFig(sc ? carResultOf(sc, customers, repairs) : null, d.investorBasisPoints, done ? d.shareCents : null, done ? d.profitCents : null) };
  });
  const carRows = profile.cars.map((c) => ({ c, fig: investorCarFig(c, askingOf(c.carId)) }));
  const profitCents = [...dealRows, ...carRows].reduce((sum, r) => sum + (r.fig.sold && r.fig.investorCents ? r.fig.investorCents : 0), 0);
  const openWd = profile.withdrawals.filter((w) => w.state === 'requested' || w.state === 'approved').length;
  const toggle = (p: NonNullable<typeof panel>) => setPanel(panel === p ? null : p);
  const btn = (p: NonNullable<typeof panel>, extra = '') => `it-btn${panel === p ? ' on' : ''}${extra}`;

  return (
    <div className="it">
      <button type="button" onClick={onBack} className="it-back"><ChevronLeft size={14} /> All investors</button>
      <div className="it-glass">
        <div className="it-top">
          <div>
            <p className="it-title">{profile.name}</p>
            <p className="it-who"><i className={`it-dot${profile.linkedStaffId ? ' g' : ''}`} />{profile.linkedStaffId ? 'Can log in' : 'No login yet'}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canWrite && <Link to={`/investor-preview/${profile.potId}`} className="it-btn"><Eye size={13} /> Preview</Link>}
            {canWrite && !profile.linkedStaffId && <Invite potId={profile.potId} {...s} />}
          </div>
        </div>
        {canWrite && <div className="mt-4"><div className="it-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'mine'} className={`it-tab${tab === 'mine' ? ' on' : ''}`} onClick={() => setTab('mine')}>My investment</button>
          <button type="button" role="tab" aria-selected={tab === 'consigned'} className={`it-tab${tab === 'consigned' ? ' on' : ''}`} onClick={() => setTab('consigned')}>Consigned cars</button>
        </div></div>}

        {tab === 'consigned' && canWrite ? <ConsignedTab actorId={actorId} potId={profile.potId} name={profile.name} /> : <>
          <div className="it-hero">
            <div><p className="k">In cars · {carRows.filter((r) => !r.fig.sold).length}</p><p className="v">{rm(pos.investedCents)}</p></div>
            <div><p className="k">{first}'s profit</p><p className="v g">{rm(profitCents)}</p></div>
            <div><p className="k">Can take</p><p className="v">{rm(pos.availableCents)}</p></div>
          </div>
          {(pos.advanceWaitingCents ?? 0) > 0 && <p className="it-note"><i className="it-dot o" />Company paid first <b>RM {rm(pos.advanceWaitingCents)}</b></p>}
          <div className="it-btns">
            {canWrite && <button type="button" className={btn('money', ' main')} onClick={() => toggle('money')}><Plus size={14} />Money in</button>}
            {canWrite && <button type="button" className={btn('car')} onClick={() => toggle('car')}>Add car</button>}
            <button type="button" className={btn('out')} onClick={() => toggle('out')}>Take out{openWd > 0 && <small>{openWd}</small>}</button>
            <button type="button" className={btn('history')} onClick={() => toggle('history')}>History{snap.data && <small>{snap.data.entries.length}</small>}</button>
            {canWrite && dealRows.length > 0 && <button type="button" className={btn('sold')} onClick={() => toggle('sold')}>Sold cars<small>{dealRows.length}</small></button>}
          </div>
          {panel && <div className="it-glass it-panel space-y-3">
            {panel === 'money' && canWrite && <CapitalReceived potId={profile.potId} name={profile.name} {...s} />}
            {panel === 'car' && canWrite && <AllocateCar potId={profile.potId} availableCents={pos.availableCents} name={profile.name} deals={deals} {...s} />}
            {panel === 'out' && (profile.withdrawals.length === 0 ? <p className="text-gray-500 text-xs">No withdrawals.</p> : profile.withdrawals.map((w) => <WithdrawalRow key={w.id} w={w} destination={snap.data?.withdrawalDestinations?.find(d=>d.withdrawalId===w.id)} potId={profile.potId} name={profile.name} {...s} />))}
            {panel === 'history' && <LoadState loading={snap.loading} error={snap.error} onRetry={() => void snap.reload()}>
              {snap.data && (snap.data.entries.length === 0 ? <p className="text-gray-500 text-xs">No money recorded yet.</p> : snap.data.entries.map((e) => (
                <div key={e.id} className="flex justify-between gap-3 text-xs">
                  <span className="text-gray-300">{entryLabel(e.kind)} <span className="text-gray-600">· {formatDay(e.paidOn ?? e.recordedAt)}</span></span>
                  <span className={`font-medium shrink-0 ${e.amountCents >= 0 ? 'text-emerald-400' : 'text-gray-300'}`}>{e.amountCents >= 0 ? '+' : ''}{formatCents(e.amountCents)}</span>
                </div>
              )))}
            </LoadState>}
            {panel === 'sold' && canWrite && <DeliveredCars deals={deals} potId={profile.potId} name={profile.name} {...s} />}
          </div>}

          <div className="it-key" style={{ marginTop: 18 }}><span><i className="t" />{first}</span><span><i className="c" />Company</span><span>Faded = not sold yet</span></div>
          {dealRows.length + carRows.length === 0 ? <p className="it-empty">No cars yet.</p> : (
            <div className="it-grid">
              {dealRows.map(({ d, fig }) => <InvestorCard key={'d' + d.carId} car={{ carId: d.carId, plate: d.plate, title: carTitle(d), photo: d.photo }} fig={fig} name={profile.name} note={d.state === 'confirmed' ? 'final' : 'not final'} onOpen={() => canWrite && setPanel('sold')} />)}
              {carRows.map(({ c, fig }) => <InvestorCard key={c.carId} car={{ carId: c.carId, plate: c.plate, title: carTitle(c), photo: c.photo }} fig={fig} name={profile.name} onOpen={() => setOpenCar(c.carId)} />)}
            </div>
          )}
        </>}
      </div>
    </div>
  );
}

function Invite({ potId, act, run, errorBox }: Shared & { potId: string }) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const slot = `invite:${potId}`;
  if (link) return (
    <div className="w-full sm:w-auto bg-obsidian-800/70 border border-gold-500/25 rounded-lg p-3 space-y-1.5">
      <p className="text-gray-300 text-[11px]">One-time sign-up link. Send it privately to the investor only.</p>
      <div className="flex gap-2">
        <input readOnly data-no-capitalize value={link} className="input flex-1 px-2 py-1.5 rounded text-[11px]" onFocus={(e) => e.target.select()} />
        <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); } }} className="btn-ghost text-[11px] px-2.5 rounded flex items-center gap-1"><Copy size={11} />{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
  return (
    <div className="space-y-1">
      <button type="button" disabled={act.busy !== null} onClick={async () => { const r = await run<{ link: string }>(slot, 'invite_investor', { potId }, 'Investor invite link'); if (r?.link) setLink(r.link); }}
        className="btn-ghost text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5 disabled:opacity-40"><Link2 size={12} />{act.busy === slot ? 'Creating…' : 'Create sign-up link'}</button>
      {errorBox(slot)}
    </div>
  );
}

function CapitalReceived({ potId, name, act, run, banks, setConfirm, errorBox }: Shared & { potId: string; name: string }) {
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState<BankPayment>(emptyBankPayment);
  const cents = parseRinggit(amount), ok = !!cents && bankPaymentReady(pay), slot = `capital:${potId}`;
  return (
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault(); if (!ok || !cents) return;
      setConfirm({ title: 'Record capital received?', label: 'Record capital', message: `Record ${formatCents(cents)} received from ${name} on ${formatDay(pay.paidOn)}. ${CASH_NOTE}`,
        go: async () => { if (await run(slot, 'capital_received', { potId, amountCents: cents, ...pay, bankReference: pay.bankReference.trim() }, `Capital ${formatCents(cents)} · ${name}`)) { setAmount(''); setPay(emptyBankPayment()); } } });
    }}>
      <Field label="Amount received (RM)" hint="Only the amount that actually arrived in the company bank account"><input inputMode="decimal" className="input w-full px-3 py-2 rounded-lg text-sm" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></Field>
      <BankPaymentFields banks={banks} value={pay} onChange={setPay} dateLabel="Date received" />
      <button type="submit" disabled={!ok || act.busy !== null} className="btn-gold text-xs px-4 py-2 rounded-lg disabled:opacity-40">{act.busy === slot ? 'Saving…' : 'Record capital'}</button>
      {errorBox(slot)}
    </form>
  );
}

type Breakdown = { saleCents: number; costOfCarCents: number; expenseCents: number; purchaseCents: number };
type FoundCar = { id: string; make: string; model: string; year: number | null; plate: string | null; photo: string | null; status: string | null; sold: boolean; saleRecorded: boolean; profitCents: number; breakdown: Breakdown; dealPotId: string | null; purchaseCents: number; stockCents: number; blocker: string | null };
type Deal = { carId: string; make: string; model: string; year: number | null; plate: string | null; photo: string | null; status: string | null; sold: boolean; saleRecorded: boolean; profitCents: number; breakdown: Breakdown; investorBasisPoints: number; capitalCents: number; note: string; state: 'draft' | 'confirmed'; estimatedShareCents: number | null; shareCents: number | null; confirmNote: string | null; confirmedAt: string | null };
type DealsQuery = { data: { deals: Deal[] } | null; loading: boolean; error: unknown; reload: () => Promise<void> };
const MOVE_BLOCKER: Record<string, string> = {
  COMPANY_BILLS_UNPAID: 'Has unpaid company bills. Pay them, or mark them paid before the bank start date, first.',
  REPAIR_IN_PROGRESS: 'Has an open repair. Finish or cancel it first.',
  COMPANY_PURCHASE_NOT_RECORDED: 'Purchase not recorded in the accounts yet.',
  PURCHASE_PRICE_REQUIRED: 'Enter the purchase price on the car first.',
  COMPANY_STOCK_REVIEW_REQUIRED: 'Stock value in the accounts is below the purchase price. Check the car first.',
  CAR_NOT_ELIGIBLE: 'This car cannot be allocated (status, trade-in or consignment).',
  ALREADY_INVESTOR_CAR: 'Already an investor car.',
  CONSIGNMENT_CAR: 'Consignment car, not company money.',
  OUTGOING_CONSIGNMENT_CAR: 'Sent out on consignment.',
};

function AllocateCar(props: Shared & { potId: string; availableCents: number; name: string; deals: DealsQuery }) {
  const { potId, name } = props;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<FoundCar[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [chosen, setChosen] = useState<FoundCar | null>(null);
  const ticket = useRef(0);
  useEffect(() => {
    const text = query.trim();
    const mine = ++ticket.current;
    if (text.length < 2) { setResults(null); setSearching(false); setSearchError(''); return; }
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try { const r = await investorRequest<{ cars: FoundCar[] }>('deal_search', { potId, query: text }); if (mine === ticket.current) { setResults(r.cars); setSearchError(''); } }
      catch (e) { if (mine === ticket.current) setSearchError(e instanceof Error ? e.message : 'Could not search.'); }
      finally { if (mine === ticket.current) setSearching(false); }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, potId]);
  const done = () => { setChosen(null); setResults(null); setQuery(''); void props.deals.reload(); };
  if (chosen) return chosen.sold
    ? <DeliveredForm car={chosen} share="40" note="" onDone={done} onCancel={() => setChosen(null)} {...props} />
    : <MoveForm car={chosen} onDone={done} onCancel={() => setChosen(null)} {...props} />;
  return (
    <div className="space-y-3">
      <p className="text-gray-500 text-[11px]">Search any company car bought with {name}'s money. A car in stock moves into {name}'s account with its purchase and costs. A delivered car becomes {name}'s car with its sale result, kept as a draft until you confirm.</p>
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
        <input type="search" autoComplete="off" className="input w-full pl-9 pr-20 py-2 rounded-lg text-sm" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Type plate, make or model, e.g. VLM6465 or Veloz" />
        {searching && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 text-[11px]">Searching…</span>}
      </div>
      {searchError && <p className="text-red-400 text-xs">{searchError}</p>}
      {results && (results.length === 0 ? <p className="text-gray-500 text-xs">No matching company cars.</p> : (
        <div className="grid sm:grid-cols-2 gap-2">
          {results.map((c) => {
            const blocked = c.dealPotId ? (c.dealPotId === potId ? `Already in ${name}'s account` : 'Already in another investor account') : (c.blocker ? (MOVE_BLOCKER[c.blocker] ?? c.blocker) : null);
            return (
              <button key={c.id} type="button" disabled={!!blocked} onClick={() => setChosen(c)} className="flex gap-3 items-center text-left rounded-lg border border-obsidian-400/50 p-2 hover:border-gold-500/40 disabled:opacity-60 disabled:hover:border-obsidian-400/50">
                <CarPhoto src={c.photo} className="w-20 h-14 rounded-md shrink-0" />
                <div className="min-w-0">
                  <p className="text-white text-sm font-medium truncate">{carTitle(c)}</p>
                  <p className="text-gray-500 text-[11px]">{c.plate ?? ''} · {c.sold ? 'Delivered' : `In stock · ${formatCents(c.stockCents)}`}</p>
                  {blocked && <p className="text-amber-300 text-[10px] mt-0.5">{blocked}</p>}
                </div>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function MoveForm({ car, onDone, onCancel, potId, availableCents, name, act, run, setConfirm, errorBox }: Shared & { car: FoundCar; onDone: () => void; onCancel: () => void; potId: string; availableCents: number; name: string }) {
  const [share, setShare] = useState('40');
  const [reason, setReason] = useState('');
  const [advanceReason, setAdvanceReason] = useState('');
  const bp = parsePercentToBasisPoints(share);
  const slot = `move:${car.id}`, carried = car.stockCents - car.purchaseCents, short = car.stockCents > availableCents;
  const ok = bp !== null && reason.trim().length >= 3 && (!short || advanceReason.trim().length >= 3) && act.busy === null;
  return (
    <div className="space-y-3">
      <div className="flex gap-3 items-center">
        <CarPhoto src={car.photo} className="w-24 h-16 rounded-lg" />
        <div><p className="text-white text-sm font-semibold">{carTitle(car)}</p><p className="text-gray-500 text-xs">{car.plate ?? ''} · In stock</p></div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Figure label="Purchase price" value={formatCents(car.purchaseCents)} />
        <Figure label="Costs already on car" value={formatCents(carried)} note="Repairs and misc costs" />
        <Figure label={`Charged to ${name}`} value={formatCents(car.stockCents)} tone="text-gold-300" />
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label={`${name}'s profit share (%)`}><input inputMode="decimal" className="input w-full px-3 py-2 rounded-lg text-sm" value={share} onChange={(e) => setShare(e.target.value)} /></Field>
        <Field label="Why this car moves"><input className="input w-full px-3 py-2 rounded-lg text-sm" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={`e.g. Bought with ${name}'s money`} /></Field>
      </div>
      {short && (
        <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 space-y-2">
          <p className="text-amber-200 text-[11px]">{name} has only {formatCents(availableCents)} available. The company fronts {formatCents(car.stockCents - availableCents)} until {name}'s capital is locked or received. No withdrawals until then.</p>
          <Field label="Reason for fronting the money"><input className="input w-full px-3 py-2 rounded-lg text-sm" maxLength={500} value={advanceReason} onChange={(e) => setAdvanceReason(e.target.value)} placeholder="e.g. Capital coming from 2TN payouts" /></Field>
        </div>
      )}
      <p className="text-gray-500 text-[11px]">No bank money moves. The car leaves company stock with its purchase and costs. Later bills come from {name}'s money and the sale money goes back to {name}.</p>
      <div className="flex gap-2">
        <button type="button" disabled={!ok} className="btn-gold text-xs px-4 py-2 rounded-lg disabled:opacity-40"
          onClick={() => bp !== null && setConfirm({ title: `Move this car to ${name}?`, label: 'Move car',
            message: `${carTitle(car)} moves from company stock to ${name} for ${formatCents(car.stockCents)} (purchase ${formatCents(car.purchaseCents)} + costs ${formatCents(carried)}). ${name}'s share of profit: ${basisPointsLabel(bp)}.${short ? ` The company fronts ${formatCents(car.stockCents - availableCents)}.` : ''} This cannot be undone.`,
            go: async () => { if (await run(slot, 'transfer_car', { carId: car.id, potId, investorBasisPoints: bp, reason: reason.trim(), ...(short ? { advanceReason: advanceReason.trim() } : {}) }, `Move ${carTitle(car)} · ${name}`)) onDone(); } })}>
          {act.busy === slot ? 'Saving…' : 'Move car'}
        </button>
        <button type="button" onClick={onCancel} className="text-xs px-3 py-2 rounded-lg text-gray-400 border border-obsidian-400/60">Choose another</button>
      </div>
      {errorBox(slot)}
    </div>
  );
}

type CarResult = { purchaseCents: number; carCostsCents: number; otherCents: number; saleCents: number; profitCents: number; hasDeal: boolean };
const toCents = (rm: number) => Math.round((rm || 0) * 100);
// The car's own figures, the same as the Delivered tab (cars sold before the accounts started have no journals).
function useCarResult(carId: string): CarResult | null {
  const car = useStore((st) => st.cars.find((c) => c.id === carId));
  const customers = useStore((st) => st.customers);
  const repairs = useStore((st) => st.repairs);
  return car ? carResultOf(car, customers, repairs) : null;
}
function carResultOf(car: Parameters<typeof calcCarNetProfitBreakdown>[0], customers: Parameters<typeof calcCarNetProfitBreakdown>[1], repairs: Parameters<typeof calcCarNetProfitBreakdown>[2]): CarResult {
  const b = calcCarNetProfitBreakdown(car, customers, repairs);
  return {
    purchaseCents: toCents(car.purchasePrice),
    carCostsCents: toCents(b.repairCost + b.miscCost + b.disbursementCharges + b.otherCarCost),
    otherCents: toCents(b.commission + b.intakeCommission + b.sourceCommission + b.panelCost),
    saleCents: toCents(b.dealPrice + b.addOnRevenue),
    profitCents: toCents(b.netProfit),
    hasDeal: b.hasDeal,
  };
}
function BreakdownFigures({ r }: { r: CarResult }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
      <Figure label="Purchase" value={formatCents(r.purchaseCents)} />
      <Figure label="Costs on car" value={formatCents(r.carCostsCents)} note="Repairs, misc, disbursements" />
      <Figure label="Other expenses" value={formatCents(r.otherCents)} note="Commissions, panel" />
      <Figure label="Sale" value={formatCents(r.saleCents)} note="Deal price + add-ons" />
      <Figure label={r.profitCents >= 0 ? 'Profit' : 'Loss'} value={formatCents(r.profitCents)} tone={r.profitCents >= 0 ? 'text-emerald-300' : 'text-red-400'} />
    </div>
  );
}
const investorResult = (profitCents: number, bp: number) => profitCents > 0 ? Math.round(profitCents * bp / 10000) : profitCents;

type DeliveredCarInfo = { id: string; make: string; model: string; year: number | null; plate: string | null; photo: string | null; profitCents: number; breakdown: Breakdown; saleRecorded: boolean };
function DeliveredForm({ car, share: initialShare, note: initialNote, onDone, onCancel, potId, name, act, run, errorBox }: Shared & { car: DeliveredCarInfo; share: string; note: string; onDone: () => void; onCancel: () => void; potId: string; name: string }) {
  const [share, setShare] = useState(initialShare);
  const [note, setNote] = useState(initialNote);
  const bp = parsePercentToBasisPoints(share), slot = `deal:${car.id}`;
  const figures = useCarResult(car.id);
  const result = bp === null || !figures ? null : investorResult(figures.profitCents, bp);
  return (
    <div className="space-y-3">
      <div className="flex gap-3 items-center">
        <CarPhoto src={car.photo} className="w-24 h-16 rounded-lg" />
        <div><p className="text-white text-sm font-semibold">{carTitle(car)}</p><p className="text-gray-500 text-xs">{car.plate ?? ''} · Delivered</p></div>
      </div>
      {figures ? <BreakdownFigures r={figures} /> : <p className="text-gray-500 text-xs">Loading car figures…</p>}
      {figures && !figures.hasDeal && <p className="text-amber-300 text-[11px]">No deal recorded on this car yet, so the sale figure may be incomplete.</p>}
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label={`${name}'s profit share (%)`}><input inputMode="decimal" className="input w-full px-3 py-2 rounded-lg text-sm" value={share} onChange={(e) => setShare(e.target.value)} /></Field>
        <Field label="Note (optional)"><input className="input w-full px-3 py-2 rounded-lg text-sm" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`e.g. Bought with ${name}'s money`} /></Field>
      </div>
      {result !== null && <p className="text-gray-300 text-xs">{name} gets now: <span className={`font-semibold ${result >= 0 ? 'text-gold-300' : 'text-red-400'}`}>{formatCents(result)}</span>{figures && figures.profitCents <= 0 ? ` (a loss is ${name}'s in full)` : ''}</p>}
      {figures && <p className="text-sky-300 text-[11px]">{formatCents(figures.purchaseCents + figures.carCostsCents)} of {name}'s money is in this car (purchase + car costs). It stays in the car until the sale money comes in. On confirm it comes back to {name} first, then the remaining profit is split.</p>}
      <p className="text-gray-500 text-[11px]">Purchase and costs are {name}'s money. Saved as a draft: you can change the % or remove it until you confirm. Nothing moves in {name}'s account until then.</p>
      <div className="flex gap-2">
        <button type="button" disabled={bp === null || !figures || act.busy !== null} className="btn-gold text-xs px-4 py-2 rounded-lg disabled:opacity-40"
          onClick={async () => { if (bp !== null && figures && await run(slot, 'save_deal', { potId, carId: car.id, investorBasisPoints: bp, capitalCents: Math.max(0, figures.purchaseCents + figures.carCostsCents), note: note.trim() }, `Draft · ${carTitle(car)}`)) onDone(); }}>{act.busy === slot ? 'Saving…' : 'Save draft'}</button>
        <button type="button" onClick={onCancel} className="text-xs px-3 py-2 rounded-lg text-gray-400 border border-obsidian-400/60">Cancel</button>
      </div>
      {errorBox(slot)}
    </div>
  );
}

function DeliveredCars({ deals, potId, name, ...shared }: Shared & { deals: DealsQuery; potId: string; name: string }) {
  const [editing, setEditing] = useState<Deal | null>(null);
  const [confirming, setConfirming] = useState<Deal | null>(null);
  const done = () => { setEditing(null); setConfirming(null); void deals.reload(); };
  if (editing) return <DeliveredForm car={{ ...editing, id: editing.carId }} share={String(editing.investorBasisPoints / 100)} note={editing.note} onDone={done} onCancel={() => setEditing(null)} potId={potId} name={name} {...shared} />;
  if (confirming) return <ConfirmDelivered d={confirming} onDone={done} onCancel={() => setConfirming(null)} potId={potId} name={name} {...shared} />;
  if (!deals.data || deals.data.deals.length === 0) return null;
  return (
    <div className="space-y-2">
      <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest">Delivered cars ({deals.data.deals.length})</p>
      {deals.data.deals.map((d) => <DeliveredRow key={d.carId} d={d} onEdit={() => setEditing(d)} onConfirm={() => setConfirming(d)} onDone={done} potId={potId} name={name} {...shared} />)}
    </div>
  );
}

function DeliveredRow({ d, onEdit, onConfirm, onDone, potId, name, act, run, setConfirm, errorBox, canWrite }: Shared & { d: Deal; onEdit: () => void; onConfirm: () => void; onDone: () => void; potId: string; name: string }) {
  const figures = useCarResult(d.carId);
  const confirmed = d.state === 'confirmed';
  const estimate = figures ? investorResult(figures.profitCents, d.investorBasisPoints) : null;
  return (
    <div className="bg-card-gradient border border-obsidian-400/70 rounded-xl p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex gap-3 items-center min-w-0">
          <CarPhoto src={d.photo} className="w-16 h-11 rounded-md shrink-0" />
          <div className="min-w-0">
            <p className="text-white text-sm font-medium truncate">{carTitle(d)} <span className="text-gray-500 text-[11px]">{d.plate ?? ''}</span></p>
            <p className="text-gray-500 text-[11px]">{basisPointsLabel(d.investorBasisPoints)} share{!confirmed ? ` · ${formatCents(d.capitalCents)} of ${name}'s money in the car` : ''}{d.note ? ` · ${d.note}` : ''}</p>
          </div>
        </div>
        <span className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${confirmed ? 'border-emerald-500/40 text-emerald-300' : 'border-amber-500/40 text-amber-300'}`}>{confirmed ? 'Confirmed' : 'Waiting for sale money'}</span>
      </div>
      {confirmed
        ? <p className={`text-xs ${(d.shareCents ?? 0) >= 0 ? 'text-emerald-300' : 'text-red-400'}`}>Car {(d.profitCents ?? 0) >= 0 ? 'profit' : 'loss'} {formatCents(d.profitCents)} · {formatCents(d.shareCents ?? 0)} {(d.shareCents ?? 0) >= 0 ? 'credited to' : 'charged to'} {name}{d.confirmNote ? ` · ${d.confirmNote}` : ''}</p>
        : <>
          {figures ? <BreakdownFigures r={figures} /> : <p className="text-gray-500 text-xs">Loading car figures…</p>}
          {estimate !== null && <p className="text-gray-300 text-xs">{name} gets now: <span className={`font-semibold ${estimate >= 0 ? 'text-gold-300' : 'text-red-400'}`}>{formatCents(estimate)}</span></p>}
          {canWrite && <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onEdit} className="btn-ghost text-xs px-3 py-1.5 rounded-lg">Change %</button>
            <button type="button" disabled={act.busy !== null} onClick={() => setConfirm({ title: 'Remove this car?', label: 'Remove', message: `${carTitle(d)} will no longer be in ${name}'s account.`, go: async () => { if (await run(`deal-remove:${d.carId}`, 'remove_deal', { potId, carId: d.carId }, `Remove · ${carTitle(d)}`)) onDone(); } })} className="text-xs px-3 py-1.5 rounded-lg text-gray-400 border border-obsidian-400/60">Remove</button>
            {figures && <button type="button" onClick={onConfirm} className="btn-gold text-xs px-3 py-1.5 rounded-lg">Confirm final result</button>}
          </div>}
          {errorBox(`deal-remove:${d.carId}`)}
        </>}
    </div>
  );
}

function ConfirmDelivered({ d, onDone, onCancel, potId, name, act, run, setConfirm, errorBox }: Shared & { d: Deal; onDone: () => void; onCancel: () => void; potId: string; name: string }) {
  const figures = useCarResult(d.carId);
  const profit = figures?.profitCents ?? 0;
  const [amountText, setAmountText] = useState(() => (figures ? investorResult(figures.profitCents, d.investorBasisPoints) / 100 : 0).toFixed(2));
  const [note, setNote] = useState('');
  const raw = amountText.trim(), negative = raw.startsWith('-'), cents = parseRinggit(negative ? raw.slice(1) : raw), slot = `deal-confirm:${d.carId}`;
  const amount = cents === null ? null : (negative ? -cents : cents);
  const inRange = amount !== null && (profit >= 0 ? amount >= 0 && amount <= profit : amount >= profit && amount <= 0);
  const ok = !!figures && inRange && note.trim().length >= 3 && act.busy === null;
  return (
    <div className="space-y-3">
      <p className="text-white text-sm font-semibold">Confirm final result · {carTitle(d)}</p>
      {figures ? <BreakdownFigures r={figures} /> : <p className="text-gray-500 text-xs">Loading car figures…</p>}
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label={`Final amount for ${name} (RM)`} hint={profit >= 0 ? 'You can adjust it, up to the car profit' : 'A loss is entered with a minus sign'}><input inputMode="decimal" className="input w-full px-3 py-2 rounded-lg text-sm" value={amountText} onChange={(e) => setAmountText(e.target.value)} /></Field>
        <Field label="Note"><input className="input w-full px-3 py-2 rounded-lg text-sm" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. All costs checked" /></Field>
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={!ok} className="btn-gold text-xs px-4 py-2 rounded-lg disabled:opacity-40"
          onClick={() => amount !== null && setConfirm({ title: `Confirm ${name}'s result?`, label: 'Confirm',
            message: `Car ${profit >= 0 ? 'profit' : 'loss'} ${formatCents(profit)}. ${formatCents(amount)} goes ${amount >= 0 ? 'into' : 'out of'} ${name}'s account. No bank money moves. Once confirmed it cannot be changed.`,
            go: async () => { if (await run(slot, 'confirm_deal', { potId, carId: d.carId, shareCents: amount, profitCents: profit, note: note.trim() }, `Confirm · ${carTitle(d)}`)) onDone(); } })}>{act.busy === slot ? 'Saving…' : 'Confirm'}</button>
        <button type="button" onClick={onCancel} className="text-xs px-3 py-2 rounded-lg text-gray-400 border border-obsidian-400/60">Cancel</button>
      </div>
      {errorBox(slot)}
    </div>
  );
}


function WithdrawalRow({ w, destination, potId, name, act, run, canWrite, banks, setConfirm, errorBox }: Shared & { w: Withdrawal; destination?:WithdrawalDestination; potId: string; name: string }) {
  const [panel, setPanel] = useState<null | 'reject' | 'cancel' | 'paid' | 'destination'>(null);
  const [note, setNote] = useState('');
  const [destBank,setDestBank]=useState(''),[destHolder,setDestHolder]=useState(''),[destAccount,setDestAccount]=useState(''),[destConfirmed,setDestConfirmed]=useState(false);
  const destinationReady=destBank.trim().length>=2&&destHolder.trim().length>=2&&/^[0-9]{6,20}$/.test(destAccount.replace(/[ -]/g,''))&&destConfirmed;
  const [pay, setPay] = useState<BankPayment>(emptyBankPayment);
  const [proof, setProof] = useState<MoneyProofSelection>({});
  const slot = (kind: string) => `${kind}:${potId}:${w.id}`;
  const label = `${formatCents(w.amountCents)} · ${name}`;
  const noteForm = (kind: 'reject' | 'cancel') => (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault(); if (note.trim().length < 3) return;
      if (await run(slot(kind), `${kind}_withdrawal`, { potId, withdrawalId: w.id, note: note.trim() }, `${kind === 'reject' ? 'Reject' : 'Cancel'} withdrawal ${label}`)) { setPanel(null); setNote(''); }
    }}>
      <div className="flex-1 min-w-[180px]"><Field label="Reason (the investor can see this)"><input className="input w-full px-3 py-2 rounded-lg text-sm" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
      <button type="submit" disabled={note.trim().length < 3 || act.busy !== null} className="text-xs px-4 py-2 rounded-lg bg-red-500/15 text-red-300 border border-red-500/30 disabled:opacity-40">{kind === 'reject' ? 'Reject request' : 'Cancel withdrawal'}</button>
    </form>
  );
  return (
    <div className="rounded-lg border border-obsidian-400/50 p-3 space-y-2">
      <div className="flex justify-between gap-3">
        <div><p className="text-white text-sm font-medium">{formatCents(w.amountCents)}</p><p className="text-gray-500 text-[11px]">{WITHDRAWAL_LABEL[w.state]} · requested {formatDay(w.requestedAt)}</p>{w.note && <p className="text-gray-500 text-[11px]">{w.note}</p>}</div>
        {canWrite && (
          <div className="flex flex-wrap gap-2 justify-end">
            {w.state === 'requested' && <button type="button" disabled={act.busy !== null} onClick={() => setPanel(panel==='destination'?null:'destination')} className="text-xs px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 disabled:opacity-40">{act.busy === slot('approve') ? 'Approving…' : 'Approve'}</button>}
            {w.state === 'requested' && <button type="button" onClick={() => setPanel(panel === 'reject' ? null : 'reject')} className="text-xs px-3 py-1.5 rounded-lg text-gray-400 border border-obsidian-400/60">Reject</button>}
            {w.state === 'approved' && !!destination && <button type="button" onClick={() => setPanel(panel === 'paid' ? null : 'paid')} className="text-xs px-3 py-1.5 rounded-lg bg-gold-500/15 text-gold-300 border border-gold-500/30">Record payment</button>}
            {w.state === 'approved' && <button type="button" onClick={() => setPanel(panel === 'cancel' ? null : 'cancel')} className="text-xs px-3 py-1.5 rounded-lg text-gray-400 border border-obsidian-400/60">Cancel</button>}
          </div>
        )}
      </div>
      {destination&&<p className="text-xs text-gray-300">Pay to {destination.accountHolder} · {destination.bankName} · account ending {destination.accountNumber.slice(-4)}<span className="block text-gray-500">Confirmed by {destination.confirmedBy} · {formatDay(destination.confirmedAt)}</span></p>}
      {canWrite&&w.state==='approved'&&!destination&&<button type="button" className="text-xs text-gold-300" onClick={()=>setPanel('destination')}>Confirm payout account</button>}
      {panel==='destination'&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();if(!destinationReady)return;const setup=w.state==='requested'?'approve_withdrawal':'confirm_withdrawal_destination';const fields={potId,withdrawalId:w.id,destinationBank:destBank,destinationHolder:destHolder,destinationAccount:destAccount,destinationConfirmed:true};setConfirm({title:'Confirm withdrawal account?',label:w.state==='requested'?'Approve withdrawal':'Confirm account',message:`Pay ${formatCents(w.amountCents)} to ${destHolder} at ${destBank}, account ending ${destAccount.replace(/[ -]/g,'').slice(-4)}. This account is saved with this withdrawal.`,go:async()=>{if(await run(slot('approve'),setup,fields,'Confirm payout account'))setPanel(null);}});}}><Field label="Recipient bank"><input className="input w-full px-3 py-2 rounded-lg text-sm" value={destBank} maxLength={80} onChange={e=>setDestBank(e.target.value)}/></Field><Field label="Account holder"><input className="input w-full px-3 py-2 rounded-lg text-sm" value={destHolder} maxLength={150} onChange={e=>setDestHolder(e.target.value)}/></Field><Field label="Recipient account number"><input className="input w-full px-3 py-2 rounded-lg text-sm" inputMode="numeric" value={destAccount} maxLength={40} onChange={e=>setDestAccount(e.target.value)}/></Field><label className="text-xs text-gray-300 flex gap-2"><input type="checkbox" checked={destConfirmed} onChange={e=>setDestConfirmed(e.target.checked)}/>I checked this account with the investor.</label><button type="submit" className="btn-gold text-xs px-4 py-2 rounded-lg" disabled={!destinationReady||act.busy!==null}>Review payout account</button></form>}
      {panel === 'reject' && noteForm('reject')}
      {panel === 'cancel' && noteForm('cancel')}
      {panel === 'paid' && (
        <form className="space-y-2" onSubmit={(e) => {
          e.preventDefault(); if (!bankPaymentReady(pay) || !proof.receiptDocumentId || !destination) return;
          setConfirm({ title: 'Record withdrawal paid?', label: 'Record payment', message: `Record that ${formatCents(w.amountCents)} was paid to ${name} on ${formatDay(pay.paidOn)}. ${CASH_NOTE}`,
            go: async () => { if (await run(slot('paid'), 'withdrawal_paid', { potId, withdrawalId: w.id, destinationId:destination?.destinationId, ...pay, receiptDocumentId: proof.receiptDocumentId, bankReference: pay.bankReference.trim() }, `Withdrawal paid ${label}`)) setPanel(null); } });
        }}>
          <BankPaymentFields banks={banks} value={pay} onChange={setPay} />
          <InvestorMoneyDocuments source={{ target: 'withdrawal', withdrawalId: w.id }} amountCents={w.amountCents} editable onChoose={setProof} />
          <button type="submit" disabled={!destination || !bankPaymentReady(pay) || !proof.receiptDocumentId || act.busy !== null} className="btn-gold text-xs px-4 py-2 rounded-lg disabled:opacity-40">Record withdrawal paid</button>
        </form>
      )}
      {errorBox(slot('approve'))}{errorBox(slot('reject'))}{errorBox(slot('cancel'))}{errorBox(slot('paid'))}
      {w.state === 'paid' && <InvestorMoneyDocuments source={{ target: 'withdrawal', withdrawalId: w.id }} amountCents={w.amountCents} />}
    </div>
  );
}
