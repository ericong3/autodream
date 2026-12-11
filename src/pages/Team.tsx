import './payroll.css';
import './team.css';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronLeft, Copy, FileText, Search, UserPlus, Wallet } from 'lucide-react';
import { useStore } from '../store';
import Modal from '../components/Modal';
import PayslipPreviewOverlay from '../components/PayslipPreviewOverlay';
import StaffEditDialog, { type StaffEdit } from '../components/StaffEditDialogs';
import { accountRequest, BUSINESS_LABELS, STAFF_ROLE_LABELS, type StaffAccount, type StaffInvitation } from '../lib/staffAccounts';
import { garageSessionRequest } from '../lib/garageSession';
import { formatRM } from '../utils/format';
import { basicPayLabel } from '../utils/generatePayments';
import { computeYtdForPayslip, hasStatutoryDeductions } from '../utils/payslip';
import { carPayLines, defaultPayrollMonth, draftPayroll, payrollMonthLabel, type PayrollPerson } from '../utils/payrollMonth';
import type { Payment, Payslip, User } from '../types';

type Tab = 'profile' | 'pay' | 'login';
const TABS: [Tab, string][] = [['profile', 'Profile'], ['pay', 'Pay'], ['login', 'Login']];
const EDITS: StaffEdit[] = ['work', 'pay', 'contact', 'bank'];

const GROUPS: { name: string; has: (role: string) => boolean }[] = [
  { name: 'Directors', has: (r) => r === 'director' },
  { name: 'Shareholders', has: (r) => r === 'shareholder' },
  { name: 'Sales', has: (r) => r === 'salesperson' || r === 'garage_salesman' },
  { name: 'Office and workshop', has: (r) => ['admin', 'mechanic', 'garage_head', 'garage_installer', 'garage_detailer', 'garage_spray'].includes(r) },
  { name: 'Others', has: () => true },
];
// People who are never paid through Payroll.
const NO_SALARY = new Set(['shareholder', 'investor', 'banker']);
const PAY_TYPES = new Set(['salary', 'allowance', 'campaign_bonus', 'director_fee', 'salesman_commission', 'intake_bonus', 'source_commission']);

interface Person { id: string; name: string; role: string; business?: string; user?: User; account?: StaffAccount }

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
const roleName = (role: string) => STAFF_ROLE_LABELS[role] || role;
const shortMonth = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-MY', { month: 'short', year: 'numeric' });
const dayMonthYear = (iso?: string) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const cars = (n: number) => `${n} ${n === 1 ? 'car' : 'cars'}`;
const maskAccount = (n?: string) => {
  const d = (n ?? '').replace(/\s+/g, '');
  if (!d) return '–';
  return d.length > 8 ? `${d.slice(0, 4)} •••• ${d.slice(-4)}` : `•••• ${d.slice(-4)}`;
};
const takeHome = (s: Payslip) => s.basicSalary + s.allowance + s.salesCommission + s.performanceBonus - s.epfEmployee - s.socsoEmployee - s.eisEmployee - s.pcbTax - s.otherDeduction;
const needsStaffId = (p: Person) => !NO_SALARY.has(p.role) && p.user?.employmentType === 'full_time' && !p.user.employeeId;
const needsLogin = (p: Person) => !!p.account && p.account.enabled && !p.account.verified;
const loginState = (a?: StaffAccount): { text: string; cls: string } | null =>
  !a ? null : !a.enabled ? { text: 'Off', cls: 'is-draft' } : a.verified ? { text: 'Active', cls: 'is-paid' } : a.existingOnly ? { text: 'No login', cls: 'is-topay' } : { text: 'Not set up', cls: 'is-topay' };
const accessFor = (role: string, current: string) => (['director', 'shareholder'].includes(role) ? 'both' : role.startsWith('garage_') ? 'garage' : current === 'garage' ? 'used_car' : current || 'used_car');

