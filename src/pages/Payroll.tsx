import './payroll.css';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { isMonth, oneOf, useUrlState } from '../hooks/useUrlState';
import { AlertCircle, ArrowRightLeft, CalendarDays, Car as CarIcon, Check, ChevronLeft, ChevronRight, Contact, FileText, Lock, Undo2, X } from 'lucide-react';
import { useStore } from '../store';
import Modal from '../components/Modal';
import PayslipPreviewOverlay from '../components/PayslipPreviewOverlay';
import PayrollTabs from '../components/PayrollTabs';
import PayrollCarousel, { type PayrollView } from '../components/PayrollCarousel';
import DirectorPayCard from '../components/DirectorPayCard';
import CompanyBankPaymentDialog from '../components/CompanyBankPaymentDialog';
import { companyBankPaymentsEnabled } from '../lib/companyBankPayments';
import { applyStaffPayFixes, confirmBillFixes } from '../lib/staffPayFollowsCar';
import { formatRM, generateId } from '../utils/format';
import { basicPayLabel, getsPayslip, isFreelanceIn, isTradeInCar } from '../utils/generatePayments';
import { computePayslipDraft, computeYtdForPayslip, findExistingPayslip, generatePayslipNo } from '../utils/payslip';
import {
  FULL_CONFIRM_FROM, carPayLines, defaultPayrollMonth, collectConfirmBills, collectConfirmPayslips, collectPayslipRefresh, collectPayrollJournal, draftPayroll,
  collectDirectorConfirm, directorFeeOf, directorMonth, paidInMonth, payrollMonthLabel, payrollSnapshot, realDeliveryDate, savedLineMonths, shiftMonth,
  type PayLine, type PayrollPerson, type TradeInChoice,
} from '../utils/payrollMonth';
import { toast } from '../utils/toast';
import { User, Payslip, Car, Customer, Payment } from '../types';

function inputCls(error?: string) {
  return `w-full bg-obsidian-700/60 border ${error ? 'border-red-500/50' : 'border-obsidian-400/60'} text-white placeholder-gray-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-gold-500 transition-colors`;
}

function FormField({ label, children, error, className }: { label: string; children: React.ReactNode; error?: string; className?: string }) {
  return (
    <div className={className}>
      <label className="block text-gray-300 text-xs font-medium mb-1.5">{label}</label>
      {children}
      {error && <p className="text-red-400 text-xs mt-1">{error}</p>}
    </div>
  );
}

const ROLE_LABEL: Record<string, string> = { director: 'Director', salesperson: 'Salesperson', mechanic: 'Mechanic', admin: 'Admin' };

const emptyPayslipForm = {
  payDate: new Date().toISOString().slice(0, 10),
  paymentMethod: 'Bank Transfer',
  basicSalary: 0,
  salesCommission: 0,
  performanceBonus: 0,
  allowance: 0,
  epfEmployee: 0,
  socsoEmployee: 0,
  eisEmployee: 0,
  pcbTax: 0,
  otherDeduction: 0,
  epfEmployer: 0,
  socsoEmployer: 0,
  eisEmployer: 0,
  onProbation: false,
};

const thisMonth = () => new Date().toISOString().slice(0, 7);
const shortMonth = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-MY', { month: 'short' });
const dayMonth = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' }) : '');
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const dash = (n: number) => (n ? formatRM(n) : '–');
const carName = (c?: Car) => (c ? `${c.make} ${c.model}`.trim() : 'Car');
const carTitle = (l: PayLine, c?: Car) => `${l.plate ?? c?.carPlate ?? ''}${l.plate || c?.carPlate ? ' · ' : ''}${carName(c)}`;

type PayState = 'draft' | 'paid' | 'topay' | 'part' | 'none';
const PILL: Record<PayState, [string, string]> = {
  draft: ['is-draft', 'Draft'], paid: ['is-paid', 'Paid'], topay: ['is-topay', 'To pay'], part: ['is-topay', 'Part paid'], none: ['is-none', '–'],
};

const LockIcon = ({ size = 16 }: { size?: number }) => <Lock size={size} aria-hidden="true" />;

