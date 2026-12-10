import CompanyLoanReceiptStart from '../components/CompanyLoanReceiptStart';
import CompanyBankReceiptDialog from '../components/CompanyBankReceiptDialog';
import CompanyBankPaymentDialog from '../components/CompanyBankPaymentDialog';
import { companyBankPaymentsEnabled } from '../lib/companyBankPayments';
import { useInvestorQuery } from '../lib/investorFinance';
import { loadCarCases } from '../lib/docTodo';
import { reviewConsignmentPayout } from '../../shared/consignmentRules.mjs';
import { toast } from '../utils/toast';
import { salesCommission } from '../utils/salesCommission';
import { useState, useMemo, useEffect, useRef } from 'react';
import { thumbUrl } from '../utils/photoUrl';
import { createPortal } from 'react-dom';
import { FilterGroup, useLiteGlass } from '../components/GlassBits';
import './inventory.css';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Search,
  Car as CarIcon,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Banknote,
  SlidersHorizontal,
  Building2,
  HeartHandshake,
  Lock,
  Unlock,
  Clock,
  Pencil,
  AlertTriangle,
  X,
} from 'lucide-react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCenter,
  pointerWithin,
  useDroppable,
  type CollisionDetection,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  rectSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Car, Payment } from '../types';
import { formatRM as _formatRM } from '../utils/format';
import Modal from '../components/Modal';
import { useStore } from '../store';
import { getDeliveryDate, calcConsignmentPayoutAmount, calcConsignmentSettlement } from '../utils/generatePayments';
import { realDeliveryDate } from '../utils/payrollMonth';
import { deliveredDealPrice } from '../utils/deliveredDealPrice';
import { recordDisbursement } from '../utils/recordDisbursement';
import { getCaseCompletion } from '../utils/caseCompletion';
import { formatRM, shortName, generateId } from '../utils/format';
import { CarDetailContent } from './CarDetail';
import { TransferModal } from './Payments';
import { privateCompanyEvidence, prepareDisbursementEvidence } from '../lib/companyEvidence';
import { SkeletonCard, SkeletonRow } from '../components/Skeleton';

// ── Drag helpers ─────────────────────────────────────────────────────────────

function SortableCarItem({ id, children, dragEnabled }: { id: string; children: React.ReactNode; dragEnabled: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !dragEnabled });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.2 : 1,
        touchAction: 'none',
        userSelect: 'none',
      }}
      {...(dragEnabled ? attributes : {})}
      {...(dragEnabled ? listeners : {})}
      className={`touch-none ${dragEnabled ? 'cursor-grab active:cursor-grabbing' : ''}`}
      onDragStart={(e) => e.preventDefault()}
    >
      {children}
    </div>
  );
}

function DragGhostCard({ car }: { car: Car }) {
  const photo = car.photos?.[0] || car.photo;
  return (
    <div
      className="bg-obsidian-900 rounded-xl overflow-hidden shadow-2xl border border-gold-500/50 pointer-events-none"
      style={{ width: 220, transform: 'rotate(2deg) scale(1.05)' }}
    >
      <div className="relative h-28">
        {photo
          ? <img src={photo} alt="" className="w-full h-full object-cover" />
          : <div className="w-full h-full bg-obsidian-800 flex items-center justify-center"><CarIcon size={28} className="text-gray-700" /></div>
        }
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
        <div className="absolute bottom-0 left-0 right-0 p-2.5">
          <p className="text-white text-xs font-semibold line-clamp-1">{car.year} {car.make} {car.model}</p>
          <p className="text-gold-400 text-xs font-bold mt-0.5">{_formatRM(car.sellingPrice)}</p>
        </div>
      </div>
    </div>
  );
}