// Login accounts come from the account service, which needs a Director session.
function useAccounts() {
  const [state, setState] = useState<'checking' | 'signin' | 'ready'>('checking');
  const [accounts, setAccounts] = useState<StaffAccount[]>([]);
  const [invitations, setInvitations] = useState<StaffInvitation[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ target: string | null; url: string } | null>(null);
  const load = async () => {
    try {
      const r = await accountRequest();
      if (!Array.isArray(r.accounts) || !Array.isArray(r.invitations)) throw new Error('Could not load logins.');
      setAccounts(r.accounts as StaffAccount[]);
      setInvitations(r.invitations as StaffInvitation[]);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load logins.'); }
  };
  useEffect(() => {
    let live = true;
    garageSessionRequest('GET')
      .then((u) => { if (!live) return; if (u?.role === 'director') { setState('ready'); void load(); } else setState('signin'); })
      .catch(() => { if (live) setState('signin'); });
    return () => { live = false; };
  }, []);
  const signIn = async (username: string, password: string) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const u = await garageSessionRequest('POST', { username: username.trim(), password });
      if (u?.role !== 'director') { await garageSessionRequest('DELETE'); setError('Only a Director can manage logins.'); return; }
      setState('ready'); await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not sign in.'); } finally { setBusy(false); }
  };
  const run = async (data: Record<string, unknown>) => {
    if (busy) return false;
    setBusy(true); setError(''); setLink(null);
    try {
      const r = await accountRequest(data);
      if (typeof r.link === 'string') setLink({ target: typeof data.targetId === 'string' ? data.targetId : null, url: r.link });
      await load();
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'Please try again.'); return false; } finally { setBusy(false); }
  };
  return { state, accounts, invitations, error, busy, link, signIn, run, clearError: () => setError('') };
}
type Accounts = ReturnType<typeof useAccounts>;

