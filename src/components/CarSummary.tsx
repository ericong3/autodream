import { Fragment, Suspense, cloneElement, isValidElement, lazy, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Camera, Car as CarIcon, Check, ChevronRight, Download, FileText } from 'lucide-react';
import type { Car, Payment } from '../types';
import { useStore } from '../store';
import { thumbUrl } from '../utils/photoUrl';
import { formatCents, investorRequest, parseRinggit, useInvestorQuery, type CarDetail } from '../lib/investorFinance';
import { paymentBalanceCents } from '../lib/companyBankPayments';
import { financeFrom } from '../lib/privateFinance';
import { moneyRequest, type MoneyEntry } from '../lib/moneyReceived';
import { claimRequest } from '../lib/paymentClaims';
import CarMoneyTab from './CarMoneyTab';
import CarPaperwork from './CarPaperwork';
import { isIntroBill } from '../lib/introducer';
const InvestorCarBills = lazy(() => import('./InvestorFinanceCar').then((m) => ({ default: m.InvestorCarBills })));
import { pieceTrail } from '../lib/tallyIn';
import type { InAnswer } from '../lib/tallyIn';
import { loadCarCases, todoRequest, type CarCase, type DocTodoList } from '../lib/docTodo';
import { RecordMoney, type LoanContext } from './MoneyReceivedPanel';
import { CarClaims } from './ClaimReview';
import type { DealerLoan } from './DealerTookLoan';
import { dealerTookFor } from '../lib/dealerTook';
import { consignmentRequest, type ConsignmentSnapshot } from '../lib/consignmentFinance';
import { PANEL_TBC } from '../utils/tradeIn';
import { getCommissionMonth, getSourcingMonth } from '../utils/generatePayments';
import { onPayslip } from '../utils/payrollMonth';
import CompanyBankPaymentDialog from './CompanyBankPaymentDialog';
import CompanyPaymentDocuments from './CompanyPaymentDocuments';
import { BillChangesLog, ChangeAmountDialog, UndoRepairDialog, canChangeAmount } from './BillAmountChange';
import { coverMoneyOwed, moneyInCheck, phoneLink, type Buyer, type DealerSale, type MoneyDeal, type MoneyPiece, type RepairDetail } from '../lib/soldCarPage';
import './carSummary.css';

export type ProfitRow = { label: string; amount: number };
export type DealLine = { label: string; amount: number };
/** The customer's final deal as shown in the Final deal tab. Amounts in RM. */
export type DealCard = {
  approval: 'approved' | 'pending' | 'rejected';
  payment: string; bank: string; sellingPrice: number;
  plus: DealLine[]; minus: DealLine[]; balance: number;
  tradeIn: { label: string; amount: number; swap: boolean; settlement?: number; topUp?: number; credit?: number; carId?: string; carStatus?: string; settleBill?: Payment; settleTo?: string } | null;
  submittedBy?: string; submittedAt?: string; approvedBy?: string; approvedAt?: string;
  notes?: string; rejectionNotes?: string; receiptUrl?: string;
};
/** Delivery to the buyer: the old Delivery box, as a guide stage. Amounts in RM. */
export type DeliveryInfo = {
  done: boolean; balance: number; checking: boolean; onRefresh: () => void;
  receiptUrl?: string; onUploadReceipt?: (file: File) => Promise<void>;
  onDeliver?: () => void; photo?: string; dealReceiptUrl?: string;
  /** Delivered but the sale is not in the books yet (Director). */
  notBooked?: { date: string; onBook: (date: string) => Promise<void> };
};
/** How the buyer pays, from the deal and the Delivered tab's disbursement button. Amounts in RM. */
export type MoneyPlan = {
  kind: 'loan' | 'cash'; bank?: string; expected: number; status: 'pending' | 'processing' | 'disbursed'; received: boolean;
  onProcessing?: () => void; onReceived?: (on?: string) => void;
};
export type RefundForm = { bank: string; accountNo: string; accountName: string };
export type RefundInfo = {
  claim?: Payment; form: RefundForm; setForm: (f: RefundForm) => void; onSubmit: () => void; saving: boolean;
};
export type CostAction = { label: string; run: () => void; danger?: boolean; disabled?: boolean; title?: string };
/** A cost recorded on the car (repair, misc cost, panel charge) and whether it has a bill yet. Amounts in RM. */
export type BillCost = {
  id: string; name: string; sub: string; amount: number | null; receiptUrl?: string;
  state: 'open' | 'nobill' | 'billed' | 'free'; billId?: string; fromLoan?: boolean; group?: 'repairs' | 'costs' | 'fees';
  noBillWhy?: string; actions: CostAction[]; paidOn?: string;
  /** Parts, labour and notes of a repair. */
  detail?: RepairDetail | null;
};
export type CarRecords = {
  info: [string, string][]; notes?: string; onEdit?: () => void;
  loans: { id: string; name: string; by: string; inactive: boolean; apps: { bank: string; status: string; onRemove?: () => void }[] }[];
  moves: { id: string; type: 'in' | 'out'; text: string; when: string; notes?: string }[] | null;
};
const LOAN_TONE: Record<string, string> = { approved: 'cs-chip-green', rejected: 'cs-chip-red', submitted: 'cs-chip-blue' };
const day = (iso?: string) => iso ? new Date(iso).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
type StageId = 'sold' | 'delivered' | 'money' | 'bills' | 'dealer' | 'paper' | 'closed';
const INBOUND = new Set(['customer_collection', 'loan_disbursement', 'consignment_collection', 'supplier_credit_collection']);
const IN_LABEL: Record<string, string> = { customer_collection: 'Customer', loan_disbursement: 'Bank loan', consignment_collection: 'From dealer', supplier_credit_collection: 'Supplier credit' };
const NAMES: Record<StageId, string> = { sold: 'Sold', delivered: 'Delivered', money: 'Money in', bills: 'Bills', dealer: 'Dealer approved', paper: 'Paperwork', closed: 'Closed' };
const words = (t: string) => t.split('_').join(' ');
const cents = (rm: number) => Math.round(rm * 100);

/**
 * Sold car page: car card, then a guide that walks the case stage by stage
 * (Sold → Money in → Bills paid → Dealer → Paperwork → Closed). Any stage can
 * be opened at any time; each one ends with a button to the next.
 */