function MonthDropZone({ id, label, onClick, children, isDragActive }: {
  id: string;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  isDragActive: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div ref={setNodeRef}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className={`inv-month-btn${isOver ? ' is-over' : isDragActive ? ' is-drop' : ''}`}
      >
        {children}
      </button>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function History() {
  const cars = useStore((s) => s.cars);
  const users = useStore((s) => s.users);
  const customers = useStore((s) => s.customers);
  const repairs = useStore((s) => s.repairs);
  const currentUser = useStore((s) => s.currentUser);
  const updateCar = useStore((s) => s.updateCar);
  const payments = useStore((s) => s.payments);
  const addPayment = useStore((s) => s.addPayment);
  const dealers = useStore((s) => s.dealers);
  const addJournalEntry = useStore((s) => s.addJournalEntry);
  const journalEntries = useStore((s) => s.journalEntries);
  const voidJournalEntry = useStore((s) => s.voidJournalEntry);
  const ledgerAccounts = useStore((s) => s.ledgerAccounts);
  const addLedgerAccount = useStore((s) => s.addLedgerAccount);
  const updatePayment = useStore((s) => s.updatePayment);
  const viewPreference = useStore((s) => s.viewPreference);
  const setViewPreference = useStore((s) => s.setViewPreference);

  const { id: selectedCarId } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const isDirectorView = currentUser?.role === 'director' || currentUser?.role === 'shareholder';
  // Moving delivered cars between months changes finalDeal/dateAdded — director only,
  // and only once they explicitly unlock edit mode (prevents accidental drags).
  const isDirector = currentUser?.role === 'director';
  const [editMode, setEditMode] = useState(false);
  const canDragCars = isDirector && editMode;
  const viewKey = `${currentUser?.id}-history`;
  const view = viewPreference[viewKey] ?? 'grid';

  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  useEffect(() => {
    if (!filterOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFilterOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filterOpen]);
  // Weak phones get the same look without the live blur on every card.
  const liteGlass = useLiteGlass();
  const [monthFilter, setMonthFilter] = useState<string>(new Date().toISOString().slice(0, 7));
  const [initialLoad, setInitialLoad] = useState(true);
  const [dragActiveId, setDragActiveId] = useState<string | null>(null);
  const [cardOrder, setCardOrder] = useState<string[]>([]);
  const dragActiveRef = useRef(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor,   { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const emptySensors = useSensors();

  useEffect(() => {
    const t = setTimeout(() => setInitialLoad(false), 500);
    return () => clearTimeout(t);
  }, []);

  const shiftMonth = (dir: -1 | 1) => {
    const [y, m] = monthFilter.split('-').map(Number);
    const d = new Date(y, m - 1 + dir, 1);
    setMonthFilter(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const [filterMake, setFilterMake] = useState('All');
  const [disbursalCarId, setDisbursalCarId] = useState<string | null>(null);
  const [disbursalReceipt, setDisbursalReceipt] = useState<File | null>(null);
  const [disbursalSaving, setDisbursalSaving] = useState(false);
  const [disbursalError, setDisbursalError] = useState('');
  useEffect(() => { setDisbursalReceipt(null); setDisbursalError(''); }, [disbursalCarId]);
  const [disbursalForm, setDisbursalForm] = useState({
    expected: '',   // Total Price — what the deal says the bank should pay out (prefilled from the loan work order, editable)
    actual: '',     // Amount Disbursed — the actual net amount that landed
    date: '',
    charges: [] as { label: string; amount: string }[], // itemized deductions (processing fee, service charge, insurance cover note, etc.)
  });
  // Read-only snapshot of the work order behind the Total Price prefill, so
  // the modal can show exactly how the bank's loan amount was arrived at
  // (selling price, discount, insurance, bank product, booking fee already
  // collected) instead of just a single opaque number.
  const [disbursalDealInfo, setDisbursalDealInfo] = useState<{
    bank: string; sellingPrice: number; discount: number; insurance: number;
    bankProduct: number; additionalTotal: number; bookingFee: number; loanAmount: number;
  } | null>(null);
  // Paying out a consignment dealer's share, right here instead of bouncing to
  // the general Accounting > Payments tab — same "Mark as Transferred" flow,
  // just triggered on the one payment for this car.
  const [payingConsignmentId, setPayingConsignmentId] = useState<string | null>(null);
  // A consignment car whose payout couldn't be computed — "Fixed Amount" terms
  // are tied to Purchase Price (see CarDetail's edit-save), so if that was never
  // entered the payout silently comes out to RM 0 and no payment ever gets
  // created. Prompt for the price right here instead of leaving it invisible.
  const [fixPriceCarId, setFixPriceCarId] = useState<string | null>(null);
  const [fixPriceValue, setFixPriceValue] = useState('');
  const [fixPriceSaving, setFixPriceSaving] = useState(false);

  const createConsignmentPayout = async (car: Car, amount: number): Promise<Payment|null> => {
    if(companyBankPaymentsEnabled){toast.error('Use the reviewed consignment settlement workflow. No payout was created.');return null;}
    const dealerName = car.consignment!.dealer;
    const dealer = dealers.find(d => d.name.toLowerCase() === dealerName.toLowerCase());
    const label = `${car.make} ${car.model}${car.carPlate ? ` (${car.carPlate})` : ''}`;
    const payment: Payment = {
      id: generateId(), type: 'consignment_payout', carId: car.id,
      recipientType: 'dealer', recipientId: dealer?.id ?? dealerName, recipientName: dealerName,
      bankName: dealer?.bankName, accountNumber: dealer?.bankAccountNumber, accountHolder: dealer?.bankAccountHolder,
      amount, description: `Consignment payout — ${label}`, status: 'pending', createdAt: new Date().toISOString(),
    };
    await addPayment(payment);
    return payment;
  };

  const soldCars = useMemo(() => {
    let result = cars.filter((c) => c.status === 'delivered');
    if (monthFilter) result = result.filter((c) => getDeliveryDate(c, customers).startsWith(monthFilter));
    if (filterMake !== 'All') result = result.filter((c) => c.make === filterMake);
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(
        (c) =>
          (c.make ?? '').toLowerCase().includes(q) ||
          (c.model ?? '').toLowerCase().includes(q) ||
          (c.colour ?? '').toLowerCase().includes(q) ||
          String(c.year).includes(q) ||
          (c.carPlate ?? '').toLowerCase().includes(q)
      );
    }
    return result.sort((a, b) => new Date(getDeliveryDate(b, customers)).getTime() - new Date(getDeliveryDate(a, customers)).getTime());
  }, [cars, customers, search, monthFilter, filterMake]);

  // Sync drag order — preserve manual order, only add/remove changed cars
  useEffect(() => {
    setCardOrder(prev => {
      const ids = soldCars.map(c => c.id);
      const set = new Set(ids);
      return [...prev.filter(id => set.has(id)), ...ids.filter(id => !prev.includes(id))];
    });
  }, [soldCars]);

  const orderedCars = useMemo(
    () => cardOrder.map(id => soldCars.find(c => c.id === id)).filter(Boolean) as typeof soldCars,
    [soldCars, cardOrder],
  );

  const carCalcMap = useMemo(() => {
    const map: Record<string, { dealNetPrice: number; profit?: number }> = {};
    for (const c of cars.filter(x => x.status === 'delivered')) {
      const wo = customers.find(cu => cu.interestedCarId === c.id && (cu.cashWorkOrder || cu.loanWorkOrder));
      const w = wo?.loanWorkOrder ?? wo?.cashWorkOrder;
      const { netPrice: dealNetPrice } = deliveredDealPrice(c, w);
      if (c.investorFunded) {
        // Investor bills and amendments are authoritative in the private account.
        map[c.id] = { dealNetPrice };
        continue;
      }
      const additionalTotal = w?.additionalItems?.reduce((a, i) => a + i.amount, 0) ?? 0;
      const repairCosts = repairs.filter(r => r.carId === c.id && r.status === 'done').reduce((a, r) => a + (r.actualCost ?? r.totalCost), 0);
      const miscCosts = (c.miscCosts ?? []).reduce((a, m) => a + m.amount, 0);
      const profitBeforeCommission = dealNetPrice - c.purchasePrice - repairCosts - miscCosts - additionalTotal;
      const commission = salesCommission(c, customers);
      map[c.id] = { dealNetPrice, profit: profitBeforeCommission - commission };
    }
    return map;
  }, [cars, customers, repairs]);

  const totalRevenue = soldCars.reduce((s, c) => s + (carCalcMap[c.id]?.dealNetPrice ?? c.sellingPrice), 0);
  const totalProfit = soldCars.reduce((s, c) => s + (carCalcMap[c.id]?.profit ?? 0), 0);
  const hasInvestorCars = soldCars.some(c => c.investorFunded);
  const hasOtherCars = soldCars.some(c => !c.investorFunded);

  const getDealSalespersonId = (car: typeof cars[0]): string | undefined => {
    const dealCustomer = customers.find(c => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));
    return car.assignedSalesperson || dealCustomer?.assignedSalesId;
  };

  // A car can have many customer records pointing at it (every lead who was
  // ever interested, not just the one who closed) — only the one with an
  // actual work order attached is the real deal.
  const getDealCustomer = (car: typeof cars[0]) =>
    customers.find(c => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));

  // Determine payment type for a delivered car
  const getPaymentType = (car: typeof cars[0]): { type: 'loan' | 'cash' | 'consignment'; label: string } => {
    if (car.outgoingConsignment) return { type: 'consignment', label: 'Dealer Payment' };
    const customer = getDealCustomer(car);
    if (customer?.loanWorkOrder) return { type: 'loan', label: `${customer.loanWorkOrder.bank} Disbursement` };
    if (car.finalDeal?.bank && car.finalDeal.bank.toLowerCase() !== 'cash') return { type: 'loan', label: `${car.finalDeal.bank} Disbursement` };
    return { type: 'cash', label: 'Cash Payment' };
  };

  // Loan/consignment payouts step Pending -> Processing -> Disbursed (the
  // last tap opens the modal to record the expected vs. actual amount and
  // itemize the difference); cash stays a single-tap toggle. moneyReceived
  // is kept in sync (true only once Disbursed) since other code still reads
  // it directly.
  // Shared by both the first-time "Processing → Disbursed" tap and the later "Edit" action
  // on an already-disbursed car — same form, pre-filled from whatever's already saved.
  const openDisbursalModal = (car: typeof cars[0]) => {
    const wo = getDealCustomer(car)?.loanWorkOrder;
    const expected = car.disbursementExpectedAmount ?? wo?.loanAmount ?? car.disbursementAmount ?? car.finalDeal?.dealPrice ?? 0;
    setDisbursalDealInfo(wo ? {
      bank: wo.bank,
      sellingPrice: wo.sellingPrice ?? 0,
      discount: wo.discount ?? 0,
      insurance: wo.insurance ?? 0,
      bankProduct: wo.bankProduct ?? 0,
      additionalTotal: (wo.additionalItems ?? []).reduce((s, i) => s + (i.amount || 0), 0),
      bookingFee: wo.bookingFee ?? 0,
      loanAmount: wo.loanAmount ?? 0,
    } : null);
    setDisbursalForm({
      expected: String(expected || ''),
      actual: String(car.disbursementAmount ?? ''),
      date: car.disbursementDate ?? '',
      charges: (car.disbursementCharges ?? []).map(c => ({ label: c.label, amount: String(c.amount) })),
    });
    setDisbursalCarId(car.id);
  };

  const handleMoneyStatusClick = (car: typeof cars[0]) => {
    // Company bank on: one window for every loan car (own or dealer). Mark processing is a button
    // inside it, never a silent change on the card.
    if (companyBankPaymentsEnabled && !car.moneyReceived && !(car.investorFunded || car.investorId) && getPaymentType(car).type !== 'cash') { openDisbursalModal(car); return; }
    if (companyBankPaymentsEnabled && car.consignment) { navigate(`/inventory/${car.id}`); return; }
    if (car.moneyReceived) { navigate(`/history/${car.id}`); return; }
    const { type } = getPaymentType(car);
    if (type === 'loan' || type === 'consignment') {
      const status = car.disbursementStatus ?? 'pending';
      if (status === 'pending') {
        updateCar(car.id, { disbursementStatus: 'processing' });
      } else {
        openDisbursalModal(car);
      }
    } else {
      updateCar(car.id, { moneyReceived: true });
    }
  };

  const getMoneyStatusDisplay = (car: typeof cars[0]): { icon: typeof CheckCircle; text: string; state: 'received' | 'processing' | 'pending' } => {
    const { type, label } = getPaymentType(car);
    if (car.moneyReceived) {
      return { icon: CheckCircle, text: car.disbursementAmount ? `RM ${car.disbursementAmount.toLocaleString()}` : 'Received', state: 'received' };
    }
    if ((type === 'loan' || type === 'consignment') && car.disbursementStatus === 'processing') {
      return { icon: Clock, text: 'Processing', state: 'processing' };
    }
    const Icon = type === 'loan' ? Building2 : type === 'consignment' ? HeartHandshake : Banknote;
    return { icon: Icon, text: label, state: 'pending' };
  };

  // Incoming consignment (a dealer's car, not ours) — once we've actually received the
  // disbursement, this is the still-outstanding "pay the dealer their share" obligation
  // that generateDeliveryPayments already created at delivery time.
  const getConsignmentPayout = (car: typeof cars[0]) =>
    car.consignment ? payments.find(p => p.type === 'consignment_payout' && p.carId === car.id && p.status === 'pending') : undefined;
  // Once transferred, the pending lookup above stops finding it — without this,
  // the "Pay X" button reappeared for an already-paid dealer and clicking it
  // created a second, duplicate payout payment instead of just doing nothing
  // useful. Checked first so a paid car always shows as paid, never as payable.
  const getConsignmentPaid = (car: typeof cars[0]) =>
    car.consignment ? payments.find(p => p.type === 'consignment_payout' && p.carId === car.id && p.status === 'transferred') : undefined;

  // The four money-pipeline stages a delivered car moves through — the same
  // stages the "Money received" button and the "Pay dealer" button below
  // already encode one click at a time, surfaced here as a single filterable
  // value so a director can jump straight to "what needs action" instead of
  // scanning every delivered card.
  type MoneyStage = 'awaiting' | 'processing' | 'payout' | 'settled';
  const getMoneyStage = (car: typeof cars[0]): MoneyStage => {
    const { type } = getPaymentType(car);
    if (!car.moneyReceived) {
      return (type !== 'cash' && car.disbursementStatus === 'processing') ? 'processing' : 'awaiting';
    }
    if (car.consignment && !getConsignmentPaid(car)) return 'payout';
    return 'settled';
  };
  const [moneyStageFilter, setMoneyStageFilter] = useState<'all' | MoneyStage>('all');
  const moneyStageCounts = useMemo(() => {
    const counts: Record<MoneyStage, number> = { awaiting: 0, processing: 0, payout: 0, settled: 0 };
    for (const c of soldCars) counts[getMoneyStage(c)]++;
    return counts;
  }, [soldCars, payments, customers]);
  // Active / Closed case: closed by itself once all paperwork and money are done.
  const showCases = companyBankPaymentsEnabled && !!currentUser && (isDirectorView || currentUser.role === 'admin');
  const caseQuery = useInvestorQuery(showCases && currentUser ? `car-cases:${currentUser.id}` : null, loadCarCases);
  const caseOf = (id: string) => caseQuery.data?.cars[id]?.state;
  const [caseFilter, setCaseFilter] = useState<'all' | 'active' | 'closed'>('all');
  const caseCounts = useMemo(() => ({ active: soldCars.filter(c => caseOf(c.id) === 'active').length, closed: soldCars.filter(c => caseOf(c.id) === 'closed').length }), [soldCars, caseQuery.data]);
  const filterByStage = <T extends typeof cars[0]>(list: T[]): T[] =>
    list.filter(c => (moneyStageFilter === 'all' || getMoneyStage(c) === moneyStageFilter) && (caseFilter === 'all' || caseOf(c.id) === caseFilter));

  const getSalesperson = (id?: string) => {
    const name = id ? users.find((u) => u.id === id)?.name : undefined;
    return name ? shortName(name) : 'Unassigned';
  };

  const monthLabel = monthFilter
    ? new Date(monthFilter + '-01').toLocaleString('en-MY', { month: 'long', year: 'numeric' })
    : '';

  const hasFilters = search || filterMake !== 'All' || moneyStageFilter !== 'all' || caseFilter !== 'all';
  const filterCount = [filterMake !== 'All', caseFilter !== 'all'].filter(Boolean).length;
  const clearFilters = () => { setSearch(''); setFilterMake('All'); setMoneyStageFilter('all'); setCaseFilter('all'); };

  if (selectedCarId) {
    return (
      <CarDetailContent
        id={selectedCarId}
        onBack={() => navigate('/history')}
        backLabel="Back to Delivered"
        breadcrumbLabel="Delivered"
        initialTab="final_deal"
      />
    );
  }

  // Collision: pointer-within month zones takes priority, then closestCenter for grid
  const collisionDetection: CollisionDetection = (args) => {
    const monthHits = pointerWithin({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        c => c.id === 'prev-month' || c.id === 'next-month'
      ),
    });
    if (monthHits.length > 0) return monthHits;
    return closestCenter(args);
  };

  const handleDragEnd = (e: Parameters<NonNullable<React.ComponentProps<typeof DndContext>['onDragEnd']>>[0]) => {
    dragActiveRef.current = false;
    setDragActiveId(null);
    const { active, over } = e;
    if (!over || !canDragCars) return;

    if (over.id === 'prev-month' || over.id === 'next-month') {
      const car = cars.find(c => c.id === active.id as string);
      if (!car) return;
      const dir = over.id === 'next-month' ? 1 : -1;
      const [y, m] = monthFilter.split('-').map(Number);
      const target = new Date(y, m - 1 + dir, 1);
      const targetMonth = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}`;
      // Counts the car in that month (Delivered tab, commission and payroll)
      // and keeps the real delivery date. Moving it back to the month it was
      // really delivered keeps it there. A locked payroll month refuses.
      const realMonth = realDeliveryDate(car, customers).slice(0, 7);
      const patch = targetMonth === realMonth
        ? { commissionCreditedEarly: false, commissionCreditedMonth: realMonth }
        : { commissionCreditedEarly: true, commissionCreditedMonth: targetMonth };
      updateCar(car.id, patch).catch((err) => toast.error(err instanceof Error ? err.message : 'Not moved. Try again.'));
      return;
    }

    if (active.id === over.id) return;
    setCardOrder(prev => {
      const oi = prev.indexOf(active.id as string);
      const ni = prev.indexOf(over.id as string);
      return (oi >= 0 && ni >= 0) ? arrayMove(prev, oi, ni) : prev;
    });
  };

  return (
  <DndContext
    sensors={canDragCars ? sensors : emptySensors}
    collisionDetection={collisionDetection}
    onDragStart={(e) => { dragActiveRef.current = true; setDragActiveId(e.active.id as string); }}
    onDragEnd={handleDragEnd}
    onDragCancel={() => { dragActiveRef.current = false; setDragActiveId(null); }}
  >
    <div className={`inv-page${liteGlass ? ' is-lite' : ''}`}>

      {/* Sticky glass header: title, month, search, filter, edit lock */}
      <div className="inv-head sticky -top-4 md:-top-6 z-10 -mx-4 px-4 md:-mx-6 md:px-6 -mt-4 md:-mt-6 pt-7 md:pt-9 pb-3 space-y-3">
        <div className="inv-top">
          <h1 className="inv-title">Delivered</h1>
          <div className="inv-month">
            <MonthDropZone id="prev-month" label="Previous month" onClick={() => shiftMonth(-1)} isDragActive={!!dragActiveId}>
              <ChevronLeft size={18} />
            </MonthDropZone>
            <span className="inv-month-label">{monthLabel}</span>
            <MonthDropZone id="next-month" label="Next month" onClick={() => shiftMonth(1)} isDragActive={!!dragActiveId}>
              <ChevronRight size={18} />
            </MonthDropZone>
          </div>
          <div className="inv-actions">
            <div className="inv-search-wide">
              <Search size={17} className="inv-search-icon" />
              <input type="text" placeholder="Search delivered" aria-label="Search delivered" value={search} onChange={(e) => setSearch(e.target.value)} className="inv-search" />
            </div>
            <button type="button" className="inv-round inv-search-toggle" aria-label="Search delivered" aria-expanded={searchOpen || search !== ''} onClick={() => setSearchOpen((o) => !o)}>
              <Search size={19} />
            </button>
            <button type="button" className="inv-round inv-wide-md" aria-label="Filter" aria-expanded={filterOpen} onClick={() => setFilterOpen(true)}>
              <SlidersHorizontal size={18} />
              <span className="hidden md:inline">Filter</span>
              {filterCount > 0 && <span className="inv-badge">{filterCount}</span>}
            </button>
            {/* Director must unlock before cards can be dragged onto a month arrow */}
            {isDirector && (
              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                aria-pressed={editMode}
                aria-label={editMode ? 'Lock moving cars' : 'Unlock to move cars between months'}
                title={editMode ? 'Drag a card onto a month arrow to move it. Tap to lock.' : 'Unlock to drag cards between months'}
                className="inv-round inv-wide-md inv-lock"
              >
                {editMode ? <Unlock size={17} /> : <Lock size={17} />}
                <span className="hidden md:inline">{editMode ? 'Moving on' : 'Move'}</span>
              </button>
            )}
          </div>
        </div>

        {(searchOpen || search !== '') && (
          <div className="inv-search-row">
            <Search size={17} className="inv-search-icon" />
            <input type="text" placeholder="Search delivered" aria-label="Search delivered" value={search} onChange={(e) => setSearch(e.target.value)} className="inv-search" autoFocus={searchOpen && search === ''} />
          </div>
        )}
      </div>

      {/* Filter sheet: brand, case and view in one place */}
      {filterOpen && createPortal(
        <>
          <div className="inv-filter-back" onClick={() => setFilterOpen(false)} />
          <div className="inv-filter" role="dialog" aria-modal="true" aria-labelledby="hist-filter-title">
            <div className="inv-filter-head">
              <h2 id="hist-filter-title">Filter</h2>
              <button type="button" className="inv-round" aria-label="Close filter" onClick={() => setFilterOpen(false)}><X size={18} /></button>
            </div>
            <div className="inv-filter-body">
              <FilterGroup label="Brand" value={filterMake} onChange={setFilterMake}
                options={['All', 'Perodua', 'Proton', 'Honda', 'Toyota', 'Nissan', 'Other'].map((m) => [m, m] as const)} />
              {showCases && caseQuery.data && (
                <FilterGroup label="Case" value={caseFilter} onChange={(v) => setCaseFilter(v as 'all' | 'active' | 'closed')}
                  options={[['all', 'All'], ['active', `Active ${caseCounts.active}`], ['closed', `Closed ${caseCounts.closed}`]]} />
              )}
              <FilterGroup label="View" value={view} onChange={(v) => setViewPreference(currentUser!.id, 'history', v as 'grid' | 'list')}
                options={[['grid', 'Cards'], ['list', 'List']]} />
            </div>
            <div className="inv-filter-foot">
              <button type="button" className="inv-ghost" onClick={clearFilters}>Clear</button>
              <button type="button" className="inv-gold" onClick={() => setFilterOpen(false)}>Done</button>
            </div>
          </div>
        </>,
        document.body
      )}

      <div className="space-y-4 pt-4">

      {/* Month totals in one glass strip */}
      <div className={`inv-stats${isDirectorView ? ' is-three' : ''}`}>
        <div><span>Delivered</span><b>{soldCars.length}</b></div>
        <div><span>Sales</span><b className="is-gold">{formatRM(totalRevenue)}</b></div>
        {isDirectorView && (
          <div>
            <span>{hasInvestorCars ? (hasOtherCars ? 'Profit, other cars' : 'Investor car profit') : 'Profit'}</span>
            <b className={hasInvestorCars && !hasOtherCars ? 'is-faint' : totalProfit < 0 ? 'is-clay' : 'is-sage'}>{hasInvestorCars && !hasOtherCars ? 'In investor accounts' : formatRM(totalProfit)}</b>
          </div>
        )}
      </div>
      {isDirectorView && hasInvestorCars && (isDirector
        ? <button type="button" className="inv-link text-sm text-left" onClick={() => navigate('/investor-finance')}>Investor car costs and profit</button>
        : <p className="inv-summary">Investor car totals are in investor accounts.</p>)}

      {/* Where each car's money is: tap a stage to see only those cars */}
      {isDirectorView && (
        <div className="inv-scroll -mx-4 px-4 md:mx-0 md:px-0">
          <div className="inv-subtabs w-max" role="tablist" aria-label="Money">
            {([
              ['all', 'All', soldCars.length],
              ['awaiting', 'Awaiting money', moneyStageCounts.awaiting],
              ['processing', 'Processing', moneyStageCounts.processing],
              ['payout', 'Dealer review', moneyStageCounts.payout],
              ['settled', 'Settled', moneyStageCounts.settled],
            ] as const).map(([key, label, count]) => (
              <button key={key} type="button" role="tab" aria-selected={moneyStageFilter === key} onClick={() => setMoneyStageFilter(key)} className="inv-subtab">
                {label}
                {count > 0 && <span className="inv-count">{count}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Count, only while searching or filtering */}
      {!initialLoad && hasFilters && filterByStage(soldCars).length > 0 && (
        <p className="inv-summary">
          <b>{filterByStage(soldCars).length}</b> found
          <button type="button" onClick={clearFilters} className="inv-link ml-3">Clear</button>
        </p>
      )}

      {/* ── Skeleton loaders ── */}
      {initialLoad && view === 'grid' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => <SkeletonCard key={i} />)}
        </div>
      )}
      {initialLoad && view === 'list' && (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => <SkeletonRow key={i} />)}
        </div>
      )}

      {/* ── Empty state ── */}
      {!initialLoad && filterByStage(soldCars).length === 0 && (
        <div className="inv-empty">
          <div className="inv-empty-icon"><CarIcon size={30} /></div>
          <p className="inv-empty-title">{hasFilters ? 'No cars match' : `Nothing delivered in ${monthLabel}`}</p>
          {hasFilters && <button type="button" onClick={clearFilters} className="inv-act mt-4 !w-auto px-5">Clear filters</button>}
        </div>
      )}

      {/* ── Grid view ── */}
      {!initialLoad && view === 'grid' && filterByStage(soldCars).length > 0 && (
        <SortableContext items={filterByStage(orderedCars).map(c => c.id)} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filterByStage(orderedCars).map((car, idx) => {
            const dealPrice = carCalcMap[car.id]?.dealNetPrice ?? car.sellingPrice;
            const profit = carCalcMap[car.id]?.profit;
            const caseState = caseOf(car.id);
            return (
              <SortableCarItem key={car.id} id={car.id} dragEnabled={canDragCars}>
              <div className="inv-cell">
              <div
                onClick={() => navigate(`/history/${car.id}`)}
                className={`inv-card stagger-enter stagger-${Math.min(idx + 1, 12)}`}
              >
                <div className="inv-photo">
                  {car.photo
                    ? <img src={thumbUrl(car.photo, 640, 72)!} alt="" loading="lazy" />
                    : <div className="inv-nophoto"><CarIcon size={40} /></div>}
                  {car.carPlate && <span className="inv-on-photo top-3 left-3 cs-plate inv-plate">{car.carPlate}</span>}
                  {caseState && <span className={`inv-on-photo top-2.5 right-2.5 inv-pill ${caseState === 'closed' ? 'is-green' : 'is-amber'}`}>{caseState === 'closed' ? 'Closed' : 'Active'}</span>}
                </div>

                <div className="inv-body">
                  <p className="inv-name">{car.year} {car.make} {car.model}</p>
                  <p className="inv-sub">{[car.finalDeal?.bank, getSalesperson(getDealSalespersonId(car))].filter(Boolean).join(', ')}</p>
                  <div className="inv-price-row">
                    <span className="inv-price">{formatRM(dealPrice)}</span>
                    {isDirectorView && profit !== undefined && (
                      <span className={`inv-profit${profit < 0 ? ' is-neg' : ''}`}>{profit >= 0 ? '+' : ''}{formatRM(profit)}</span>
                    )}
                    {isDirectorView && car.investorFunded && (isDirector
                      ? <button type="button" className="inv-link text-xs" onClick={e => { e.stopPropagation(); navigate('/investor-finance?carId='+encodeURIComponent(car.id)); }}>Investor account</button>
                      : <span className="inv-cost">Investor car</span>)}
                  </div>

                  {/* Money in: tap to move it along (awaiting, processing, received) */}
                  {isDirectorView && (() => {
                    const { icon: Icon, text, state } = getMoneyStatusDisplay(car);
                    const { type } = getPaymentType(car);
                    const editable = state === 'received' && (type === 'loan' || type === 'consignment');
                    return (
                      <div className="inv-money">
                        <button type="button" onClick={(e) => { e.stopPropagation(); handleMoneyStatusClick(car); }} className={`inv-money-btn is-${state}`}>
                          <Icon size={14} className="shrink-0" /><span className="truncate">{text}</span>
                        </button>
                        {editable && (
                          <button type="button" onClick={(e) => { e.stopPropagation(); openDisbursalModal(car); }} aria-label="Edit disbursement details" title="Edit disbursement details" className="inv-money-edit">
                            <Pencil size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  {isDirectorView && car.moneyReceived && car.consignment && (() => {
                    const paid = getConsignmentPaid(car);
                    if (paid) return (
                      <p className="inv-tag is-green mt-2"><HeartHandshake size={12} /> Paid {paid.recipientName}: RM {paid.amount.toLocaleString()}</p>
                    );
                    const payout = getConsignmentPayout(car);
                    const calculation=calcConsignmentSettlement(car,customers,repairs);
                    if(payout&&reviewConsignmentPayout({recordedCents:Math.round(payout.amount*100),calculatedCents:calculation?.dealerPayableCents??null,paidCents:payout.bankPaidCents??0}).requiresReview)return <button type="button" className="inv-need" onClick={e=>{e.stopPropagation();navigate('/inventory/'+car.id);}}><AlertTriangle size={13} className="shrink-0" /><span>Dealer payout needs review</span></button>;
                    if (payout) return (
                      <button type="button" onClick={(e) => { e.stopPropagation(); setPayingConsignmentId(payout.id); }} className="inv-act is-gold">
                        <HeartHandshake size={14} /> Pay {payout.recipientName}: RM {payout.amount.toLocaleString()}
                      </button>
                    );
                    // No payment on record yet — figure out whether it's just
                    // never been generated (amount is computable) or the terms
                    // are genuinely missing data (purchase price never entered).
                    const amount = calcConsignmentPayoutAmount(car, customers, repairs);
                    const settlement=calcConsignmentSettlement(car,customers,repairs);
                    if(settlement&&car.purchasePrice>0&&settlement.dealerBalanceCents<=0)return <p className="inv-tag is-amber mt-2">{settlement.dealerOwesCompanyCents>0?`Dealer owes company: ${formatRM(settlement.dealerOwesCompanyCents/100)}`:'No dealer payout due'}</p>;
                    if(amount<=0&&car.consignment.terms!=='fixed_amount')return <button type="button" className="inv-need" onClick={e=>{e.stopPropagation();navigate('/inventory/'+car.id);}}><AlertTriangle size={13} className="shrink-0" /><span>Review consignment terms</span></button>;
                    if (amount > 0) return (
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const created = await createConsignmentPayout(car, amount);
                          if(created)setPayingConsignmentId(created.id);
                        }}
                        className="inv-act is-gold"
                      >
                        <HeartHandshake size={14} /> Pay {car.consignment.dealer}: RM {amount.toLocaleString()}
                      </button>
                    );
                    return (
                      <button type="button" onClick={(e) => { e.stopPropagation(); setFixPriceCarId(car.id); setFixPriceValue(''); }} className="inv-need">
                        <AlertTriangle size={13} className="shrink-0" /><span>Set purchase price for {car.consignment.dealer}</span>
                      </button>
                    );
                  })()}

                  {/* What is still open on this case. Nothing shows once it is complete. */}
                  {isDirectorView && (() => {
                    const { complete, openItems } = getCaseCompletion({ car, customers, payments });
                    return complete ? null : (
                      <p className="inv-open" title={openItems.join(', ')}><Clock size={12} className="shrink-0" /><span>{openItems.join(', ')}</span></p>
                    );
                  })()}
                </div>
              </div>
              </div>
              </SortableCarItem>
            );
          })}
        </div>
        </SortableContext>
      )}

      {/* ── List view ── */}
      {!initialLoad && view === 'list' && filterByStage(soldCars).length > 0 && (
        <div className="space-y-2">
          {filterByStage(soldCars).map((car, idx) => {
            const dealPrice = carCalcMap[car.id]?.dealNetPrice ?? car.sellingPrice;
            const profit = carCalcMap[car.id]?.profit;
            const caseState = caseOf(car.id);
            return (
              <div
                key={car.id}
                onClick={() => navigate(`/history/${car.id}`)}
                className={`inv-row flex items-center gap-3 sm:gap-4 stagger-enter stagger-${Math.min(idx + 1, 12)}`}
              >
                <div className="inv-thumb">
                  {car.photo
                    ? <img src={thumbUrl(car.photo, 300, 72)!} alt={`${car.make} ${car.model}`} loading="lazy" />
                    : <CarIcon size={20} />}
                </div>

                {/* Car name + details */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inv-row-name">{car.year} {car.make} {car.model}{car.variant ? ` ${car.variant}` : ''}</span>
                    {car.carPlate && <span className="cs-plate inv-plate">{car.carPlate}</span>}
                    {caseState && <span className={`inv-status ${caseState === 'closed' ? 'is-green' : 'is-gold'}`}>{caseState === 'closed' ? 'Closed' : 'Active'}</span>}
                  </div>
                  <p className="inv-sub">{[car.finalDeal?.bank, getSalesperson(getDealSalespersonId(car))].filter(Boolean).join(', ')}</p>
                </div>

                {/* Money and case */}
                <div className="hidden md:flex flex-col items-start gap-1 min-w-[160px] max-w-[240px]">
                  {isDirectorView && (() => {
                    const { icon: Icon, text, state } = getMoneyStatusDisplay(car);
                    const { type } = getPaymentType(car);
                    const editable = state === 'received' && (type === 'loan' || type === 'consignment');
                    return (
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={(e) => { e.stopPropagation(); handleMoneyStatusClick(car); }} className={`inv-money-text is-${state}`}>
                          <Icon size={12} /> {text}
                        </button>
                        {editable && (
                          <button type="button" onClick={(e) => { e.stopPropagation(); openDisbursalModal(car); }} aria-label="Edit disbursement details" title="Edit disbursement details" className="inv-money-text is-received">
                            <Pencil size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  {isDirectorView && car.moneyReceived && car.consignment && (() => {
                    const paid = getConsignmentPaid(car);
                    if (paid) return (
                      <span className="inv-tag is-green"><HeartHandshake size={12} /> Paid {paid.recipientName}: RM {paid.amount.toLocaleString()}</span>
                    );
                    const payout = getConsignmentPayout(car);
                    const calculation=calcConsignmentSettlement(car,customers,repairs);
                    if(payout&&reviewConsignmentPayout({recordedCents:Math.round(payout.amount*100),calculatedCents:calculation?.dealerPayableCents??null,paidCents:payout.bankPaidCents??0}).requiresReview)return <button type="button" className="inv-tag is-amber" onClick={e=>{e.stopPropagation();navigate('/inventory/'+car.id);}}>Dealer payout needs review</button>;
                    if (payout) return (
                      <button type="button" onClick={(e) => { e.stopPropagation(); setPayingConsignmentId(payout.id); }} className="inv-tag is-gold">
                        <HeartHandshake size={12} /> Pay {payout.recipientName}: RM {payout.amount.toLocaleString()}
                      </button>
                    );
                    const amount = calcConsignmentPayoutAmount(car, customers, repairs);
                    const settlement=calcConsignmentSettlement(car,customers,repairs);
                    if(settlement&&car.purchasePrice>0&&settlement.dealerBalanceCents<=0)return <span className="inv-tag is-amber">{settlement.dealerOwesCompanyCents>0?`Dealer owes company: ${formatRM(settlement.dealerOwesCompanyCents/100)}`:'No dealer payout due'}</span>;
                    if(amount<=0&&car.consignment.terms!=='fixed_amount')return <button type="button" className="inv-tag is-amber" onClick={e=>{e.stopPropagation();navigate('/inventory/'+car.id);}}>Review consignment terms</button>;
                    if (amount > 0) return (
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const created = await createConsignmentPayout(car, amount);
                          if(created)setPayingConsignmentId(created.id);
                        }}
                        className="inv-tag is-gold"
                      >
                        <HeartHandshake size={12} /> Pay {car.consignment.dealer}: RM {amount.toLocaleString()}
                      </button>
                    );
                    return (
                      <button type="button" onClick={(e) => { e.stopPropagation(); setFixPriceCarId(car.id); setFixPriceValue(''); }} className="inv-tag is-amber">
                        <AlertTriangle size={12} /> Set purchase price for {car.consignment.dealer}
                      </button>
                    );
                  })()}

                  {isDirectorView && (() => {
                    const { complete, openItems } = getCaseCompletion({ car, customers, payments });
                    return complete ? null : (
                      <span className="inv-tag is-amber max-w-full" title={openItems.join(', ')}><Clock size={11} className="shrink-0" /><span className="truncate">{openItems.join(', ')}</span></span>
                    );
                  })()}
                </div>

                {/* Price + profit */}
                <div className="text-right flex-shrink-0">
                  <p className="inv-row-price">{formatRM(dealPrice)}</p>
                  {isDirectorView && profit !== undefined && (
                    <p className={`inv-profit mt-0.5${profit < 0 ? ' is-neg' : ''}`}>{profit >= 0 ? '+' : ''}{formatRM(profit)}</p>
                  )}
                  {isDirectorView && car.investorFunded && (isDirector
                    ? <button type="button" className="inv-link text-xs mt-0.5" onClick={e => { e.stopPropagation(); navigate('/investor-finance?carId='+encodeURIComponent(car.id)); }}>Investor account</button>
                    : <span className="inv-cost">Investor car</span>)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      </div>
      {/* ── Disbursement Modal ── */}
      {(() => {
        if (companyBankPaymentsEnabled) { const selected = cars.find(c => c.id === disbursalCarId); if(selected?.outgoingConsignment&&currentUser?.role==='director'){const dealerBill=payments.find(p=>p.carId===selected.id&&p.type==='consignment_collection'&&p.status==='pending'&&!p.obligationReplaced);if(dealerBill)return <CompanyBankReceiptDialog key={currentUser.id+':'+dealerBill.id} payment={dealerBill} actorId={currentUser.id} onClose={()=>setDisbursalCarId(null)}/>;} if(selected&&(selected.outgoingConsignment||selected.investorFunded||selected.investorId))return <Modal isOpen title="Record money received" onClose={()=>setDisbursalCarId(null)}><p className="text-sm text-gray-300">Open this car’s investor or consignment settlement workflow to record the bank receipt. No collection has been recorded.</p></Modal>; return selected && currentUser ? <CompanyLoanReceiptStart key={currentUser.id + ':' + selected.id} car={selected} actorId={currentUser.id} expectedAmount={Number(disbursalForm.expected) || undefined} onClose={() => { setDisbursalCarId(null); setDisbursalDealInfo(null); }} /> : null; }
        const expectedNum = Number(disbursalForm.expected || 0);
        const actualNum = Number(disbursalForm.actual || 0);
        const remaining = expectedNum > 0 ? expectedNum - actualNum : 0;
        const chargesTotal = disbursalForm.charges.reduce((s, c) => s + Number(c.amount || 0), 0);
        const allocationDiff = remaining - chargesTotal;
        const isBalanced = expectedNum > 0 ? Math.abs(allocationDiff) < 0.5 : true;
        const canConfirm = !!disbursalForm.actual && isBalanced && !disbursalSaving && (!privateCompanyEvidence || !!disbursalReceipt);

        return (
          <Modal
            isOpen={!!disbursalCarId}
            onClose={() => { setDisbursalCarId(null); setDisbursalDealInfo(null); }}
            title="Record Bank Disbursement"
            maxWidth="max-w-sm"
          >
            <div className="space-y-4">
              <p className="text-gray-400 text-sm">Enter what the deal calls for, what actually landed, and itemize the difference (processing fee, service charge, insurance cover note, etc).</p>

              {disbursalDealInfo && (
                <div className="rounded-lg bg-black/30 border border-obsidian-400/40 p-3 space-y-1 text-xs">
                  <div className="flex justify-between text-gray-400"><span>Selling Price</span><span>RM {disbursalDealInfo.sellingPrice.toLocaleString()}</span></div>
                  {disbursalDealInfo.discount > 0 && (
                    <div className="flex justify-between text-gray-400"><span>Discount</span><span>− RM {disbursalDealInfo.discount.toLocaleString()}</span></div>
                  )}
                  {disbursalDealInfo.insurance > 0 && (
                    <div className="flex justify-between text-gray-400"><span>Insurance</span><span>+ RM {disbursalDealInfo.insurance.toLocaleString()}</span></div>
                  )}
                  {disbursalDealInfo.bankProduct > 0 && (
                    <div className="flex justify-between text-gray-400"><span>Bank Product</span><span>+ RM {disbursalDealInfo.bankProduct.toLocaleString()}</span></div>
                  )}
                  {disbursalDealInfo.additionalTotal > 0 && (
                    <div className="flex justify-between text-gray-400"><span>Additional Items</span><span>+ RM {disbursalDealInfo.additionalTotal.toLocaleString()}</span></div>
                  )}
                  {disbursalDealInfo.bookingFee > 0 && (
                    <div className="flex justify-between text-gray-400"><span>Booking Fee (already collected)</span><span>− RM {disbursalDealInfo.bookingFee.toLocaleString()}</span></div>
                  )}
                  <div className="flex justify-between text-gray-200 font-bold pt-1.5 mt-1 border-t border-obsidian-400/40">
                    <span>{disbursalDealInfo.bank} Approved Loan</span><span>RM {disbursalDealInfo.loanAmount.toLocaleString()}</span>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-gray-300 text-xs font-medium mb-1.5">Total Price (RM)</label>
                <input
                  type="number"
                  className="input w-full"
                  placeholder="e.g. 45000"
                  value={disbursalForm.expected}
                  onChange={e => setDisbursalForm(f => ({ ...f, expected: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-gray-300 text-xs font-medium mb-1.5">Amount Disbursed (RM)</label>
                <input
                  type="number"
                  className="input w-full"
                  placeholder="e.g. 44200"
                  value={disbursalForm.actual}
                  onChange={e => setDisbursalForm(f => ({ ...f, actual: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                />
              </div>
              <div>
                <label className="block text-gray-300 text-xs font-medium mb-1.5">Disbursement Date</label>
                <input
                  type="date"
                  className="input w-full"
                  value={disbursalForm.date}
                  onChange={e => setDisbursalForm(f => ({ ...f, date: e.target.value }))}
                />
              </div>

              {expectedNum > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-black/30 border border-obsidian-400/40">
                    <span className="text-xs text-gray-400">Remaining to itemize</span>
                    <span className={`text-sm font-bold ${isBalanced ? 'text-green-400' : 'text-amber-400'}`}>
                      RM {allocationDiff.toLocaleString()}
                    </span>
                  </div>

                  {disbursalForm.charges.map((charge, i) => (
                    <div key={i} className="space-y-1.5 p-2 rounded-lg bg-black/20 border border-obsidian-400/30">
                      <input
                        type="text"
                        className="input w-full"
                        placeholder="e.g. Processing Fee"
                        value={charge.label}
                        onChange={e => setDisbursalForm(f => ({ ...f, charges: f.charges.map((c, idx) => idx === i ? { ...c, label: e.target.value } : c) }))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                      />
                      <div className="flex gap-2 items-center">
                        <input
                          type="number"
                          className="input flex-1"
                          placeholder="RM"
                          value={charge.amount}
                          onChange={e => setDisbursalForm(f => ({ ...f, charges: f.charges.map((c, idx) => idx === i ? { ...c, amount: e.target.value } : c) }))}
                          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                        />
                        <button
                          type="button"
                          onClick={() => setDisbursalForm(f => ({ ...f, charges: f.charges.filter((_, idx) => idx !== i) }))}
                          className="text-gray-500 hover:text-red-400 text-xs px-2.5 py-2 rounded-lg border border-obsidian-400/40 hover:border-red-400/40"
                        >
                          ✕ Remove
                        </button>
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => setDisbursalForm(f => ({ ...f, charges: [...f.charges, { label: '', amount: '' }] }))}
                    className="text-xs text-sky-400 hover:text-sky-300 font-medium"
                  >
                    + Add Charge
                  </button>
                </div>
              )}

              <div className="flex gap-3 pt-1">
                <button type="button" onClick={() => { setDisbursalCarId(null); setDisbursalDealInfo(null); }} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
                <button
                  type="button"
                  disabled={!canConfirm}
                  onClick={async () => {
                    if (!disbursalCarId || !currentUser) return;
                    const disbCar = cars.find(c => c.id === disbursalCarId);
                    if (!disbCar) return;
                    const grossAmt = expectedNum || actualNum;
                    const chargeItems = disbursalForm.charges
                      .map(c => ({ label: c.label.trim(), amount: Number(c.amount || 0) }))
                      .filter(c => c.label && c.amount > 0);

                    setDisbursalSaving(true); setDisbursalError('');
                    try {
                    const confirmedPayments = privateCompanyEvidence && disbursalReceipt ? await prepareDisbursementEvidence({ car: disbCar, amount: grossAmt, payments, file: disbursalReceipt, addPayment, updatePayment }) : payments;
                    await recordDisbursement(
                      { car: disbCar, grossAmount: grossAmt, netAmount: actualNum, charges: chargeItems, date: disbursalForm.date, currentUserId: currentUser.id, bankReceiptMode:companyBankPaymentsEnabled },
                      { updateCar, payments: confirmedPayments, addPayment, updatePayment, ledgerAccounts, addLedgerAccount, journalEntries, addJournalEntry, voidJournalEntry },
                    );
                    setDisbursalCarId(null);
                    setDisbursalDealInfo(null);
                    } catch (e) { setDisbursalError(e instanceof Error ? e.message : 'Could not record this collection.'); }
                    finally { setDisbursalSaving(false); }
                  }}
                  className="flex-1 btn-gold px-4 py-2.5 rounded-lg text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {disbursalSaving ? 'Saving…' : 'Confirm'}
                </button>
              </div>
              {privateCompanyEvidence && <label className="block text-xs text-gray-400">Payment receipt (required)<input type="file" accept="image/png,image/jpeg,application/pdf" disabled={disbursalSaving} className="block mt-2 text-xs" onChange={(e) => setDisbursalReceipt(e.target.files?.[0] ?? null)} /></label>}
              {disbursalError && <p role="alert" className="text-xs text-red-400">{disbursalError}</p>}
            </div>
          </Modal>
        );
      })()}

      {/* ── Pay Consignment Dealer Modal — same "Mark as Transferred" flow as
          Accounting > Payments, just triggered inline so directors don't get
          bounced out of the Delivered tab to pay a dealer's share. ── */}
      {payingConsignmentId && (() => {
        const payout = payments.find(p => p.id === payingConsignmentId);
        if (!payout) { setPayingConsignmentId(null); return null; }
        if(companyBankPaymentsEnabled&&cars.some(c=>c.id===payout.carId&&c.consignmentFinanceOpen)&&currentUser?.role==='director')return <CompanyBankPaymentDialog key={currentUser.id+':'+payout.id} actorId={currentUser.id} payments={[payout]} onClose={()=>setPayingConsignmentId(null)}/>;
        if(companyBankPaymentsEnabled)return <Modal isOpen title="Consignment settlement" onClose={()=>setPayingConsignmentId(null)}><p className="text-sm text-gray-300">Review the agreed dealer amount, car costs and bank records through the consignment settlement workflow before recording payment. No payment has been made.</p></Modal>;
        return (
          <TransferModal
            paymentIds={[payout.id]}
            count={1}
            totalAmount={payout.amount}
            onClose={() => setPayingConsignmentId(null)}
            onConfirm={async (date, notes, _actualReceived, receiptUrl) => {
              await updatePayment(payout.id, {
                status: 'transferred',
                transferredAt: date ? new Date(date).toISOString() : new Date().toISOString(),
                transferredBy: currentUser?.id,
                ...(receiptUrl ? { receiptUrl } : {}),
                notes: notes || undefined,
              });
              setPayingConsignmentId(null);
            }}
          />
        );
      })()}

      {/* ── Set Purchase Price — unblocks a consignment payout that came out to
          RM 0 because "Fixed Amount" terms are tied to Purchase Price and it was
          never entered at intake. Saves it, then immediately creates and opens
          the payout so fixing it and paying it out is one continuous action. ── */}
      {fixPriceCarId && (() => {
        const car = cars.find(c => c.id === fixPriceCarId);
        if (!car || !car.consignment) { setFixPriceCarId(null); return null; }
        return (
          <Modal
            isOpen
            onClose={() => setFixPriceCarId(null)}
            title={`Set Purchase Price — ${car.consignment.dealer}`}
            maxWidth="max-w-sm"
          >
            <div className="space-y-4">
              <p className="text-gray-400 text-sm">
                This car's payout to {car.consignment.dealer} couldn't be calculated because no Purchase Price
                was ever entered. Enter what was agreed with the dealer for this car — the payout button will
                appear right after.
              </p>
              <div>
                <label className="block text-gray-300 text-xs font-medium mb-1.5">Purchase Price (RM)</label>
                <input
                  type="number"
                  autoFocus
                  value={fixPriceValue}
                  onChange={e => setFixPriceValue(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2.5 rounded-lg bg-obsidian-700/60 border border-obsidian-400/40 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-gold-500/50"
                />
              </div>
              <div className="flex gap-3">
                <button onClick={() => setFixPriceCarId(null)} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
                <button
                  disabled={!fixPriceValue || Number(fixPriceValue) <= 0 || fixPriceSaving}
                  onClick={async () => {
                    setFixPriceSaving(true);
                    const price = Number(fixPriceValue);
                    const updatedConsignment = { ...car.consignment!, fixedAmount: price };
                    await updateCar(car.id, { purchasePrice: price, consignment: updatedConsignment });
                    const updatedCar = { ...car, purchasePrice: price, consignment: updatedConsignment };
                    const amount = calcConsignmentPayoutAmount(updatedCar, customers, repairs);
                    setFixPriceCarId(null);
                    setFixPriceSaving(false);
                    if (amount > 0) {
                      const created = await createConsignmentPayout(updatedCar, amount);
                      if(created)setPayingConsignmentId(created.id);
                    }
                  }}
                  className="flex-1 btn-gold px-4 py-2.5 rounded-lg text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {fixPriceSaving ? 'Saving...' : 'Save & Continue'}
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}
    </div>
    <DragOverlay dropAnimation={{ duration: 150, easing: 'ease' }}>
      {dragActiveId && (() => { const c = cars.find(x => x.id === dragActiveId); return c ? <DragGhostCard car={c} /> : null; })()}
    </DragOverlay>
  </DndContext>
  );
}