export default function Team() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const users = useStore((s) => s.users);
  const cars = useStore((s) => s.cars);
  const customers = useStore((s) => s.customers);
  const payments = useStore((s) => s.payments);
  const payslips = useStore((s) => s.payslips);
  const payrollMonths = useStore((s) => s.payrollMonths);
  const directorFees = useStore((s) => s.directorFees);
  const loadPayrollMonths = useStore((s) => s.loadPayrollMonths);
  const acc = useAccounts();
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<Payslip | null>(null);

  useEffect(() => { void loadPayrollMonths(); }, [loadPayrollMonths]);

  // One person = their staff record and their login, joined by id.
  const people = useMemo(() => {
    const byId = new Map<string, Person>();
    for (const u of users) byId.set(u.id, { id: u.id, name: u.name, role: u.role, business: u.businessAccess, user: u });
    for (const a of acc.accounts) {
      const p = byId.get(a.id);
      if (p) byId.set(a.id, { ...p, account: a, role: a.existingOnly ? p.role : a.role || p.role, business: a.businessAccess || p.business });
      else byId.set(a.id, { id: a.id, name: a.name, role: a.role, business: a.businessAccess, account: a });
    }
    return [...byId.values()].filter((p) => p.role !== 'investor').sort((a, b) => a.name.localeCompare(b.name));
  }, [users, acc.accounts]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = people.filter((p) => !q || p.name.toLowerCase().includes(q) || (p.user?.username ?? p.account?.username ?? '').toLowerCase().includes(q));
    const left = new Set(shown.map((p) => p.id));
    return GROUPS.map((g) => {
      const members = shown.filter((p) => left.has(p.id) && g.has(p.role));
      members.forEach((p) => left.delete(p.id));
      return { name: g.name, members };
    }).filter((g) => g.members.length);
  }, [people, query]);

  const month = defaultPayrollMonth();
  const saved = payrollMonths.find((m) => m.month === month);
  const draft = useMemo(
    () => (saved ? null : draftPayroll({ month, users, cars, customers, payments, payslips, locked: payrollMonths, directorFees })),
    [saved, month, users, cars, customers, payments, payslips, payrollMonths, directorFees],
  );
  const monthPeople = saved ? saved.people : draft?.people ?? [];
  const carLines = useMemo(() => cars.flatMap((c) => carPayLines(c, customers, payments)), [cars, customers, payments]);

  const paramId = params.get('person');
  const tab = (TABS.some(([t]) => t === params.get('tab')) ? params.get('tab') : 'profile') as Tab;
  const edit = EDITS.find((e) => e === params.get('edit'));
  const firstId = groups[0]?.members[0]?.id;
  const person = people.find((p) => p.id === (paramId ?? firstId));

  const go = (next: Record<string, string | null>, replace = false) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k); }
    setParams(p, { replace });
  };
  const pick = (id: string) => go({ person: id, edit: null });

  return (
    <div className="pr-page">
      <div className="pr-top">
        <h1 className="pr-title" style={{ marginRight: 'auto' }}>Team</h1>
        <button type="button" className="pr-btn-glass" onClick={() => setAdding(true)}><UserPlus size={17} aria-hidden="true" />Add person</button>
      </div>

      <div className={`tm-layout ${paramId ? 'has-person' : ''}`}>
        <section className="pr-card tm-list" aria-label="Team list">
          <label className="tm-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" placeholder="Search team" aria-label="Search team" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {groups.map((g) => (
            <div key={g.name} role="group" aria-label={g.name}>
              <div className="tm-group">{g.name}</div>
              {g.members.map((p) => (
                <button key={p.id} type="button" className={`tm-member ${person?.id === p.id ? (paramId ? 'is-sel' : 'is-sel is-default') : ''}`} aria-current={person?.id === p.id ? 'true' : undefined} onClick={() => pick(p.id)}>
                  <span className="pr-ava">{initials(p.name)}</span>
                  <span className="pr-who-text">
                    <span className="pr-who-name">{p.name}</span>
                    <span className="pr-who-sub">{NO_SALARY.has(p.role) ? `${roleName(p.role)} · No salary` : p.user?.employeeId ? `${roleName(p.role)} · ${p.user.employeeId}` : roleName(p.role)}</span>
                  </span>
                  {(needsStaffId(p) || needsLogin(p)) && <span className="tm-dot" title={needsStaffId(p) ? 'No staff ID' : 'Login not set up'} />}
                </button>
              ))}
            </div>
          ))}
          {!groups.length && <p className="tm-empty">{query ? 'No one found.' : 'No one yet.'}</p>}
        </section>

        {person && (
          <section className="tm-person" aria-label={person.name}>
            <button type="button" className="tm-back" onClick={() => go({ person: null, tab: null, edit: null })}><ChevronLeft size={20} aria-hidden="true" />Team</button>
            <div className="pr-card tm-head">
              <span className="pr-ava">{initials(person.name)}</span>
              <div className="tm-head-text">
                <h2 className="tm-name">{person.name}</h2>
                <span className="tm-role">{roleName(person.role)}{person.business && BUSINESS_LABELS[person.business] ? ` · ${BUSINESS_LABELS[person.business]}` : ''}</span>
                <div className="tm-chips">
                  {person.user?.employeeId && <span className="pr-chip pr-chip-gold">{person.user.employeeId}</span>}
                  {needsStaffId(person) && <span className="pr-chip tm-chip-orange">No staff ID</span>}
                  {NO_SALARY.has(person.role) && <span className="pr-chip pr-chip-grey">No salary</span>}
                  {loginState(person.account) && <span className={`pr-pill ${loginState(person.account)!.cls}`} style={{ height: 28 }}>{loginState(person.account)!.text}</span>}
                </div>
              </div>
              <div className="tm-seg" role="tablist" aria-label="Person sections">
                {TABS.map(([t, name]) => (
                  <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => go({ tab: t, edit: null }, true)}>{name}</button>
                ))}
              </div>
            </div>

            {tab === 'profile' && (
              person.user
                ? <ProfileTab person={person} user={person.user} month={month} lines={carLines} onEdit={(e) => go({ edit: e })} />
                : <div className="pr-card tm-card"><span className="tm-sub">No staff record yet. It is made when their login is set up.</span></div>
            )}
            {tab === 'pay' && (
              <PayTab person={person} month={month} saved={!!saved} pay={monthPeople.find((p) => p.userId === person.id)} payments={payments} payslips={payslips}
                onEdit={(e) => go({ edit: e })} onOpenPayroll={() => navigate(`/payroll?month=${month}&person=${person.id}`)} onView={setPreview} />
            )}
            {tab === 'login' && <LoginTab person={person} acc={acc} />}
          </section>
        )}
      </div>

      {person?.user && edit && (
        <StaffEditDialog key={`${person.id}:${edit}`} user={person.user} edit={edit} onClose={() => go({ edit: null }, true)} />
      )}
      {adding && <AddPersonDialog acc={acc} onClose={() => setAdding(false)} />}
      {preview && person?.user && (
        <PayslipPreviewOverlay payslip={preview} employee={person.user} ytd={computeYtdForPayslip(payslips, person.id, preview.payPeriodStart)} onClose={() => setPreview(null)} />
      )}
    </div>
  );
}