export default function CarSummary({ car, actorId, role, profit, costs, buyerName, salespersonName, onOpenMedia, onEditDeal, onAddRepair, onAddMisc, deal, generatingReceipt, onReceipt, delivery, dealerPanel, refund, billCosts, onPanelCharge, records, investorLink, moneyPlan, onRecordSettlement, consignDocs, buyer, consignOut, dealerSaleRetry, moneyDeal, spotterBill }: {
  spotterBill?: { who: string; amount: number; busy: boolean; run: () => void };
  car: Car; actorId: string; role: string; profit: number | null; costs: ProfitRow[];
  buyerName?: string; salespersonName?: string;
  onOpenMedia: (tab: 'photos' | 'card') => void;
  onEditDeal?: () => void; onAddRepair?: () => void; onAddMisc?: () => void;
  deal?: DealCard | null; generatingReceipt?: boolean; onReceipt?: () => void;
  delivery?: DeliveryInfo; dealerPanel?: ReactNode; refund?: RefundInfo; billCosts?: BillCost[]; onPanelCharge?: () => void; records?: CarRecords; investorLink?: () => void; moneyPlan?: MoneyPlan; onRecordSettlement?: (lender: string) => Promise<string>;
  /** Consignment papers for the dealer, once the final deal is set. */
  consignDocs?: { busy: 'settlement' | 'summary' | null; onDownload: (kind: 'settlement' | 'summary') => void };
  /** The buyer's contact details from the work order. */
  buyer?: Buyer | null;
  /** A car sent to another dealer: what they pay us, the invoice, and finishing it. */
  consignOut?: (DealerSale & { invoice?: { busy: boolean; run: () => void }; onFinish?: () => void }) | null;
  /** A dealer sale whose save did not finish: retry the same save. */
  dealerSaleRetry?: { busy: boolean; run: () => void; error?: string } | null;
  /** The customer's deal piece by piece, for the Money in checklist. */
  moneyDeal?: MoneyDeal | null;
}) {
  const director = role === 'director';
  const cases = useInvestorQuery(`car-cases:${actorId}`, loadCarCases);
  const money = useInvestorQuery<{ entries: MoneyEntry[] }>(`money-received:${actorId}:${car.id}`, () => moneyRequest('list', { carId: car.id }));
  const payments = useStore((s) => s.payments);
  const [view, setView] = useState<StageId | null>(null);
  const [recording, setRecording] = useState<{ amountCents?: number; note?: string; loan?: LoanContext } | null>(null);
  const [paying, setPaying] = useState<Payment | null>(null);
  const [docs, setDocs] = useState<string | null>(null);
  const [changeBill, setChangeBill] = useState<Payment | null>(null);
  const [changeTick, setChangeTick] = useState(0);
  const [undoBill, setUndoBill] = useState<Payment | null>(null);
  const [moneyTab, setMoneyTab] = useState<'profit' | 'deal'>('profit');
  const [billOpen, setBillOpen] = useState<Record<string, boolean>>({ paid: false });

  const [openCost, setOpenCost] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [recTab, setRecTab] = useState<'info' | 'loans' | 'moves'>('info');
  const [uploading, setUploading] = useState(false);
  const [setup, setSetup] = useState<string | null>(null);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState('');
  const synced = useRef(false);
  // Undo money saved by mistake (Director): the record, its bank line and books entry.
  // Dealer deal cars: "Correct bill" on the Bills step opens the correction in the dealer deal.
  const [fixBill, setFixBill] = useState<{ id: string; n: number } | null>(null);
  const [undo, setUndo] = useState<{ id: string; reason: string; busy: boolean; error: string } | null>(null);
  const loadAll = useStore((s) => s.loadAll);
  const setupRef = useRef<HTMLDivElement>(null);
  const setupOpen = setup !== null;
  useEffect(() => { if (setupOpen) setupRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [setupOpen]);
  const addPayment = useStore((s) => s.addPayment);
  const updatePayment = useStore((s) => s.updatePayment);
  const customers = useStore((s) => s.customers);
  const financeLoaded = useStore((s) => s.financeLoaded);
  // Staff commissions are paid with that month's payroll (one transfer per person), not from the car.
  const payrollMonthOf = (p: Payment): string | null => {
    if (p.type === 'salesman_commission') return getCommissionMonth(car, customers);
    if (p.type === 'intake_bonus') return car.carInDate?.slice(0, 7) ?? '';
    if (p.type === 'source_commission' && isIntroBill(p)) return p.recipientType === 'user' ? getCommissionMonth(car, customers) : null;
    if (p.type === 'source_commission' && car.sourceType === 'internal') return getSourcingMonth(car) ?? '';
    return null;
  };
  const dealers = useStore((s) => s.dealers);
  const [lender, setLender] = useState<string | null>(null);
  const [settleBusy, setSettleBusy] = useState(false);
  const [bookDate, setBookDate] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const [bookError, setBookError] = useState('');
  const [billFilter, setBillFilter] = useState<'pay' | 'paid' | 'all' | 'money' | null>(null);
  const [settleError, setSettleError] = useState('');
  const [panelError, setPanelError] = useState('');
  const moneyCard = useRef<HTMLElement>(null);
  const admin = role === 'admin';
  const todo = useInvestorQuery<DocTodoList>(director || role === 'admin' ? `doc-todo:${actorId}` : null, () => todoRequest('list'));
  const reload = () => { void money.reload(); void cases.reload(); void todo.reload(); };
  const runUndo = async () => {
    if (!undo || !undo.reason.trim()) return;
    setUndo({ ...undo, busy: true, error: '' });
    try {
      await moneyRequest('undo', { id: undo.id, reason: undo.reason.trim() });
      setUndo(null); synced.current = false;
      reload(); void loadAll(true);
    } catch (e) { setUndo({ ...undo, busy: false, error: e instanceof Error ? e.message : 'Could not undo.' }); }
  };

  const c: CarCase | undefined = cases.data?.cars[car.id];
  const tradeCarId = deal?.tradeIn?.carId;
  const mine = payments.filter((p) => (p.carId === car.id || (!!tradeCarId && p.carId === tradeCarId && p.type === 'purchase_settlement')) && !p.obligationReplaced && (p.status === 'pending' || p.status === 'transferred'));
  const recordSettlement = async () => {
    if (!onRecordSettlement || !lender?.trim()) return;
    setSettleBusy(true); setSettleError('');
    try {
      const id = await onRecordSettlement(lender.trim());
      const bill = useStore.getState().payments.find((p) => p.id === id);
      setLender(null);
      if (bill && bill.status === 'pending') setPaying(bill);
    } catch (e) { setSettleError(e instanceof Error ? e.message : 'Could not record the settlement payment.'); }
    finally { setSettleBusy(false); }
  };
  const choosePanel = async (p: Payment, dealerId: string) => {
    const dl = dealers.find((x) => x.id === dealerId); if (!dl) return;
    setPanelError('');
    try { await updatePayment(p.id, { recipientType: 'dealer', recipientId: dl.id, recipientName: dl.name, bankName: dl.bankName, accountNumber: dl.bankAccountNumber, accountHolder: dl.bankAccountHolder }); }
    catch (e) { setPanelError(e instanceof Error ? e.message : 'Could not save the panel.'); }
  };
  const entries = money.data?.entries ?? [];
  const consignmentIn = !!car.consignment && !car.outgoingConsignment;
  // Dealer deal: was the bank loan paid straight to the dealer?
  const dealerDeal = useInvestorQuery<ConsignmentSnapshot & { dealerLoan?: DealerLoan | null }>(
    consignmentIn && car.consignmentFinanceOpen && (director || admin) ? `consignment:${actorId}:${role}:${car.id}` : null,
    () => consignmentRequest('snapshot', { carId: car.id }));
  const dealerLoan = dealerDeal.data?.dealerLoan ?? null;
  // Investor car: its bills live on the investor account; they count here too.
  const invQ = useInvestorQuery<CarDetail>(car.investorFunded && (director || admin) ? `${actorId}:${car.id}` : null, () => investorRequest<CarDetail>('car_snapshot', { carId: car.id }));
  const invBills = (invQ.data?.bills ?? []).filter((b) => b.state !== 'voided');
  const invToFinish = invBills.filter((b) => b.state === 'pending' || b.paidCents < b.amountCents).length;
  const invNoInvoice = invBills.filter((b) => !(b.documents ?? []).some((d) => d.kind === 'bill'));
  const paperwork = (c ? c.missingDocs + c.moneyNoSlip + c.sentBack + (c.agreementMissing ? 1 : 0) : 0) + invNoInvoice.length;
  const todoLink = director ? '/dashboard' : role === 'admin' ? '/admin-dashboard?tab=paperwork' : null;
  const photoCount = car.photos?.length || (car.photo ? 1 : 0);
  const soldFor = profit === null ? null : profit + costs.reduce((s, r) => s + r.amount, 0);
  const showProfit = profit !== null && soldFor !== null;
  const tabs = [...(showProfit ? ['profit' as const] : []), ...(deal ? ['deal' as const] : [])];
  const tab = tabs.includes(moneyTab) ? moneyTab : tabs[0];

  // Money in: money recorded under "Money received" covers the expected payments in order.
  // Money saved against the bank loan pays the loan, never the deposit line.
  const owedIn = mine.filter((p) => INBOUND.has(p.type)).map((p) => ({ p, left: paymentBalanceCents(p) }));
  const cover = coverMoneyOwed(owedIn.map(({ p, left }) => ({ id: p.id, leftCents: left })), entries);
  const moneyItems = owedIn.map(({ p, left }) => ({ p, left, covered: cover.covered.has(p.id) }));
  const expectedCents = moneyItems.reduce((s, m) => s + cents(m.p.amount), 0);
  const bills = mine.filter((p) => !INBOUND.has(p.type) && payrollMonthOf(p) === null);

  // The car's own disbursement status (Delivered tab) must agree with Money in.
  const loanLine = mine.find((p) => p.type === 'loan_disbursement');
  const loanWaiting = moneyPlan?.kind === 'loan' && !moneyPlan.received && !loanLine;
  const cashWaiting = moneyPlan?.kind === 'cash' && !moneyPlan.received && moneyItems.length === 0 && entries.length === 0;
  const loanItem = moneyItems.find((m) => m.p.type === 'loan_disbursement');
  // Money in checklist: the deal piece by piece, filled by the money recorded on this car.
  const check = moneyDeal ? moneyInCheck(moneyDeal, owedIn.map(({ p, left }) => ({ id: p.id, type: p.type, amountCents: cents(p.amount), leftCents: left })), entries, !!moneyPlan?.received || !!car.moneyReceived) : null;
  const checkMoney = check ? check.pieces.filter((p) => p.state === 'in' || p.state === 'part' || p.state === 'waiting') : [];
  // Money trail: the bank line Tally linked to each payment (Director and admin only).
  const tallyIn = useInvestorQuery<{ answers: InAnswer[] }>(director || role === 'admin' ? `tally-in-other:${actorId}` : null, () => claimRequest('oin_list'));
  const carTally = (tallyIn.data?.answers ?? []).filter((x) => x.carId === car.id);
  const trailIds = carTally.map((x) => x.lineId).sort().join(',');
  const trailDates = useInvestorQuery<Record<string, string>>(trailIds ? `tally-line-dates:${trailIds}` : null, async () => {
    const { data, error } = await financeFrom('bank_transactions').select('id,txn_date').in('id', trailIds.split(','));
    if (error) throw new Error(error.message);
    return Object.fromEntries(((data ?? []) as { id: string; txn_date: string }[]).map((x) => [x.id, String(x.txn_date).slice(0, 10)]));
  });
  const trail = tallyIn.data && check && (!trailIds || trailDates.data) ? pieceTrail(check.pieces, carTally, trailDates.data ?? {}) : null;
  const needsSync = !!moneyPlan && !moneyPlan.received && !money.loading && entries.length > 0 && (moneyPlan.kind === 'loan' ? !!loanItem?.covered : c?.toCollectCents === 0);
  // The Delivered tab gets the bank date of the loan money, not today.
  const toMatch = entries.filter((e) => e.state === 'to_match');
  const loanMoney = toMatch.filter((e) => !!loanLine && e.loanPaymentId === loanLine.id);
  const loanOn = (loanMoney.length ? loanMoney : toMatch).map((e) => e.receivedOn.slice(0, 10)).sort().pop();
  useEffect(() => { if (needsSync && !synced.current && moneyPlan?.onReceived) { synced.current = true; moneyPlan.onReceived(loanOn); } }, [needsSync, moneyPlan, loanOn]);
  const loanContext = (paymentId: string, leftCents: number): LoanContext => ({
    paymentId, leftCents,
    bills: mine.filter((b) => ['repair', 'misc_cost', 'panel_charge'].includes(b.type) && b.status === 'pending' && paymentBalanceCents(b) > 0).map((b) => ({ id: b.id, label: [b.recipientName, b.description].filter(Boolean).join(' · ') || words(b.type), leftCents: paymentBalanceCents(b) })),
    addOns: (deal?.plus ?? []).map((a) => ({ label: a.label, amountCents: cents(a.amount) })),
    dealer: dealerTookFor(car, dealerDeal.data, mine.find((p) => p.id === paymentId), () => { void dealerDeal.reload(); reload(); }),
  });
  const setupCents = setup === null ? null : parseRinggit(setup);
  const setupLoan = async () => {
    if (!setupCents) return;
    setSetupBusy(true); setSetupError('');
    const id = 'loan_disbursement_' + car.id;
    try {
      await addPayment({ id, type: 'loan_disbursement', carId: car.id, recipientType: 'customer', recipientId: car.id, recipientName: `${moneyPlan?.bank ?? 'Bank'} — ${car.make} ${car.model}`, amount: setupCents / 100, description: 'Bank loan receivable', status: 'pending', createdAt: new Date().toISOString() });
      setSetup(null);
      setRecording({ amountCents: setupCents, note: `Bank loan · ${moneyPlan?.bank ?? ''}`, loan: loanContext(id, setupCents) });
    } catch (e) {
      // Already saved elsewhere (e.g. the Delivered tab) or an interrupted save:
      // use the saved loan line, never a second one.
      const saved = await financeFrom('payments').select('*').eq('id', id);
      const row = !saved.error && Array.isArray(saved.data) ? saved.data[0] as Record<string, unknown> | undefined : undefined;
      if (row && row.status === 'pending') {
        useStore.getState().applyCompanyBankPayment(actorId, { payments: [row], journals: [] });
        const savedCents = cents(Number(row.amount));
        setSetup(null);
        setRecording({ amountCents: savedCents, note: `Bank loan · ${moneyPlan?.bank ?? ''}`, loan: loanContext(id, savedCents) });
      } else setSetupError(e instanceof Error ? e.message : 'Could not set up the bank loan.');
    }
    finally { setSetupBusy(false); }
  };
  const unpaid = bills.filter((p) => p.status === 'pending' && paymentBalanceCents(p) > 0).sort((a, b) => b.amount - a.amount);
  // Bills stage: every cost on the car, grouped by what still has to happen.
  const costByBill = new Map((billCosts ?? []).filter((x) => x.billId).map((x) => [x.billId!, x]));
  const inProgress = (billCosts ?? []).filter((x) => x.state === 'open');
  const noBill = (billCosts ?? []).filter((x) => x.state === 'nobill' && !x.paidOn);
  const bankPaid = (billCosts ?? []).filter((x) => x.state === 'nobill' && x.paidOn);
  const paidBills = bills.filter((p) => !(p.status === 'pending' && paymentBalanceCents(p) > 0));
  const freeCosts = (billCosts ?? []).filter((x) => x.state === 'free');
  const billsLeft = inProgress.length + unpaid.length + invToFinish;
  const docOf = new Map((todo.data?.items ?? []).map((d) => [d.paymentId, d]));

  const stages: { id: StageId; done: boolean }[] = c ? [
    { id: 'sold', done: true },
    ...(consignOut ? [{ id: 'dealer' as const, done: consignOut.finished }] : []),
    ...(delivery ? [{ id: 'delivered' as const, done: delivery.done && !delivery.notBooked }] : []),
    { id: 'money', done: c.toCollectCents === 0 && !loanWaiting && !cashWaiting && (!check || check.allIn) },
    { id: 'bills', done: financeLoaded && billsLeft === 0 },
    ...(consignmentIn ? [{ id: 'dealer' as const, done: !!car.consignmentFinanceOpen && !c.dealerNotApproved }] : []),
    { id: 'paper', done: paperwork === 0 },
    { id: 'closed', done: false },
  ] : [];
  // Closed only when every step before it is done (investor cars are not in the server's case check).
  const closedNow = !!c && c.state === 'closed' && stages.slice(0, -1).every((s) => s.done);
  if (stages.length) stages[stages.length - 1].done = closedNow;
  const firstOpen = stages.findIndex((s) => !s.done);
  const currentIndex = firstOpen === -1 ? stages.length - 1 : firstOpen;
  const current = stages[currentIndex]?.id ?? 'sold';
  const shown: StageId = view && stages.some((s) => s.id === view) ? view : current;
  const shownIndex = stages.findIndex((s) => s.id === shown);
  const shownDone = stages[shownIndex]?.done ?? false;
  const nextStage = stages[shownIndex + 1];
  const when = shownIndex < currentIndex ? 'Done' : shownIndex === currentIndex ? 'Now' : 'Later';
  const stageName = (id: StageId) => id === 'dealer' && consignOut ? 'Dealer sale' : NAMES[id];

  const copy: Record<StageId, [string, string]> = {
    sold: ['Sold', ''],
    delivered: [delivery?.done ? (delivery.notBooked ? 'Delivered · not in the accounts yet' : 'Delivered') : 'Hand over the car', ''],
    money: [loanWaiting ? `Waiting for ${moneyPlan?.bank || 'the bank'}` : check && !check.allIn ? `${formatCents(check.leftCents)} to collect` : cashWaiting ? 'Cash not received yet' : c && c.toCollectCents > 0 ? `${formatCents(c.toCollectCents)} to collect` : 'All money in', ''],
    bills: [!financeLoaded ? 'Loading…' : billsLeft ? `${billsLeft} bill${billsLeft > 1 ? 's' : ''} to finish` : 'All bills paid', ''],
    dealer: consignOut
      ? [!consignOut.finished ? `Finish the sale to ${consignOut.dealer}` : consignOut.paid ? `${consignOut.dealer} has paid` : `Waiting for ${consignOut.dealer} to pay`, '']
      : [!car.consignmentFinanceOpen ? 'Dealer deal' : c?.dealerNotApproved ? 'Dealer deal' : 'Dealer approved', car.consignment?.dealer || ''],
    paper: [paperwork ? `${paperwork} paper${paperwork > 1 ? 's' : ''} missing` : 'Paperwork done', ''],
    closed: [closedNow ? 'Closed' : 'Not closed yet', ''],
  };

  // Liquid-glass pieces (carSummary.css): panel, row, gold action, plain action.
  const card = 'cs-glass';
  const row = 'cs-row';
  const goldBtn = 'cs-btn-gold';
  const ghostBtn = 'cs-btn';
  // Bills: one line per bill with one status, grouped by category.
  type BillItem = { key: string; cat: string; amountCents: number; node: ReactNode };
  type MenuItem = { label: string; run?: () => void; href?: string; danger?: boolean; disabled?: boolean; title?: string };
  const CATS = ['Trade-in', 'Repairs', 'Car costs', 'Panel & fees', 'Customer refund', 'Other'];
  const catOfBill = (p: Payment, x?: BillCost) => x?.group === 'repairs' || p.type === 'repair' ? 'Repairs' : p.type === 'purchase_settlement' ? 'Trade-in'
    : x?.group === 'fees' || p.type === 'panel_charge' ? 'Panel & fees' : x || p.type === 'misc_cost' ? 'Car costs' : p.type === 'customer_refund' ? 'Customer refund' : 'Other';
  const catOfCost = (x: BillCost) => x.group === 'repairs' ? 'Repairs' : x.group === 'fees' ? 'Panel & fees' : 'Car costs';
  const chip = (tone: 'gold' | 'green' | 'grey' | 'blue' | 'red', text: string) => <span className={`cs-chip cs-chip-${tone}`}>{text}</span>;
  // What was done on a repair, shown when its row is opened.
  const repairMore = (d: RepairDetail) => <div className="cs-cell space-y-1.5 text-sm">
    {d.parts.length > 0 && <p className="cs-label">Parts</p>}
    {d.parts.map((p, i) => <div key={i} className="flex justify-between gap-3"><span className="text-gray-200 min-w-0 truncate">{p.name}</span>{p.cost !== null && <span className="cs-num text-gray-300 whitespace-nowrap">{formatCents(cents(p.cost))}</span>}</div>)}
    {d.labour !== null && <div className="flex justify-between gap-3"><span className="text-gray-400">Labour</span><span className="cs-num text-gray-300 whitespace-nowrap">{formatCents(cents(d.labour))}</span></div>}
    {d.notes && <p className="text-gray-300 whitespace-pre-line"><span className="text-gray-400">Note: </span>{d.notes}</p>}
  </div>;
  const lineRow = (key: string, name: string, sub: string, amountCents: number | null, paid: boolean, status: ReactNode, main: ReactNode, items: MenuItem[], extra?: ReactNode, more?: ReactNode) =>
    <div key={key} className="px-3 py-2.5 border-t border-white/[0.06] first:border-t-0 space-y-2">
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5">
        <div className="min-w-0 basis-full sm:basis-auto sm:flex-1"><p className="text-sm text-white truncate" title={name}>{name}</p>{sub && <p className="text-xs text-gray-500 truncate" title={sub}>{sub}</p>}</div>
        <p className={`text-sm font-semibold whitespace-nowrap sm:w-28 sm:text-right ${paid ? 'text-emerald-300' : 'text-white'}`}>{amountCents === null ? '—' : formatCents(amountCents)}</p>
        <span className="sm:w-40 flex">{status}</span>
        <span className="flex items-center gap-2 ml-auto sm:ml-0 sm:w-[118px] sm:justify-end">{main}
          {(items.length > 0 || more) && <button type="button" aria-label={`More for ${name}`} aria-expanded={openCost === key} onClick={() => setOpenCost(openCost === key ? null : key)} className="w-9 h-9 flex-shrink-0 rounded-lg border border-white/10 bg-white/[0.04] text-gray-300 hover:text-white">⋯</button>}
        </span>
      </div>
      {extra}
      {openCost === key && more}
      {openCost === key && items.length > 0 && <div className="flex flex-wrap gap-2 sm:justify-end">
        {items.map((m) => m.href ? <a key={m.label} href={m.href} target="_blank" rel="noopener noreferrer" className={`${ghostBtn} min-h-[36px]`}>{m.label}</a>
          : <button key={m.label} type="button" disabled={m.disabled} title={m.title} onClick={() => { setOpenCost(null); m.run?.(); }} className={`${ghostBtn} disabled:opacity-40 ${m.danger ? 'cs-btn-danger' : ''}`}>{m.label}</button>)}
      </div>}
    </div>;
  const costMenu = (x: BillCost): MenuItem[] => [...(x.receiptUrl ? [{ label: 'Receipt', href: x.receiptUrl }] : []), ...x.actions];
  // One bill and its three steps: invoice (admin), paid (director), proof of payment (admin), shown as one status.
  const billItem = (p: Payment, paid: boolean): BillItem => {
    const x = costByBill.get(p.id), d = docOf.get(p.id), known = !!todo.data;
    const needsPanel = p.recipientName === PANEL_TBC;
    const fromLoan = !!x?.fromLoan, invoiceOk = fromLoan || !d?.needInvoice, proofOk = fromLoan || !d?.needReceipt;
    const settle = p.type === 'purchase_settlement', invoiceWord = settle ? 'settlement letter' : 'invoice';
    const name = x ? `${x.name.split(' · ')[0]}${p.recipientName && !x.fromLoan && !needsPanel ? ' · ' + p.recipientName : ''}` : settle ? `Trade-in settlement · ${p.recipientName}` : p.type === 'source_commission' ? `${isIntroBill(p) ? 'Introducer' : 'Spotter'} · ${p.recipientName ?? ''}` : (p.recipientName || words(p.type));
    const sub = fromLoan ? 'Paid from the bank loan' : paid && p.status === 'transferred' ? `Paid${p.transferredAt ? ' ' + day(p.transferredAt) : ''}` : (x?.sub ?? (settle ? 'Pays off the old loan on the trade-in' : p.type === 'misc_cost' ? 'No matching cost on the car' : words(p.type)));
    const status = needsPanel && !paid ? chip('gold', 'Choose the panel') : fromLoan ? chip('green', 'Paid from loan ✓') : !known ? chip(paid ? 'green' : 'gold', paid ? 'Paid' : 'To pay')
      : !paid ? chip('gold', invoiceOk ? 'Ready to pay' : `Needs ${invoiceWord}`) : invoiceOk && proofOk ? chip('green', 'Done ✓') : chip('gold', `Paid · needs ${[invoiceOk ? '' : invoiceWord, proofOk ? '' : 'slip'].filter(Boolean).join(' & ')}`);
    const docWord = !invoiceOk ? `Upload ${invoiceWord}` : paid && !proofOk ? 'Upload proof' : 'Documents';
    const adminMain = admin && !director && (!invoiceOk || (paid && !proofOk));
    // Staff pay is paid with the month's payslip on Payroll, not from the car.
    const main = onPayslip(p) && !paid ? <Link to="/payroll" className={`${ghostBtn} min-h-[36px] inline-flex items-center`}>On payslip</Link>
      : !paid && director && !needsPanel ? <button type="button" className="cs-btn-gold !min-h-[36px] !px-4" onClick={() => setPaying(p)}>Pay</button>
      : adminMain ? <button type="button" className={`${ghostBtn} min-h-[36px]`} onClick={() => setDocs(p.id)}>{docWord}</button> : null;
    const dealerFix = director && !!car.consignmentFinanceOpen && !!dealerPanel && (p.type === 'repair' || p.type === 'misc_cost');
    // Investor cars use their own page; a consignment car can change until its dealer deal is approved.
    const investorCar = !!car.investorFunded || !!car.investorId;
    const dealDone = !!car.consignment && !!car.consignmentFinanceOpen && !c?.dealerNotApproved;
    const canUndo = director && !paid && p.type === 'repair' && !!p.repairJobId && !investorCar && !dealDone && d?.needInvoice !== false && paymentBalanceCents(p) >= cents(p.amount);
    const items: MenuItem[] = [...((director || admin) && !adminMain ? [{ label: docWord, run: () => setDocs(p.id) }] : []), ...(director && !paid && canChangeAmount(p, investorCar || dealDone) ? [{ label: 'Change amount', run: () => setChangeBill(p) }] : []), ...(canUndo ? [{ label: 'Undo repair', danger: true, run: () => setUndoBill(p) }] : []), ...(dealerFix ? [{ label: 'Correct bill', run: () => { setFixBill({ id: p.id, n: Date.now() }); setView('dealer'); } }] : []), ...(x ? costMenu(x) : [])];
    const extra = needsPanel && !paid ? <div className="flex flex-wrap items-center gap-2">
      {(director || admin) ? <select aria-label="Which panel" className="input rounded-lg px-2 py-2 text-sm min-w-0 flex-1 sm:max-w-md" value="" onChange={(e) => void choosePanel(p, e.target.value)}>
        <option value="">Choose the panel who opened the insurance…</option>
        {dealers.map((dl) => <option key={dl.id} value={dl.id}>{dl.name}</option>)}
      </select> : <span className="text-xs text-[#F3C969]">Waiting for the admin to choose the panel</span>}
      {panelError && <span role="alert" className="text-xs text-red-400">{panelError}</span>}
    </div> : undefined;
    const amountCents = paid ? cents(p.amount) : paymentBalanceCents(p);
    return { key: p.id, cat: catOfBill(p, x), amountCents, node: lineRow(p.id, name, sub, amountCents, paid, status, main, items, extra, x?.detail ? repairMore(x.detail) : undefined) };
  };
  const costItem = (x: BillCost, status: ReactNode, paid: boolean): BillItem => {
    const amountCents = x.amount === null ? 0 : cents(x.amount);
    return { key: x.id, cat: catOfCost(x), amountCents, node: lineRow(x.id, x.name, x.sub, x.amount === null ? null : amountCents, paid, status, null, costMenu(x), undefined, x.detail ? repairMore(x.detail) : undefined) };
  };
  // Money in checklist: the mark and the button for each piece of the deal.
  const pieceMark = (piece: MoneyPiece) => piece.state === 'not_money'
    ? <span aria-hidden="true" className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 bg-white/[0.06] text-gray-400"><CarIcon size={14} /></span>
    : piece.state === 'part' ? <span aria-hidden="true" className="w-7 h-7 rounded-full flex-shrink-0 border-2 border-[#EAB820]" style={{ background: 'linear-gradient(90deg, rgba(234,184,32,.55) 50%, transparent 50%)' }} />
    : tick(piece.state === 'in' || piece.state === 'paid_back');
  const pieceAction = (piece: MoneyPiece): ReactNode => {
    if (piece.state !== 'waiting' && piece.state !== 'part') return null;
    if (piece.id === 'loan') {
      if (loanWaiting && moneyPlan) return <span className="flex flex-wrap gap-2">
        {moneyPlan.status === 'pending' && moneyPlan.onProcessing && <button type="button" className={ghostBtn} onClick={moneyPlan.onProcessing}>Mark processing</button>}
        <button type="button" className={goldBtn} onClick={() => { setSetupError(''); setSetup(moneyPlan.expected > 0 ? moneyPlan.expected.toFixed(2) : (piece.cents / 100).toFixed(2)); }}>Disbursed</button>
      </span>;
      if (loanItem && !loanItem.covered) return <span className="flex flex-wrap gap-2">
        <button type="button" className={goldBtn} onClick={() => setRecording({ amountCents: loanItem.left, note: piece.label, loan: loanContext(loanItem.p.id, loanItem.left) })}>Mark received</button></span>;
      return null;
    }
    if (piece.id === 'deposit' || piece.id === 'down' || piece.id === 'balance') {
      const left = piece.cents - piece.inCents;
      return <button type="button" className={goldBtn} onClick={() => setRecording({ amountCents: left, note: `${piece.label}${buyerName ? ' · ' + buyerName : ''}` })}>Mark received</button>;
    }
    return null;
  };
  // Disbursed: the approved loan, right under the bank loan line, scrolled into view.
  const loanSetupBox = loanWaiting && setup !== null ? <div ref={setupRef} className="rounded-xl border border-[#5A4614] bg-black/20 p-3 space-y-2">
                <label className="block text-xs text-gray-400">Loan approved by the bank (RM)<input autoFocus className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" inputMode="decimal" value={setup} onChange={(e) => setSetup(e.target.value)} /></label>
                <p className="text-xs text-gray-400">Next: what reached our bank, and what was deducted.</p>
                {setupError && <p role="alert" className="text-xs text-red-400">{setupError}</p>}
                <div className="flex gap-2"><button type="button" className={ghostBtn} onClick={() => setSetup(null)}>Cancel</button>
                  <button type="button" className={`${goldBtn} disabled:opacity-40`} disabled={setupBusy || !setupCents} onClick={() => void setupLoan()}>{setupBusy ? 'Saving…' : 'Continue'}</button></div>
              </div> : null;
  const tick = (on: boolean) => <span aria-hidden="true" className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${on ? 'bg-emerald-400 text-emerald-950' : 'border-2 border-white/20'}`}>{on && <Check size={15} strokeWidth={3} />}</span>;

  return (
    <div className="cs-page space-y-4">
      {dealerSaleRetry && <div role="alert" className="cs-row cs-warn flex flex-wrap items-center gap-3">
        <AlertTriangle size={18} className="text-[#F3C969] flex-shrink-0" />
        <p className="flex-1 min-w-[160px] text-sm text-white">Dealer sale not fully saved</p>
        <button type="button" className={goldBtn} disabled={dealerSaleRetry.busy} onClick={dealerSaleRetry.run}>{dealerSaleRetry.busy ? 'Retrying…' : 'Retry'}</button>
        {dealerSaleRetry.error && <p className="basis-full text-xs text-red-300">{dealerSaleRetry.error}</p>}
      </div>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:h-[calc(100dvh-7.5rem)] lg:min-h-[600px]">
        <div className="space-y-4 min-w-0 lg:order-1 order-2 lg:flex lg:flex-col lg:space-y-0 lg:gap-4 lg:min-h-0">
          {stages.length > 0 && <nav aria-label="Case progress" className={`${card} p-3 sm:p-4 lg:shrink-0`}>

            <div className="cs-rail">
              {stages.map((s, i) => {
                const now = i === currentIndex && !s.done, sel = s.id === shown;
                return <button key={s.id} type="button" onClick={() => setView(s.id)} aria-pressed={sel} aria-current={now ? 'step' : undefined}
                  className={`cs-step ${s.done ? 'is-done' : now ? 'is-now' : ''}`}>
                  <span className="cs-step-head"><span className="cs-step-dot">{s.done ? <Check size={14} strokeWidth={3} /> : i + 1}</span><span className="cs-step-line" /></span>
                  <span className="cs-step-name">{stageName(s.id)}</span>
                  <span className="cs-step-when">{s.done ? 'Done' : now ? 'Now' : 'Later'}</span>
                </button>;
              })}
            </div>
          </nav>}

          {c && <section aria-live="polite" className="cs-glass cs-now p-5 space-y-4 lg:flex-1 lg:min-h-0 lg:flex lg:flex-col lg:space-y-0 lg:gap-4">
            <div className="flex items-start justify-between gap-3 lg:shrink-0">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#F3C969]">Step {shownIndex + 1} of {stages.length} · {stageName(shown)} · {shownDone ? 'Done' : when}</p>
                <h2 className="text-white text-xl font-semibold leading-snug mt-1">{copy[shown][0]}</h2>
                {copy[shown][1] && <p className="text-sm text-[#C9C3B3] mt-1">{copy[shown][1]}</p>}
              </div>
              {shown === 'money' && check && checkMoney.length > 0 && <span className={`flex-shrink-0 cs-chip ${check.allIn ? 'cs-chip-green' : 'cs-chip-gold'}`}>{checkMoney.filter((p) => p.state === 'in').length} of {checkMoney.length} in</span>}
              {shown === 'money' && !check && moneyItems.length > 0 && <span className="flex-shrink-0 cs-chip cs-chip-gold">{moneyItems.filter((m) => m.covered).length} of {moneyItems.length} received</span>}
            </div>

            <div className="space-y-4 lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
            {shown === 'sold' && <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <div className={row}><p className="text-xs text-gray-400">Buyer</p><p className="text-sm text-white mt-0.5">{buyerName || '—'}</p></div>
                <div className={row}><p className="text-xs text-gray-400">Sold for</p><p className="text-sm text-white mt-0.5">{formatCents(cents(soldFor ?? car.sellingPrice))}</p></div>
                <div className={row}><p className="text-xs text-gray-400">Salesperson</p><p className="text-sm text-white mt-0.5">{salespersonName || '—'}</p></div>
              </div>
              {buyer && (buyer.ic || buyer.phone || buyer.email || buyer.address) && <div className={`${row} grid gap-x-6 gap-y-2.5 sm:grid-cols-2`}>
                <p className="sm:col-span-2 text-sm font-semibold text-white">Buyer's details</p>
                {buyer.ic && <div className="min-w-0"><p className="cs-label">IC number</p><p className="text-sm text-white cs-num">{buyer.ic}</p></div>}
                {buyer.phone && <div className="min-w-0"><p className="cs-label">Phone</p>{phoneLink(buyer.phone)
                  ? <a href={phoneLink(buyer.phone)!} className="text-sm text-[#F2CF5B] hover:underline">{buyer.phone}</a>
                  : <p className="text-sm text-white">{buyer.phone}</p>}</div>}
                {buyer.email && <div className="min-w-0"><p className="cs-label">Email</p><a href={`mailto:${buyer.email.replace(/\s/g, '')}`} className="text-sm text-[#F2CF5B] break-all hover:underline">{buyer.email}</a></div>}
                {buyer.address && <div className="min-w-0 sm:col-span-2"><p className="cs-label">Address</p><p className="text-sm text-gray-200 whitespace-pre-line">{buyer.address}</p></div>}
              </div>}
              {director && onEditDeal && <button type="button" className={ghostBtn} onClick={onEditDeal}>Edit deal</button>}
            </div>}

            {shown === 'delivered' && delivery && <div className="space-y-2">
              {delivery.done && delivery.notBooked && (() => {
                const nb = delivery.notBooked, d = bookDate ?? nb.date;
                return <div className="rounded-xl border border-[#F3C969]/40 bg-[#F3C969]/[0.06] p-3 space-y-2">
                  <p className="text-sm font-semibold text-white">This sale is not in the accounts yet</p>
                  <p className="text-xs text-gray-300">The car was marked delivered without writing the sale into the books. Booking it adds the sale, the car leaving stock{deal?.tradeIn ? ', the trade-in car coming in' : ''} and the commission, dated the delivery day. No money moves.</p>
                  <label className="block text-xs text-gray-400">Delivered on<input type="date" className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" value={d} max={new Date().toLocaleDateString('en-CA')} onChange={(e) => setBookDate(e.target.value)} /></label>
                  {bookError && <p role="alert" className="text-xs text-red-400">{bookError}</p>}
                  <button type="button" className={`${goldBtn} w-full disabled:opacity-40`} disabled={booking || !d} onClick={async () => {
                    setBooking(true); setBookError('');
                    try { await nb.onBook(d); setBookDate(null); } catch (e) { setBookError(e instanceof Error ? e.message : 'Could not book the sale.'); } finally { setBooking(false); }
                  }}>{booking ? 'Booking…' : 'Book this sale'}</button>
                </div>;
              })()}
              {delivery.done ? <>
                <div className={`${row} flex flex-wrap items-center gap-3`}>
                  {tick(true)}
                  <p className="flex-1 min-w-[140px] text-sm text-white">Car delivered · payment collected</p>
                  {delivery.photo && <a href={delivery.photo} target="_blank" rel="noopener noreferrer"><img src={thumbUrl(delivery.photo, 240, 70)!} alt="Delivery photo" className="w-20 h-14 object-cover rounded-lg" /></a>}
                </div>
                {delivery.dealReceiptUrl && <a href={delivery.dealReceiptUrl} target="_blank" rel="noopener noreferrer" className={ghostBtn}>Delivery receipt</a>}
              </> : <>
                {delivery.checking ? <p className={`${row} text-sm text-[#F3C969]`}>Checking the customer balance… <button type="button" className="underline min-h-[40px]" onClick={delivery.onRefresh}>Refresh</button></p>
                  : <div className={`${row} flex flex-wrap items-center gap-3`}>
                    {tick(delivery.balance <= 0 || !!delivery.receiptUrl)}
                    <div className="flex-1 min-w-[140px]">
                      <p className="text-sm text-white">{delivery.balance >= 0.01 ? `Collect ${formatCents(cents(delivery.balance))} from the customer` : delivery.balance <= -0.01 ? `Refund ${formatCents(cents(-delivery.balance))} to the customer` : 'The customer has nothing more to pay'}</p>
                      <p className="text-xs text-gray-400">{delivery.balance >= 0.01 ? (delivery.receiptUrl ? 'Collection receipt uploaded' : 'Upload the receipt after collecting. Needed before delivery.') : delivery.balance <= -0.01 ? 'Add their bank details in the Final deal tab.' : 'Nothing to collect.'}</p>
                    </div>
                    {delivery.balance >= 0.01 && (delivery.receiptUrl
                      ? <a href={delivery.receiptUrl} target="_blank" rel="noopener noreferrer" className={ghostBtn}>View receipt</a>
                      : delivery.onUploadReceipt && <label className={`${goldBtn} cursor-pointer ${uploading ? 'opacity-60' : ''}`}>{uploading ? 'Uploading…' : 'Upload receipt'}
                        <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={uploading} onChange={async (e) => {
                          const f = e.target.files?.[0]; e.target.value = ''; if (!f || !delivery.onUploadReceipt) return;
                          setUploading(true); try { await delivery.onUploadReceipt(f); } finally { setUploading(false); }
                        }} /></label>)}
                  </div>}
                <div className={`${row} flex items-center gap-3`}>{tick(false)}<div><p className="text-sm text-white">Delivery photo</p><p className="text-xs text-gray-400">Added when you press Mark delivered.</p></div></div>
                {delivery.onDeliver && <button type="button" disabled={!(!delivery.checking && (delivery.balance <= 0 || !!delivery.receiptUrl))} onClick={delivery.onDeliver}
                  className={`${goldBtn} w-full sm:w-auto disabled:opacity-40 disabled:cursor-not-allowed`}>{!delivery.checking && (delivery.balance <= 0 || !!delivery.receiptUrl) ? 'Mark delivered' : 'Upload the collection receipt first'}</button>}
              </>}
            </div>}

            {shown === 'money' && <div className="space-y-2">
              {check && <>
                <div className={`${row} space-y-1.5`}>
                  <p className="text-sm font-semibold text-white pb-0.5">Customer pays</p>
                  <div className="flex justify-between gap-3 text-sm"><span className="text-gray-300">Car price</span><span className="cs-num text-gray-200">{formatCents(check.priceCents)}</span></div>
                  {check.addOns.map((a, i) => <div key={i} className="flex justify-between gap-3 text-sm"><span className="text-gray-300 min-w-0 truncate">+ {a.label}</span><span className="cs-num text-gray-200 whitespace-nowrap">{formatCents(a.cents)}</span></div>)}
                  <div className="flex justify-between gap-3 pt-2 mt-1 border-t border-white/[0.08]"><span className="text-sm font-semibold text-white">Total</span><span className="cs-num text-sm font-bold text-white">{formatCents(check.totalCents)}</span></div>
                </div>
                <p className="text-sm font-semibold text-white pt-2">Paid by</p>
                {check.pieces.map((piece) => <Fragment key={piece.id}><div className={`${row} flex flex-wrap items-center gap-3`}>
                  {pieceMark(piece)}
                  <div className="flex-1 min-w-[150px]"><p className="text-sm text-white truncate">{piece.label}</p>
                    <p className={`text-xs ${piece.state === 'in' || piece.state === 'paid_back' ? 'text-emerald-300/90' : piece.state === 'not_money' ? 'text-gray-400' : 'text-[#F3C969]'}`}>{piece.id === 'loan' && dealerLoan ? `Taken by ${car.consignment?.dealer || 'the dealer'} · ${day(dealerLoan.takenOn)}` : piece.how}</p>
                    {trail && piece.state === 'in' && !(piece.id === 'loan' && dealerLoan) && <p className={`text-xs ${trail.get(piece.id) ? 'text-emerald-300/90' : 'text-[#F3C969]'}`}>{trail.get(piece.id) ? `✓ bank ${day(trail.get(piece.id)!)}` : 'no bank line yet'}</p>}
                    {piece.id === 'loan' && dealerLoan && <p className="text-xs text-gray-400">{car.consignment?.dealer || 'Dealer'} got {formatCents(dealerLoan.dealerCents)}{dealerLoan.chargeCents > 0 ? ` · bank took ${formatCents(dealerLoan.chargeCents)}` : ''}</p>}</div>
                  <p className={`cs-num text-sm font-semibold whitespace-nowrap ${piece.state === 'not_money' ? 'text-gray-400' : 'text-white'}`}>{piece.state === 'pay_back' || piece.state === 'paid_back' ? '− ' : ''}{formatCents(piece.cents)}</p>
                  {director && pieceAction(piece)}
                </div>{piece.id === 'loan' && loanSetupBox}
                </Fragment>)}
                {checkMoney.length > 0 && <div className="pt-1 space-y-1.5">
                  <div className="flex justify-between gap-3 text-sm"><span className="text-gray-300">Received</span><span className="cs-num text-white">{formatCents(check.inCents)} <span className="text-gray-400">of {formatCents(check.expectedCents)}</span></span></div>
                  <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden" role="progressbar" aria-label="Money received" aria-valuemin={0} aria-valuemax={100} aria-valuenow={check.expectedCents ? Math.round(check.inCents / check.expectedCents * 100) : 100}>
                    <div className={`h-full rounded-full ${check.allIn ? 'bg-emerald-400' : 'bg-[#EAB820]'}`} style={{ width: `${check.expectedCents ? Math.min(100, check.inCents / check.expectedCents * 100) : 100}%` }} /></div>
                </div>}
              </>}
              {!check && loanWaiting && moneyPlan && <div className={`${row} flex flex-wrap items-center gap-3`}>
                {tick(false)}
                <div className="flex-1 min-w-[140px]"><p className="text-sm text-white truncate">Bank loan · {moneyPlan.bank}</p>
                  <p className="text-xs text-gray-400">{moneyPlan.status === 'processing' ? 'Bank processing' : 'Awaiting disbursement'} · same as the Delivered tab</p></div>
                {moneyPlan.expected > 0 && <p className="text-sm font-semibold text-white whitespace-nowrap">{formatCents(cents(moneyPlan.expected))}</p>}
                {director && <span className="flex gap-2">
                  {moneyPlan.status === 'pending' && moneyPlan.onProcessing && <button type="button" className={ghostBtn} onClick={moneyPlan.onProcessing}>Mark processing</button>}
                  <button type="button" className={goldBtn} onClick={() => { setSetupError(''); setSetup(moneyPlan.expected > 0 ? moneyPlan.expected.toFixed(2) : ''); }}>Disbursed</button>
                </span>}
              </div>}
              {!check && loanSetupBox}
              {!check && cashWaiting && <div className={`${row} flex flex-wrap items-center gap-3`}>
                {tick(false)}
                <div className="flex-1 min-w-[140px]"><p className="text-sm text-white">Cash from the customer</p><p className="text-xs text-gray-400">Not marked received yet · same as the Delivered tab</p></div>
                {director && <button type="button" className={goldBtn} onClick={() => setRecording({ note: 'Cash from the customer' })}>Mark received</button>}
              </div>}
              {!check && !loanWaiting && !cashWaiting && moneyItems.length === 0 && entries.length === 0 && <p className="text-sm text-gray-300">No money is expected for this car.</p>}
              {moneyItems.filter(({ p }) => !check || (p.type !== 'customer_collection' && p.type !== 'loan_disbursement')).map(({ p, left, covered }) => <div key={p.id} className={`${row} flex flex-wrap items-center gap-3`}>
                {tick(covered)}
                <div className="flex-1 min-w-[140px]"><p className="text-sm text-white truncate">{IN_LABEL[p.type] ?? words(p.type)}{p.recipientName ? ` · ${p.recipientName}` : ''}</p>
                  <p className="text-xs text-gray-400">{covered ? 'Received' : left < cents(p.amount) ? `${formatCents(left)} still to come` : 'Waiting'}</p></div>
                <p className="text-sm font-semibold text-white whitespace-nowrap">{formatCents(cents(p.amount))}</p>
                {director && !covered && <button type="button" className={goldBtn} onClick={() => setRecording({ amountCents: left, note: `${IN_LABEL[p.type] ?? words(p.type)}${p.recipientName ? ' · ' + p.recipientName : ''}`, ...(p.type === 'loan_disbursement' ? { loan: loanContext(p.id, left) } : {}) })}>Mark received</button>}
              </div>)}
              {director && <CarClaims actorId={actorId} carId={car.id} onConfirmed={reload} />}
              {entries.length > 0 && <div className="pt-1 space-y-1.5">
                <p className="text-xs text-gray-400">{check ? 'Recorded in the bank for this car' : 'Recorded'}</p>
                {entries.map((e) => <div key={e.id} className="rounded-xl bg-emerald-500/[0.06] border border-emerald-500/20 px-4 py-2.5 space-y-2"><div className="flex items-center justify-between gap-3">
                  <div className="min-w-0"><p className="text-sm text-white truncate">{new Date(e.receivedOn).toLocaleDateString('en-MY')} · {e.bankName}{e.note ? ` · ${e.note}` : ''}</p>{!!e.deductionsCents && <p className="text-xs text-gray-400 truncate" title={(e.deductions ?? []).map((d) => `${d.label} ${formatCents(d.amountCents)}`).join(', ')}>+ {formatCents(e.deductionsCents)} deducted ({(e.deductions ?? []).length} items) · loan covered {formatCents(e.amountCents + e.deductionsCents)}</p>}</div>
                  <span className="flex items-center gap-2 flex-shrink-0">{e.hasSlip && <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-900/70 text-emerald-200">Slip ✓</span>}<span className="text-sm font-semibold text-emerald-300">{formatCents(e.amountCents)}</span>
                    {director && e.state === 'to_match' && !e.deductions?.length && undo?.id !== e.id && <button type="button" className={`${ghostBtn} !min-h-[32px] !px-3`} onClick={() => setUndo({ id: e.id, reason: '', busy: false, error: '' })}>Undo</button>}</span>
                  </div>
                  {undo?.id === e.id && <div className="space-y-2 border-t border-white/[0.08] pt-2">
                    <p className="text-sm text-white">Undo {formatCents(e.amountCents)}? Removes it from the bank and the books.</p>
                    <input autoFocus aria-label="Why" placeholder="Why? e.g. pressed Disbursed by mistake" className="input w-full rounded-lg px-3 py-2 text-sm" maxLength={300} value={undo.reason} onChange={(ev) => setUndo({ ...undo, reason: ev.target.value })} />
                    {undo.error && <p role="alert" className="text-xs text-red-400">{undo.error}</p>}
                    <div className="flex gap-2"><button type="button" className={ghostBtn} disabled={undo.busy} onClick={() => setUndo(null)}>Cancel</button>
                      <button type="button" className={`${ghostBtn} cs-btn-danger disabled:opacity-40`} disabled={undo.busy || !undo.reason.trim()} onClick={() => void runUndo()}>{undo.busy ? 'Undoing…' : 'Undo'}</button></div>
                  </div>}
                </div>)}
              </div>}
              {director && <button type="button" className="text-sm text-gold-400 min-h-[40px]" onClick={() => setRecording({})}>+ Other money received</button>}
              {!check && expectedCents > 0 && <p className="text-xs text-gray-500">Expected in total: {formatCents(expectedCents)}</p>}
            </div>}

            {shown === 'bills' && (() => {
              const toPayItems = [...unpaid.map((p) => billItem(p, false)), ...inProgress.map((x) => costItem(x, chip('blue', 'Repair not finished'), false))];
              const paidItems = [...paidBills.map((p) => billItem(p, true)), ...bankPaid.map((x) => costItem(x, chip('green', `Paid ${day(x.paidOn)} · bank`), true)), ...freeCosts.map((x) => costItem(x, chip('grey', 'No cost'), true))];
              const oldItems = noBill.map((x) => costItem(x, chip('grey', x.noBillWhy?.startsWith('Finished before') ? 'Not in Payments' : 'No one to pay'), true));
              const filter = billFilter ?? (toPayItems.length ? 'pay' : 'all');
              const list = filter === 'pay' ? toPayItems : filter === 'paid' ? paidItems : [...toPayItems, ...paidItems, ...oldItems];
              const sum = (xs: BillItem[]) => xs.reduce((t, i) => t + i.amountCents, 0);
              return <div className="space-y-3">
                {!financeLoaded && <p role="status" className="text-sm text-[#F3C969]">Loading payments…</p>}
                <div role="tablist" aria-label="Which bills" className="cs-tabs flex-wrap w-fit max-w-full">
                  {([['pay', `To pay · ${toPayItems.length}${toPayItems.length ? ' · ' + formatCents(sum(toPayItems)) : ''}`], ['paid', `Paid · ${paidItems.length}`], ['all', `All · ${toPayItems.length + paidItems.length + oldItems.length}`], ...(director ? [['money', 'Money in & out']] as const : [])] as const).map(([k, label]) =>
                    <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setBillFilter(k)}
                      className="cs-tab">{label}</button>)}
                </div>
                {filter === 'money' ? <CarMoneyTab car={car} actorId={actorId} /> : <>
                {car.investorFunded && (director || role === 'admin') && <div className="cs-row space-y-2">
                  <p className="text-sm font-semibold text-gray-200">Investor car · bills</p>
                  <Suspense fallback={<p className="text-sm text-gray-400">Loading…</p>}><InvestorCarBills carId={car.id} actorId={actorId} mode={director ? 'director' : 'admin'} onChanged={() => void invQ.reload()} /></Suspense>
                </div>}
                {list.length === 0 && !car.investorFunded && <p className="text-sm text-gray-400">{filter === 'pay' ? 'Nothing to pay.' : 'Nothing here yet.'}</p>}
                {CATS.map((cat) => {
                  const xs = list.filter((i) => i.cat === cat); if (!xs.length) return null;
                  const open = billOpen[cat] ?? true;
                  return <div key={cat} className="cs-row !p-0 overflow-hidden">
                    <button type="button" aria-expanded={open} onClick={() => setBillOpen((o) => ({ ...o, [cat]: !(o[cat] ?? true) }))} className="w-full flex items-center justify-between gap-3 px-3 min-h-[40px] text-left bg-white/[0.03]">
                      <span className="flex items-center gap-1.5 text-sm font-semibold text-gray-200"><ChevronRight size={15} className={`text-gray-400 transition-transform ${open ? 'rotate-90' : ''}`} />{cat} · {xs.length}</span>
                      <span className="text-sm text-gray-300">{formatCents(sum(xs))}</span>
                    </button>
                    {open && <div>{xs.map((i) => i.node)}</div>}
                  </div>;
                })}
                {filter === 'all' && oldItems.length > 0 && <p className="text-xs text-gray-500">Not in Payments · old costs, usually paid outside the app.</p>}
                {director && <BillChangesLog carId={car.id} tick={changeTick} nameOf={(id) => { const p = payments.find((x) => x.id === id); return p ? (p.recipientName || words(p.type)) : 'Bill'; }} />}
                </>}
              </div>;
            })()}

            {shown === 'dealer' && (isValidElement(dealerPanel) && fixBill ? cloneElement(dealerPanel as ReactElement<{ fixBill?: { id: string; n: number } }>, { fixBill }) : dealerPanel)}
            {shown === 'dealer' && !dealerPanel && !consignOut && <div className={row}>
              <p className="text-sm text-white">{car.consignment?.dealer || 'Dealer'} · {car.consignment?.terms === 'profit_split' ? `${car.consignment.splitPercent ?? 0}% of profit` : 'fixed amount'}</p>
              <p className="text-xs text-gray-400">{c.dealerNotApproved ? (c.agreementMissing ? 'Not approved yet · the agreement can follow later.' : 'Not approved yet · agreement uploaded.') : 'Approved.'}</p>
            </div>}
            {shown === 'dealer' && consignOut && <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <div className={row}><p className="cs-label">Dealer</p><p className="text-sm text-white mt-0.5 truncate">{consignOut.dealer}</p></div>
                <div className={row}><p className="cs-label">They pay us</p><p className="text-sm text-white mt-0.5 cs-num">{formatCents(cents(consignOut.amount))}</p></div>
                <div className={row}><p className="cs-label">Status</p><p className="mt-1">{chip(consignOut.paid ? 'green' : 'gold', consignOut.status)}</p></div>
              </div>
              {(consignOut.onFinish || consignOut.invoice) && <div className="flex flex-wrap gap-2">
                {consignOut.onFinish && <button type="button" className={goldBtn} onClick={consignOut.onFinish}>Finish consign out</button>}
                {consignOut.invoice && <button type="button" className={ghostBtn} disabled={consignOut.invoice.busy} onClick={consignOut.invoice.run}><Download size={15} />{consignOut.invoice.busy ? 'Making the PDF…' : 'Invoice to dealer'}</button>}
              </div>}
            </div>}

            {shown === 'dealer' && consignDocs && !dealerPanel && <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs text-gray-400 w-full sm:w-auto">Papers for the dealer:</span>
              {(['settlement', 'summary'] as const).map((k) => <button key={k} type="button" className={`${ghostBtn} gap-2 disabled:opacity-50`} disabled={consignDocs.busy !== null} onClick={() => consignDocs.onDownload(k)}>
                <Download size={15} />{consignDocs.busy === k ? 'Making the PDF…' : k === 'settlement' ? 'Settlement receipt' : 'Take-in summary'}</button>)}
            </div>}

            {shown === 'paper' && ((director || admin)
              ? <CarPaperwork car={car} investorBills={invNoInvoice} onInvestorChanged={() => void invQ.reload()} data={todo.data ?? undefined} loading={!todo.data} onChanged={() => { void todo.reload(); void cases.reload(); }} openCard={() => onOpenMedia('card')} todoLink={todoLink} more={!!todo.data && todo.data.total > todo.data.items.length} />
              : <p className={`${row} text-sm text-gray-300`}>{paperwork ? `${paperwork} paperwork item${paperwork > 1 ? 's' : ''} open` : 'Nothing open'}</p>)}

            {shown === 'closed' && <p className={`${row} text-sm text-gray-300`}>{closedNow ? 'All done.' : 'Closes by itself when every step is done.'}</p>}

            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 lg:shrink-0 lg:pt-3 lg:border-t lg:border-white/[0.08]">
              {shown === 'bills' && (director || admin) && <>
                {onAddMisc && <button type="button" className="cs-add" onClick={onAddMisc}>+ Add a bill</button>}
                {onAddRepair && <button type="button" className="cs-add" onClick={onAddRepair}>+ Add a repair</button>}
                {onPanelCharge && <button type="button" className="cs-add" onClick={onPanelCharge}>+ Panel charge</button>}
                <span className="basis-full lg:basis-auto lg:flex-1" />
              </>}
              {nextStage && <button type="button" onClick={() => setView(nextStage.id)}
                className={shownDone ? goldBtn : ghostBtn}>
                {shownDone ? `${stageName(shown)} done · ` : ''}Next: {stageName(nextStage.id)}<ChevronRight size={16} /></button>}
              {shown !== current && <button type="button" onClick={() => setView(null)} className="rounded-xl px-3 min-h-[44px] text-sm text-[#F3C969]">Back to current stage</button>}
            </div>
          </section>}
          {!c && cases.loading && <p className="text-sm text-gray-400">Loading the case…</p>}
          {cases.error && <p role="alert" className="text-sm text-red-400">{cases.error.message}</p>}
        </div>

        <div className="space-y-4 min-w-0 lg:order-2 order-1 lg:flex lg:flex-col lg:space-y-0 lg:gap-4 lg:min-h-0">
          <section className={`${card} overflow-hidden relative lg:shrink-0`}>
            <button type="button" aria-label="Open photos and green card" onClick={() => onOpenMedia('photos')} className="relative block w-full h-44 lg:h-28 bg-gradient-to-br from-[#2A2A33] to-[#17171C] group">
              {car.photo ? <img src={thumbUrl(car.photo, 900, 75)!} alt="" className="absolute inset-0 w-full h-full object-cover" /> : <CarIcon size={56} className="absolute inset-0 m-auto text-gray-600" />}
              <span className="cs-fade" />
              {c && <span className={`absolute top-3 left-3 text-xs font-semibold px-2.5 py-1 rounded-full ${closedNow ? 'bg-emerald-900/90 text-emerald-200' : 'bg-[#3A2C0E]/95 text-[#F3C969]'}`}>{closedNow ? 'Closed case' : 'Active case'}</span>}
              {car.carPlate && <span className="cs-plate absolute top-3 right-3">{car.carPlate}</span>}
              <span className="absolute bottom-3 left-3 flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-black/70 text-white group-hover:bg-black/85"><Camera size={13} />{photoCount ? `${photoCount} photo${photoCount > 1 ? 's' : ''}` : 'Add photos'}</span>
            </button>
            <button type="button" onClick={() => onOpenMedia('card')} className={`absolute top-[8.75rem] lg:top-[4.75rem] right-3 flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${car.greenCard ? 'bg-emerald-900/90 text-emerald-200' : 'bg-[#3A2C0E]/95 text-[#F3C969]'}`}><FileText size={13} />{car.greenCard ? 'Green card ✓' : 'Green card missing'}</button>
            <div className="p-5 space-y-3">
              <div>
                <h1 className="font-display text-white text-2xl font-semibold">{car.year} {car.make} {car.model}</h1>
                {investorLink && <button type="button" className={`${ghostBtn} mt-2 float-right`} onClick={investorLink}>Investor deal →</button>}
                <p className="mt-2">{chip(consignmentIn || car.outgoingConsignment ? 'blue' : car.investorFunded ? 'gold' : 'grey', consignmentIn ? `Consignment · ${car.consignment?.dealer || 'dealer'}` : car.outgoingConsignment ? `Sent to ${consignOut?.dealer ?? 'another dealer'}` : car.investorFunded ? 'Investor car' : 'Own stock')}</p>
              </div>
              {profit !== null && soldFor !== null && <div className="flex items-end justify-between gap-3 pt-3 border-t border-white/[0.08]">
                <div><p className="text-xs text-gray-400">Profit</p><p className={`font-display cs-profit text-3xl font-bold ${profit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatCents(cents(profit))}</p></div>
                <div className="text-right"><p className="text-xs text-gray-400">Sold for</p><p className="text-white font-semibold">{formatCents(cents(soldFor))}</p></div>
              </div>}
            </div>
          </section>

          {tabs.length > 0 && <section ref={moneyCard} className={`${card} p-5 space-y-3 scroll-mt-24 lg:flex-1 lg:min-h-0 lg:flex lg:flex-col lg:space-y-0 lg:gap-3`}>
            {tabs.length > 1 && <div role="tablist" aria-label="Profit and deal" className="lg:shrink-0 cs-tabs cs-tabs-fill">
              {tabs.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setMoneyTab(t)}
                className="cs-tab">{t === 'profit' ? 'Profit' : 'Final deal'}</button>)}
            </div>}
            <div className="space-y-3 lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
            {tab === 'profit' && showProfit && <div className="space-y-2.5">
              <h2 className="text-white font-semibold mb-1">How the profit adds up</h2>
              <div className="flex justify-between gap-3 text-sm"><span className="text-gray-300 min-w-0">Sold for</span><span className="text-white whitespace-nowrap">{formatCents(cents(soldFor))}</span></div>
              {costs.filter((r) => r.amount !== 0).map((r) => <div key={r.label} className="flex justify-between gap-3 text-sm"><span className="text-gray-300 min-w-0">{r.label}</span><span className="text-white whitespace-nowrap">− {formatCents(cents(r.amount))}</span></div>)}
              {spotterBill && <div className="cs-spotbill flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2.5 text-sm">
                <span className="min-w-0"><span className="text-[#F6C88F] font-medium">Spotter bill missing</span><span className="block text-xs text-gray-400">{spotterBill.who} · {formatCents(cents(spotterBill.amount))}</span></span>
                <button type="button" className="shrink-0 px-3 py-1.5 rounded-lg border border-white/15 bg-white/[0.06] text-white text-sm disabled:opacity-40" disabled={spotterBill.busy} onClick={spotterBill.run}>{spotterBill.busy ? 'Making…' : 'Make bill'}</button>
              </div>}
              <div className="flex justify-between pt-2.5 border-t border-white/[0.08]"><span className="font-semibold text-white">Profit</span><span className={`font-bold ${profit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatCents(cents(profit))}</span></div>
            </div>}
            {tab === 'deal' && deal && <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-white font-semibold">The customer's deal</h2>
                <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${deal.approval === 'approved' ? 'bg-emerald-950 text-emerald-300' : deal.approval === 'rejected' ? 'bg-red-950 text-red-300' : 'bg-[#2A2210] text-[#F3C969]'}`}>{deal.approval === 'approved' ? 'Approved ✓' : deal.approval === 'rejected' ? 'Rejected' : 'Waiting for approval'}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[['Buyer', buyerName || '—'], ['Salesperson', salespersonName || '—'], ['Payment', deal.payment], ['Loan bank', deal.bank || '—']].filter(([k]) => k !== 'Loan bank' || deal.payment !== 'Cash').map(([k, v]) => <div key={k} className="cs-cell min-w-0"><p className="text-xs text-gray-400">{k}</p><p className="text-sm text-white mt-0.5 truncate" title={v}>{v}</p></div>)}
              </div>
              <div className="space-y-2 pt-3 border-t border-white/[0.08]">
                <div className="flex justify-between gap-3 text-sm"><span className="text-gray-300 min-w-0">Selling price</span><span className="text-white whitespace-nowrap">{formatCents(cents(deal.sellingPrice))}</span></div>
                {deal.plus.map((l) => <div key={'p' + l.label} className="flex justify-between gap-3 text-sm"><span className="text-gray-300 min-w-0">+ {l.label}</span><span className="text-white whitespace-nowrap">{formatCents(cents(l.amount))}</span></div>)}
                {deal.minus.map((l) => <div key={'m' + l.label} className="flex justify-between gap-3 text-sm"><span className="text-gray-300 min-w-0">− {l.label}</span><span className="text-white whitespace-nowrap">− {formatCents(cents(l.amount))}</span></div>)}
                <div className="flex justify-between pt-2.5 border-t border-white/[0.08]">
                  <span className="font-semibold text-white">{Math.abs(deal.balance) < 0.01 ? 'Nothing more to pay' : deal.balance < 0 ? 'We refund the customer' : 'Customer pays'}</span>
                  <span className={`font-bold ${deal.balance < 0 ? 'text-sky-300' : 'text-[#F3C969]'}`}>{formatCents(cents(Math.abs(deal.balance)))}</span>
                </div>
              </div>
              {refund && deal.balance <= -0.01 && <div className="rounded-xl border border-sky-500/25 bg-sky-500/[0.06] p-3 space-y-2">
                <p className="text-sm font-semibold text-sky-200">Refund {formatCents(cents(-deal.balance))} to the customer</p>
                {refund.claim?.status === 'transferred' ? <>
                  <p className="text-sm text-emerald-300">Transferred{refund.claim.transferredAt ? ' ' + day(refund.claim.transferredAt) : ''} ✓{refund.claim.bankName ? ` · ${refund.claim.bankName} ${refund.claim.accountNumber ?? ''}` : ''}</p>
                  {refund.claim.receiptUrl && <a href={refund.claim.receiptUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-sky-300 underline">View transfer receipt</a>}
                </> : refund.claim?.bankName ? <>
                  <p className="text-sm text-[#F3C969]">Waiting for transfer · {refund.claim.bankName} {refund.claim.accountNumber}</p>
                  <p className="text-xs text-gray-400">Pay it from Bills paid in the guide.</p>
                </> : (director || admin) ? <>
                  <input aria-label="Customer's bank" className="input w-full rounded-lg px-3 py-2 text-sm" placeholder="Bank (e.g. Maybank)" value={refund.form.bank} onChange={(e) => refund.setForm({ ...refund.form, bank: e.target.value })} />
                  <input aria-label="Account number" className="input w-full rounded-lg px-3 py-2 text-sm font-mono" inputMode="numeric" placeholder="Account number" value={refund.form.accountNo} onChange={(e) => refund.setForm({ ...refund.form, accountNo: e.target.value })} />
                  <input aria-label="Account holder" className="input w-full rounded-lg px-3 py-2 text-sm" placeholder="Account holder name" value={refund.form.accountName} onChange={(e) => refund.setForm({ ...refund.form, accountName: e.target.value })} />
                  <button type="button" className={`${goldBtn} w-full disabled:opacity-40`} disabled={refund.saving || !refund.form.bank.trim() || !refund.form.accountNo.trim() || !refund.form.accountName.trim()} onClick={refund.onSubmit}>{refund.saving ? 'Sending…' : 'Send refund to Payments'}</button>
                </> : <p className="text-xs text-gray-400">No bank details yet.</p>}
              </div>}
              {deal.tradeIn && (() => {
                const ti = deal.tradeIn, bill = ti.settleBill, settlement = ti.settlement ?? 0;
                return <div className="rounded-xl border border-white/[0.08] bg-black/20 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-white min-w-0 truncate">{ti.swap ? 'Swapped for' : 'Trade-in'} · {ti.label}</p>
                    {ti.carId && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 flex-shrink-0">{ti.carStatus === 'sold' || ti.carStatus === 'delivered' ? 'Sold' : 'In stock'}</span>}
                  </div>
                  <div className="flex justify-between gap-3 text-sm"><span className="text-gray-300 min-w-0">Trade-in value</span><span className="text-white whitespace-nowrap">{formatCents(cents(ti.amount))}</span></div>
                  {settlement > 0 && <div className="flex justify-between gap-3 text-sm"><span className="text-gray-300 min-w-0">− Settlement to {bill?.recipientName || ti.settleTo || 'bank'}</span><span className="text-white whitespace-nowrap">− {formatCents(cents(settlement))}</span></div>}
                  {settlement > 0 && <div className="flex justify-between pt-2 border-t border-white/[0.08] text-sm font-semibold"><span className="text-white">{(ti.topUp ?? 0) > 0 ? 'Customer tops up' : 'Trade-in credit'}</span><span className="text-[#F3C969]">{formatCents(cents((ti.topUp ?? 0) > 0 ? ti.topUp! : ti.credit ?? 0))}</span></div>}
                  {settlement > 0 && <p className="text-xs text-gray-400">{bill ? (bill.status === 'transferred' ? `Settlement paid${bill.transferredAt ? ' ' + day(bill.transferredAt) : ''} ✓` : 'Settlement payment is in Bills, waiting to be paid.') : 'Settlement payment is not recorded in the app yet.'}</p>}
                  {settlement > 0 && !bill && onRecordSettlement && (lender === null
                    ? <button type="button" className={`${goldBtn} w-full`} onClick={() => { setSettleError(''); setLender(ti.settleTo ?? ''); }}>Record settlement payment</button>
                    : <div className="space-y-2">
                      <label className="block text-xs text-gray-400">Paid to which bank<input className="input w-full rounded-lg px-3 py-2 mt-1 text-sm" placeholder="e.g. CIMB" value={lender} onChange={(e) => setLender(e.target.value)} /></label>
                      <p className="text-xs text-gray-400">Next: date, bank and proof.</p>
                      {settleError && <p role="alert" className="text-xs text-red-400">{settleError}</p>}
                      <div className="flex gap-2"><button type="button" className={ghostBtn} onClick={() => setLender(null)}>Cancel</button><button type="button" className={`${goldBtn} flex-1 disabled:opacity-40`} disabled={settleBusy || !lender.trim()} onClick={() => void recordSettlement()}>{settleBusy ? 'Saving…' : 'Continue'}</button></div>
                    </div>)}
                  {ti.carId && <Link to={`/inventory/${ti.carId}`} className={`${ghostBtn} w-full`}>Open the {ti.label.split(' ').slice(0, 2).join(' ')} →</Link>}
                </div>;
              })()}
              {deal.rejectionNotes && <p className="text-sm text-red-300">Rejected: {deal.rejectionNotes}</p>}
              {deal.notes && <p className="text-sm text-gray-300">Note: {deal.notes}</p>}
              <p className="text-xs text-gray-400">{[deal.submittedBy && `Submitted by ${deal.submittedBy}${deal.submittedAt ? ' · ' + day(deal.submittedAt) : ''}`, deal.approvedBy && `approved by ${deal.approvedBy}${deal.approvedAt ? ' · ' + day(deal.approvedAt) : ''}`].filter(Boolean).join(' · ')}</p>
            </div>}
            </div>
            {tab === 'deal' && deal && (onEditDeal && director || onReceipt || deal.receiptUrl) && <div className="flex flex-wrap gap-2 lg:shrink-0">
              {director && onEditDeal && <button type="button" className={`${ghostBtn} flex-1`} onClick={onEditDeal}>Edit deal</button>}
              {onReceipt && <button type="button" className={`${ghostBtn} flex-1`} disabled={generatingReceipt} onClick={onReceipt}>{generatingReceipt ? 'Making receipt…' : deal.receiptUrl ? 'New receipt' : 'Make receipt'}</button>}
              {deal.receiptUrl && <a href={deal.receiptUrl} target="_blank" rel="noopener noreferrer" className={`${ghostBtn} flex-1 text-center`}>View receipt</a>}
            </div>}
          </section>}
        </div>
      </div>

      {records && <section className={`${card} p-5 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-white font-semibold">Car records</h2>
          <div role="tablist" aria-label="Car records" className="cs-tabs overflow-x-auto max-w-full">
            {([['info', 'Car info'], ['loans', 'Loan log'], ...(records.moves ? [['moves', 'Movement log']] : [])] as ['info' | 'loans' | 'moves', string][]).map(([id, name]) =>
              <button key={id} type="button" role="tab" aria-selected={recTab === id} onClick={() => setRecTab(id)}
                className="cs-tab">{name}</button>)}
          </div>
        </div>
        {recTab === 'info' && <div className="space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {records.info.map(([k, v]) => <div key={k} className="cs-cell min-w-0"><p className="text-xs text-gray-400">{k}</p><p className="text-sm text-white mt-0.5 truncate" title={v}>{v}</p></div>)}
          </div>
          {records.notes && <div className="cs-cell"><p className="text-xs text-gray-400">Notes</p><p className="text-sm text-gray-200 mt-0.5 whitespace-pre-line">{records.notes}</p></div>}
          {records.onEdit && <button type="button" className={ghostBtn} onClick={records.onEdit}>Edit car info</button>}
        </div>}
        {recTab === 'loans' && <div className="space-y-2">
          {records.loans.length === 0 && <p className="text-sm text-gray-400">No loan submissions recorded.</p>}
          {records.loans.map((l) => <div key={l.id} className={`cs-cell space-y-2 ${l.inactive ? 'opacity-50' : ''}`}>
            <p className="text-sm text-white">{l.name}<span className="text-xs text-gray-400"> · by {l.by}{l.inactive ? ' · inactive' : ''}</span></p>
            <div className="flex flex-wrap items-center gap-1.5">{l.apps.map((a) => {
              const key = l.id + ':' + a.bank;
              return <span key={a.bank} className="inline-flex flex-wrap items-center gap-1.5">
                <span className={`cs-chip ${LOAN_TONE[a.status] ?? 'cs-chip-grey'}`}>{a.bank} · {a.status}</span>
                {a.onRemove && (removing === key
                  ? <><button type="button" className="cs-btn cs-btn-danger !min-h-[32px]" onClick={() => { setRemoving(null); a.onRemove?.(); }}>Remove {a.bank}</button>
                    <button type="button" className="cs-btn !min-h-[32px]" onClick={() => setRemoving(null)}>Keep</button></>
                  : <button type="button" aria-label={`Remove the rejected ${a.bank} entry`} className="text-xs text-gray-400 hover:text-red-300 hover:underline min-h-[32px] px-1" onClick={() => setRemoving(key)}>Remove</button>)}
              </span>;
            })}</div>
          </div>)}
        </div>}
        {recTab === 'moves' && records.moves && <div className="space-y-2">
          {records.moves.length === 0 && <p className="text-sm text-gray-400">No movements recorded.</p>}
          {records.moves.map((m) => <div key={m.id} className="cs-cell flex items-start gap-3">
            {chip(m.type === 'out' ? 'red' : 'green', m.type === 'out' ? 'Out' : 'In')}
            <div className="min-w-0"><p className="text-sm text-white">{m.text}</p><p className="text-xs text-gray-400">{m.when}</p>{m.notes && <p className="text-xs text-gray-500 mt-0.5">{m.notes}</p>}</div>
          </div>)}
        </div>}
      </section>}
      <div className="cs-orbs" aria-hidden="true"><span className="cs-orb cs-orb-gold" /><span className="cs-orb cs-orb-steel" /></div>
      {recording && <RecordMoney car={car} actorId={actorId} defaultAmountCents={recording.amountCents} defaultNote={recording.note} loan={recording.loan} onClose={() => setRecording(null)} onSaved={reload} />}
      {paying && <CompanyBankPaymentDialog key={actorId + ':' + paying.id} payments={[paying]} actorId={actorId} onClose={() => { setPaying(null); reload(); }} />}
      {changeBill && <ChangeAmountDialog key={changeBill.id} bill={changeBill} actorId={actorId} paidCents={Math.max(0, cents(changeBill.amount) - paymentBalanceCents(changeBill))} onClose={(changed) => { setChangeBill(null); if (changed) { setChangeTick((n) => n + 1); reload(); } }} />}
      {undoBill && <UndoRepairDialog key={undoBill.id} bill={undoBill} actorId={actorId} onClose={(done) => { setUndoBill(null); if (done) { setChangeTick((n) => n + 1); reload(); } }} />}
      {docs && <CompanyPaymentDocuments paymentId={docs} onClose={() => { setDocs(null); reload(); }} />}
    </div>
  );
}