export default function Payroll() {
  const navigate = useNavigate();
  const currentUser = useStore((s) => s.currentUser);
  const users = useStore((s) => s.users);
  const updateCar = useStore((s) => s.updateCar);
  const cars = useStore((s) => s.cars);
  const customers = useStore((s) => s.customers);
  const payments = useStore((s) => s.payments);
  const batchAddPayments = useStore((s) => s.batchAddPayments);
  const journalEntries = useStore((s) => s.journalEntries);
  const batchAddJournalEntries = useStore((s) => s.batchAddJournalEntries);
  const payslips = useStore((s) => s.payslips);
  const addPayslip = useStore((s) => s.addPayslip);
  const payrollMonths = useStore((s) => s.payrollMonths);
  const payrollMonthsReady = useStore((s) => s.payrollMonthsReady);
  const loadPayrollMonths = useStore((s) => s.loadPayrollMonths);
  const phase2Loaded = useStore((s) => s.phase2Loaded);
  const directorFees = useStore((s) => s.directorFees);
  const saveDirectorFee = useStore((s) => s.saveDirectorFee);

  const isDirector = currentUser?.role === 'director';
  const [params] = useSearchParams();
  // Team's "Open in Payroll" sends the month and the person.
  // Month, card and person live in the web address, so a refresh keeps your place.
  const [month, setMonth] = useUrlState('month', defaultPayrollMonth(), isMonth);
  const [selId, setSelId] = useUrlState<string>('person', '');
  const sel = selId || null;
  const setSel = (id: string | null) => setSelId(id ?? '');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dialog, setDialog] = useState<'confirm' | 'as_is' | 'unlock' | 'dir_confirm' | 'dir_undo' | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [payslipTarget, setPayslipTarget] = useState<User | null>(null);
  const [payslipForm, setPayslipForm] = useState(emptyPayslipForm);
  const [payslipError, setPayslipError] = useState('');
  const [previewPayslip, setPreviewPayslip] = useState<{ slip: Payslip; draft: boolean } | null>(null);

  useEffect(() => { void loadPayrollMonths(); }, [loadPayrollMonths]);

  const label = payrollMonthLabel(month);
  const short = shortMonth(month);
  const saved = payrollMonths.find((m) => m.month === month);
  const lockedMonths = useMemo(() => new Set(payrollMonths.map((m) => m.month)), [payrollMonths]);
  const nextOpen = useMemo(() => {
    let m = shiftMonth(month, 1);
    for (let i = 0; i < 240 && lockedMonths.has(m); i++) m = shiftMonth(m, 1);
    return m;
  }, [month, lockedMonths]);
  const draft = useMemo(
    () => (saved ? null : draftPayroll({ month, users, cars, customers, payments, payslips, locked: payrollMonths, directorFees })),
    [saved, month, users, cars, customers, payments, payslips, payrollMonths, directorFees],
  );
  // People paid this month first; anyone with nothing this month goes last.
  const everyone: PayrollPerson[] = useMemo(() => {
    const list = saved ? saved.people : draft!.people;
    return [...list.filter((p) => p.total > 0), ...list.filter((p) => !(p.total > 0))];
  }, [saved, draft]);
  // Directors are paid on the Director card; the Used car list is staff only.
  const people = useMemo(() => everyone.filter((p) => p.role !== 'director'), [everyone]);
  const directors = useMemo(() => directorMonth({ month, users, fees: directorFees, payslips, cars, customers, payments }), [month, users, directorFees, payslips, cars, customers, payments]);
  const [view, setView] = useUrlState<PayrollView>('card', users.find((u) => u.id === params.get('person'))?.role === 'director' ? 'director' : 'uc', oneOf(['uc', 'garage', 'director']));
  const carById = useMemo(() => new Map(cars.map((c) => [c.id, c])), [cars]);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const paymentById = useMemo(() => new Map(payments.map((p) => [p.id, p])), [payments]);

  const payStateOf = (p: PayrollPerson): PayState => {
    if (p.role === 'director' ? !p.confirmed : !saved) return 'draft';
    const bills = p.paymentIds.map((id) => paymentById.get(id)).filter(Boolean);
    if (!bills.length) return 'none';
    const paid = bills.filter((b) => b!.status === 'transferred').length;
    return paid === bills.length ? 'paid' : paid === 0 ? 'topay' : 'part';
  };
  const unpaidOf = (p: PayrollPerson) => p.paymentIds.reduce((s, id) => {
    const b = paymentById.get(id);
    return b && b.status !== 'transferred' ? s + Math.round(b.amount * 100) : s;
  }, 0) / 100;
  const paidPeople = saved ? people.filter((p) => payStateOf(p) === 'paid').length : 0;
  const toPay = saved ? people.filter((p) => unpaidOf(p) > 0) : [];
  const toPayTotal = toPay.reduce((s, p) => s + Math.round(unpaidOf(p) * 100), 0) / 100;
  const paidBills = saved ? paidInMonth(saved, payments) : [];

  const total = people.reduce((s, p) => s + Math.round(p.total * 100), 0) / 100;
  const commission = people.reduce((s, p) => s + Math.round(p.commission * 100), 0) / 100;
  const carCount = people.reduce((s, p) => s + p.lines.length, 0);
  const payslipOf = (p: PayrollPerson) => findExistingPayslip(payslips, p.userId, month);
  const staffIdOf = (p: PayrollPerson) => userById.get(p.userId)?.employeeId || p.staffId;
  // Freelance month: before the joining date. Commission only, payslip when there is pay.
  const freelanceOf = (p: PayrollPerson) => { const u = userById.get(p.userId); return !!u && isFreelanceIn(u, month); };
  const slipOk = (p: PayrollPerson) => { const u = userById.get(p.userId); return p.role === 'director' || p.fullTime || (!!u && getsPayslip(u, month, p.total)); };
  const slipsDue = everyone.filter((p) => slipOk(p) && (p.total > 0 || (p.garage ?? 0) > 0 || (p.garageAllowance ?? 0) > 0));
  const slipsMade = slipsDue.filter((p) => payslipOf(p));
  const missingIds = slipsDue.filter((p) => !payslipOf(p) && !staffIdOf(p));

  // Cars in a locked month that still have no salesperson: paid late once set.
  const lockedNoSalesperson = useMemo(() => {
    if (!saved) return [];
    const savedKeys = savedLineMonths(payrollMonths);
    return cars.flatMap((c) => carPayLines(c, customers, payments)).filter((l) => l.kind === 'deal' && !l.userId && l.month === month && !savedKeys.has(l.key));
  }, [saved, cars, customers, payments, payrollMonths, month]);
  const noSalesperson = saved ? lockedNoSalesperson : draft!.noSalesperson;
  const early = draft?.early ?? [];
  // Trade-in sourcing waiting for a month. Choice B is the month it would count
  // in now (its Car In month), or next month when it has not come in yet.
  type TradeInOption = TradeInChoice & { bMonth: string; bLabel: string };
  const tradeIns: TradeInOption[] = (draft?.tradeIns ?? []).map((t) => {
    const bMonth = t.currentMonth ?? shiftMonth(month, 1);
    return { ...t, bMonth, bLabel: `${t.currentMonth ? 'Keep' : 'Count'} in ${shortMonth(bMonth)}` };
  });

  // The current month can be confirmed early (Eric, 31 Dec): later pay goes to the next month, or Unlock while nobody is paid.
  const canConfirm = !saved && month <= thisMonth();
  const canLockAsIs = !saved && month < FULL_CONFIRM_FROM;

  // ── Actions ────────────────────────────────────────────────────────
  const countIn = async (carId: string, target: string) => {
    try { await updateCar(carId, { commissionCreditedEarly: true, commissionCreditedMonth: target }); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Not saved. Try again.'); }
  };
  // Keep (or put back) a car in the month it was really delivered. The month
  // is saved so the car is not offered again.
  const keepReal = async (carId: string) => {
    const car = carById.get(carId);
    if (!car) return;
    try { await updateCar(carId, { commissionCreditedEarly: false, commissionCreditedMonth: realDeliveryDate(car, customers).slice(0, 7) }); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Not saved. Try again.'); }
  };
  // Trade-in sourcing month, picked by the Director. Saved on the car and
  // locked with that month's payroll. Empty clears the choice.
  // The amount on a pay line is the car's own number: editing it here saves the
  // car (commission, sourcing or intake bonus), so both always agree.
  const setLineAmount = async (l: PayLine, v: number) => {
    const patch: Partial<Car> = l.kind === 'deal' ? { salesCommission: v } : l.kind === 'sourcing' ? { sourceCommission: v } : l.kind === 'introducer' ? { introducerCommission: v } : { intakeCommission: v };
    try { await updateCar(l.carId, patch); toast.success('Saved'); return true; }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Not saved. Try again.'); return false; }
  };
  const setSourcingMonth = async (carId: string, m: string) => {
    try { await updateCar(carId, { sourceCreditedMonth: m }); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Not saved. Try again.'); }
  };
  const openPerson = (id: string) => { setSel(id); setSheetOpen(true); };
  const openCar = (carId: string) => {
    const car = carById.get(carId);
    navigate(car?.status === 'delivered' ? `/history/${carId}` : `/inventory/${carId}`);
  };
  // One payment, one slip: a person's whole month (salary, commission,
  // sourcing), or everyone's at once for a bank bulk payment.
  const [payBills, setPayBills] = useState<{ bills: Payment[]; title: string } | null>(null);
  const unpaidBillsOf = (p: PayrollPerson) => p.paymentIds.map((id) => paymentById.get(id)).filter((b): b is Payment => !!b && b.status !== 'transferred');
  const openPay = (list: PayrollPerson[], title: string) => {
    const bills = list.flatMap(unpaidBillsOf);
    if (!bills.length) return;
    if (!companyBankPaymentsEnabled || !currentUser || bills.length > 50) { navigate('/payments?kind=staff_pay'); return; }
    setPayBills({ bills, title });
  };

  const confirmPreview = useMemo(() => {
    if (!draft || dialog !== 'confirm' || !currentUser) return null;
    const bills = collectConfirmBills({ month, draft, users, cars, customers, payments });
    const slips = collectConfirmPayslips({ month, draft, users, payslips, createdBy: currentUser.id });
    return { bills: bills.length, slips: slips.length };
  }, [draft, dialog, currentUser, month, users, cars, customers, payments, payslips]);

  const closeDialog = () => { if (!busy) { setDialog(null); setDialogError(''); } };

  // Confirm: bills, then pay books entries, then payslips, then save and lock.
  // Each part skips what already exists, so pressing again after a failure is safe.
  const runConfirm = async () => {
    if (!currentUser || !draft) return;
    setBusy(true); setDialogError('');
    try {
      // Older unpaid bills take the amount and person shown here first.
      for (const l of draft.people.flatMap((p) => p.lines)) {
        const car = carById.get(l.carId);
        const fixes = car ? confirmBillFixes([l], useStore.getState().payments, users) : [];
        if (car && fixes.length) await applyStaffPayFixes({ car, fixes, actorId: currentUser.id }, {
          journalEntries: useStore.getState().journalEntries,
          updatePayment: (id, p) => useStore.getState().updatePayment(id, p),
          voidJournalEntry: (id, by, why) => useStore.getState().voidJournalEntry(id, by, why),
          restoreJournalEntry: (id) => useStore.getState().restoreJournalEntry(id),
          addJournalEntry: (e) => useStore.getState().addJournalEntry(e),
        });
      }
      const synced = useStore.getState().payments;
      const bills = collectConfirmBills({ month, draft, users, cars, customers, payments: synced });
      if (bills.length) await batchAddPayments(bills);
      const allPayments = [...bills, ...synced];
      const withBills = draftPayroll({ month, users, cars, customers, payments: allPayments, payslips, locked: payrollMonths, directorFees });
      const ids = new Set(withBills.people.flatMap((p) => p.paymentIds));
      const entries = collectPayrollJournal({ month, bills: allPayments.filter((p) => ids.has(p.id)), users, cars, journalEntries, createdBy: currentUser.id });
      if (entries.length) await batchAddJournalEntries(entries);
      const slips = collectConfirmPayslips({ month, draft: withBills, users, payslips, createdBy: currentUser.id });
      for (const slip of slips) await addPayslip(slip);
      for (const slip of collectPayslipRefresh({ month, draft: withBills, users, payslips })) await useStore.getState().updatePayslip(slip);
      const final = draftPayroll({ month, users, cars, customers, payments: allPayments, payslips: [...slips, ...payslips], locked: payrollMonths, directorFees });
      await useStore.getState().lockPayrollMonth(payrollSnapshot(final, 'confirmed', currentUser.id));
      setDialog(null);
      toast.success(`${label} locked`);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const runLockAsIs = async () => {
    if (!currentUser || !draft) return;
    setBusy(true); setDialogError('');
    try {
      // Workers get their payslip for the month (new, or brought in line).
      for (const slip of collectConfirmPayslips({ month, draft, users, payslips, createdBy: currentUser.id })) await addPayslip(slip);
      for (const slip of collectPayslipRefresh({ month, draft, users, payslips })) await useStore.getState().updatePayslip(slip);
      await useStore.getState().lockPayrollMonth(payrollSnapshot(draft, 'as_is', currentUser.id));
      setDialog(null);
      toast.success(`${label} locked`);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const runUnlock = async () => {
    setBusy(true); setDialogError('');
    try {
      await useStore.getState().unlockPayrollMonth(month);
      setDialog(null);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Not unlocked. Try again.');
    } finally {
      setBusy(false);
    }
  };

  // ── Director pay: its own Confirm and Undo ─────────────────────────
  // Each step skips what is already done, so pressing again after a failure is safe.
  const runDirectorConfirm = async () => {
    if (!currentUser) return;
    setBusy(true); setDialogError('');
    try {
      const st = useStore.getState();
      for (const p of directors) {
        const row = st.directorFees.find((f) => f.id === `${month}:${p.userId}`);
        const a = { usedCar: p.basic, garage: p.garage ?? 0, usedCarAllowance: p.allowance, garageAllowance: p.garageAllowance ?? 0 };
        const c = (n: number) => Math.round(n * 100);
        if (!p.confirmed && (Object.values(a).some((v) => v > 0) || p.commission > 0) && (!row || c(row.usedCar) !== c(a.usedCar) || c(row.garage) !== c(a.garage) || c(row.usedCarAllowance ?? 0) !== c(a.usedCarAllowance) || c(row.garageAllowance ?? 0) !== c(a.garageAllowance)))
          await saveDirectorFee(month, p.userId, a);
      }
      const now = useStore.getState();
      const plan = collectDirectorConfirm({ month, directors, users, payments: now.payments, journalEntries: now.journalEntries, payslips: now.payslips, createdBy: currentUser.id, cars });
      if (!plan.links.length) throw new Error('Type an amount first.');
      if (plan.bills.length) await batchAddPayments(plan.bills);
      if (plan.entries.length) await batchAddJournalEntries(plan.entries);
      for (const slip of plan.slips) await addPayslip(slip);
      for (const l of plan.links) await useStore.getState().setDirectorFeeConfirmed(month, l.userId, { paymentId: l.paymentId, allowancePaymentId: l.allowancePaymentId });
      setDialog(null);
      toast.success(`Director pay ${short} confirmed`);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Not saved. Try again.');
    } finally { setBusy(false); }
  };
  const runDirectorUndo = async () => {
    if (!currentUser) return;
    setBusy(true); setDialogError('');
    try {
      for (const p of directors.filter((d) => d.confirmed)) {
        let st = useStore.getState();
        const bills = p.paymentIds.map((id) => st.payments.find((b) => b.id === id));
        if (bills.some((bill) => bill && (bill.status === 'transferred' || (bill.bankPaidCents ?? 0) > 0))) throw new Error(`${p.name} is already paid, so it cannot be undone.`);
        for (const billId of p.paymentIds) {
          st = useStore.getState();
          const bill = st.payments.find((b) => b.id === billId);
          // Salary and allowance entries point at the bill; commission entries at the car.
          const mine = (j: { sourceType?: string; sourceId?: string }) => ((j.sourceType === 'salary' || j.sourceType === 'allowance') && j.sourceId === billId)
            || (!!bill?.carId && j.sourceType === bill.type && j.sourceId === bill.carId);
          for (const e of st.journalEntries.filter((j) => !j.voided && mine(j))) await st.voidJournalEntry(e.id, currentUser.id, 'Director pay undone');
          if (st.payments.some((b) => b.id === billId)) await st.deletePayment(billId);
        }
        st = useStore.getState();
        const slip = findExistingPayslip(st.payslips, p.userId, month);
        if (slip) await st.deletePayslip(slip.id);
        await st.setDirectorFeeConfirmed(month, p.userId, false);
      }
      setDialog(null);
      toast.success(`Director pay ${short} undone`);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Not undone. Try again.');
    } finally { setBusy(false); }
  };

  // ── Payslips ───────────────────────────────────────────────────────
  const slipDraftFor = (p: PayrollPerson) => {
    const u = userById.get(p.userId);
    return u ? computePayslipDraft({ user: u, month, salesCommission: p.commission, campaignBonus: p.bonus, directorFee: directorFeeOf(u, p) }) : null;
  };
  // A locked month's missing payslip is made from the saved numbers.
  const openMakePayslip = (p: PayrollPerson) => {
    const u = userById.get(p.userId);
    const d = slipDraftFor(p);
    if (!u || !d) return;
    setPayslipTarget(u);
    setPayslipError('');
    setPayslipForm({ ...emptyPayslipForm, ...d });
  };
  const showPreview = (p: PayrollPerson) => {
    const existing = payslipOf(p);
    if (existing) { setPreviewPayslip({ slip: existing, draft: false }); return; }
    const d = slipDraftFor(p);
    if (!d) return;
    const [y, mm] = month.split('-');
    const id = staffIdOf(p);
    setPreviewPayslip({ draft: true, slip: { ...d, id: 'preview', payslipNo: id ? generatePayslipNo(id, y, mm) : 'Preview', payDate: new Date().toISOString().slice(0, 10), paymentMethod: 'Bank Transfer', onProbation: false, createdAt: new Date().toISOString(), createdBy: currentUser?.id ?? '' } });
  };
  const toggleProbation = (onProbation: boolean) => {
    setPayslipForm((f) => ({
      ...f,
      onProbation,
      epfEmployee: onProbation ? 0 : f.epfEmployee,
      socsoEmployee: onProbation ? 0 : f.socsoEmployee,
      eisEmployee: onProbation ? 0 : f.eisEmployee,
      epfEmployer: onProbation ? 0 : f.epfEmployer,
      socsoEmployer: onProbation ? 0 : f.socsoEmployer,
      eisEmployer: onProbation ? 0 : f.eisEmployer,
      pcbTax: onProbation ? 0 : f.pcbTax,
    }));
  };
  const handleGeneratePayslip = async () => {
    if (!payslipTarget || !currentUser) return;
    if (!payslipTarget.employeeId) { setPayslipError('Add a staff ID first (Team page).'); return; }
    const existing = findExistingPayslip(payslips, payslipTarget.id, month);
    if (existing) { setPayslipTarget(null); setPreviewPayslip({ slip: existing, draft: false }); return; }
    const [year, mm] = month.split('-');
    const payslip: Payslip = {
      id: generateId(),
      userId: payslipTarget.id,
      payslipNo: generatePayslipNo(payslipTarget.employeeId, year, mm),
      payPeriodStart: `${month}-01`,
      payPeriodEnd: new Date(Number(year), Number(mm), 0).toISOString().slice(0, 10),
      payDate: payslipForm.payDate,
      paymentMethod: payslipForm.paymentMethod,
      basicSalary: payslipForm.basicSalary,
      salesCommission: payslipForm.salesCommission,
      performanceBonus: payslipForm.performanceBonus,
      allowance: payslipForm.allowance,
      epfEmployee: payslipForm.epfEmployee,
      socsoEmployee: payslipForm.socsoEmployee,
      eisEmployee: payslipForm.eisEmployee,
      pcbTax: payslipForm.pcbTax,
      otherDeduction: payslipForm.otherDeduction,
      epfEmployer: payslipForm.epfEmployer,
      socsoEmployer: payslipForm.socsoEmployer,
      eisEmployer: payslipForm.eisEmployer,
      onProbation: payslipForm.onProbation,
      createdAt: new Date().toISOString(),
      createdBy: currentUser.id,
    };
    try {
      await addPayslip(payslip);
      setPayslipTarget(null);
      setPreviewPayslip({ slip: payslip, draft: false });
    } catch (err) {
      setPayslipError(err instanceof Error ? err.message : 'Not saved. Try again.');
    }
  };

  // ── Needs a look ───────────────────────────────────────────────────
  type Need = { key: string; tone: 'gold' | 'orange' | 'red'; icon: 'car' | 'trade' | 'id' | 'alert'; title: string; sub: string; btn?: string; act?: () => void; btn2?: string; act2?: () => void };
  const needs: Need[] = [];
  for (const l of early) {
    const car = carById.get(l.carId);
    const who = l.userId ? userById.get(l.userId)?.name : undefined;
    needs.push({ key: `early-${l.key}`, tone: 'gold', icon: 'car', title: carTitle(l, car), sub: `Delivered ${dayMonth(car ? realDeliveryDate(car, customers) : '')}${who ? ` by ${who}` : ''}`, btn: isDirector ? `Count in ${short}` : undefined, act: () => countIn(l.carId, month), btn2: isDirector ? `Keep in ${shortMonth(l.month)}` : undefined, act2: () => keepReal(l.carId) });
  }
  for (const t of tradeIns) {
    const who = userById.get(t.userId)?.name;
    needs.push({ key: `trade-${t.carId}`, tone: 'gold', icon: 'trade', title: `${t.plate ? `${t.plate} · ` : ''}${t.label}`, sub: `Trade-in ${formatRM(t.amount)}${who ? ` · ${who}` : ''} · ${t.carInDate ? `Car In ${dayMonth(t.carInDate)}` : 'no Car In yet'}`, btn: isDirector ? `Count in ${short}` : undefined, act: () => setSourcingMonth(t.carId, month), btn2: isDirector ? t.bLabel : undefined, act2: () => setSourcingMonth(t.carId, t.bMonth) });
  }
  for (const p of missingIds) needs.push({ key: `id-${p.userId}`, tone: 'orange', icon: 'id', title: p.name, sub: saved ? 'No staff ID · payslip waiting' : 'No staff ID · no payslip', btn: isDirector ? 'Add ID' : undefined, act: () => navigate(`/team?person=${p.userId}&tab=profile&edit=work`) });
  if (saved) for (const p of slipsDue) {
    if (!payslipOf(p) && staffIdOf(p)) needs.push({ key: `slip-${p.userId}`, tone: 'orange', icon: 'id', title: p.name, sub: 'Payslip not made', btn: isDirector ? 'Make' : undefined, act: () => openMakePayslip(p) });
  }
  for (const l of noSalesperson) {
    const car = carById.get(l.carId);
    const when = car ? dayMonth(realDeliveryDate(car, customers)) : '';
    needs.push({ key: `sp-${l.key}`, tone: 'red', icon: 'alert', title: carTitle(l, car), sub: saved ? `No salesperson · goes to ${shortMonth(nextOpen)} when set` : `${l.late ? `Late from ${shortMonth(l.month)} · ` : `Delivered ${when} · `}no salesperson`, btn: 'Set', act: () => openCar(l.carId) });
  }

  // The side panel follows the view: a director on the Director card, staff on Used car.
  const pool = view === 'director' ? directors : people;
  const current = (sel && pool.find((p) => p.userId === sel)) || pool.find((p) => p.total > 0) || pool[0];

  const stepCheck = saved ? 'Done' : needs.length ? `${needs.length} to look at` : 'All clear';
  const stepConfirm = saved
    ? `Locked ${new Date(saved.lockedAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}`
    : month > thisMonth() ? `From 1 ${shortMonth(month)}` : month === thisMonth() ? 'Month still open' : 'Saves and locks';

  return (
    <div className="pr-page">
      <div className="pr-top">
        <h1 className="pr-title">Payroll</h1>
        {/* Staff buttons: kept in place (hidden) on other cards so the page does not jump. */}
        <span className={`pr-staff-bar ${view === 'uc' ? '' : 'is-hidden'}`} aria-hidden={view !== 'uc'}>
        {saved ? <span className="pr-chip pr-chip-gold"><LockIcon size={14} />{saved.mode === 'as_is' ? 'Locked as is' : 'Locked'}</span> : <span className="pr-chip pr-chip-grey">Draft</span>}
        <div className="pr-actions">
          {isDirector && payrollMonthsReady && canConfirm && (
            <button type="button" className="pr-btn-gold" onClick={() => setDialog('confirm')} disabled={!phase2Loaded}><LockIcon />Confirm payroll</button>
          )}
          {isDirector && payrollMonthsReady && canLockAsIs && (
            <button type="button" className="pr-btn-glass" onClick={() => setDialog('as_is')} disabled={!phase2Loaded}><LockIcon />Lock as is</button>
          )}
          {saved && isDirector && (
            <button type="button" className="pr-btn-glass" onClick={() => setDialog('unlock')} disabled={paidBills.length > 0} title={paidBills.length ? 'Someone is paid, so it stays locked.' : undefined}>Unlock</button>
          )}
          {saved && (toPay.length > 0
            ? (isDirector
              ? <button type="button" className="pr-btn-gold" onClick={() => openPay(toPay, `Pay ${label}`)}>Pay {toPay.length} {toPay.length === 1 ? 'person' : 'people'} · {formatRM(toPayTotal)}</button>
              : <span className="pr-chip pr-chip-grey">{formatRM(toPayTotal)} to pay</span>)
            : people.length > 0 && <span className="pr-btn-green"><Check size={16} />All paid</span>)}
        </div>
        </span>
      </div>

      <PayrollTabs />

      {isDirector && !payrollMonthsReady && (
        <div className="pr-note pr-note-orange">
          <AlertCircle size={16} aria-hidden="true" />
          <span style={{ marginRight: 'auto' }}>Locking payroll needs a one-time setup.</span>
          <button type="button" className="pr-link" onClick={() => void loadPayrollMonths()}>Try again</button>
        </div>
      )}

      <PayrollCarousel view={view} onChange={(v) => { setView(v); setSheetOpen(false); }}
        subs={{ uc: `${people.filter((p) => p.total > 0).length} staff`, garage: 'Coming soon', director: `${directors.length} ${directors.length === 1 ? 'director' : 'directors'}` }} />

      <div className="pr-month-row">
        <div className="pr-monthnav">
          <button type="button" aria-label="Previous month" onClick={() => { setMonth(shiftMonth(month, -1)); setSel(null); setSheetOpen(false); }}><ChevronLeft size={18} /></button>
          <span aria-live="polite">{label}</span>
          <button type="button" aria-label="Next month" onClick={() => { setMonth(shiftMonth(month, 1)); setSel(null); setSheetOpen(false); }}><ChevronRight size={18} /></button>
        </div>
      </div>

      {view === 'garage' ? (
        <section className="pr-card pr-soon" aria-label="Garage payroll"><b>Garage payroll</b><span className="pr-muted">Coming soon</span></section>
      ) : <>
      {view === 'uc' && <>
      <ol className="pr-steps" aria-label="Payroll steps">
        <li className={`pr-step ${saved ? 'is-done' : 'is-now'}`}>
          <span className="pr-step-n">{saved ? <Check size={15} /> : '1'}</span>
          <span className="pr-step-text"><b>Check</b><span>{stepCheck}</span></span>
        </li>
        <li className={`pr-step ${saved ? 'is-done' : ''}`}>
          <span className="pr-step-n">{saved ? <Check size={15} /> : '2'}</span>
          <span className="pr-step-text"><b>Confirm</b><span>{stepConfirm}</span></span>
        </li>
        <li className={`pr-step ${saved ? (toPay.length ? 'is-now' : 'is-done') : ''}`}>
          <span className="pr-step-n">{saved && !toPay.length && people.length ? <Check size={15} /> : '3'}</span>
          <span className="pr-step-text"><b>Pay</b><span>{saved ? `${paidPeople} of ${people.length} paid` : 'After confirm'}</span></span>
        </li>
      </ol>

      <div className="pr-stats">
        <div className="pr-stat">
          <span className="pr-stat-label">Total pay</span>
          <b className="pr-stat-value">{formatRM(total)}</b>
          <span className="pr-stat-sub">{saved ? 'Saved' : 'Draft'}</span>
        </div>
        <div className="pr-stat">
          <span className="pr-stat-label">Commission</span>
          <b className="pr-stat-value">{formatRM(commission)}</b>
          <span className="pr-stat-sub">{carCount} {carCount === 1 ? 'car' : 'cars'}</span>
        </div>
        <div className="pr-stat">
          <span className="pr-stat-label">Payslips</span>
          <b className="pr-stat-value">{saved ? `${slipsMade.length} of ${slipsDue.length}` : `${slipsDue.length} due`}</b>
          <span className={`pr-stat-sub ${missingIds.length ? 'is-orange' : ''}`}>{missingIds.length ? `${missingIds.length} need staff ID` : saved ? 'All made' : 'Made on confirm'}</span>
        </div>
        <div className="pr-stat">
          <span className="pr-stat-label">Paid</span>
          <b className="pr-stat-value">{saved ? `${paidPeople} of ${people.length}` : '–'}</b>
          <span className={`pr-stat-sub ${saved && !toPay.length && people.length ? 'is-green' : ''}`}>{saved ? (toPay.length ? `${formatRM(toPayTotal)} to pay` : 'All paid') : 'After confirm'}</span>
        </div>
      </div>

      {needs.length > 0 && (
        <section className="pr-card pr-needs" aria-labelledby="pr-look">
          <div className="pr-needs-head"><h2 id="pr-look">Needs a look</h2><span className="pr-count">{needs.length}</span></div>
          {needs.map((n) => (
            <div key={n.key} className="pr-need">
              <span className={`pr-tone pr-tone-${n.tone}`}>
                {n.icon === 'car' ? <CalendarDays size={18} aria-hidden="true" /> : n.icon === 'trade' ? <CarIcon size={18} aria-hidden="true" /> : n.icon === 'id' ? <Contact size={18} aria-hidden="true" /> : <AlertCircle size={18} aria-hidden="true" />}
              </span>
              <div className="pr-need-text"><span className="pr-need-title">{n.title}</span><span className="pr-need-sub">{n.sub}</span></div>
              {n.btn && n.act ? (
                <div className={`pr-need-btns ${n.btn2 ? 'is-two' : ''}`}>
                  <button type="button" className="pr-btn-line" onClick={n.act}>{n.btn}</button>
                  {n.btn2 && n.act2 && <button type="button" className="pr-btn-line" onClick={n.act2}>{n.btn2}</button>}
                </div>
              ) : <span />}
            </div>
          ))}
        </section>
      )}

      </>}

      <div className="pr-main">
        {view === 'director' ? (
          <DirectorPayCard
            directors={directors}
            editable={isDirector}
            busy={busy}
            loading={!phase2Loaded}
            onConfirm={() => { setDialogError(''); setDialog('dir_confirm'); }}
            onUndo={() => { setDialogError(''); setDialog('dir_undo'); }}
            pillOf={(p) => PILL[payStateOf(p)]}
            staffIdOf={staffIdOf}
            unpaid={directors.reduce((s, p) => s + Math.round(unpaidOf(p) * 100), 0) / 100}
            onSave={(userId, a) => saveDirectorFee(month, userId, a)}
            onOpen={openPerson}
            onPay={() => openPay(directors, `Directors · ${short} used car part`)}
          />
        ) : (
        <section className="pr-card pr-list" aria-label="Staff pay">
          <div className="pr-row pr-head-row" aria-hidden="true">
            <span>Staff</span><span className="pr-right">Salary</span><span className="pr-right">Commission</span><span className="pr-right">Bonus</span><span className="pr-right">Total</span><span className="pr-right">Status</span>
          </div>
          {people.length === 0 && <p className="pr-muted" style={{ padding: 14 }}>No one is paid in {label}.</p>}
          {people.map((p) => {
            const [pillCls, pillTxt] = PILL[payStateOf(p)];
            const cars = p.lines.length;
            return (
              <button key={p.userId} type="button" className={`pr-row ${current?.userId === p.userId ? 'is-sel' : ''} ${p.total ? '' : 'is-zero'}`} onClick={() => openPerson(p.userId)}>
                <span className="pr-who pr-col-who">
                  <span className="pr-ava">{initials(p.name)}</span>
                  <span className="pr-who-text">
                    <span className="pr-who-name">{p.name}</span>
                    <span className="pr-who-sub">{freelanceOf(p) ? 'Freelance' : ROLE_LABEL[p.role] ?? p.role}{cars ? ` · ${cars} ${cars === 1 ? 'car' : 'cars'}` : ''}</span>
                  </span>
                </span>
                <span className="pr-right pr-col-salary">{dash(p.basic + p.allowance)}</span>
                <span className="pr-right pr-col-comm">{dash(p.commission)}</span>
                <span className="pr-right pr-col-bonus">{dash(p.bonus)}</span>
                <span className="pr-right pr-col-total" style={{ fontWeight: 700 }}>{formatRM(p.total)}</span>
                <span className="pr-right pr-col-status"><span className={`pr-pill ${pillCls}`}>{pillTxt}</span></span>
              </button>
            );
          })}
          {people.length > 0 && (
            <div className="pr-row pr-total-row" aria-hidden="true">
              <span style={{ fontWeight: 600 }}>Total</span><span /><span className="pr-right">{formatRM(commission)}</span><span /><span className="pr-right" style={{ fontWeight: 700, color: 'var(--pr-gold)' }}>{formatRM(total)}</span><span />
            </div>
          )}
        </section>
        )}

        <div className={`pr-sheet-back ${sheetOpen ? 'is-open' : ''}`} onClick={() => setSheetOpen(false)} />
        {current && (
          <PersonPanel
            p={current}
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            month={month}
            short={short}
            nextOpenShort={shortMonth(nextOpen)}
            locked={current.role === 'director' ? !!current.confirmed : !!saved}
            pill={PILL[payStateOf(current)]}
            isDirector={isDirector}
            carById={carById}
            customers={customers}
            early={early.filter((l) => l.userId === current.userId)}
            tradeIns={tradeIns.filter((t) => t.userId === current.userId)}
            onSourcing={setSourcingMonth}
            onAmount={setLineAmount}
            lockedMonths={lockedMonths}
            payslip={payslipOf(current)}
            staffId={staffIdOf(current)}
            slipOk={slipOk(current)}
            freelance={freelanceOf(current)}
            slipDraft={slipOk(current) ? slipDraftFor(current) : null}
            unpaid={unpaidOf(current)}
            roleLabel={freelanceOf(current) ? 'Freelance' : ROLE_LABEL[current.role] ?? current.role}
            basicLabel={basicPayLabel(current.role as User['role'])}
            onCountIn={(carId) => countIn(carId, month)}
            onCountNext={(carId) => countIn(carId, shiftMonth(month, 1))}
            onUndo={keepReal}
            onKeep={keepReal}
            onPayslip={() => showPreview(current)}
            onMakePayslip={() => openMakePayslip(current)}
            onSettings={() => navigate(`/team?person=${current.userId}&tab=pay&edit=pay`)}
            onPay={() => openPay([current], `${current.name} · ${short} pay`)}
          />
        )}
      </div>
      </>}

      {/* Director pay: confirm and undo */}
      <Modal isOpen={dialog === 'dir_confirm'} onClose={closeDialog} title={`Confirm director pay · ${short}?`}
        footer={<div className="flex gap-3">
          <button type="button" onClick={closeDialog} disabled={busy} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
          <button type="button" onClick={runDirectorConfirm} disabled={busy} className="flex-[1.4] px-4 py-2.5 btn-gold rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2"><LockIcon size={15} />{busy ? 'Saving…' : 'Confirm'}</button>
        </div>}>
        <div className="pr-dialog">
          <div className="pr-sum">
            {([['Used car salary → used car books', (p: PayrollPerson) => p.basic, true], ['Used car allowance → used car books', (p: PayrollPerson) => p.allowance, true], ['Commission → used car books', (p: PayrollPerson) => p.commission, true],
              ['Garage salary → payslip only', (p: PayrollPerson) => p.garage ?? 0, false], ['Garage allowance → payslip only', (p: PayrollPerson) => p.garageAllowance ?? 0, false]] as const).map(([label, get, gold]) => {
              const v = directors.filter((p) => !p.confirmed).reduce((s, p) => s + Math.round(get(p) * 100), 0) / 100;
              return v > 0 || label.startsWith('Used car salary') ? <div key={label} className="pr-sum-row"><span>{label}</span><b className={gold ? 'is-gold' : ''}>{formatRM(v)}</b></div> : null;
            })}
          </div>
          {dialogError && <p className="pr-note pr-note-red" style={{ margin: 0 }}>{dialogError}</p>}
        </div>
      </Modal>
      <Modal isOpen={dialog === 'dir_undo'} onClose={closeDialog} title={`Undo director pay · ${short}?`}
        footer={<div className="flex gap-3">
          <button type="button" onClick={closeDialog} disabled={busy} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
          <button type="button" onClick={runDirectorUndo} disabled={busy} className="flex-[1.4] px-4 py-2.5 btn-gold rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2"><Undo2 size={15} />{busy ? 'Undoing…' : 'Undo'}</button>
        </div>}>
        <div className="pr-dialog">
          <p className="pr-muted" style={{ margin: 0 }}>Removed from the books. Boxes open again.</p>
          {dialogError && <p className="pr-note pr-note-red" style={{ margin: 0 }}>{dialogError}</p>}
        </div>
      </Modal>

      {/* Confirm and lock */}
      <Modal isOpen={dialog === 'confirm'} onClose={closeDialog} title={`Confirm ${label} payroll?`}
        footer={<div className="flex gap-3">
          <button type="button" onClick={closeDialog} disabled={busy} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
          <button type="button" onClick={runConfirm} disabled={busy} className="flex-[1.4] px-4 py-2.5 btn-gold rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2"><LockIcon size={15} />{busy ? 'Saving…' : 'Confirm and lock'}</button>
        </div>}>
        <div className="pr-dialog">
          <div className="pr-sum">
            <div className="pr-sum-row"><span>People</span><b>{people.filter((p) => p.total > 0).length}</b></div>
            <div className="pr-sum-row"><span>Total pay</span><b className="is-gold">{formatRM(total)}</b></div>
            <div className="pr-sum-row"><span>Payslips</span><b>{confirmPreview?.slips ?? 0} now{missingIds.length ? ` · ${missingIds.length} after staff ID` : ''}</b></div>
            <div className="pr-sum-row"><span>New bills</span><b>{confirmPreview?.bills ?? 0}</b></div>
          </div>
          <p className="pr-note pr-note-gold" style={{ margin: 0 }}><LockIcon />{short} locks. Later fixes go to {shortMonth(nextOpen)}.</p>
          {month === thisMonth() && <p className="pr-note" style={{ margin: 0 }}>Month still open · cars delivered after this go to {shortMonth(nextOpen)}. Unlock while nobody is paid.</p>}
          <p className="pr-muted" style={{ margin: 0 }}>You can unlock until the first payment.</p>
          {dialogError && <p className="pr-note pr-note-red" style={{ margin: 0 }}>{dialogError}</p>}
        </div>
      </Modal>

      {/* Old month: save it as it is */}
      <Modal isOpen={dialog === 'as_is'} onClose={closeDialog} title={`Lock ${label} as it is?`}
        footer={<div className="flex gap-3">
          <button type="button" onClick={closeDialog} disabled={busy} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
          <button type="button" onClick={runLockAsIs} disabled={busy} className="flex-1 px-4 py-2.5 btn-gold rounded-lg text-sm font-semibold">{busy ? 'Saving…' : 'Lock'}</button>
        </div>}>
        <div className="pr-dialog">
          <div className="pr-sum">
            <div className="pr-sum-row"><span>People</span><b>{people.filter((p) => p.total > 0).length}</b></div>
            <div className="pr-sum-row"><span>Total pay</span><b className="is-gold">{formatRM(total)}</b></div>
            <div className="pr-sum-row"><span>New bills</span><b>None</b></div>
            <div className="pr-sum-row"><span>Payslips</span><b>Made or updated</b></div>
          </div>
          {dialogError && <p className="pr-note pr-note-red" style={{ margin: 0 }}>{dialogError}</p>}
        </div>
      </Modal>

      {/* Unlock */}
      <Modal isOpen={dialog === 'unlock'} onClose={closeDialog} title={`Unlock ${label}?`}
        footer={<div className="flex gap-3">
          <button type="button" onClick={closeDialog} disabled={busy} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
          <button type="button" onClick={runUnlock} disabled={busy} className="flex-1 px-4 py-2.5 btn-gold rounded-lg text-sm font-semibold">{busy ? 'Unlocking…' : 'Unlock'}</button>
        </div>}>
        <div className="pr-dialog">
          <p className="pr-muted" style={{ margin: 0 }}>Numbers can change until you confirm again. Bills and payslips already made stay.</p>
          {dialogError && <p className="pr-note pr-note-red" style={{ margin: 0 }}>{dialogError}</p>}
        </div>
      </Modal>


      {/* Make a payslip for a locked month (from the saved numbers) */}
      <Modal
        isOpen={!!payslipTarget}
        onClose={() => setPayslipTarget(null)}
        title={payslipTarget ? `Payslip — ${payslipTarget.name}` : ''}
        maxWidth="max-w-xl"
        footer={
          <div className="space-y-2">
            {payslipError && <p className="text-red-400 text-xs">{payslipError}</p>}
            <div className="flex gap-3">
              <button onClick={() => setPayslipTarget(null)} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
              <button onClick={handleGeneratePayslip} className="flex-1 px-4 py-2.5 btn-gold rounded-lg text-sm font-medium">Make payslip</button>
            </div>
          </div>
        }
      >
        {payslipTarget && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Pay date">
                <input type="date" className={inputCls()} value={payslipForm.payDate}
                  onChange={(e) => setPayslipForm({ ...payslipForm, payDate: e.target.value })} />
              </FormField>
              <FormField label="Paid by">
                <input type="text" className={inputCls()} value={payslipForm.paymentMethod}
                  onChange={(e) => setPayslipForm({ ...payslipForm, paymentMethod: e.target.value })} />
              </FormField>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FormField label={basicPayLabel(payslipTarget.role)}>
                <input type="number" className={inputCls()} value={payslipForm.basicSalary} min={0}
                  onChange={(e) => setPayslipForm({ ...payslipForm, basicSalary: Number(e.target.value) })} />
              </FormField>
              <FormField label="Commission">
                <input type="number" className={inputCls()} value={payslipForm.salesCommission} min={0}
                  onChange={(e) => setPayslipForm({ ...payslipForm, salesCommission: Number(e.target.value) })} />
              </FormField>
              <FormField label="Bonus">
                <input type="number" className={inputCls()} value={payslipForm.performanceBonus} min={0}
                  onChange={(e) => setPayslipForm({ ...payslipForm, performanceBonus: Number(e.target.value) })} />
              </FormField>
              <FormField label="Allowance">
                <input type="number" className={inputCls()} value={payslipForm.allowance} min={0}
                  onChange={(e) => setPayslipForm({ ...payslipForm, allowance: Number(e.target.value) })} />
              </FormField>
            </div>
            <label className="flex items-center gap-2 text-sm text-amber-300 cursor-pointer">
              <input type="checkbox" checked={payslipForm.onProbation} onChange={(e) => toggleProbation(e.target.checked)} />
              On probation (no EPF, SOCSO, EIS)
            </label>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="EPF">
                <input type="number" className={inputCls()} value={payslipForm.epfEmployee} min={0} disabled={payslipForm.onProbation}
                  onChange={(e) => setPayslipForm({ ...payslipForm, epfEmployee: Number(e.target.value) })} />
              </FormField>
              <FormField label="SOCSO">
                <input type="number" className={inputCls()} value={payslipForm.socsoEmployee} min={0} disabled={payslipForm.onProbation}
                  onChange={(e) => setPayslipForm({ ...payslipForm, socsoEmployee: Number(e.target.value) })} />
              </FormField>
              <FormField label="EIS">
                <input type="number" className={inputCls()} value={payslipForm.eisEmployee} min={0} disabled={payslipForm.onProbation}
                  onChange={(e) => setPayslipForm({ ...payslipForm, eisEmployee: Number(e.target.value) })} />
              </FormField>
              <FormField label="PCB">
                <input type="number" className={inputCls()} value={payslipForm.pcbTax} min={0}
                  onChange={(e) => setPayslipForm({ ...payslipForm, pcbTax: Number(e.target.value) })} />
              </FormField>
              <FormField label="Other deduction" className="col-span-2">
                <input type="number" className={inputCls()} value={payslipForm.otherDeduction} min={0}
                  onChange={(e) => setPayslipForm({ ...payslipForm, otherDeduction: Number(e.target.value) })} />
              </FormField>
            </div>
          </div>
        )}
      </Modal>

      {payBills && currentUser && (
        <CompanyBankPaymentDialog key={currentUser.id + ':' + payBills.bills.map((b) => b.id).sort().join(',')} payments={payBills.bills} actorId={currentUser.id} title={payBills.title} onClose={() => setPayBills(null)} />
      )}

      {previewPayslip && (() => {
        const employee = userById.get(previewPayslip.slip.userId);
        if (!employee) return null;
        const list = previewPayslip.draft ? [previewPayslip.slip, ...payslips] : payslips;
        const ytd = computeYtdForPayslip(list, employee.id, previewPayslip.slip.payPeriodStart);
        return <PayslipPreviewOverlay payslip={previewPayslip.slip} employee={employee} ytd={ytd} onClose={() => setPreviewPayslip(null)} />;
      })()}
    </div>
  );
}

// ── One person's pay ─────────────────────────────────────────────────
function PersonPanel(props: {
  p: PayrollPerson; open: boolean; onClose: () => void; month: string; short: string; nextOpenShort: string; locked: boolean;
  pill: [string, string]; isDirector: boolean; carById: Map<string, Car>; customers: Customer[]; early: PayLine[];
  tradeIns: (TradeInChoice & { bMonth: string; bLabel: string })[]; onSourcing: (carId: string, month: string) => void; lockedMonths: Set<string>; onAmount: (l: PayLine, v: number) => Promise<boolean>;
  payslip?: Payslip; staffId?: string; slipOk: boolean; freelance: boolean; slipDraft: ReturnType<typeof computePayslipDraft> | null; unpaid: number; roleLabel: string; basicLabel: string;
  onCountIn: (carId: string) => void; onCountNext: (carId: string) => void; onUndo: (carId: string) => void; onKeep: (carId: string) => void;
  onPayslip: () => void; onMakePayslip: () => void; onSettings: () => void; onPay: () => void;
}) {
  const { p, locked, isDirector, carById, customers } = props;
  const slip = props.payslip ?? props.slipDraft;
  const deductions = slip ? [
    ['EPF', slip.epfEmployee], ['SOCSO', slip.socsoEmployee], ['EIS', slip.eisEmployee], ['PCB', slip.pcbTax], ['Other', slip.otherDeduction],
  ].filter(([, v]) => (v as number) > 0) as [string, number][] : [];
  const gross = slip ? slip.basicSalary + slip.allowance + slip.salesCommission + slip.performanceBonus + (slip.garageFee ?? 0) + (slip.garageAllowance ?? 0) : 0;
  const takeHome = slip ? gross - deductions.reduce((s, [, v]) => s + v, 0) : 0;
  const lineDate = (l: PayLine) => {
    const car = carById.get(l.carId);
    if (!car) return '';
    return l.kind === 'deal' || l.kind === 'introducer' ? dayMonth(realDeliveryDate(car, customers)) : dayMonth(car.carInDate);
  };
  return (
    <aside className={`pr-card pr-detail ${props.open ? 'is-open' : ''}`} aria-label={`${p.name} pay`}>
      <span className="pr-sheet-grip" aria-hidden="true" />
      <div className="pr-detail-head">
        <span className="pr-ava">{initials(p.name)}</span>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, marginRight: 'auto' }}>
          <span className="pr-detail-name">{p.name}</span>
          <span className="pr-who-sub">{props.roleLabel} · {props.staffId || 'no staff ID'}</span>
        </div>
        <span className={`pr-pill ${props.pill[0]}`}>{props.pill[1]}</span>
        <button type="button" className="pr-icon pr-sheet-close" aria-label="Close" onClick={props.onClose}><X size={18} /></button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="pr-who-sub">{payrollMonthLabel(props.month).split(' ')[0]} pay</span>
        <b className="pr-big">{formatRM(p.total + (p.garage ?? 0) + (p.garageAllowance ?? 0))}</b>
      </div>

      <div className="pr-lines">
        {p.role === 'director' ? <>
          <div className="pr-line"><span>Used car</span><b>{dash(p.basic)}</b></div>
          {p.allowance > 0 && <div className="pr-line"><span>Used car allowance</span><b>{dash(p.allowance)}</b></div>}
          {p.commission > 0 && <div className="pr-line"><span>Commission</span><b>{dash(p.commission)}</b></div>}
          <div className="pr-line"><span>Garage</span><b>{dash(p.garage ?? 0)}</b></div>
          {(p.garageAllowance ?? 0) > 0 && <div className="pr-line"><span>Garage allowance</span><b>{dash(p.garageAllowance ?? 0)}</b></div>}
        </> : <>
          <div className="pr-line"><span>{props.basicLabel}</span><b>{dash(p.basic)}</b></div>
          <div className="pr-line"><span>Allowance</span><b>{dash(p.allowance)}</b></div>
          <div className="pr-line"><span>Commission</span><b>{dash(p.commission)}</b></div>
          <div className="pr-line"><span>Bonus</span><b>{dash(p.bonus)}</b></div>
        </>}
      </div>

      {(p.lines.length > 0 || props.early.length > 0 || props.tradeIns.length > 0) && (
        <div className="pr-section">
          <span className="pr-section-title">Cars · {p.lines.length}</span>
          {p.lines.map((l) => {
            const car = carById.get(l.carId);
            const staffLine = p.role !== 'director'; // a director's cars only show here
            const movable = staffLine && !locked && isDirector && l.kind === 'deal' && !l.late && !!car;
            const sourcingChosen = staffLine && !locked && isDirector && l.kind === 'sourcing' && !l.late && (l.counted || l.kept);
            const sourcingMove = staffLine && !locked && isDirector && l.kind === 'sourcing' && !l.late;
            const prevM = shiftMonth(props.month, -1), nextM = shiftMonth(props.month, 1);
            return (
              <div key={l.key} className="pr-car">
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span className="pr-car-plate">
                    {l.plate ?? car?.carPlate ?? carName(car)}
                    {l.late && <span className="pr-tag">Late from {shortMonth(l.month)}</span>}
                    {l.counted && !l.late && <span className="pr-tag">Counted in {shortMonth(l.month)}</span>}
                    {l.kind === 'intake' && <span className="pr-tag is-grey">Intake</span>}
                    {l.kind === 'introducer' && <span className="pr-tag is-grey">Introducer</span>}
                    {l.kind === 'sourcing' && <span className="pr-tag is-grey">{car && isTradeInCar(car) ? 'Trade-in' : 'Sourcing'}</span>}
                  </span>
                  <span className="pr-car-sub">{carName(car)}{lineDate(l) ? ` · ${lineDate(l)}` : ''}</span>
                </div>
                {!locked && isDirector && !l.paid
                  ? <LineAmount line={l} onSave={props.onAmount} />
                  : <span className="pr-num" style={{ fontSize: 14 }}>{formatRM(l.amount)}</span>}
                {locked ? <span className="pr-lock" title="Locked"><Lock size={15} aria-hidden="true" /></span>
                  : movable && l.counted ? <button type="button" className="pr-icon" aria-label={`Undo, back to its delivery month`} title="Undo" onClick={() => props.onUndo(l.carId)}><Undo2 size={16} /></button>
                  : sourcingMove ? (
                    <span className="pr-move">
                      <button type="button" className="pr-icon" disabled={props.lockedMonths.has(prevM)} aria-label={`Move to ${shortMonth(prevM)}`} title={props.lockedMonths.has(prevM) ? `${shortMonth(prevM)} is locked` : `Move to ${shortMonth(prevM)}`} onClick={() => props.onSourcing(l.carId, prevM)}><ChevronLeft size={16} /></button>
                      <button type="button" className="pr-icon" disabled={props.lockedMonths.has(nextM)} aria-label={`Move to ${shortMonth(nextM)}`} title={props.lockedMonths.has(nextM) ? `${shortMonth(nextM)} is locked` : `Move to ${shortMonth(nextM)}`} onClick={() => props.onSourcing(l.carId, nextM)}><ChevronRight size={16} /></button>
                      {sourcingChosen && <button type="button" className="pr-icon" aria-label="Undo, back to its Car In month" title="Undo" onClick={() => props.onSourcing(l.carId, '')}><Undo2 size={16} /></button>}
                    </span>
                  )
                  : sourcingChosen ? <button type="button" className="pr-icon" aria-label="Undo, choose the month again" title="Undo" onClick={() => props.onSourcing(l.carId, '')}><Undo2 size={16} /></button>
                  : movable ? <button type="button" className="pr-icon" aria-label={`Count in ${shortMonth(shiftMonth(props.month, 1))}`} title={`Count in ${shortMonth(shiftMonth(props.month, 1))}`} onClick={() => props.onCountNext(l.carId)}><ArrowRightLeft size={16} /></button>
                  : <span />}
              </div>
            );
          })}
          {props.early.map((l) => {
            const car = carById.get(l.carId);
            return (
              <div key={`early-${l.key}`} className="pr-suggest">
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{l.plate ?? carName(car)} · {formatRM(l.amount)}</span>
                  <span className="pr-car-sub">{carName(car)} · delivered {car ? dayMonth(realDeliveryDate(car, customers)) : ''}</span>
                </div>
                {isDirector && (
                  <div className="pr-need-btns is-two">
                    <button type="button" className="pr-btn-line" onClick={() => props.onCountIn(l.carId)}>Count in {props.short}</button>
                    <button type="button" className="pr-btn-line" onClick={() => props.onKeep(l.carId)}>Keep in {shortMonth(l.month)}</button>
                  </div>
                )}
              </div>
            );
          })}
          {props.tradeIns.map((t) => (
            <div key={`trade-${t.carId}`} className="pr-suggest">
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{t.plate ?? t.label} · {formatRM(t.amount)}</span>
                <span className="pr-car-sub">Trade-in · {t.label} · {t.carInDate ? `Car In ${dayMonth(t.carInDate)}` : 'no Car In yet'}</span>
              </div>
              {isDirector && (
                <div className="pr-need-btns is-two">
                  <button type="button" className="pr-btn-line" onClick={() => props.onSourcing(t.carId, props.month)}>Count in {props.short}</button>
                  <button type="button" className="pr-btn-line" onClick={() => props.onSourcing(t.carId, t.bMonth)}>{t.bLabel}</button>
                </div>
              )}
            </div>
          ))}
          {locked && <span className="pr-muted"><Lock size={14} aria-hidden="true" />Locked. Fixes go to {props.nextOpenShort}.</span>}
        </div>
      )}

      <div className="pr-section">
        <span className="pr-section-title">{props.payslip ? 'Payslip' : locked ? 'Payslip' : 'Payslip preview'}</span>
        {!props.slipOk ? (
          <span className="pr-muted">{props.freelance ? 'No pay · no payslip' : 'Commission only · no payslip'}</span>
        ) : !props.payslip && !props.staffId ? (
          <div className="pr-note pr-note-orange">
            <span style={{ marginRight: 'auto' }}>Needs a staff ID</span>
            {isDirector && <button type="button" className="pr-btn-line" onClick={props.onSettings}>Add ID</button>}
          </div>
        ) : slip ? (
          <div className="pr-lines">
            {deductions.map(([k, v]) => <div key={k} className="pr-line"><span>{k}</span><b>− {formatRM(v)}</b></div>)}
            <div className="pr-line is-total"><span>Take home</span><b>{formatRM(takeHome)}</b></div>
          </div>
        ) : null}
      </div>

      <div className="pr-buttons">
        {(props.payslip || (props.slipOk && props.staffId)) && (
          locked && !props.payslip && isDirector
            ? <button type="button" className="pr-btn-glass" onClick={props.onMakePayslip}><FileText size={16} />Make payslip</button>
            : <button type="button" className="pr-btn-glass" onClick={props.onPayslip}><FileText size={16} />{props.payslip ? 'Payslip' : 'Preview'}</button>
        )}
        <button type="button" className="pr-btn-glass" onClick={props.onSettings}>Pay settings</button>
        {locked && isDirector && props.unpaid > 0 && <button type="button" className="pr-btn-gold pr-wide" onClick={props.onPay}>Pay {formatRM(props.unpaid)}</button>}
      </div>
    </aside>
  );
}

// A pay line's amount. Tap to change it; it saves on the car.
function LineAmount({ line, onSave }: { line: PayLine; onSave: (l: PayLine, v: number) => Promise<boolean> }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const what = line.kind === 'deal' ? 'commission' : line.kind === 'sourcing' ? 'sourcing' : line.kind === 'introducer' ? 'introducer commission' : 'intake bonus';
  if (edit === null) return (
    <button type="button" className="pr-amt pr-num" aria-label={`Change ${what} ${formatRM(line.amount)}`} title="Change amount" onClick={() => setEdit(String(line.amount))}>{formatRM(line.amount)}</button>
  );
  const v = Number(edit);
  const ok = edit.trim() !== '' && Number.isFinite(v) && v > 0 && v <= 100000 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
  const save = async () => { if (!ok || busy) return; setBusy(true); const done = await onSave(line, Math.round(v * 100) / 100); setBusy(false); if (done) setEdit(null); };
  return (
    <span className="pr-amt-edit">
      <input autoFocus type="number" inputMode="decimal" min="0" step="0.01" aria-label={`New ${what} (RM)`} value={edit} onChange={(e) => setEdit(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setEdit(null); }} />
      <button type="button" className="pr-icon is-gold" aria-label="Save amount" disabled={!ok || busy} onClick={() => void save()}><Check size={16} /></button>
      <button type="button" className="pr-icon" aria-label="Cancel" disabled={busy} onClick={() => setEdit(null)}><X size={16} /></button>
    </span>
  );
}