// ── Pay tab ───────────────────────────────────────────────────────
function PayTab({ person, month, saved, pay, payments, payslips, onEdit, onOpenPayroll, onView }: {
  person: Person; month: string; saved: boolean; pay?: PayrollPerson; payments: Payment[]; payslips: Payslip[];
  onEdit: (e: StaffEdit) => void; onOpenPayroll: () => void; onView: (s: Payslip) => void;
}) {
  if (NO_SALARY.has(person.role)) {
    return (
      <div className="pr-card tm-nosalary">
        <span className="tm-nosalary-icon"><Wallet size={20} aria-hidden="true" /></span>
        <div><div className="tm-strong">No salary</div><div className="tm-sub">Not in Payroll.</div></div>
      </div>
    );
  }
  const u = person.user;
  if (!u) return <div className="pr-card tm-card"><span className="tm-sub">No staff record yet.</span></div>;
  const fullTime = u.employmentType === 'full_time';
  const year = new Date().getFullYear().toString();
  const slips = payslips.filter((s) => s.userId === u.id).sort((a, b) => b.payPeriodStart.localeCompare(a.payPeriodStart)).slice(0, 6);
  const paidYear = payments
    .filter((p) => p.recipientId === u.id && p.status === 'transferred' && PAY_TYPES.has(p.type) && (p.transferredAt ?? '').startsWith(year))
    .reduce((s, p) => s + p.amount, 0);
  const billsLeft = pay ? pay.paymentIds.map((id) => payments.find((p) => p.id === id)).filter((p) => p && p.status !== 'transferred').length : 0;
  const state = !pay || !(pay.total > 0) ? null : !saved ? { text: 'Draft', cls: 'is-draft' } : billsLeft ? { text: 'To pay', cls: 'is-topay' } : { text: 'Paid', cls: 'is-paid' };
  const boostUntil = u.temporaryBoostUntil ? shortMonth(u.temporaryBoostUntil) : '';
  return (
    <div className="tm-grid">
      <div className="pr-card tm-hero tm-wide">
        <div className="tm-hero-text">
          <span className="tm-hero-label">{payrollMonthLabel(month)} pay</span>
          <b className="tm-big">{pay && pay.total > 0 ? formatRM(pay.total) : '–'}</b>
        </div>
        {state && <span className={`pr-pill ${state.cls}`}>{state.text}</span>}
        <button type="button" className="pr-btn-line" onClick={onOpenPayroll}>Open in Payroll</button>
      </div>
      <div className="pr-card tm-card">
        <div className="tm-card-h"><h3>Pay settings</h3><button type="button" className="tm-edit" onClick={() => onEdit('pay')}>Edit</button></div>
        <div className="tm-kv"><span>Type</span><b>{fullTime ? 'Full-time' : u.role === 'salesperson' ? 'Commission only' : 'No fixed pay'}</b></div>
        {fullTime && <div className="tm-kv"><span>{basicPayLabel(u.role)}</span><b>{formatRM(u.basicSalary ?? 0)}</b></div>}
        {fullTime && <div className="tm-kv"><span>Allowance</span><b>{u.allowance ? formatRM(u.allowance) : '–'}</b></div>}
        {fullTime && !!u.salaryIncrement && <div className="tm-kv"><span>Increment</span><b>{formatRM(u.salaryIncrement)}</b></div>}
        {fullTime && !!u.temporaryBoost && <div className="tm-kv"><span>Boost</span><b>{formatRM(u.temporaryBoost)}{boostUntil ? ` to ${boostUntil}` : ''}</b></div>}
        <div className="tm-kv"><span>EPF · SOCSO · EIS · PCB</span><b>{!fullTime ? '–' : hasStatutoryDeductions(u) ? 'On' : 'Off'}</b></div>
        <div className="tm-kv"><span>Commission</span><b>{u.role === 'salesperson' ? 'Per car' : '–'}</b></div>
      </div>
      <div className="pr-card tm-card">
        <div className="tm-card-h"><h3>Payslips</h3></div>
        {fullTime && !u.employeeId && (
          <div className="pr-note pr-note-orange" style={{ justifyContent: 'space-between' }}>
            <span>Needs a staff ID</span>
            <button type="button" className="tm-edit" onClick={() => onEdit('work')}>Add staff ID</button>
          </div>
        )}
        {!fullTime && !slips.length && <span className="tm-sub" style={{ padding: '8px 0' }}>Commission only · no payslip</span>}
        {fullTime && u.employeeId && !slips.length && <span className="tm-sub" style={{ padding: '8px 0' }}>No payslips yet</span>}
        {slips.map((s) => (
          <div key={s.id} className="tm-kv">
            <span style={{ color: 'var(--pr-text)' }}>{shortMonth(s.payPeriodStart.slice(0, 7))}</span>
            <span className="tm-kv-right">
              <b>{formatRM(takeHome(s))}</b>
              <button type="button" className="tm-icon-btn" aria-label={`View ${shortMonth(s.payPeriodStart.slice(0, 7))} payslip`} onClick={() => onView(s)}><FileText size={18} aria-hidden="true" /></button>
            </span>
          </div>
        ))}
        <div className="tm-kv is-total"><span>Paid this year</span><b>{formatRM(paidYear)}</b></div>
      </div>
    </div>
  );
}

// ── Profile tab ─────────────────────────────────────────────────────
function ProfileTab({ person, user, month, lines, onEdit }: {
  person: Person; user: User; month: string; lines: ReturnType<typeof carPayLines>; onEdit: (e: StaffEdit) => void;
}) {
  const year = month.slice(0, 4);
  const mine = lines.filter((l) => l.userId === user.id);
  const deals = mine.filter((l) => l.kind === 'deal');
  const showSales = user.role === 'salesperson' || deals.some((l) => l.month.startsWith(year));
  return (
    <div className="tm-grid">
      <div className="pr-card tm-card">
        <div className="tm-card-h"><h3>Contact</h3><button type="button" className="tm-edit" onClick={() => onEdit('contact')}>Edit</button></div>
        <div className="tm-kv"><span>Phone</span><b>{user.phone || '–'}</b></div>
        <div className="tm-kv"><span>Email</span><b>{user.email || person.account?.email || '–'}</b></div>
        <div className="tm-kv"><span>Username</span><b>{user.username ? `@${user.username}` : '–'}</b></div>
      </div>
      <div className="pr-card tm-card">
        <div className="tm-card-h"><h3>Work</h3><button type="button" className="tm-edit" onClick={() => onEdit('work')}>Edit</button></div>
        <div className="tm-kv"><span>Staff ID</span>
          {user.employeeId ? <b>{user.employeeId}</b>
            : needsStaffId(person) ? <button type="button" className="tm-edit" onClick={() => onEdit('work')}>Add staff ID</button>
            : <b>–</b>}
        </div>
        <div className="tm-kv"><span>Position</span><b>{user.position || '–'}</b></div>
        <div className="tm-kv"><span>Department</span><b>{user.department || '–'}</b></div>
        <div className="tm-kv"><span>Joined</span><b>{dayMonthYear(user.joiningDate)}</b></div>
      </div>
      <div className="pr-card tm-card">
        <div className="tm-card-h"><h3>Bank</h3><button type="button" className="tm-edit" onClick={() => onEdit('bank')}>Edit</button></div>
        <div className="tm-kv"><span>Bank</span><b>{user.bankName || '–'}</b></div>
        <div className="tm-kv"><span>Account</span><b>{maskAccount(user.bankAccountNumber)}</b></div>
        <div className="tm-kv"><span>Name on account</span><b>{user.bankAccountHolder || '–'}</b></div>
      </div>
      {showSales && (
        <div className="pr-card tm-card">
          <div className="tm-card-h"><h3>Sales</h3></div>
          <div className="tm-kv"><span>{payrollMonthLabel(month)}</span><b>{cars(deals.filter((l) => l.month === month).length)}</b></div>
          <div className="tm-kv"><span>{year}</span><b>{cars(deals.filter((l) => l.month.startsWith(year)).length)}</b></div>
          <div className="tm-kv"><span>Commission {year}</span><b className="is-gold">{formatRM(mine.filter((l) => l.month.startsWith(year)).reduce((s, l) => s + l.amount, 0))}</b></div>
        </div>
      )}
    </div>
  );
}

// ── Login tab ───────────────────────────────────────────────────────
function SignIn({ acc }: { acc: Accounts }) {
  const currentUser = useStore((s) => s.currentUser);
  const [username, setUsername] = useState(currentUser?.role === 'director' ? currentUser.username : '');
  const [password, setPassword] = useState('');
  const submit = async (e: FormEvent) => { e.preventDefault(); await acc.signIn(username, password); setPassword(''); };
  return (
    <form className="pr-card tm-card tm-form" onSubmit={(e) => void submit(e)}>
      <div className="tm-card-h"><h3>Sign in to manage logins</h3></div>
      <label>Username<input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required maxLength={100} /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required maxLength={72} /></label>
      <button type="submit" className="pr-btn-gold" disabled={acc.busy}>{acc.busy ? 'Please wait…' : 'Continue'}</button>
      {acc.error && <p role="alert" className="pr-note pr-note-red">{acc.error}</p>}
    </form>
  );
}

function LinkBox({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="tm-link">
      <span>Setup link · 48 hours · send privately</span>
      <input readOnly aria-label="Setup link" value={url} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="pr-btn-line" onClick={async () => { try { await navigator.clipboard.writeText(url); setCopied(true); } catch { /* the link stays selectable */ } }}>
        {copied ? <><Check size={16} aria-hidden="true" />Copied</> : <><Copy size={16} aria-hidden="true" />Copy link</>}
      </button>
    </div>
  );
}

function RoleFields({ role, access, setRole, setAccess }: { role: string; access: string; setRole: (r: string) => void; setAccess: (a: string) => void }) {
  const fixed = ['director', 'shareholder'].includes(role) || role.startsWith('garage_');
  return (
    <>
      <label>Role
        <select value={role} onChange={(e) => { setRole(e.target.value); setAccess(accessFor(e.target.value, access)); }}>
          {!role && <option value="" disabled>Choose role</option>}
          {Object.entries(STAFF_ROLE_LABELS).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select>
      </label>
      <label>Business
        <select value={access} disabled={fixed} onChange={(e) => setAccess(e.target.value)}>
          {!access && <option value="" disabled>Choose business</option>}
          {Object.entries(BUSINESS_LABELS).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select>
      </label>
    </>
  );
}

function LoginTab({ person, acc }: { person: Person; acc: Accounts }) {
  const a = person.account;
  const [role, setRole] = useState(a?.existingOnly ? '' : a?.role ?? '');
  const [access, setAccess] = useState(a?.existingOnly ? '' : a?.businessAccess ?? '');
  const [confirmOff, setConfirmOff] = useState(false);
  useEffect(() => { setRole(a?.existingOnly ? '' : a?.role ?? ''); setAccess(a?.existingOnly ? '' : a?.businessAccess ?? ''); }, [a?.id, a?.role, a?.businessAccess, a?.existingOnly]);

  if (acc.state === 'checking') return <div className="pr-card tm-card"><span className="tm-sub">Checking…</span></div>;
  if (acc.state === 'signin') return <SignIn acc={acc} />;
  if (!a) return <div className="pr-card tm-card"><span className="tm-sub">No login.</span></div>;
  const state = loginState(a)!;
  const changed = role !== a.role || access !== a.businessAccess;
  const link = acc.link && acc.link.target === a.id ? acc.link.url : '';
  return (
    <div className="tm-grid">
      <div className="pr-card tm-card">
        <div className="tm-card-h"><h3>Login</h3></div>
        <div className="tm-kv"><span>Username</span><b>@{a.username}</b></div>
        <div className="tm-kv"><span>Email</span><b>{a.email || '–'}</b></div>
        <div className="tm-kv"><span>Status</span><span className={`pr-pill ${state.cls}`}>{state.text}</span></div>
        {!a.existingOnly && (
          <div className="tm-btns">
            {a.enabled && !a.verified
              ? <button type="button" className="pr-btn-glass" disabled={acc.busy} onClick={() => void acc.run({ action: 'invite', targetId: a.id })}>New setup link</button>
              : <span />}
            {a.enabled
              ? <button type="button" className="tm-btn-red" disabled={acc.busy} onClick={() => setConfirmOff(true)}>Turn off</button>
              : <button type="button" className="pr-btn-glass" disabled={acc.busy} onClick={() => void acc.run({ action: 'update', id: a.id, role: a.role, businessAccess: a.businessAccess, enabled: true })}>Turn on</button>}
          </div>
        )}
        {link && <LinkBox url={link} />}
        {acc.error && <p role="alert" className="pr-note pr-note-red" style={{ marginTop: 12 }}>{acc.error}</p>}
      </div>
      <form className="pr-card tm-card tm-form" onSubmit={(e) => {
        e.preventDefault();
        if (!role || !access) return;
        void acc.run(a.existingOnly ? { action: 'connect', targetId: a.id, role, businessAccess: access } : { action: 'update', id: a.id, role, businessAccess: access, enabled: a.enabled });
      }}>
        <div className="tm-card-h"><h3>{a.existingOnly ? 'Set up login' : 'Role and access'}</h3></div>
        <RoleFields role={role} access={access} setRole={setRole} setAccess={setAccess} />
        <button type="submit" className="pr-btn-gold" disabled={acc.busy || !role || !access || (!a.existingOnly && !changed)}>
          {a.existingOnly ? 'Create setup link' : 'Save'}
        </button>
      </form>
      <Modal isOpen={confirmOff} onClose={() => setConfirmOff(false)} title={`Turn off ${person.name}'s login?`}
        footer={<div className="flex gap-3">
          <button type="button" onClick={() => setConfirmOff(false)} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
          <button type="button" disabled={acc.busy} onClick={async () => { if (await acc.run({ action: 'update', id: a.id, role: a.role, businessAccess: a.businessAccess, enabled: false })) setConfirmOff(false); }} className="flex-1 px-4 py-2.5 rounded-lg text-sm font-semibold bg-red-500/90 text-white">Turn off</button>
        </div>}>
        <p className="text-gray-300 text-sm">They can't sign in until you turn it on again. Their records stay.</p>
      </Modal>
    </div>
  );
}

// ── Add person ──────────────────────────────────────────────────────
function AddPersonDialog({ acc, onClose }: { acc: Accounts; onClose: () => void }) {
  const [role, setRole] = useState('salesperson');
  const [access, setAccess] = useState('used_car');
  useEffect(() => { acc.clearError(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const open = acc.invitations.filter((i) => !i.used && !i.revoked && new Date(i.expiresAt).getTime() > Date.now());
  const link = acc.link && acc.link.target === null ? acc.link.url : '';
  return (
    <Modal isOpen onClose={onClose} title="Add person">
      <div className="pr-dialog">
        {acc.state === 'checking' && <span className="tm-sub">Checking…</span>}
        {acc.state === 'signin' && <SignIn acc={acc} />}
        {acc.state === 'ready' && (
          <>
            <form className="tm-form" onSubmit={(e) => { e.preventDefault(); void acc.run({ action: 'invite', role, businessAccess: access }); }}>
              <RoleFields role={role} access={access} setRole={setRole} setAccess={setAccess} />
              <button type="submit" className="pr-btn-gold" disabled={acc.busy}>Create setup link</button>
            </form>
            {link && <LinkBox url={link} />}
            {acc.error && <p role="alert" className="pr-note pr-note-red">{acc.error}</p>}
            {open.length > 0 && (
              <div className="pr-section">
                <div className="pr-section-title">Open links</div>
                {open.map((i) => (
                  <div key={i.id} className="tm-kv">
                    <span>{roleName(i.role)} · until {new Date(i.expiresAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}</span>
                    <button type="button" className="tm-edit" disabled={acc.busy} onClick={() => void acc.run({ action: 'revoke', id: i.id })}>Cancel link</button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
