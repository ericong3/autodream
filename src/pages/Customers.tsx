import { salesCommission } from '../utils/salesCommission';
import IntroducerRow from '../components/IntroducerRow';
import { introAmount, introFields, introPick } from '../lib/introducer';
import { bookDelivery } from '../lib/bookDelivery';
import { tradeInFigures } from '../utils/tradeIn';
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { Plus, Users, MessageCircle, AlertCircle, Edit2, Trash2, ChevronRight, Car, Phone, ArrowRight, Banknote, CalendarCheck, X, Mail, Briefcase, CheckCircle, XCircle, Camera, ClipboardList, Truck, Upload, Lock, Skull, Clock, RotateCcw, MoreVertical, FileText, Download, Search, Repeat, Columns, GripVertical, Receipt } from 'lucide-react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import { useStore } from '../store';
import { Customer, CashWorkOrder, LoanWorkOrder, LoanCase, WorkOrderItem, BANKS, KanbanColumn, Car as CarType } from '../types';
import LoanSubmitModal from './LoanSubmitModal';
import CustomerPapers from '../components/CustomerPapers';
import { canUsePapers, isActiveCustomer } from '../lib/customerPapers';
import LoanCaseDetail from './LoanCaseDetail';
import Modal from '../components/Modal';
import DeleteConfirmModal from '../components/DeleteConfirmModal';
import MiniCalendar from '../components/MiniCalendar';
import { generateId, formatRM } from '../utils/format';
import { supabase } from '../lib/supabase';
import { buildDepositReceiptPdf, uploadDepositReceipt } from '../utils/generateDepositReceipt';
import { buildTradeInCar } from '../utils/tradeIn';
import { toast } from '../utils/toast';
import { CLAIM_METHODS, submitClaim, type ClaimMethod } from '../lib/paymentClaims';

const LEAD_STATUS_LABELS: Record<Customer['leadStatus'], string> = {
  contacted: 'Contacted',
  test_drive: 'Test Drive',
  follow_up: 'Follow Up',
  loan_submitted: 'Loan Submitted',
};

const SOURCE_LABELS: Record<Customer['source'], string> = {
  walk_in: 'Walk-in',
  referral: 'Referral',
  online: 'Online',
  repeat: 'Repeat',
  fb_marketplace: 'FB Marketplace',
  mudah: 'Mudah',
  fb_page: 'FB Page',
};

function inputCls(error?: string) {
  return `input ${error ? '!border-red-500/50' : ''}`;
}

function FormField({ label, children, error, className }: { label: string; children: React.ReactNode; error?: string; className?: string }) {
  return (
    <div className={className}>
      <label className="block text-gray-300 text-xs font-medium mb-1.5">{label}</label>
      {children}
      {error && <p className="text-red-400 text-xs mt-1 flex items-center gap-1"><AlertCircle size={12} />{error}</p>}
    </div>
  );
}

const LEAD_STAGES: Array<Customer['leadStatus'] | 'all'> = ['all', 'contacted', 'test_drive', 'follow_up'];

const STAGE_ORDER: Customer['leadStatus'][] = ['contacted', 'test_drive', 'follow_up', 'loan_submitted'];


const emptyForm = {
  name: '', ic: '', phone: '', email: '', employer: '', monthlySalary: 0,
  source: 'walk_in' as Customer['source'],
  leadStatus: 'contacted' as Customer['leadStatus'],
  interestedCarId: '', assignedSalesId: '', notes: '', followUpDate: '',
  followUpRemark: '',
  dealPrice: 0, loanStatus: 'not_started' as Customer['loanStatus'], loanBankSubmitted: '',
};

export default function Customers() {
  const [searchParams, setSearchParams] = useSearchParams();
  const customers = useStore((s) => s.customers);
  const cars = useStore((s) => s.cars);
  const repairs = useStore((s) => s.repairs);
  const addCar = useStore((s) => s.addCar);
  const users = useStore((s) => s.users);
  const currentUser = useStore((s) => s.currentUser);
  const loanCases = useStore((s) => s.loanCases);
  const loanCaseDocuments = useStore((s) => s.loanCaseDocuments);
  const loanCaseActivities = useStore((s) => s.loanCaseActivities);
  const updateLoanCase = useStore((s) => s.updateLoanCase);
  const addLoanCase = useStore((s) => s.addLoanCase);
  const addLoanCaseActivity = useStore((s) => s.addLoanCaseActivity);
  const addLoanCaseDocument = useStore((s) => s.addLoanCaseDocument);
  const deleteLoanCaseDocument = useStore((s) => s.deleteLoanCaseDocument);
  const addCustomer = useStore((s) => s.addCustomer);
  const updateCustomer = useStore((s) => s.updateCustomer);
  const deleteCustomer = useStore((s) => s.deleteCustomer);
  const addPayment = useStore((s) => s.addPayment);
  const kanbanColumns = useStore((s) => s.kanbanColumns);
  const addKanbanColumn = useStore((s) => s.addKanbanColumn);
  const updateKanbanColumn = useStore((s) => s.updateKanbanColumn);
  const deleteKanbanColumn = useStore((s) => s.deleteKanbanColumn);
  const loadKanbanColumnsForUser = useStore((s) => s.loadKanbanColumnsForUser);
  const notifications = useStore((s) => s.notifications);
  const markNotificationsReadByRef = useStore((s) => s.markNotificationsReadByRef);

  const addTestDrive = useStore((s) => s.addTestDrive);
  const testDrives = useStore((s) => s.testDrives);
  const isDirector = currentUser?.role === 'director';
  const isAdmin = currentUser?.role === 'admin';
  const isShareHolder = currentUser?.role === 'shareholder';
  const isDirectorOrAdmin = isDirector || isAdmin;
  const isDirectorLevel = isDirectorOrAdmin || isShareHolder;
  const isSalesperson = currentUser?.role === 'salesperson';
  const canEditLoanDocs = currentUser?.role === 'salesperson' || isDirectorOrAdmin;

  // ── Stale lead helpers ────────────────────────────────────
  const getDaysSinceAction = (c: Customer) => {
    const ref = c.lastActionAt ?? c.createdAt;
    return Math.floor((Date.now() - new Date(ref).getTime()) / 86400000);
  };
  const isStale = (c: Customer) => !c.isDead && getDaysSinceAction(c) >= 7;

  const todayStr = new Date().toISOString().slice(0, 10);

  // Tab — persisted across refreshes
  const VALID_TABS = ['leads', 'cash', 'loan', 'confirmed', 'bin'] as const;
  const [tab, setTab] = useState<typeof VALID_TABS[number]>(() => {
    const saved = localStorage.getItem('customers_tab');
    return (VALID_TABS as readonly string[]).includes(saved ?? '') ? saved as typeof VALID_TABS[number] : 'leads';
  });
  useEffect(() => { localStorage.setItem('customers_tab', tab); }, [tab]);
  const [binMonth, setBinMonth] = useState('');
  const [confirmedMonth, setConfirmedMonth] = useState(() => new Date().toISOString().slice(0, 7));

  // Director view toggle: 'all' | 'own' | salesperson userId
  const [directorView, setDirectorView] = useState<'all' | 'own' | string>('all');

  // Filters
  const [statusFilter, setStatusFilter] = useState<Customer['leadStatus'] | 'all'>('all');
  const [carGroupFilter, setCarGroupFilter] = useState<'all' | 'in_stock' | 'incoming' | 'pending_delivery' | 'sold'>('all');
  const [carIdFilter, setCarIdFilter] = useState<string>('all');
  const [loanBankFilter, setLoanBankFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Add/Edit modal
  const [showModal, setShowModal] = useState(false);
  const [editTarget, setEditTarget] = useState<Customer | null>(null);
  const [form, setForm] = useState({ ...emptyForm, assignedSalesId: currentUser?.id ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [carQuery, setCarQuery] = useState('');
  const [showCarDropdown, setShowCarDropdown] = useState(false);
  const [carDropdownPos, setCarDropdownPos] = useState({ top: 0, left: 0, width: 0, maxHeight: 320 });
  const carPickerRef = useRef<HTMLDivElement>(null);
  const carDropdownPanelRef = useRef<HTMLDivElement>(null);

  const positionCarDropdown = () => {
    const el = carPickerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setCarDropdownPos({
      top: rect.bottom + 6,
      left: rect.left,
      width: rect.width,
      maxHeight: Math.max(160, Math.min(360, window.innerHeight - rect.bottom - 20)),
    });
  };

  useEffect(() => {
    if (!showCarDropdown) return;
    const onScrollOrResize = () => positionCarDropdown();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [showCarDropdown]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideAnchor = carPickerRef.current?.contains(target);
      const insidePanel = carDropdownPanelRef.current?.contains(target);
      if (!insideAnchor && !insidePanel) setShowCarDropdown(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useEffect(() => {
    if (!showModal) { setCarQuery(''); setShowCarDropdown(false); }
  }, [showModal]);



  // Bin permanent delete confirmation
  const [binDeleteTarget, setBinDeleteTarget] = useState<{ id: string; label: string } | null>(null);

  // Test drive scheduling modal
  const [showTdModal, setShowTdModal] = useState(false);
  const [tdCustomer, setTdCustomer] = useState<Customer | null>(null);

  // Next-step modal (for test_drive leads)
  const [sidebarLead, setSidebarLead] = useState<Customer | null>(null);
  const [sidebarView, setSidebarView] = useState<'options' | 'car_select' | 'cash'>('options');
  const [sidebarCashFlow, setSidebarCashFlow] = useState(false);
  const [loanForm, setLoanForm] = useState({ dealPrice: '', carId: '' });

  // Work order overlay
  const [workOrderCustomer, setWorkOrderCustomer] = useState<Customer | null>(null);
  const [workOrderCarId, setWorkOrderCarId] = useState('');
  const [workOrderIsEdit, setWorkOrderIsEdit] = useState(false);

  // Change Car — per-case inline picker (Loans tab) + early-stage direct picker (Details tab)
  const [carPickerCaseId, setCarPickerCaseId] = useState<string | null>(null);
  const [carPickerSearch, setCarPickerSearch] = useState('');
  const [carPickerConfirmCaseId, setCarPickerConfirmCaseId] = useState<string | null>(null); // in-flight "still with the bank" alert
  const [carPickerResubmitCaseId, setCarPickerResubmitCaseId] = useState<{ caseId: string; carId: string } | null>(null); // rejected/cancelled resubmit confirm
  const [earlyStagePickerCustomerId, setEarlyStagePickerCustomerId] = useState<string | null>(null);
  const [earlyStagePickerSearch, setEarlyStagePickerSearch] = useState('');

  // Mandatory re-price form shown every time a case's car changes — picking a new car no
  // longer commits silently; the salesman must confirm/edit the deal numbers for the new
  // unit first, so pricing can never be carried forward from a car that's no longer selected.
  const [carChangePending, setCarChangePending] = useState<{ lc: LoanCase; newCarId: string } | null>(null);
  const [carChangeForm, setCarChangeForm] = useState({
    sellingPrice: 0, insurance: 0, bankProduct: 0, discount: 0,
    additionalItems: [] as WorkOrderItem[],
  });

  // LOU re-approval form (resolving a car-change follow-up on an approved case)
  const [louUpdateCaseId, setLouUpdateCaseId] = useState<string | null>(null);
  const [louUpdateForm, setLouUpdateForm] = useState({ amount: '', rate: '', tenure: '' });
  const emptyWorkOrder = {
    sellingPrice: 0, insurance: 0, bankProduct: 0, bankProductItems: [] as WorkOrderItem[],
    additionalItems: [] as WorkOrderItem[],
    bookingFee: 0, downpayment: 0, discount: 0,
    loanAmount: 0, approvedBank: '',
    customerName: '', customerIc: '', customerPhone: '', customerEmail: '', customerAddress: '',
    hasTradeIn: false,
    tradeInMode: 'trade_in' as 'trade_in' | 'swap',
    tradeInPhotos: [] as string[], greenCardPhoto: '',
    tradeInPlate: '', tradeInMake: '', tradeInModel: '', tradeInVariant: '',
    tradeInYear: undefined as number | undefined, tradeInColour: '', tradeInMileage: undefined as number | undefined,
    tradeInCondition: undefined as 'excellent' | 'good' | 'fair' | 'poor' | undefined,
    tradeInPrice: 0, settlementFigure: 0,
  };
  const [woForm, setWoForm] = useState({ ...emptyWorkOrder });
  const [workOrderType, setWorkOrderType] = useState<'cash' | 'loan'>('cash');
  const tiPhotoRef = useRef<HTMLInputElement>(null);
  const gcPhotoRef = useRef<HTMLInputElement>(null);

  // Ensure booking fee is never 0 when a customer record or saved work order has it
  useEffect(() => {
    if (!workOrderCustomer) return;
    if (woForm.bookingFee > 0) return;
    const bf = workOrderCustomer.bookingFee
      ?? workOrderCustomer.loanWorkOrder?.bookingFee
      ?? workOrderCustomer.cashWorkOrder?.bookingFee;
    if (bf && bf > 0) setWoForm(f => ({ ...f, bookingFee: bf }));
  }, [workOrderCustomer?.id]);

  // Introducer (who brought the buyer): kept on the car, paid and booked like the spotter.
  const externalSalesmen = useStore((s) => s.externalSalesmen);
  const [woIntro, setWoIntro] = useState({ pick: '', amount: 0 });
  const [woIntroError, setWoIntroError] = useState('');
  useEffect(() => {
    const c = workOrderCarId ? useStore.getState().cars.find(x => x.id === workOrderCarId) : undefined;
    setWoIntro(c ? { pick: introPick(c), amount: introAmount(c) } : { pick: '', amount: 0 });
    setWoIntroError('');
  }, [workOrderCarId, workOrderCustomer?.id]);
  // false = stop (commission missing); saves the introducer on the car when it changed.
  const saveWoIntro = (car: CarType | undefined): boolean => {
    if (woIntro.pick && !(woIntro.amount > 0)) { setWoIntroError('Key in the introducer\'s commission, or pick None.'); return false; }
    setWoIntroError('');
    if (!car) return true;
    const intro = introFields(woIntro.pick, woIntro.amount);
    if ((Object.keys(intro) as (keyof typeof intro)[]).some(k => (car[k] ?? null) !== (intro[k] ?? null)))
      useStore.getState().updateCar(car.id, intro).catch((e) => console.error('Introducer not saved:', e));
    return true;
  };

  // Detail drawer
  const [detailLead, setDetailLead] = useState<Customer | null>(null);
  const [detailTab, setDetailTab] = useState<'details' | 'calculation' | 'postsale' | 'timeline'>('details');
  const [showDetailMenu, setShowDetailMenu] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartY = useRef(0);
  const [showInlineFollowup, setShowInlineFollowup] = useState(false);
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [deliveryPhotoUrl, setDeliveryPhotoUrl] = useState('');
  const [deliveryUploading, setDeliveryUploading] = useState(false);
  const deliveryPhotoRef = useRef<HTMLInputElement>(null);
  // Booking Fee modal
  const [showBookingFeeModal, setShowBookingFeeModal] = useState(false);
  const [bookingFeeAmount, setBookingFeeAmount] = useState('');
  const [bookingFeeReceiptUrl, setBookingFeeReceiptUrl] = useState('');
  const [bookingFeeUploading, setBookingFeeUploading] = useState(false);
  const [bookingFeeSubmitting, setBookingFeeSubmitting] = useState(false);
  const bookingFeeReceiptRef = useRef<HTMLInputElement>(null);
  // Salesman: the booking fee also goes to the Director as a payment proof (money in once confirmed).
  const [bookingFeeFile, setBookingFeeFile] = useState<File | null>(null);
  const [bookingFeePaidOn, setBookingFeePaidOn] = useState('');
  const [bookingFeeMethod, setBookingFeeMethod] = useState<ClaimMethod>('transfer');
  const bookingFeeRequest = useRef('');
  const klToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const openBookingFee = (amount: string, receipt: string) => {
    setBookingFeeAmount(amount); setBookingFeeReceiptUrl(receipt); setBookingFeeFile(null); setBookingFeePaidOn(klToday()); setBookingFeeMethod('transfer');
    bookingFeeRequest.current = 'booking_' + crypto.randomUUID().replace(/-/g, '');
    setShowBookingFeeModal(true);
  };
  // Cancel Booking & Refund modal
  const [showCancelBookingModal, setShowCancelBookingModal] = useState(false);
  const [cancelRefundForm, setCancelRefundForm] = useState({ bank: '', accountNo: '', accountName: '' });
  const [savingCancelRefund, setSavingCancelRefund] = useState(false);
  // Personal Kanban board — private per-user, columns don't correspond to real
  // leadStatus, so dragging cards is pure personal organization, not a status change.
  // Defaults on (for Leads/Loan) from the restored tab, not just future tab clicks —
  // otherwise a refresh always lands back on the plain list regardless of this default.
  // Salespeople only — directors don't carry leads of their own, so their board is
  // always someone else's and shouldn't pop up unasked; they land on the list and
  // opt into "Salesman Boards" explicitly.
  const [boardView, setBoardView] = useState(() => (tab === 'leads' || tab === 'loan') && isSalesperson);
  // Banker portal submission modal
  const [loanSubmitCustomer, setLoanSubmitCustomer] = useState<Customer | null>(null);
  const [loanSubmitInitial, setLoanSubmitInitial] = useState<{ carId?: string; amount?: number; banks?: string[] }>({});
  const [selectedLoanCaseId, setSelectedLoanCaseId] = useState<string | null>(null);
  const [docsCaseId, setDocsCaseId] = useState<string | null>(null);
  const [showAddGuarantor, setShowAddGuarantor] = useState(false);
  const [guarantorText, setGuarantorText] = useState('');
  const [guarantorUploading, setGuarantorUploading] = useState(false);
  const guarantorFileRef = useRef<HTMLInputElement>(null);
  const [showEditApplicant, setShowEditApplicant] = useState(false);
  const [applicantText, setApplicantText] = useState('');
  const [applicantUploading, setApplicantUploading] = useState(false);
  const applicantFileRef = useRef<HTMLInputElement>(null);
  const [additionalUploading, setAdditionalUploading] = useState(false);
  const additionalFileRef = useRef<HTMLInputElement>(null);
  const [showEditAdditional, setShowEditAdditional] = useState(false);
  const [additionalText, setAdditionalText] = useState('');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [oldAppUpdateBank, setOldAppUpdateBank] = useState<string | null>(null);
  const [oldAppNewStatus, setOldAppNewStatus] = useState<'approved' | 'rejected'>('approved');
  const [oldAppAmount, setOldAppAmount] = useState('');
  const [oldAppRate, setOldAppRate] = useState('');
  const [oldAppReason, setOldAppReason] = useState('');
  useBodyScrollLock(!!detailLead || !!workOrderCustomer);

  useEffect(() => {
    if (!detailLead) return;
    setShowInlineFollowup(false);
    setOldAppUpdateBank(null);
    setShowAddGuarantor(false);
    setGuarantorText('');
    setShowEditApplicant(false);
    setApplicantText('');
    setShowEditAdditional(false);
    setAdditionalText('');
    setDocsCaseId(null);
  }, [detailLead?.id]);

  // Open customer detail from URL param (e.g. navigated from LoanCases "Confirm Deal")
  // Only depends on searchParams — NOT customers — so a delete doesn't re-trigger this
  // and accidentally re-open the drawer (which has a full-screen black backdrop).
  useEffect(() => {
    const id = searchParams.get('id');
    if (!id) return;
    const customer = customers.find(c => c.id === id);
    if (customer) {
      setDetailLead(customer);
      setDetailTab('details');
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const closeDetail = () => setDetailLead(null);

  const compressImage = (file: File, maxWidth = 900, quality = 0.78): Promise<Blob> =>
    new Promise((resolve) => {
      const img = document.createElement('img');
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob((blob) => resolve(blob ?? file), 'image/jpeg', quality);
      };
      img.src = url;
    });

  const uploadToStorage = async (file: File, folder: string): Promise<string> => {
    const compressed = await compressImage(file);
    const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
    const { error } = await supabase.storage.from('car-photos').upload(path, compressed, { contentType: 'image/jpeg' });
    if (error) throw new Error(error.message);
    const { data } = supabase.storage.from('car-photos').getPublicUrl(path);
    return data.publicUrl;
  };

  const myCustomers = useMemo(() =>
    customers
      .filter(c => {
        if (!isDirectorLevel) return c.assignedSalesId === currentUser?.id;
        if (isShareHolder) return true;
        if (directorView === 'all') return true;
        if (directorView === 'own') return c.assignedSalesId === currentUser?.id;
        return c.assignedSalesId === directorView;
      })
      .map(c => STAGE_ORDER.includes(c.leadStatus) ? c : { ...c, leadStatus: 'contacted' as Customer['leadStatus'] })
      .sort((a, b) => {
        const aUnread = notifications.some(n => n.referenceId === a.id && !n.isRead) ? 0 : 1;
        const bUnread = notifications.some(n => n.referenceId === b.id && !n.isRead) ? 0 : 1;
        return aUnread - bUnread;
      }),
    [customers, isDirectorLevel, isShareHolder, currentUser, directorView, notifications]
  );


  const getCarGroup = (carId?: string): 'in_stock' | 'incoming' | 'pending_delivery' | 'sold' | 'none' => {
    if (!carId) return 'none';
    const car = cars.find(c => c.id === carId);
    if (!car) return 'none';
    if (['available', 'ready', 'photo_complete'].includes(car.status)) return 'in_stock';
    if (['coming_soon', 'in_workshop'].includes(car.status)) return 'incoming';
    if (['deal_pending', 'submitted', 'reserved'].includes(car.status)) return 'pending_delivery';
    if (['sold', 'delivered'].includes(car.status)) return 'sold';
    return 'none';
  };

  const leadsFiltered = useMemo(() => myCustomers.filter(c => {
    if (c.cashWorkOrder || c.loanWorkOrder) return false;
    if (c.leadStatus === 'loan_submitted') return false;
    if (c.isDead) return false;
    if (c.isTrashed) return false;
    if (c.dealType === 'cash') return false;
    const matchStatus = statusFilter === 'all' || c.leadStatus === statusFilter;
    const matchGroup = carGroupFilter === 'all' || getCarGroup(c.interestedCarId) === carGroupFilter;
    const matchCar = carIdFilter === 'all' || c.interestedCarId === carIdFilter;
    const matchSearch = !search || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search);
    return matchStatus && matchGroup && matchCar && matchSearch;
  }), [myCustomers, statusFilter, carGroupFilter, carIdFilter, search]);

  const deadLeads = useMemo(() => myCustomers.filter(c =>
    c.isDead && !c.isTrashed && !c.cashWorkOrder && !c.loanWorkOrder && c.leadStatus !== 'loan_submitted' &&
    (!search || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search))
  ), [myCustomers, search]);

  const loanFiltered = useMemo(() => myCustomers.filter(c => {
    if (c.cashWorkOrder || c.loanWorkOrder) return false;
    if (c.leadStatus !== 'loan_submitted') return false;
    if (c.isTrashed) return false;
    if (c.delivered) return false;
    const matchGroup = carGroupFilter === 'all' || getCarGroup(c.interestedCarId) === carGroupFilter;
    const matchCar = carIdFilter === 'all' || c.interestedCarId === carIdFilter;
    const matchBank = loanBankFilter === 'all' || (c.loanApplications ?? []).some(a => a.bank === loanBankFilter);
    const matchSearch = !search || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search);
    return matchGroup && matchCar && matchBank && matchSearch;
  }), [myCustomers, carGroupFilter, carIdFilter, loanBankFilter, search]);

  const trashedFiltered = useMemo(() => myCustomers.filter(c => {
    if (!c.isTrashed) return false;
    const matchMonth = !binMonth || (c.trashedAt ?? '').startsWith(binMonth);
    const matchSearch = !search || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search);
    return matchMonth && matchSearch;
  }), [myCustomers, binMonth, search]);

  const confirmedFiltered = useMemo(() => myCustomers.filter(c => {
    if (c.isTrashed) return false;
    if (!c.cashWorkOrder && !c.loanWorkOrder) return false;
    const matchSearch = !search || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search);
    return matchSearch;
  }), [myCustomers, search]);

  const salespeople = users.filter(u => u.role === 'salesperson' || u.role === 'director' || u.role === 'admin');
  const getSalesName = (salesId: string) => users.find(u => u.id === salesId)?.name ?? salesId;
  const getCar = (id?: string) => cars.find(c => c.id === id);

  const carsInGroup = useMemo(() => {
    if (carGroupFilter === 'all') return [];
    const statuses: Record<string, string[]> = {
      in_stock: ['available', 'ready', 'photo_complete'],
      incoming: ['coming_soon', 'in_workshop'],
      pending_delivery: ['deal_pending', 'submitted', 'reserved'],
      sold: ['sold', 'delivered'],
    };
    return cars.filter(c => statuses[carGroupFilter]?.includes(c.status));
  }, [cars, carGroupFilter]);

  const statusCounts = useMemo(() => {
    const leads = myCustomers.filter(c => !c.cashWorkOrder && !c.loanWorkOrder && c.leadStatus !== 'loan_submitted' && !c.isDead && !c.isTrashed);
    const counts: Partial<Record<Customer['leadStatus'] | 'all', number>> = { all: leads.length };
    leads.forEach(c => { counts[c.leadStatus] = (counts[c.leadStatus] ?? 0) + 1; });
    return counts;
  }, [myCustomers]);

  // ── Add/Edit ──────────────────────────────────────────────
  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = 'Required';
    if (!form.phone.trim()) e.phone = 'Required';
    if (!form.assignedSalesId) e.assignedSalesId = 'Required';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = () => {
    if (!validate()) return;
    const now = new Date().toISOString();
    const payload = { ...form, followUpRemark: form.followUpRemark || undefined };
    if (editTarget) {
      updateCustomer(editTarget.id, { ...payload, lastActionAt: now });
    } else {
      addCustomer({ id: generateId(), ...payload, lastActionAt: now, createdAt: now });
    }
    setShowModal(false);
    setEditTarget(null);
    setForm({ ...emptyForm, assignedSalesId: currentUser?.id ?? '' });
    setErrors({});
  };

  const openEdit = (c: Customer) => {
    setEditTarget(c);
    setForm({
      name: c.name, ic: c.ic ?? '', phone: c.phone, email: c.email ?? '',
      employer: c.employer ?? '', monthlySalary: c.monthlySalary ?? 0,
      source: c.source, leadStatus: c.leadStatus, interestedCarId: c.interestedCarId ?? '',
      assignedSalesId: c.assignedSalesId, notes: c.notes ?? '', followUpDate: c.followUpDate ?? '',
      followUpRemark: c.followUpRemark ?? '',
      dealPrice: c.dealPrice ?? 0, loanStatus: c.loanStatus ?? 'not_started', loanBankSubmitted: c.loanBankSubmitted ?? '',
    });
    setErrors({});
    setShowModal(true);
  };

  const openAdd = () => {
    setEditTarget(null);
    setForm({ ...emptyForm, assignedSalesId: currentUser?.id ?? '' });
    setErrors({});
    setShowModal(true);
  };

  // ── Revert ────────────────────────────────────────────────
  const handleRevert = async (c: Customer) => {
    if (c.delivered || cars.find(car => car.id === c.interestedCarId)?.status === 'delivered') { toast.error('Delivered deals cannot be reverted.'); return; }
    const { cars: allCars, updateCar } = useStore.getState();
    const car = allCars.find(x => x.id === c.interestedCarId);
    if (c.loanWorkOrder) {
      // Confirmed (loan) → Loan tab: clear work order, keep loan_submitted
      updateCustomer(c.id, { loanWorkOrder: undefined, dealPrice: 0 });
      await supabase.from('customers').update({ loan_work_order: null, deal_price: 0 }).eq('id', c.id);
      if (car) {
        await updateCar(car.id, { status: 'available', finalDeal: undefined });
      }
    } else if (c.cashWorkOrder) {
      // Confirmed (cash) → Leads: clear work order, reset to follow_up
      updateCustomer(c.id, { cashWorkOrder: undefined, dealPrice: 0, leadStatus: 'follow_up', loanStatus: 'not_started', loanBankSubmitted: '', loanApplications: [] });
      await supabase.from('customers').update({ cash_work_order: null, deal_price: 0 }).eq('id', c.id);
      if (car) {
        await updateCar(car.id, { status: 'available', finalDeal: undefined });
      }
    } else if (c.leadStatus === 'loan_submitted') {
      // Loan tab → Leads: reset status, loan data, and deal type
      updateCustomer(c.id, { leadStatus: 'follow_up', loanStatus: 'not_started', loanBankSubmitted: '', loanApplications: [], dealPrice: 0, dealType: undefined });
    } else if (c.dealType === 'cash' && !c.cashWorkOrder) {
      updateCustomer(c.id, { dealType: undefined });
    } else if (c.leadStatus === 'follow_up') {
      updateCustomer(c.id, { leadStatus: 'test_drive' });
    } else if (c.leadStatus === 'test_drive') {
      updateCustomer(c.id, { leadStatus: 'contacted' });
    }
    setDetailLead(null);
  };

  const getRevertLabel = (c: Customer): string | null => {
    if (c.delivered || cars.find(car => car.id === c.interestedCarId)?.status === 'delivered') return null;
    if (c.loanWorkOrder) return 'Revert to Loan';
    if (c.cashWorkOrder) return 'Revert to Leads';
    if (c.dealType === 'cash' && !c.cashWorkOrder) return 'Remove Cash Tag';
    if (c.leadStatus === 'loan_submitted') return 'Revert to Follow Up';
    if (c.leadStatus === 'follow_up') return 'Revert to Test Drive';
    if (c.leadStatus === 'test_drive') return 'Revert to Contacted';
    return null;
  };

  // ── Delivery ──────────────────────────────────────────────
  const handleDeliveryConfirm = async (c: Customer) => {
    const { cars: allCars, updateCar } = useStore.getState();
    const car = allCars.find(x => x.id === c.interestedCarId);
    if (!car) {
      toast.error("Can't confirm delivery — no linked car found for this deal.");
      return;
    }
    // Commission auto-calc: profit = selling - purchase - repairs; RM 2k if > 12k else RM 1k
    const commission = salesCommission(car, customers);

    try {
      // Car first — it's what actually pulls the unit out of Stock. These
      // used to fire independently with no error handling, so a failed
      // updateCar could leave the deal marked Delivered while the car
      // silently stayed listed as available stock forever, with no way to
      // retry from the UI once the deal showed Delivered.
      await updateCar(car.id, { status: 'delivered', deliveryCollected: true, deliveryPhoto: deliveryPhotoUrl || undefined });
      await updateCustomer(c.id, {
        delivered: true,
        deliveredAt: new Date().toISOString(),
        deliveryPhoto: deliveryPhotoUrl || undefined,
        commission,
        lastActionAt: new Date().toISOString(),
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to confirm delivery — please try again.');
      return;
    }
    // The Director's delivery also writes the sale into the books; otherwise the Director books it from the car page.
    if (isDirector && currentUser) {
      try { await bookDelivery({ carId: car.id, createdBy: currentUser.id, withPayments: true }); }
      catch { toast.error('Delivered, but the sale is not in the books yet. Open the car and press Book this sale.'); }
    }
    setShowDeliveryModal(false);
    setDeliveryPhotoUrl('');
    setDetailLead(null);
  };

  // ── Dead Lead ─────────────────────────────────────────────
  const handleMarkDead = async (c: Customer) => {
    const now = new Date().toISOString();
    updateCustomer(c.id, { isDead: true, deadAt: now, isTrashed: true, trashedAt: now });
    setDetailLead(null);
  };

  // ── Cancel Booking & Refund — creates a customer_refund Payment (same type/flow
  // Payments → Refund Claims already handles for delivery-stage refunds), then kills
  // the lead since cancelling a booking means the deal is off. Director transfers the
  // money and uploads the receipt from Payments, same as every other refund claim.
  const handleCancelBookingRefund = async (c: Customer) => {
    if (!c.bookingFee) return;
    setSavingCancelRefund(true);
    try {
      await addPayment({
        id: generateId(),
        type: 'customer_refund',
        carId: c.interestedCarId,
        recipientType: 'customer',
        recipientId: c.id,
        recipientName: c.name,
        amount: c.bookingFee,
        description: `Booking fee refund — ${c.name} cancelled`,
        bankName: cancelRefundForm.bank.trim(),
        accountNumber: cancelRefundForm.accountNo.trim(),
        accountHolder: cancelRefundForm.accountName.trim(),
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      const now = new Date().toISOString();
      await updateCustomer(c.id, { isDead: true, deadAt: now, isTrashed: true, trashedAt: now });
      setShowCancelBookingModal(false);
      setCancelRefundForm({ bank: '', accountNo: '', accountName: '' });
      setDetailLead(null);
    } finally {
      setSavingCancelRefund(false);
    }
  };

  const handleReviveLead = async (c: Customer) => {
    updateCustomer(c.id, { isDead: false, deadAt: undefined, lastActionAt: new Date().toISOString() });
    setDetailLead(null);
  };

  // ── WhatsApp ──────────────────────────────────────────────
  const handleWhatsApp = (phone: string, name: string) => {
    let clean = phone.replace(/[\s\-()+]/g, '');
    if (clean.startsWith('0')) clean = '6' + clean;
    const msg = encodeURIComponent(`Hi ${name}, this is ${currentUser?.name} from AutoDream. Just reaching out to follow up with you!`);
    window.open(`https://wa.me/${clean}?text=${msg}`, '_blank');
  };

  // ── Test Drive scheduling ─────────────────────────────────
  const [tdForm, setTdForm] = useState({ carId: '', date: '', time: '', notes: '' });

  const openTdSchedule = (c: Customer) => {
    setTdCustomer(c);
    setTdForm({ carId: c.interestedCarId ?? '', date: '', time: '', notes: '' });
    setShowTdModal(true);
  };


  // ── Next-step sidebar ─────────────────────────────────────
  const openSidebar = (c: Customer) => {
    setSidebarLead(c);
    setSidebarView('options');
    setSidebarCashFlow(false);
    const interestedCar = cars.find(car => car.id === c.interestedCarId);
    setLoanForm({ dealPrice: String(interestedCar?.sellingPrice ?? ''), carId: c.interestedCarId ?? '' });
  };

  const closeSidebar = () => {
    setSidebarLead(null);
    setSidebarView('options');
    setSidebarCashFlow(false);
  };

  const handleFollowUp = () => {
    if (!sidebarLead) return;
    updateCustomer(sidebarLead.id, { leadStatus: 'follow_up', lastActionAt: new Date().toISOString() });
    closeSidebar();
  };

  const handleProceedLoan = () => {
    if (!sidebarLead) return;
    const resolvedCarId = loanForm.carId || sidebarLead.interestedCarId || '';
    const resolvedAmount = loanForm.dealPrice ? Number(loanForm.dealPrice) : (sidebarLead.dealPrice ?? 0);
    closeSidebar();
    setLoanSubmitInitial({ carId: resolvedCarId || undefined, amount: resolvedAmount || undefined });
    setLoanSubmitCustomer(sidebarLead);
  };


  // ── Work order ────────────────────────────────────────────
  const handleWoPhoto = (e: React.ChangeEvent<HTMLInputElement>, field: 'tradeIn' | 'greenCard') => {
    const files = Array.from(e.target.files ?? []);
    files.forEach(async file => {
      const url = await uploadToStorage(file, field === 'tradeIn' ? 'trade-in' : 'greencards');
      if (field === 'tradeIn') {
        setWoForm(f => ({ ...f, tradeInPhotos: [...f.tradeInPhotos, url] }));
      } else {
        setWoForm(f => ({ ...f, greenCardPhoto: url }));
      }
    });
    if (e.target) e.target.value = '';
  };

  // Auto-creates the traded-in car in Coming Soon the moment a deal with a
  // trade-in is confirmed, so it doesn't have to be re-keyed by hand later.
  // Shape is built by the shared buildTradeInCar so this and CarDetail's Edit
  // Deal modal (which can also add/change a trade-in on an existing deal)
  // never drift apart.
  const createTradeInCar = (sourceCar: CarType | undefined, wo: Parameters<typeof buildTradeInCar>[0]['wo'], customerName: string) => {
    if (!wo.hasTradeIn) return;
    // Guards against a duplicate car if this work order gets resubmitted
    // (e.g. reverted to Leads then re-confirmed) after already spawning one.
    if (sourceCar && cars.some(c => c.tradeInSourceCarId === sourceCar.id)) return;
    addCar(buildTradeInCar({ sourceCar, wo, customerName, repairs }));
  };

  const handleWorkOrderSubmit = () => {
    if (!workOrderCustomer) return;
    const car = getCar(workOrderCarId);
    if (!saveWoIntro(car)) return;
    // Selling price is never hand-typed — it always tracks the car's current listing price.
    const sellingPrice = car?.sellingPrice ?? 0;
    const bpTotal = woForm.bankProductItems.reduce((s, x) => s + (x.amount || 0), 0);
    const additionalTotal = woForm.additionalItems.reduce((s, x) => s + (x.amount || 0), 0);
    const totalFinalDeal = sellingPrice + woForm.insurance + bpTotal + additionalTotal - woForm.discount;
    const hasDiscount = woForm.discount > 0;

    const workOrder: CashWorkOrder = {
      carId: workOrderCarId,
      sellingPrice,
      insurance: woForm.insurance,
      bankProduct: bpTotal,
      bankProductItems: woForm.bankProductItems,
      additionalItems: woForm.additionalItems,
      bookingFee: woForm.bookingFee,
      downpayment: woForm.downpayment,
      discount: woForm.discount,
      customerName: woForm.customerName,
      customerIc: woForm.customerIc,
      customerPhone: woForm.customerPhone,
      customerEmail: woForm.customerEmail,
      customerAddress: woForm.customerAddress,
      hasTradeIn: woForm.hasTradeIn,
      tradeInMode: woForm.tradeInMode,
      tradeInPhotos: woForm.tradeInPhotos,
      greenCardPhoto: woForm.greenCardPhoto,
      tradeInPlate: woForm.tradeInPlate,
      tradeInMake: woForm.tradeInMake,
      tradeInModel: woForm.tradeInModel,
      tradeInVariant: woForm.tradeInVariant,
      tradeInYear: woForm.tradeInYear,
      tradeInColour: woForm.tradeInColour,
      tradeInMileage: woForm.tradeInMileage,
      tradeInCondition: woForm.tradeInCondition,
      tradeInPrice: woForm.tradeInPrice,
      settlementFigure: woForm.settlementFigure,
      submittedBy: currentUser?.name ?? '',
      createdAt: new Date().toISOString(),
    };

    const needsApproval = hasDiscount || woForm.discount > 0;
    const storeUpdateCar = useStore.getState().updateCar;

    if (workOrderIsEdit) {
      updateCustomer(workOrderCustomer.id, {
        dealPrice: totalFinalDeal,
        cashWorkOrder: workOrder,
        lastActionAt: new Date().toISOString(),
      });
      if (car?.finalDeal) {
        storeUpdateCar(car.id, {
          finalDeal: {
            ...car.finalDeal,
            dealPrice: totalFinalDeal,
            approvalStatus: needsApproval ? 'pending' : 'approved',
            approvedBy: needsApproval ? undefined : currentUser?.name,
            approvedAt: needsApproval ? undefined : new Date().toISOString(),
          },
        });
      }
      setWorkOrderIsEdit(false);
      setWorkOrderCustomer(null);
      return;
    }

    updateCustomer(workOrderCustomer.id, {
      dealType: 'cash',
      interestedCarId: workOrderCarId,
      dealPrice: totalFinalDeal,
      cashWorkOrder: workOrder,
      bookingFee: woForm.bookingFee || workOrderCustomer.bookingFee,
      lastActionAt: new Date().toISOString(),
    });

    if (car) {
      storeUpdateCar(car.id, {
        status: 'deal_pending',
        finalDeal: {
          submittedBy: currentUser?.name ?? '',
          submittedAt: new Date().toISOString(),
          dealPrice: totalFinalDeal,
          bank: 'Cash',
          approvalStatus: needsApproval ? 'pending' : 'approved',
          approvedBy: needsApproval ? undefined : currentUser?.name,
          approvedAt: needsApproval ? undefined : new Date().toISOString(),
        },
      });
    }
    createTradeInCar(car, workOrder, woForm.customerName || workOrderCustomer.name);
    setWorkOrderCustomer(null);
  };


  // ── Loan Work Order ───────────────────────────────────────
  const openEditWorkOrder = (c: Customer) => {
    const wo = c.loanWorkOrder ?? c.cashWorkOrder;
    if (!wo) return;
    const type = c.loanWorkOrder ? 'loan' : 'cash';
    setWoForm({
      ...emptyWorkOrder,
      // Never carried over from the stored work order — always the car's current listing price.
      sellingPrice: getCar(wo.carId)?.sellingPrice ?? 0,
      insurance: wo.insurance,
      bankProduct: wo.bankProduct,
      bankProductItems: wo.bankProductItems ?? [],
      additionalItems: wo.additionalItems ?? [],
      bookingFee: wo.bookingFee,
      downpayment: (wo as CashWorkOrder).downpayment ?? 0,
      discount: wo.discount,
      loanAmount: c.loanWorkOrder?.loanAmount ?? 0,
      approvedBank: c.loanWorkOrder?.bank ?? '',
      customerName: wo.customerName,
      customerIc: wo.customerIc,
      customerPhone: wo.customerPhone,
      customerEmail: wo.customerEmail,
      customerAddress: wo.customerAddress,
      hasTradeIn: wo.hasTradeIn,
      tradeInPhotos: wo.tradeInPhotos ?? [],
      greenCardPhoto: wo.greenCardPhoto ?? '',
      tradeInPlate: wo.tradeInPlate ?? '',
      tradeInMake: wo.tradeInMake ?? '',
      tradeInModel: wo.tradeInModel ?? '',
      tradeInVariant: wo.tradeInVariant ?? '',
      tradeInPrice: wo.tradeInPrice ?? 0,
      settlementFigure: wo.settlementFigure ?? 0,
    });
    setWorkOrderCarId(wo.carId);
    setWorkOrderCustomer(c);
    setWorkOrderType(type);
    setWorkOrderIsEdit(true);
    setDetailLead(null);
  };

  const openFinalDeal = (c: Customer, bankName?: string, bankAmount?: number, carIdOverride?: string) => {
    const approvedApp = bankName
      ? c.loanApplications?.find(a => a.bank === bankName && a.status === 'approved')
      : c.loanApplications?.find(a => a.status === 'approved');
    const resolvedCarId = carIdOverride ?? c.interestedCarId ?? '';
    const car = getCar(resolvedCarId);
    const prev = c.loanWorkOrder ?? c.cashWorkOrder;
    const lo = c.loanOrder; // pre-fill from Loan Order if available
    // Same staleness guard as the work order above — a Loan Order is a snapshot taken
    // when the application was first submitted; if Change Car moved this case to a
    // different unit since, its price/add-ons belong to the old car and must not leak in.
    const loMatchesCar = lo?.carId === resolvedCarId;
    // Approved portal loan case (new system) for this customer/car/bank — take priority
    // over the legacy loanApplications approval below, which isn't kept in sync with it.
    const approvedCase = loanCases.find(lc => lc.customerId === c.id && lc.status === 'approved' && lc.carId === resolvedCarId && (!bankName || lc.bank === bankName));
    setWoForm({
      ...emptyWorkOrder,
      // Never carried over from a previous quote — always the car's current listing price.
      sellingPrice: car?.sellingPrice ?? 0,
      insurance: prev?.insurance ?? (loMatchesCar ? lo?.insurance : undefined) ?? 0,
      bankProduct: prev?.bankProduct ?? (loMatchesCar ? lo?.bankProduct : undefined) ?? 0,
      bankProductItems: prev?.bankProductItems ?? (approvedCase?.bankProducts?.map(bp => ({ label: bp.name, amount: bp.amount })) ?? []),
      additionalItems: prev?.additionalItems ?? (loMatchesCar ? lo?.additionalItems : undefined) ?? [],
      discount: prev?.discount ?? (loMatchesCar ? lo?.discount : undefined) ?? 0,
      bookingFee: c.bookingFee ?? prev?.bookingFee ?? 0,
      approvedBank: approvedApp?.bank ?? bankName ?? (c.loanWorkOrder?.bank ?? ''),
      loanAmount: bankAmount ?? approvedCase?.approvedAmount ?? approvedApp?.approvedAmount ?? c.loanWorkOrder?.loanAmount ?? (loMatchesCar ? lo?.requestedLoanAmount : undefined) ?? 0,
      customerName: prev?.customerName ?? c.name,
      customerIc: prev?.customerIc ?? c.ic ?? '',
      customerPhone: prev?.customerPhone ?? c.phone,
      customerEmail: prev?.customerEmail ?? c.email ?? '',
      customerAddress: prev?.customerAddress ?? '',
      hasTradeIn: prev?.hasTradeIn ?? (loMatchesCar ? lo?.hasTradeIn : undefined) ?? false,
      tradeInPhotos: prev?.tradeInPhotos ?? [],
      greenCardPhoto: prev?.greenCardPhoto ?? '',
      tradeInPlate: prev?.tradeInPlate ?? (loMatchesCar ? lo?.tradeInPlate : undefined) ?? '',
      tradeInMake: prev?.tradeInMake ?? (loMatchesCar ? lo?.tradeInMake : undefined) ?? '',
      tradeInModel: prev?.tradeInModel ?? (loMatchesCar ? lo?.tradeInModel : undefined) ?? '',
      tradeInVariant: prev?.tradeInVariant ?? (loMatchesCar ? lo?.tradeInVariant : undefined) ?? '',
      tradeInPrice: prev?.tradeInPrice ?? (loMatchesCar ? lo?.tradeInPrice : undefined) ?? 0,
      settlementFigure: prev?.settlementFigure ?? (loMatchesCar ? lo?.settlementFigure : undefined) ?? 0,
    });
    setWorkOrderCarId(carIdOverride ?? c.interestedCarId ?? '');
    setWorkOrderCustomer(c);
    setWorkOrderType('loan');
    setDetailLead(null);
  };

  const handleLoanWoSubmit = () => {
    if (!workOrderCustomer) return;
    const car = getCar(workOrderCarId);
    if (!saveWoIntro(car)) return;
    // Selling price is never hand-typed — it always tracks the car's current listing price.
    const sellingPrice = car?.sellingPrice ?? 0;
    const bpTotal = woForm.bankProductItems.reduce((s, x) => s + (x.amount || 0), 0);
    const additionalTotal = woForm.additionalItems.reduce((s, x) => s + (x.amount || 0), 0);
    const totalFinalDeal = sellingPrice + woForm.insurance + bpTotal + additionalTotal - woForm.discount;
    const hasDiscount = woForm.discount > 0;

    const loanWorkOrder: LoanWorkOrder = {
      carId: workOrderCarId,
      bank: woForm.approvedBank,
      loanAmount: woForm.loanAmount,
      sellingPrice,
      insurance: woForm.insurance,
      bankProduct: bpTotal,
      bankProductItems: woForm.bankProductItems,
      additionalItems: woForm.additionalItems,
      bookingFee: woForm.bookingFee,
      discount: woForm.discount,
      customerName: woForm.customerName,
      customerIc: woForm.customerIc,
      customerPhone: woForm.customerPhone,
      customerEmail: woForm.customerEmail,
      customerAddress: woForm.customerAddress,
      hasTradeIn: woForm.hasTradeIn,
      tradeInMode: woForm.tradeInMode,
      tradeInPhotos: woForm.tradeInPhotos,
      greenCardPhoto: woForm.greenCardPhoto,
      tradeInPlate: woForm.tradeInPlate,
      tradeInMake: woForm.tradeInMake,
      tradeInModel: woForm.tradeInModel,
      tradeInVariant: woForm.tradeInVariant,
      tradeInYear: woForm.tradeInYear,
      tradeInColour: woForm.tradeInColour,
      tradeInMileage: woForm.tradeInMileage,
      tradeInCondition: woForm.tradeInCondition,
      tradeInPrice: woForm.tradeInPrice,
      settlementFigure: woForm.settlementFigure,
      submittedBy: currentUser?.name ?? '',
      createdAt: new Date().toISOString(),
    };

    const storeUpdateCar2 = useStore.getState().updateCar;

    if (workOrderIsEdit) {
      updateCustomer(workOrderCustomer.id, {
        dealPrice: totalFinalDeal,
        loanWorkOrder,
        lastActionAt: new Date().toISOString(),
      });
      if (car?.finalDeal) {
        storeUpdateCar2(car.id, {
          finalDeal: {
            ...car.finalDeal,
            dealPrice: totalFinalDeal,
            approvalStatus: hasDiscount ? 'pending' : 'approved',
            approvedBy: hasDiscount ? undefined : currentUser?.name,
            approvedAt: hasDiscount ? undefined : new Date().toISOString(),
          },
        });
      }
      setWorkOrderIsEdit(false);
      setWorkOrderCustomer(null);
      return;
    }

    // Auto-cancel remaining submitted banks (not the winning one)
    const cancelledApps = (workOrderCustomer.loanApplications ?? []).map(app =>
      app.bank === woForm.approvedBank
        ? app
        : app.status === 'submitted'
          ? { ...app, status: 'cancelled' as const, rejectionReason: 'Deal confirmed with another bank' }
          : app
    );

    updateCustomer(workOrderCustomer.id, {
      dealType: 'loan',
      interestedCarId: workOrderCarId,
      dealPrice: totalFinalDeal,
      loanStatus: 'approved',
      loanWorkOrder,
      loanApplications: cancelledApps,
      bookingFee: woForm.bookingFee || workOrderCustomer.bookingFee,
      lastActionAt: new Date().toISOString(),
    });

    if (car) {
      storeUpdateCar2(car.id, {
        status: 'deal_pending',
        finalDeal: {
          submittedBy: currentUser?.name ?? '',
          submittedAt: new Date().toISOString(),
          dealPrice: totalFinalDeal,
          bank: woForm.approvedBank,
          approvalStatus: hasDiscount ? 'pending' : 'approved',
          approvedBy: hasDiscount ? undefined : currentUser?.name,
          approvedAt: hasDiscount ? undefined : new Date().toISOString(),
        },
      });
    }
    createTradeInCar(car, loanWorkOrder, woForm.customerName || workOrderCustomer.name);

    setWorkOrderCustomer(null);
  };

  const IN_FLIGHT_CASE_STATUSES_LIST = ['pending', 'under_review', 'need_more_info', 'appeal'];

  // Per-case Change Car — click behavior depends on where the case stands with the bank.
  const handleCaseChangeCarClick = (lc: LoanCase) => {
    if (!lc.carSoldAlert && IN_FLIGHT_CASE_STATUSES_LIST.includes(lc.status)) {
      setCarPickerConfirmCaseId(lc.id);
      return;
    }
    setCarPickerCaseId(lc.id);
    setCarPickerSearch('');
  };

  // Statuses that count as a "live" submission for duplicate detection — mirrors
  // LoanSubmitModal's banksAlreadySubmitted so the two stay in sync.
  const DUPLICATE_CASE_STATUSES = ['pending', 'under_review', 'approved', 'need_more_info', 'appeal'];

  // Duplicate bank submissions happen (double-tap, retry after a flaky save, etc.) — this
  // keeps the chosen case untouched and cancels the sibling duplicates, logging why on each.
  const handleKeepThisCase = (keepId: string, siblingIds: string[]) => {
    const now = new Date().toISOString();
    siblingIds.forEach(id => {
      updateLoanCase(id, { status: 'cancelled' });
      addLoanCaseActivity({
        id: generateId(),
        caseId: id,
        userId: currentUser?.id ?? '',
        userName: currentUser?.name ?? '',
        userRole: currentUser?.role ?? '',
        type: 'status_change',
        content: 'Auto-cancelled — duplicate submission to this bank; another case was kept instead.',
        newStatus: 'cancelled',
        createdAt: now,
      });
    });
    addLoanCaseActivity({
      id: generateId(),
      caseId: keepId,
      userId: currentUser?.id ?? '',
      userName: currentUser?.name ?? '',
      userRole: currentUser?.role ?? '',
      type: 'remark',
      content: `Kept as the single active case for this bank — ${siblingIds.length} duplicate submission${siblingIds.length > 1 ? 's' : ''} cancelled.`,
      createdAt: now,
    });
  };

  // A car was picked for a given case — for closed cases (rejected/cancelled/withdrawn)
  // routes to a resubmit confirm instead, since reusing a closed case's car reference isn't
  // the same as reopening it. For approved/in-flight cases, nothing commits yet: it opens the
  // mandatory re-price form so the deal numbers always get confirmed against the new car.
  const handleCasePickCar = (lc: LoanCase, newCarId: string) => {
    if (['rejected', 'cancelled', 'withdrawn'].includes(lc.status)) {
      setCarPickerCaseId(null);
      setCarPickerResubmitCaseId({ caseId: lc.id, carId: newCarId });
      return;
    }

    const customer = customers.find(c => c.id === lc.customerId);
    const newCar = getCar(newCarId);
    const wo = customer?.loanWorkOrder ?? customer?.cashWorkOrder;
    const lo = customer?.loanOrder;
    // Pre-fill from whatever numbers already exist so this isn't a blank form every time —
    // but selling price always defaults to the NEW car's price, never the old one.
    setCarChangeForm({
      sellingPrice: newCar?.sellingPrice ?? 0,
      insurance: wo?.insurance ?? lo?.insurance ?? 0,
      bankProduct: wo?.bankProduct ?? lo?.bankProduct ?? 0,
      discount: wo?.discount ?? lo?.discount ?? 0,
      additionalItems: wo?.additionalItems ?? lo?.additionalItems ?? [],
    });
    setCarPickerCaseId(null);
    setCarPickerConfirmCaseId(null);
    setCarPickerSearch('');
    setCarChangePending({ lc, newCarId });
  };

  // Commits a pending car change once the mandatory re-price form is filled in — this is
  // the only place that actually relinks a case's car, so pricing can never silently
  // carry forward from a car that's no longer selected.
  const commitCarChange = () => {
    if (!carChangePending) return;
    const { lc, newCarId } = carChangePending;
    const form = carChangeForm;
    // Never taken from the form — always the new car's current listing price.
    const sellingPrice = getCar(newCarId)?.sellingPrice ?? 0;
    const additionalTotal = form.additionalItems.reduce((s, x) => s + (x.amount || 0), 0);
    const newDealTotal = sellingPrice + form.insurance + form.bankProduct + additionalTotal - form.discount;
    const flaggedAt = new Date().toISOString();
    const customer = customers.find(c => c.id === lc.customerId);

    if (lc.status === 'approved') {
      const newCar = getCar(newCarId);
      const oldCarForLog = getCar(lc.carId ?? '');
      // Log what this case used to say before overwriting it, so a salesman can still see
      // the previous approval later — then just replace the car and amount on this same case.
      addLoanCaseActivity({
        id: generateId(), caseId: lc.id, userId: currentUser?.id ?? '', userName: currentUser?.name ?? '', userRole: currentUser?.role ?? '',
        type: 'remark',
        content: `Car changed from ${oldCarForLog ? `${oldCarForLog.year} ${oldCarForLog.make} ${oldCarForLog.model}` : 'previous unit'} (was ${formatRM(lc.loanAmount)}) to ${newCar ? `${newCar.year} ${newCar.make} ${newCar.model}` : 'new unit'} (now ${formatRM(newDealTotal)}).`,
        createdAt: flaggedAt,
      });
      updateLoanCase(lc.id, { carId: newCarId, loanAmount: newDealTotal, carSoldAlert: undefined });

      const currentDealCarId = customer?.loanWorkOrder?.carId ?? customer?.cashWorkOrder?.carId;
      // Only touch the confirmed deal/car statuses if this case is the one the customer's
      // live work order is actually built on — otherwise it's just one of several approved
      // offers and shouldn't move any car status.
      if (customer && currentDealCarId && currentDealCarId === lc.carId) {
        const oldCar = getCar(currentDealCarId);
        const storeUpdateCar = useStore.getState().updateCar;
        if (customer.loanWorkOrder) {
          updateCustomer(customer.id, { interestedCarId: newCarId, loanWorkOrder: { ...customer.loanWorkOrder, carId: newCarId, sellingPrice: sellingPrice, insurance: form.insurance, bankProduct: form.bankProduct, discount: form.discount, additionalItems: form.additionalItems }, dealPrice: newDealTotal, lastActionAt: flaggedAt });
        } else if (customer.cashWorkOrder) {
          updateCustomer(customer.id, { interestedCarId: newCarId, cashWorkOrder: { ...customer.cashWorkOrder, carId: newCarId, sellingPrice: sellingPrice, insurance: form.insurance, bankProduct: form.bankProduct, discount: form.discount, additionalItems: form.additionalItems }, dealPrice: newDealTotal, lastActionAt: flaggedAt });
        } else {
          // No work order committed yet, but this is still the customer's live interested
          // car — stash the confirmed numbers as a Loan Order so Confirm Deal picks them up.
          updateCustomer(customer.id, {
            interestedCarId: newCarId,
            loanOrder: { carId: newCarId, sellingPrice: sellingPrice, insurance: form.insurance, bankProduct: form.bankProduct, discount: form.discount, additionalItems: form.additionalItems, requestedLoanAmount: newDealTotal, hasTradeIn: customer.loanOrder?.hasTradeIn ?? false, submittedBy: currentUser?.name ?? '', createdAt: flaggedAt },
            lastActionAt: flaggedAt,
          });
        }
        // Release the old car — unless it turned out to already belong to someone else's completed sale
        if (oldCar && oldCar.status !== 'delivered' && oldCar.status !== 'sold') {
          storeUpdateCar(oldCar.id, { status: 'available', finalDeal: undefined });
        }
        if (newCar) {
          storeUpdateCar(newCarId, {
            status: 'deal_pending',
            finalDeal: {
              submittedBy: currentUser?.name ?? '',
              submittedAt: flaggedAt,
              dealPrice: newDealTotal,
              bank: customer.loanWorkOrder?.bank ?? 'Cash',
              approvalStatus: 'approved',
              approvedBy: currentUser?.name,
              approvedAt: flaggedAt,
            },
          });
        }
      } else if (customer) {
        // Not the customer's live deal car — still stash a fresh Loan Order snapshot for
        // this case's new car, so a later Confirm Deal on THIS case prices correctly.
        updateCustomer(customer.id, {
          loanOrder: { carId: newCarId, sellingPrice: sellingPrice, insurance: form.insurance, bankProduct: form.bankProduct, discount: form.discount, additionalItems: form.additionalItems, requestedLoanAmount: newDealTotal, hasTradeIn: customer.loanOrder?.hasTradeIn ?? false, submittedBy: currentUser?.name ?? '', createdAt: flaggedAt },
          lastActionAt: flaggedAt,
        });
      }
    } else {
      // In-flight with the bank: nothing approved yet, so just relink and leave a note
      // for the banker rather than a follow-up task. Still keep interestedCarId in sync
      // with the case's car, and stash the confirmed numbers as a Loan Order so Confirm
      // Deal never falls back to a stale snapshot from the old car.
      updateLoanCase(lc.id, { carId: newCarId, carSoldAlert: undefined });
      const newCar = getCar(newCarId);
      if (customer) {
        updateCustomer(customer.id, {
          ...(customer.interestedCarId === lc.carId ? { interestedCarId: newCarId } : {}),
          loanOrder: { carId: newCarId, sellingPrice: sellingPrice, insurance: form.insurance, bankProduct: form.bankProduct, discount: form.discount, additionalItems: form.additionalItems, requestedLoanAmount: newDealTotal, hasTradeIn: customer.loanOrder?.hasTradeIn ?? false, submittedBy: currentUser?.name ?? '', createdAt: flaggedAt },
          lastActionAt: flaggedAt,
        });
      }
      addLoanCaseActivity({
        id: generateId(),
        caseId: lc.id,
        userId: currentUser?.id ?? '',
        userName: currentUser?.name ?? '',
        userRole: currentUser?.role ?? '',
        type: 'remark',
        content: `Car changed to ${newCar ? `${newCar.year} ${newCar.make} ${newCar.model}` : 'a different unit'} while this case was with the bank. Re-priced at ${formatRM(sellingPrice)}.`,
        createdAt: flaggedAt,
      });
    }

    setCarChangePending(null);
  };

  // Creates a fresh pending case on the new car for a closed (rejected/cancelled/withdrawn)
  // case — the old one stays untouched as accurate history of what was actually rejected.
  const handleCaseResubmitConfirm = () => {
    if (!carPickerResubmitCaseId) return;
    const lc = loanCases.find(x => x.id === carPickerResubmitCaseId.caseId);
    if (!lc) return;
    addLoanCase({
      id: generateId(),
      customerId: lc.customerId,
      carId: carPickerResubmitCaseId.carId,
      salesmanId: currentUser?.id ?? lc.salesmanId,
      bankerId: lc.bankerId,
      bankerName: lc.bankerName,
      bank: lc.bank,
      loanAmount: lc.loanAmount,
      status: 'pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    setCarPickerResubmitCaseId(null);
  };

  // Early-stage direct car swap — for leads with no bank case yet, nothing else to keep in sync.
  const handleEarlyStagePickCar = (customerId: string, newCarId: string) => {
    updateCustomer(customerId, { interestedCarId: newCarId, lastActionAt: new Date().toISOString() });
    setEarlyStagePickerCustomerId(null);
    setEarlyStagePickerSearch('');
  };

  const handleLouUpdateSubmit = (lc: LoanCase) => {
    const amount = Number(louUpdateForm.amount);
    if (!amount) return;
    updateLoanCase(lc.id, {
      loanAmount: amount,
      approvedAmount: amount,
      interestRate: louUpdateForm.rate ? Number(louUpdateForm.rate) : lc.interestRate,
      tenure: louUpdateForm.tenure ? Number(louUpdateForm.tenure) : lc.tenure,
      carChangeFollowUp: undefined,
    });
    setLouUpdateCaseId(null);
    setLouUpdateForm({ amount: '', rate: '', tenure: '' });
  };

  const unreadCustomerIds = useMemo(() =>
    new Set(notifications.filter(n => !n.isRead && n.referenceId).map(n => n.referenceId!)),
    [notifications]
  );
  const leadsUnreadCount    = useMemo(() => myCustomers.filter(c => !c.cashWorkOrder && !c.loanWorkOrder && c.leadStatus !== 'loan_submitted' && !c.isDead && !c.isTrashed && c.dealType !== 'cash' && unreadCustomerIds.has(c.id)).length, [myCustomers, unreadCustomerIds]);
  const cashUnreadCount     = useMemo(() => myCustomers.filter(c => c.dealType === 'cash' && !c.cashWorkOrder && !c.isDead && !c.isTrashed && unreadCustomerIds.has(c.id)).length, [myCustomers, unreadCustomerIds]);
  const loanUnreadCount     = useMemo(() => myCustomers.filter(c => !c.cashWorkOrder && !c.loanWorkOrder && c.leadStatus === 'loan_submitted' && !c.isTrashed && unreadCustomerIds.has(c.id)).length, [myCustomers, unreadCustomerIds]);
  const confirmedUnreadCount = useMemo(() => myCustomers.filter(c => !c.isTrashed && !!(c.cashWorkOrder || c.loanWorkOrder) && unreadCustomerIds.has(c.id)).length, [myCustomers, unreadCustomerIds]);

  // Which board the Kanban view is showing: a director/admin picking a specific
  // salesperson browses that salesperson's own board (read-only); everyone else
  // (and a director who hasn't picked anyone) sees their own.
  const viewingOthersBoard = isDirectorLevel && !['all', 'own'].includes(directorView);
  const boardUserId = viewingOthersBoard ? directorView : currentUser!.id;
  // Tracked so the board shows a loading state instead of a flash of empty
  // columns while the freshly-picked salesperson's board is still in flight —
  // that flash otherwise reads as "their board got wiped", which it isn't.
  const [boardLoading, setBoardLoading] = useState(false);
  useEffect(() => {
    if (!(boardView && viewingOthersBoard)) { setBoardLoading(false); return; }
    let cancelled = false;
    setBoardLoading(true);
    loadKanbanColumnsForUser(boardUserId).finally(() => { if (!cancelled) setBoardLoading(false); });
    return () => { cancelled = true; };
  }, [boardView, viewingOthersBoard, boardUserId]);

  // Directors/admins get Salesman Board as the primary top-level switch — Leads/
  // Cash/Loan/Confirmed are sub-navigation that only makes sense once "All List"
  // is picked, so it nests underneath instead of competing for top billing.
  const showListSubNav = !isDirectorLevel || isShareHolder || !boardView;

  return (
    <div className="space-y-5">
      {isDirectorLevel && !isShareHolder && (
        <div className="flex gap-2 items-center flex-wrap">
          <div className="flex items-center bg-[#0F0E0C] border border-obsidian-400/50 rounded-lg p-0.5">
            <button
              onClick={() => {
                if (['all', 'own'].includes(directorView)) {
                  const firstSales = salespeople.find(u => u.role === 'salesperson');
                  if (firstSales) setDirectorView(firstSales.id);
                }
                setBoardView(true);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all duration-200 flex items-center gap-1.5 ${
                boardView ? 'bg-gold-500/15 text-gold-400' : 'text-gray-500 hover:text-gray-300'
              }`}
            >
              <Columns size={12} />Salesman Board
            </button>
            <button
              onClick={() => { setBoardView(false); setDirectorView('all'); }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all duration-200 ${
                !boardView ? 'bg-gold-500/15 text-gold-400' : 'text-gray-500 hover:text-gray-300'
              }`}
            >
              All List
            </button>
          </div>

          {/* Salesman picker — only meaningful once a board is showing */}
          <select
            value={['all', 'own'].includes(directorView) ? '' : directorView}
            onChange={e => { setDirectorView(e.target.value); setBoardView(true); }}
            className={`input text-xs py-1.5 px-3 rounded-lg border-gold-500/40 text-gold-400 bg-gold-500/10 transition-opacity duration-200 ${
              boardView ? 'opacity-100' : 'opacity-0 pointer-events-none w-0 px-0 border-0'
            }`}
          >
            <option value="" disabled>Pick a salesperson…</option>
            {salespeople.filter(u => u.role === 'salesperson').map(u => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
        </div>
      )}

      {showListSubNav && (<div className="flex items-center justify-between">
        <div className="flex items-center gap-1 bg-card-gradient border border-obsidian-400/70 rounded-xl shadow-card p-1">
          <button
            onClick={() => { setTab('leads'); setStatusFilter('all'); setCarGroupFilter('all'); setCarIdFilter('all'); setSearch(''); setBoardView(isSalesperson); }}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-1 ${tab === 'leads' ? 'bg-gold-500 text-white shadow' : 'text-gray-400 hover:text-white'}`}
          >
            Leads
            <span className={`text-xs px-1.5 py-0.5 rounded-full ${tab === 'leads' ? 'bg-white/20' : 'bg-[#2C2415]'}`}>{myCustomers.filter(c => !c.cashWorkOrder && !c.loanWorkOrder && c.leadStatus !== 'loan_submitted' && !c.isDead && !c.isTrashed && c.dealType !== 'cash').length}</span>
            {leadsUnreadCount > 0 && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />}
          </button>
          <button
            onClick={() => { setTab('cash'); setStatusFilter('all'); setSearch(''); setBoardView(false); }}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-1 ${tab === 'cash' ? 'bg-green-500 text-white shadow' : 'text-gray-400 hover:text-white'}`}
          >
            Cash <span className={`text-xs px-1.5 py-0.5 rounded-full ${tab === 'cash' ? 'bg-white/20' : 'bg-[#2C2415]'}`}>{myCustomers.filter(c => c.dealType === 'cash' && !c.cashWorkOrder && !c.isDead && !c.isTrashed).length}</span>
            {cashUnreadCount > 0 && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />}
          </button>
          <button
            onClick={() => { setTab('loan'); setStatusFilter('all'); setCarGroupFilter('all'); setCarIdFilter('all'); setLoanBankFilter('all'); setSearch(''); setBoardView(isSalesperson); }}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-1 ${tab === 'loan' ? 'bg-purple-500 text-white shadow' : 'text-gray-400 hover:text-white'}`}
          >
            Loan <span className={`text-xs px-1.5 py-0.5 rounded-full ${tab === 'loan' ? 'bg-white/20' : 'bg-[#2C2415]'}`}>{myCustomers.filter(c => !c.cashWorkOrder && !c.loanWorkOrder && c.leadStatus === 'loan_submitted' && !c.isTrashed).length}</span>
            {loanUnreadCount > 0 && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />}
          </button>
          <button
            onClick={() => { setTab('confirmed'); setStatusFilter('all'); setSearch(''); setBoardView(false); }}
            className={`px-5 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-1 ${tab === 'confirmed' ? 'bg-violet-500 text-white shadow' : 'text-gray-400 hover:text-white'}`}
          >
            Confirmed <span className={`text-xs px-1.5 py-0.5 rounded-full ${tab === 'confirmed' ? 'bg-white/20' : 'bg-[#2C2415]'}`}>{myCustomers.filter(c => !c.isTrashed && !!(c.cashWorkOrder || c.loanWorkOrder)).length}</span>
            {confirmedUnreadCount > 0 && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />}
          </button>
          <button
            onClick={() => { setTab('bin'); setStatusFilter('all'); setSearch(''); setBoardView(false); }}
            className={`px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-1.5 ${tab === 'bin' ? 'bg-red-500/80 text-white shadow' : 'text-gray-400 hover:text-white'}`}
            title="Rejected / Trashed Cases"
          >
            <Trash2 size={14} />
          </button>
          {!isShareHolder && !isDirectorLevel && (
            <button
              onClick={() => setBoardView(v => !v)}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-1.5 ${boardView ? 'bg-gold-500 text-white shadow' : 'text-gray-400 hover:text-white'}`}
              title="My Board — personal drag-and-drop Kanban view"
            >
              <Columns size={14} />
              <span className="hidden sm:inline">My Board</span>
            </button>
          )}
        </div>
        {tab === 'leads' && !isShareHolder && (
          <button onClick={openAdd} className="flex items-center gap-2 btn-gold px-4 py-2.5 rounded-lg text-sm">
            <Plus size={16} />New Lead
          </button>
        )}
      </div>)}


      {!boardView && tab === 'leads' && (<>
        {/* Status filter pills */}
        <div className="flex gap-1.5 flex-wrap">
          {LEAD_STAGES.map(s => {
            const count = statusCounts[s] ?? 0;
            const isActive = statusFilter === s;
            const label = s === 'all' ? 'All' : LEAD_STATUS_LABELS[s as Customer['leadStatus']];
            const activeCls =
              s === 'all'           ? 'bg-white/10 border-white/20 text-white' :
              s === 'contacted'     ? 'bg-blue-500/15 border-blue-500/40 text-blue-400' :
              s === 'test_drive'    ? 'bg-yellow-500/15 border-yellow-500/40 text-yellow-400' :
              s === 'follow_up'     ? 'bg-amber-500/15 border-amber-500/40 text-amber-400' :
                                      'bg-green-500/15 border-green-500/40 text-green-400';
            return (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-all ${
                  isActive ? activeCls : 'bg-[#0F0E0C] border-obsidian-400/40 text-gray-500 hover:text-gray-300 hover:border-obsidian-400/60'
                }`}
              >
                {label}
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${isActive ? 'bg-black/20' : 'bg-obsidian-600/60 text-gray-600'}`}>{count}</span>
              </button>
            );
          })}
        </div>

        {/* Search + source filter */}
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Search by name or phone..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="flex-1 input rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors"
          />
          <select
            value={carGroupFilter}
            onChange={e => { setCarGroupFilter(e.target.value as typeof carGroupFilter); setCarIdFilter('all'); }}
            className="input rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors"
          >
            <option value="all">All Cars</option>
            <option value="in_stock">In Stock</option>
            <option value="incoming">Incoming</option>
            <option value="pending_delivery">Pending Delivery</option>
            <option value="sold">Sold</option>
          </select>
          {carGroupFilter !== 'all' && (
            <select
              value={carIdFilter}
              onChange={e => setCarIdFilter(e.target.value)}
              className="input rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors"
            >
              <option value="all">Car Model</option>
              {carsInGroup.map(c => (
                <option key={c.id} value={c.id}>{c.year} {c.make} {c.model}</option>
              ))}
            </select>
          )}
          {(statusFilter !== 'all' || carGroupFilter !== 'all' || search) && (
            <button
              onClick={() => { setStatusFilter('all'); setCarGroupFilter('all'); setCarIdFilter('all'); setSearch(''); }}
              className="px-3 py-2.5 text-xs text-gray-500 hover:text-white border border-obsidian-400/60 hover:border-[#3C321E] rounded-lg transition-colors whitespace-nowrap"
            >
              Clear
            </button>
          )}
        </div>

        {/* Leads list */}
        {leadsFiltered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Users size={40} className="text-gray-600 mb-3" />
            <p className="text-gray-400">No leads found</p>
          </div>
        ) : (
          <div className="bg-card-gradient border border-obsidian-400/70 rounded-xl shadow-card divide-y divide-obsidian-400/60 overflow-hidden">
            {leadsFiltered.map(c => {
              const stale = isStale(c);
              const car = getCar(c.interestedCarId);

              const followUpInfo = (() => {
                if (!c.followUpDate) return null;
                const today = new Date(); today.setHours(0, 0, 0, 0);
                const target = new Date(c.followUpDate + 'T00:00:00');
                const diff = Math.round((target.getTime() - today.getTime()) / 86400000);
                if (diff < 0) return { label: `Overdue ${Math.abs(diff)}d`, urgent: true };
                if (diff === 0) return { label: 'Follow up today', urgent: true };
                if (diff === 1) return { label: 'Follow up tomorrow', urgent: false };
                return { label: `Follow up in ${diff}d`, urgent: false };
              })();

              const unreadNotifs = notifications.filter(n => n.referenceId === c.id && !n.isRead);
              const hasUnread = unreadNotifs.length > 0;
              const latestUnread = unreadNotifs[0] ?? null;
              return (
                <div
                  key={c.id}
                  className={`px-4 py-4 hover:bg-obsidian-700/30 transition-colors cursor-pointer ${stale ? 'border-l-[3px] border-l-red-500/60 bg-red-500/[0.03]' : hasUnread ? 'border-l-[3px] border-l-red-500 bg-red-500/[0.03]' : ''}`}
                  onClick={() => { setDetailLead(c); markNotificationsReadByRef(c.id); }}
                >
                  {/* Row 1: Name + status pill */}
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span className="text-white text-sm font-semibold">{c.name}</span>
                      {stale && (
                        <span className="flex items-center gap-0.5 text-[10px] text-red-400">
                          <Clock size={9} />{getDaysSinceAction(c)}d stale
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(() => {
                        const bookingFee = c.bookingFee ?? c.loanWorkOrder?.bookingFee ?? c.cashWorkOrder?.bookingFee;
                        return bookingFee ? (
                          <span className="flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-emerald-500/15 border-emerald-500/30 text-emerald-400">
                            <Banknote size={10} />Booked
                          </span>
                        ) : null;
                      })()}
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                        c.leadStatus === 'contacted'      ? 'bg-blue-500/15 border-blue-500/30 text-blue-400' :
                        c.leadStatus === 'test_drive'     ? 'bg-yellow-500/15 border-yellow-500/30 text-yellow-400' :
                        c.leadStatus === 'follow_up'      ? 'bg-gold-500/15 border-gold-500/30 text-gold-400' :
                                                            'bg-green-500/15 border-green-500/30 text-green-400'
                      }`}>{LEAD_STATUS_LABELS[c.leadStatus]}</span>
                    </div>
                  </div>

                  {/* Info: phone · source · salesman · car */}
                  <div className="flex items-center gap-1 flex-wrap text-xs text-gray-500 mb-1.5">
                    <span>{c.phone}</span>
                    <span className="text-gray-700">·</span>
                    <span>{SOURCE_LABELS[c.source]}</span>
                    {isDirectorLevel && <><span className="text-gray-700">·</span><span className="hidden lg:inline">{getSalesName(c.assignedSalesId)}</span></>}
                    {car && (
                      <>
                        <span className="text-gray-700">·</span>
                        <span className="text-gray-400">{car.year} {car.make} {car.model}{car.variant ? ` ${car.variant}` : ''}</span>
                        {car.carPlate && <span className="font-mono text-[10px] text-gray-600">{car.carPlate}</span>}
                      </>
                    )}
                  </div>

                  {/* Row 4: Follow-up countdown */}
                  {followUpInfo && (
                    <div className={`flex items-center gap-1 text-[11px] mb-2 font-medium ${followUpInfo.urgent ? 'text-orange-400' : 'text-gray-500'}`}>
                      <CalendarCheck size={10} />
                      {followUpInfo.label}
                    </div>
                  )}

                  {/* Row 5: Remark input */}
                  <input
                    type="text"
                    defaultValue={c.followUpRemark ?? ''}
                    onBlur={e => {
                      const val = e.target.value.trim();
                      if (val !== (c.followUpRemark ?? '')) {
                        updateCustomer(c.id, { followUpRemark: val || undefined });
                      }
                    }}
                    onClick={e => e.stopPropagation()}
                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    placeholder="Remark... (what to follow up?)"
                    className="w-full text-xs bg-transparent border-b border-obsidian-400/40 hover:border-obsidian-400/70 focus:border-gold-500/60 text-gray-400 placeholder-gray-700 focus:text-gray-200 outline-none py-1 transition-colors"
                  />

                  {/* Quick actions */}
                  <div className="flex items-center gap-2 mt-2.5" onClick={e => e.stopPropagation()}>
                    <button onClick={() => handleWhatsApp(c.phone, c.name)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-green-400 bg-green-500/10 hover:bg-green-500/20 border border-green-500/20 hover:border-green-500/40 rounded-lg transition-colors font-medium touch-manipulation">
                      <MessageCircle size={13} />WA
                    </button>
                    {(() => {
                      const inList = !!c.followUpDate;
                      return (
                        <button
                          onClick={() => updateCustomer(c.id, { followUpDate: inList ? undefined : todayStr })}
                          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg transition-colors font-medium touch-manipulation border ${
                            inList ? 'text-yellow-400 bg-yellow-500/15 border-yellow-500/30' : 'text-gray-500 bg-obsidian-700/40 border-obsidian-500/30 hover:text-yellow-400 hover:bg-yellow-500/10 hover:border-yellow-500/30'
                          }`}
                        >
                          <CalendarCheck size={13} />
                          {inList ? 'In List' : 'Follow Up'}
                        </button>
                      );
                    })()}
                    {!isShareHolder && (
                      <div className="ml-auto">
                        <button
                          onClick={() => setOpenMenuId(openMenuId === c.id ? null : c.id)}
                          className={`p-2 rounded-lg transition-colors touch-manipulation ${openMenuId === c.id ? 'text-white bg-obsidian-600/60' : 'text-gray-600 hover:text-gray-300 hover:bg-obsidian-600/60'}`}
                        >
                          <MoreVertical size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                  {!isShareHolder && openMenuId === c.id && (
                    <div className="flex gap-1.5 mt-1.5" onClick={e => e.stopPropagation()}>
                      <button onClick={() => { openEdit(c); setOpenMenuId(null); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-gray-300 bg-obsidian-700/60 border border-obsidian-500/30 rounded-lg transition-colors touch-manipulation">
                        <Edit2 size={12} />Edit
                      </button>
                      <button onClick={() => { updateCustomer(c.id, { isTrashed: true, trashedAt: new Date().toISOString() }); setOpenMenuId(null); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg transition-colors touch-manipulation">
                        <Trash2 size={12} />Bin
                      </button>
                    </div>
                  )}
                  {latestUnread && (
                    <div className="flex items-center gap-2 mt-2 pt-2 border-t border-red-500/20">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                      <span className="text-red-300 text-xs truncate">{latestUnread.title}{latestUnread.body ? ` — ${latestUnread.body}` : ''}</span>
                      {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 text-red-400 text-[10px] font-bold">+{unreadNotifs.length - 1}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Dead Leads section */}
        {deadLeads.length > 0 && (
          <details className="group">
            <summary className="flex items-center gap-2 px-1 py-2 text-gray-600 hover:text-gray-400 cursor-pointer text-xs font-medium select-none list-none">
              <Skull size={13} />
              Dead Leads ({deadLeads.length})
              <span className="ml-auto text-gray-700 group-open:rotate-90 transition-transform">›</span>
            </summary>
            <div className="bg-card-gradient border border-obsidian-400/40 rounded-xl shadow-card divide-y divide-obsidian-400/40 opacity-60">
              {deadLeads.map(c => (
                <div key={c.id} className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:opacity-80" onClick={() => setDetailLead(c)}>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-gray-400 text-sm font-medium line-through">{c.name}</span>
                      <span className="text-gray-600 text-xs">{c.phone}</span>
                    </div>
                    {(() => { const car = getCar(c.interestedCarId); return car ? (
                      <span className="text-gray-600 text-xs">{car.year} {car.make} {car.model}</span>
                    ) : null; })()}
                  </div>
                  <span className="text-gray-700 text-xs">
                    {c.deadAt ? new Date(c.deadAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' }) : ''}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}
      </>)}

      {!boardView && tab === 'cash' && (() => {
        const cashLeads = myCustomers.filter(c => c.dealType === 'cash' && !c.cashWorkOrder && !c.isDead && !c.isTrashed)
          .filter(c => !search || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search))
          .sort((a, b) => (b.lastActionAt ?? b.createdAt).localeCompare(a.lastActionAt ?? a.createdAt));
        return (
          <>
            <div className="flex gap-2">
              <input type="text" placeholder="Search cash leads..." value={search} onChange={e => setSearch(e.target.value)} className="flex-1 input rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors" />
            </div>
            {cashLeads.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <Banknote size={40} className="text-gray-600 mb-3" />
                <p className="text-gray-400">No cash leads yet</p>
                <p className="text-gray-600 text-xs mt-1">Tag a follow-up lead as "Cash" to add them here</p>
              </div>
            ) : (
              <div className="bg-card-gradient border border-obsidian-400/70 rounded-xl shadow-card divide-y divide-obsidian-400/60 overflow-hidden">
                {cashLeads.map(c => {
                  const car = getCar(c.interestedCarId);
                  const stale = isStale(c);
                  const unreadNotifs = notifications.filter(n => n.referenceId === c.id && !n.isRead);
                  const hasUnread = unreadNotifs.length > 0;
                  const latestUnread = unreadNotifs[0] ?? null;
                  return (
                    <div key={c.id} className={`px-4 py-4 hover:bg-obsidian-700/30 transition-colors cursor-pointer relative ${stale ? 'border-l-[3px] border-l-red-500/60 bg-red-500/[0.03]' : hasUnread ? 'border-l-[3px] border-l-red-500 bg-red-500/[0.03]' : ''}`}
                      onClick={() => { setDetailLead(c); setDetailTab('details'); markNotificationsReadByRef(c.id); }}>
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <span className="text-white text-sm font-semibold">{c.name}</span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 bg-green-500/10 border-green-500/30 text-green-400">Cash Buyer</span>
                      </div>
                      <div className="flex items-center gap-1 flex-wrap text-xs text-gray-500 mb-1.5">
                        <span>{c.phone}</span>
                        {car && <><span className="text-gray-700">·</span><span className="text-gray-400">{car.year} {car.make} {car.model}</span></>}
                      </div>
                      {c.followUpDate && (() => {
                        const today = new Date(); today.setHours(0,0,0,0);
                        const diff = Math.round((new Date(c.followUpDate + 'T00:00:00').getTime() - today.getTime()) / 86400000);
                        const label = diff < 0 ? `Overdue ${Math.abs(diff)}d` : diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : `In ${diff}d`;
                        return <p className={`text-xs mb-2 ${diff <= 0 ? 'text-red-400' : 'text-gray-500'}`}><CalendarCheck size={10} className="inline mr-1" />{label}</p>;
                      })()}
                      <div className="flex items-center gap-2 mt-2" onClick={e => e.stopPropagation()}>
                        <button onClick={() => handleWhatsApp(c.phone, c.name)} className="flex items-center gap-1.5 px-3 py-2 text-xs text-green-400 bg-green-500/10 hover:bg-green-500/20 border border-green-500/20 rounded-lg transition-colors font-medium touch-manipulation">
                          <MessageCircle size={13} />WA
                        </button>
                        {!isShareHolder && (
                          <button onClick={() => {
                            const interestedCar = cars.find(car => car.id === c.interestedCarId);
                            setLoanForm({ dealPrice: String(interestedCar?.sellingPrice ?? ''), carId: c.interestedCarId ?? '' });
                            setSidebarLead(c); setSidebarCashFlow(true); setSidebarView('car_select');
                          }} className="flex items-center gap-1.5 px-3 py-2 text-xs text-white bg-green-500 hover:bg-green-400 rounded-lg transition-colors font-semibold touch-manipulation">
                            <ClipboardList size={13} />Close Deal
                          </button>
                        )}
                        {!isShareHolder && (
                          <button
                            onClick={() => updateCustomer(c.id, { dealType: 'loan' })}
                            className="flex items-center gap-1.5 px-3 py-2 text-xs text-purple-400 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/20 rounded-lg transition-colors font-medium touch-manipulation"
                            title="Switch to Loan"
                          >
                            Switch to Loan
                          </button>
                        )}
                        {!isShareHolder && (
                          <div className="ml-auto">
                            <button
                              onClick={() => setOpenMenuId(openMenuId === c.id ? null : c.id)}
                              className={`p-2 rounded-lg transition-colors touch-manipulation ${openMenuId === c.id ? 'text-white bg-obsidian-600/60' : 'text-gray-600 hover:text-gray-300 hover:bg-obsidian-600/60'}`}
                            >
                              <MoreVertical size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                      {!isShareHolder && openMenuId === c.id && (
                        <div className="flex gap-1.5 mt-1.5" onClick={e => e.stopPropagation()}>
                          <button onClick={() => { updateCustomer(c.id, { dealType: undefined }); setOpenMenuId(null); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-orange-400 bg-orange-500/10 border border-orange-500/20 rounded-lg touch-manipulation"><RotateCcw size={12} />Remove Cash Tag</button>
                          <button onClick={() => { openEdit(c); setOpenMenuId(null); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-gray-300 bg-obsidian-700/60 border border-obsidian-500/30 rounded-lg touch-manipulation"><Edit2 size={12} />Edit</button>
                          <button onClick={() => { updateCustomer(c.id, { isTrashed: true, trashedAt: new Date().toISOString() }); setOpenMenuId(null); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg touch-manipulation"><Trash2 size={12} />Bin</button>
                        </div>
                      )}
                      {latestUnread && (
                        <div className="flex items-center gap-2 mt-2 pt-2 border-t border-red-500/20">
                          <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                          <span className="text-red-300 text-xs truncate">{latestUnread.title}{latestUnread.body ? ` — ${latestUnread.body}` : ''}</span>
                          {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 text-red-400 text-[10px] font-bold">+{unreadNotifs.length - 1}</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        );
      })()}

      {!boardView && tab === 'loan' && (<>
        {/* Loan search + filters */}
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Search..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="flex-1 min-w-0 input rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors"
          />
          <select
            value={loanBankFilter}
            onChange={e => setLoanBankFilter(e.target.value)}
            className="input rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors"
          >
            <option value="all">All Banks</option>
            {BANKS.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <select
            value={carGroupFilter}
            onChange={e => { setCarGroupFilter(e.target.value as typeof carGroupFilter); setCarIdFilter('all'); }}
            className="input rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors"
          >
            <option value="all">All Cars</option>
            <option value="in_stock">In Stock</option>
            <option value="incoming">Incoming</option>
            <option value="pending_delivery">Pending Delivery</option>
            <option value="sold">Sold</option>
          </select>
          {(carGroupFilter !== 'all' || loanBankFilter !== 'all' || search) && (
            <button onClick={() => { setCarGroupFilter('all'); setCarIdFilter('all'); setLoanBankFilter('all'); setSearch(''); }} className="px-3 py-2.5 text-xs text-gray-500 hover:text-white border border-obsidian-400/60 rounded-lg transition-colors whitespace-nowrap">Clear</button>
          )}
        </div>

        {/* Loan list */}
        {loanFiltered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Banknote size={40} className="text-gray-600 mb-3" />
            <p className="text-gray-400">No loan submissions yet</p>
            <p className="text-gray-600 text-xs mt-1">Leads move here automatically when marked as Loan Submitted</p>
          </div>
        ) : (
          <div className="bg-card-gradient border border-obsidian-400/70 rounded-xl shadow-card divide-y divide-obsidian-400/60 overflow-hidden">
            {loanFiltered.map(c => {
              const car = getCar(c.interestedCarId);
const hasApproved = c.loanApplications?.some(a => a.status === 'approved');

              const expiringApp = c.loanApplications?.find(a => {
                if (!a.approvedAt) return false;
                const daysLeft = 90 - Math.floor((Date.now() - new Date(a.approvedAt).getTime()) / 86400000);
                return daysLeft <= 20;
              });
              const expiringDays = expiringApp?.approvedAt
                ? 90 - Math.floor((Date.now() - new Date(expiringApp.approvedAt).getTime()) / 86400000)
                : null;

              const unreadNotifs = notifications.filter(n => n.referenceId === c.id && !n.isRead);
              const hasUnread = unreadNotifs.length > 0;
              const latestUnread = unreadNotifs[0] ?? null;
              return (
                <div key={c.id} className={hasUnread ? 'border-l-[3px] border-l-red-500 bg-red-500/[0.03]' : ''}>
                  {/* Expiry warning banner */}
                  {expiringApp && expiringDays !== null && (
                    <div className="flex items-center gap-2 px-4 py-2.5 bg-orange-500/10 border-b border-orange-500/20">
                      <AlertCircle size={13} className="text-orange-400 shrink-0" />
                      <span className="text-orange-400 text-xs font-medium">
                        {expiringApp.bank} approval expires in {expiringDays} day{expiringDays !== 1 ? 's' : ''} — complete Final Deal now
                      </span>
                    </div>
                  )}

                  {/* Main row */}
                  <div className="flex items-start gap-3 px-4 py-4 hover:bg-obsidian-700/30 transition-colors cursor-pointer" onClick={() => { setDetailLead(c); markNotificationsReadByRef(c.id); }}>
                    <div className="flex-1 min-w-0">
                      {/* Name + phone */}
                      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                        <span className="text-white text-sm font-semibold">{c.name}</span>
                        <span className="text-gray-500 text-xs hidden sm:inline">{c.phone}</span>
                        {isDirectorLevel && <span className="text-gray-600 text-xs hidden lg:inline">{getSalesName(c.assignedSalesId)}</span>}
                        {(() => {
                          const bookingFee = c.bookingFee ?? c.loanWorkOrder?.bookingFee ?? c.cashWorkOrder?.bookingFee;
                          return bookingFee ? (
                            <span className="flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-emerald-500/15 border-emerald-500/30 text-emerald-400">
                              <Banknote size={10} />Booked
                            </span>
                          ) : null;
                        })()}
                      </div>

                      {/* Car badge */}
                      {car && (
                        <div className="flex items-center gap-1.5 mb-2">
                          <Car size={10} className="text-gray-600 shrink-0" />
                          <span className="text-gray-400 text-xs font-medium">{car.year} {car.make} {car.model}{car.variant ? ` ${car.variant}` : ''}</span>
                          {car.carPlate && <span className="text-[10px] font-mono text-gray-500 bg-obsidian-700/50 px-1.5 py-0.5 rounded border border-obsidian-500/30">{car.carPlate}</span>}
                        </div>
                      )}

                      {/* Bank status chips — grouped by status */}
                      {!c.loanApplications?.length && c.loanStatus && c.loanStatus !== 'not_started' && (
                        <div className="flex items-center gap-1 mb-1.5">
                          <span className={`w-2 h-2 rounded-full ${
                            c.loanStatus === 'approved' ? 'bg-green-400' :
                            c.loanStatus === 'rejected' ? 'bg-orange-400' : 'bg-sky-400'
                          }`} />
                        </div>
                      )}
                      {c.loanApplications?.length ? (() => {
                        const order = ['approved', 'submitted', 'rejected', 'cancelled'] as const;
                        const groups = order
                          .map(st => ({ st, banks: c.loanApplications!.filter(a => a.status === st) }))
                          .filter(g => g.banks.length > 0);
                        const dotCls = (st: string) => st === 'approved' ? 'bg-green-400' : st === 'rejected' ? 'bg-orange-400' : st === 'cancelled' ? 'bg-gray-600' : 'bg-sky-400';
                        const hasExpiring = c.loanApplications!.some(b => {
                          const d = b.approvedAt ? 90 - Math.floor((Date.now() - new Date(b.approvedAt).getTime()) / 86400000) : null;
                          return d !== null && d <= 20;
                        });
                        return (
                          <div className="flex items-center gap-1.5 mb-1.5">
                            {groups.map(({ st, banks }) =>
                              banks.map(b => <span key={b.bank} className={`w-2 h-2 rounded-full ${dotCls(st)}`} />)
                            )}
                            {hasExpiring && <span className="text-orange-400 text-[10px]">⚠</span>}
                          </div>
                        );
                      })() : null}

                      {c.dealPrice ? <span className="text-gold-400 text-xs font-semibold">{formatRM(c.dealPrice)}</span> : null}
                    </div>

                    {/* Right: status pill + quick actions */}
                    <div className="flex flex-col items-end gap-2 shrink-0" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center gap-1">
                        <button onClick={() => handleWhatsApp(c.phone, c.name)} className="flex items-center gap-1 px-2.5 py-1.5 text-xs text-green-400 bg-green-500/10 hover:bg-green-500/20 border border-green-500/20 rounded-lg transition-colors touch-manipulation">
                          <MessageCircle size={12} />WA
                        </button>
                        {!isShareHolder && (
                          <button
                            onClick={() => setOpenMenuId(openMenuId === c.id ? null : c.id)}
                            className={`p-1.5 rounded-lg transition-colors touch-manipulation ${openMenuId === c.id ? 'text-white bg-obsidian-600/60' : 'text-gray-600 hover:text-gray-300 hover:bg-obsidian-600/60'}`}
                          >
                            <MoreVertical size={14} />
                          </button>
                        )}
                      </div>
                      {!isShareHolder && openMenuId === c.id && (
                        <div className="flex gap-1.5 mt-1.5" onClick={e => e.stopPropagation()}>
                          <button onClick={() => { openEdit(c); setOpenMenuId(null); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-gray-300 bg-obsidian-700/60 hover:bg-obsidian-600/60 border border-obsidian-400/40 rounded-lg transition-colors font-medium touch-manipulation">
                            <Edit2 size={12} />Edit
                          </button>
                          <button onClick={() => { updateCustomer(c.id, { isTrashed: true, trashedAt: new Date().toISOString() }); setOpenMenuId(null); }} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-red-400 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 rounded-lg transition-colors font-medium touch-manipulation">
                            <Trash2 size={12} />Bin
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Final Deal CTA — full width, only when approved */}
                  {hasApproved && (
                    <div className="px-4 pb-4" onClick={e => e.stopPropagation()}>
                      <button
                        onClick={() => openFinalDeal(c)}
                        className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold bg-gold-500 text-obsidian-900 hover:bg-gold-400 transition-colors touch-manipulation"
                      >
                        <ClipboardList size={15} />
                        Complete Final Deal
                        <ArrowRight size={15} />
                      </button>
                    </div>
                  )}

                  {/* All banks rejected / no hope — prompt next action */}
                  {!hasApproved && c.loanApplications && c.loanApplications.length > 0 && c.loanApplications.every(a => a.status === 'rejected' || a.status === 'cancelled') && (
                    <div className="px-4 pb-4" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center gap-2 p-3 bg-red-500/5 border border-red-500/20 rounded-xl mb-2">
                        <XCircle size={13} className="text-red-400 shrink-0" />
                        <span className="text-red-400 text-xs font-medium">All banks rejected</span>
                      </div>
                      <div className="flex gap-2">
                        {!isShareHolder && (
                          <button
                            onClick={() => updateCustomer(c.id, { isTrashed: true, trashedAt: new Date().toISOString() })}
                            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-red-500/20 text-xs text-red-400 hover:bg-red-500/10 transition-colors touch-manipulation"
                          >
                            <Trash2 size={12} />Close Case
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {latestUnread && (
                    <div className="flex items-center gap-2 mx-4 mb-3 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/20">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                      <span className="text-red-300 text-xs truncate">{latestUnread.title}{latestUnread.body ? ` — ${latestUnread.body}` : ''}</span>
                      {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 text-red-400 text-[10px] font-bold">+{unreadNotifs.length - 1}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </>)}

      {/* ── Bin tab ── */}
      {!boardView && tab === 'bin' && (<>
        <div className="flex items-center gap-3">
          <input
            type="text"
            placeholder="Search by name or phone..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="flex-1 input rounded-lg px-4 py-2.5 text-sm"
          />
          <input
            type="month"
            value={binMonth}
            onChange={e => setBinMonth(e.target.value)}
            className="input rounded-lg px-3 py-2.5 text-sm"
          />
          {binMonth && (
            <button onClick={() => setBinMonth('')} className="px-3 py-2.5 text-xs text-gray-500 hover:text-white border border-obsidian-400/60 rounded-lg transition-colors whitespace-nowrap">All Time</button>
          )}
        </div>

        {trashedFiltered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Trash2 size={40} className="text-gray-600 mb-3" />
            <p className="text-gray-400">No cases in bin</p>
            <p className="text-gray-600 text-xs mt-1">{binMonth ? 'Try changing the month filter' : 'Cases moved to bin from Leads or Loan tabs appear here'}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-gray-500 text-xs">{trashedFiltered.length} case{trashedFiltered.length > 1 ? 's' : ''} in bin{binMonth ? ` — ${new Date(binMonth + '-01').toLocaleDateString('en-MY', { month: 'long', year: 'numeric' })}` : ''}</p>
            <div className="bg-card-gradient border border-red-500/20 rounded-xl shadow-card divide-y divide-obsidian-400/60">
              {trashedFiltered.map(c => {
                const car = getCar(c.interestedCarId);
                const rejectedBanks = c.loanApplications?.filter(a => a.status === 'rejected') ?? [];
                return (
                  <div key={c.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-white text-sm font-medium">{c.name}</span>
                        <span className="text-gray-600 text-xs">{c.phone}</span>
                        {isDirectorLevel && <span className="text-gray-600 text-xs hidden lg:inline">{getSalesName(c.assignedSalesId)}</span>}
                      </div>
                      <div className="flex items-center gap-3 mt-1 flex-wrap">
                        {car && <span className="text-gray-500 text-xs">{car.year} {car.make} {car.model}</span>}
                        {c.isDead && (
                          <span className="text-xs text-red-400/70 bg-red-500/10 px-2 py-0.5 rounded-full flex items-center gap-1"><Skull size={10} />Dead Lead</span>
                        )}
                        {!c.isDead && c.leadStatus && !c.loanApplications?.length && (
                          <span className="text-xs text-gray-500 bg-obsidian-700/60 px-2 py-0.5 rounded-full">{LEAD_STATUS_LABELS[c.leadStatus] ?? c.leadStatus}</span>
                        )}
                        {rejectedBanks.length > 0 && (
                          <div className="flex gap-1 flex-wrap">
                            {rejectedBanks.map(a => (
                              <span key={a.bank} className="text-xs text-red-400 bg-red-500/10 px-2 py-0.5 rounded-full">{a.bank}</span>
                            ))}
                          </div>
                        )}
                        {c.trashedAt && (
                          <span className="text-gray-600 text-xs">Binned {new Date(c.trashedAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                        )}
                      </div>
                    </div>
                    {!isShareHolder && (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => updateCustomer(c.id, { isTrashed: false, trashedAt: undefined })}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-gray-400 hover:text-white bg-obsidian-700/60 hover:bg-obsidian-600/60 border border-obsidian-400/60 rounded-lg transition-colors"
                          title="Restore case"
                        >
                          <RotateCcw size={12} /> Restore
                        </button>
                        <button
                          onClick={() => setBinDeleteTarget({ id: c.id, label: c.name })}
                          className="p-1.5 text-gray-600 hover:text-red-400 hover:bg-red-500/10 border border-transparent hover:border-red-500/20 rounded-lg transition-colors"
                          title="Permanently delete"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </>)}

      {/* ── Confirmed Cases tab ── */}
      {!boardView && tab === 'confirmed' && (<>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Search by name or phone..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="flex-1 input rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors"
          />
        </div>
        {confirmedFiltered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20">
            <CheckCircle size={40} className="text-gray-600 mb-3" />
            <p className="text-gray-400">No confirmed cases yet</p>
            <p className="text-gray-600 text-xs mt-1">Cases appear here once a work order is submitted</p>
          </div>
        ) : (() => {
          const todayMonth = new Date().toISOString().slice(0, 7);
          const getMonthKey = (c: Customer) => {
            if (c.delivered && c.deliveredAt) return c.deliveredAt.slice(0, 7);
            // Undelivered cases always carry forward to current month
            return todayMonth;
          };

          // All months that have data — for knowing when prev/next exist
          const allMonths = [...new Set(confirmedFiltered.map(getMonthKey))].sort((a, b) => b.localeCompare(a));
          const currentIdx = allMonths.indexOf(confirmedMonth);
          const hasPrev = currentIdx < allMonths.length - 1;
          const hasNext = currentIdx > 0;

          const monthCases = confirmedFiltered
            .filter(c => getMonthKey(c) === confirmedMonth)
            .sort((a, b) => Number(!!a.delivered) - Number(!!b.delivered));
          const monthLabel = new Date(confirmedMonth + '-02').toLocaleDateString('en-MY', { month: 'long', year: 'numeric' });
          const deliveredCount = monthCases.filter(c => c.delivered).length;

          // If current month has no data, snap to closest month that does
          if (allMonths.length > 0 && currentIdx === -1) {
            setConfirmedMonth(allMonths[0]);
            return null;
          }

          const goToPrev = () => hasPrev && setConfirmedMonth(allMonths[currentIdx + 1]);
          const goToNext = () => hasNext && setConfirmedMonth(allMonths[currentIdx - 1]);

          return (
            <div className="space-y-4">
              {/* Month navigator */}
              <div className="flex items-center justify-between bg-card-gradient border border-obsidian-400/70 rounded-xl px-4 py-3 shadow-card">
                <button
                  onClick={goToPrev}
                  disabled={!hasPrev}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-obsidian-600/60 disabled:opacity-25 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronRight size={16} className="rotate-180" />
                </button>
                <div className="text-center">
                  <p className="text-white font-semibold text-sm">{monthLabel}</p>
                  <p className="text-gray-500 text-xs mt-0.5">
                    {monthCases.length} case{monthCases.length !== 1 ? 's' : ''}
                    {deliveredCount > 0 && <span className="text-green-400 ml-1.5">· {deliveredCount} delivered</span>}
                  </p>
                </div>
                <button
                  onClick={goToNext}
                  disabled={!hasNext}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-obsidian-600/60 disabled:opacity-25 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              {/* Cases for selected month */}
              {monthCases.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16">
                  <CheckCircle size={36} className="text-gray-600 mb-3" />
                  <p className="text-gray-400 text-sm">No cases in {monthLabel}</p>
                </div>
              ) : (
                <div className="bg-card-gradient border border-obsidian-400/70 rounded-xl shadow-card divide-y divide-obsidian-400/60">
                  {monthCases.map(c => {
                    const car = getCar(c.interestedCarId);
                    const isLoan = !!c.loanWorkOrder;
                    const wo = c.loanWorkOrder ?? c.cashWorkOrder;
                    const unreadNotifs = notifications.filter(n => n.referenceId === c.id && !n.isRead);
                    const hasUnread = unreadNotifs.length > 0;
                    const latestUnread = unreadNotifs[0] ?? null;
                    return (
                      <div key={c.id} className={`flex flex-col hover:bg-obsidian-700/50 transition-colors cursor-pointer ${hasUnread ? 'border-l-[3px] border-l-red-500 bg-red-500/[0.03]' : ''}`} onClick={() => { setDetailLead(c); setDetailTab('details'); markNotificationsReadByRef(c.id); }}>
                        <div className="flex items-center gap-3 px-4 py-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-white text-sm font-medium">{c.name}</span>
                              <span className="text-gray-500 text-xs">{c.phone}</span>
                              {isDirectorLevel && <span className="text-gray-600 text-xs">{getSalesName(c.assignedSalesId)}</span>}
                            </div>
                            <div className="flex items-center gap-3 mt-1 flex-wrap">
                              {car && <span className="text-gray-400 text-xs">{car.year} {car.make} {car.model}</span>}
                              {wo?.sellingPrice ? <span className="text-gold-400 text-xs font-semibold">{formatRM(wo.sellingPrice)}</span> : null}
                              {c.delivered && c.deliveredAt && (
                                <span className="text-gray-600 text-xs">Delivered {new Date(c.deliveredAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}</span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0" onClick={e => e.stopPropagation()}>
                            <span className={`text-xs font-medium px-2.5 py-1 rounded-full border ${isLoan ? 'bg-blue-500/10 border-blue-500/30 text-blue-400' : 'bg-green-500/10 border-green-500/30 text-green-400'}`}>
                              {isLoan ? `Loan · ${c.loanWorkOrder?.bank}` : 'Cash'}
                            </span>
                            {c.delivered
                              ? <span className="text-xs font-medium px-2.5 py-1 rounded-full border bg-green-500/10 border-green-500/30 text-green-400 flex items-center gap-1"><Truck size={10} />Delivered</span>
                              : <span className="text-xs font-medium px-2.5 py-1 rounded-full border bg-violet-500/10 border-violet-500/30 text-violet-400">Confirmed</span>
                            }
                            {!isShareHolder && (
                              <button
                                onClick={() => updateCustomer(c.id, { isTrashed: true, trashedAt: new Date().toISOString() })}
                                className="p-1.5 text-gray-600 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
                                title="Move to bin"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                        {latestUnread && (
                          <div className="flex items-center gap-2 mx-4 mb-3 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                            <span className="text-red-300 text-xs truncate">{latestUnread.title}{latestUnread.body ? ` — ${latestUnread.body}` : ''}</span>
                            {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 text-red-400 text-[10px] font-bold">+{unreadNotifs.length - 1}</span>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}
      </>)}

      {boardView && (
        <KanbanBoard
          customers={myCustomers.filter(c => !c.isTrashed && !c.isDead && !c.cashWorkOrder && !c.loanWorkOrder)}
          currentUserId={boardUserId}
          viewerName={viewingOthersBoard ? salespeople.find(u => u.id === boardUserId)?.name?.trim() : undefined}
          readOnly={viewingOthersBoard}
          loading={viewingOthersBoard && boardLoading}
          columns={kanbanColumns}
          addKanbanColumn={addKanbanColumn}
          updateKanbanColumn={updateKanbanColumn}
          deleteKanbanColumn={deleteKanbanColumn}
          getCar={getCar}
          onOpenCustomer={c => { setDetailLead(c); setDetailTab('details'); markNotificationsReadByRef(c.id); }}
        />
      )}

      {/* ── Lead Detail Modal ────────────────────────── */}
      {detailLead && (() => {
        const car = getCar(detailLead.interestedCarId);
        const wo = detailLead.loanWorkOrder ?? detailLead.cashWorkOrder;
        const isLoanWo = !!detailLead.loanWorkOrder;
        const hasWorkOrder = !!wo;
        return createPortal(
          <>
            <style>{`@keyframes drawerSpring{from{transform:translateY(100%)}80%{transform:translateY(-6px)}100%{transform:translateY(0)}} @media (max-width:639px){.cust-drawer-wrap{padding-top:env(safe-area-inset-top,44px);padding-bottom:calc(4rem + env(safe-area-inset-bottom,0px))}} @media (min-width:640px){.cust-drawer-wrap{padding-bottom:0}}`}</style>
            <div className="fixed inset-0 z-[400] bg-black/70 backdrop-blur-sm" onClick={closeDetail} />
            <div className="fixed inset-0 z-[400] flex items-end sm:items-center pointer-events-none cust-drawer-wrap">
              <div className="w-full sm:p-4 flex sm:justify-center">
                <div
                  key={detailLead.id}
                  className="pointer-events-auto relative w-full sm:max-w-lg bg-gradient-to-b from-obsidian-700 to-obsidian-800 border-t border-x sm:border border-obsidian-400/80 rounded-t-2xl sm:rounded-2xl shadow-[0_-20px_80px_rgba(0,0,0,0.8)] sm:shadow-[0_20px_80px_rgba(0,0,0,0.8)] flex flex-col"
                  style={{
                    maxHeight: 'calc(100dvh - env(safe-area-inset-top, 44px) - env(safe-area-inset-bottom, 0px) - 4rem)',
                    transform: dragOffset > 0 ? `translateY(${dragOffset}px)` : undefined,
                    transition: isDragging ? 'none' : 'transform 0.35s cubic-bezier(0.34,1.56,0.64,1)',
                    animation: isDragging ? 'none' : 'drawerSpring 0.4s cubic-bezier(0.34,1.56,0.64,1) forwards',
                  }}
                >
                  {/* Handle bar — mobile only, drag to close */}
                  <div
                    className="flex justify-center pt-3 pb-1 sm:hidden shrink-0 cursor-grab active:cursor-grabbing"
                    onTouchStart={e => { dragStartY.current = e.touches[0].clientY; setIsDragging(true); }}
                    onTouchMove={e => { const d = Math.max(0, e.touches[0].clientY - dragStartY.current); setDragOffset(d); }}
                    onTouchEnd={() => { setIsDragging(false); if (dragOffset > 90) { closeDetail(); } setDragOffset(0); }}
                  >
                    <div className="w-10 h-1 bg-obsidian-500/60 rounded-full" />
                  </div>
                  <div className="absolute top-0 left-0 right-0 h-[2px] rounded-t-2xl bg-gold-gradient opacity-80" />

                  {/* Header */}
                  <div className="px-5 pt-4 pb-4 border-b border-obsidian-400/60 shrink-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-11 h-11 rounded-full flex items-center justify-center font-bold text-base uppercase shrink-0 ${
                          detailLead.leadStatus === 'contacted'  ? 'bg-blue-500/20 border border-blue-500/40 text-blue-300' :
                          detailLead.leadStatus === 'test_drive' ? 'bg-yellow-500/20 border border-yellow-500/40 text-yellow-300' :
                          detailLead.leadStatus === 'follow_up'  ? 'bg-gold-500/20 border border-gold-500/40 text-gold-300' :
                                                                   'bg-green-500/20 border border-green-500/40 text-green-300'
                        }`}>
                          {detailLead.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <p className="text-white font-semibold text-base leading-snug">{detailLead.name}</p>
                          {/* Smart context line */}
                          {(() => {
                            if (detailLead.delivered) {
                              const d = detailLead.deliveredAt ? new Date(detailLead.deliveredAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' }) : '';
                              return <p className="text-green-400 text-xs mt-0.5 font-medium">✓ Delivered{d ? ` · ${d}` : ''}</p>;
                            }
                            const approvedCase = loanCases.find(lc => lc.customerId === detailLead.id && lc.status === 'approved');
                            const approvedApp = detailLead.loanApplications?.find(a => a.status === 'approved');
                            if (approvedCase) {
                              const amt = approvedCase.approvedAmount ? ` · RM ${approvedCase.approvedAmount.toLocaleString()}` : '';
                              return <p className="text-green-400 text-xs mt-0.5 font-medium">✓ {approvedCase.bank} approved{amt}</p>;
                            }
                            if (approvedApp) {
                              const amt = approvedApp.approvedAmount ? ` · RM ${approvedApp.approvedAmount.toLocaleString()}` : '';
                              return <p className="text-green-400 text-xs mt-0.5 font-medium">✓ {approvedApp.bank} approved{amt}</p>;
                            }
                            if (detailLead.dealType === 'cash' && !detailLead.cashWorkOrder) {
                              return <p className="text-green-400 text-xs mt-0.5 font-medium">💵 Cash buyer · follow up to close</p>;
                            }
                            if (detailLead.dealType === 'loan' && !detailLead.loanWorkOrder) {
                              return <p className="text-purple-400 text-xs mt-0.5 font-medium">🏦 Loan · follow up with banker</p>;
                            }
                            const upcomingTd = testDrives.filter(t => t.customerId === detailLead.id && t.status === 'scheduled').sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0];
                            if (upcomingTd) {
                              const tdDate = new Date(upcomingTd.scheduledAt);
                              const today = new Date(); today.setHours(0,0,0,0);
                              const diff = Math.round((tdDate.getTime() - today.getTime()) / 86400000);
                              const label = diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : tdDate.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });
                              return <p className="text-yellow-400 text-xs mt-0.5 font-medium">📅 Test drive · {label}</p>;
                            }
                            if (detailLead.followUpDate) {
                              const today = new Date(); today.setHours(0,0,0,0);
                              const target = new Date(detailLead.followUpDate + 'T00:00:00');
                              const diff = Math.round((target.getTime() - today.getTime()) / 86400000);
                              if (diff < 0) return <p className="text-red-400 text-xs mt-0.5 font-medium">⚠ Follow-up overdue {Math.abs(diff)} day{Math.abs(diff) !== 1 ? 's' : ''}</p>;
                              if (diff === 0) return <p className="text-orange-400 text-xs mt-0.5 font-medium">📅 Follow-up today</p>;
                              if (diff === 1) return <p className="text-gold-400 text-xs mt-0.5 font-medium">📅 Follow-up tomorrow</p>;
                              return <p className="text-gray-400 text-xs mt-0.5">📅 Follow-up in {diff} days</p>;
                            }
                            return <p className="text-gray-500 text-xs mt-0.5">{detailLead.phone}</p>;
                          })()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {!isShareHolder && (
                          <div className="relative">
                            <button onClick={() => setShowDetailMenu(v => !v)} className="p-2 text-gray-500 hover:text-white hover:bg-obsidian-600/60 rounded-xl transition-colors touch-manipulation">
                              <MoreVertical size={16} />
                            </button>
                            {showDetailMenu && (
                              <>
                                <div className="fixed inset-0 z-[299]" onClick={() => setShowDetailMenu(false)} />
                                <div className="absolute right-0 top-full mt-1 z-[300] w-52 bg-obsidian-800 border border-obsidian-400/60 rounded-2xl shadow-2xl overflow-hidden py-1">
                                  {(detailLead.cashWorkOrder || detailLead.loanWorkOrder) && (!detailLead.delivered || isDirectorOrAdmin) && (
                                    <button onClick={() => { openEditWorkOrder(detailLead); setShowDetailMenu(false); }} className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gold-400 hover:bg-obsidian-700/60 transition-colors touch-manipulation text-left">
                                      <Edit2 size={14} />Edit Work Order
                                    </button>
                                  )}
                                  <button onClick={() => { openEdit(detailLead); setDetailLead(null); setShowDetailMenu(false); }} className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-obsidian-700/60 transition-colors touch-manipulation text-left">
                                    <Edit2 size={14} />Edit Lead Info
                                  </button>
                                  {getRevertLabel(detailLead) && (
                                    <button onClick={() => { handleRevert(detailLead); setShowDetailMenu(false); }} className="w-full flex items-center gap-3 px-4 py-3 text-sm text-orange-400 hover:bg-obsidian-700/60 transition-colors touch-manipulation text-left">
                                      <RotateCcw size={14} />{getRevertLabel(detailLead)}
                                    </button>
                                  )}
                                  {detailLead.isDead && (
                                    <button onClick={() => { handleReviveLead(detailLead); setShowDetailMenu(false); }} className="w-full flex items-center gap-3 px-4 py-3 text-sm text-blue-400 hover:bg-obsidian-700/60 transition-colors touch-manipulation text-left">
                                      Revive Lead
                                    </button>
                                  )}
                                  <div className="border-t border-obsidian-400/30 my-1" />
                                  {!detailLead.isDead && !detailLead.cashWorkOrder && !detailLead.loanWorkOrder && isStale(detailLead) && (
                                    <button onClick={() => { handleMarkDead(detailLead); setShowDetailMenu(false); }} className="w-full flex items-center gap-3 px-4 py-3 text-sm text-red-400/70 hover:bg-red-500/10 hover:text-red-400 transition-colors touch-manipulation text-left">
                                      <Skull size={14} />Mark as Dead Lead
                                    </button>
                                  )}
                                  <button onClick={() => { updateCustomer(detailLead.id, { isTrashed: true, trashedAt: new Date().toISOString() }); setDetailLead(null); setShowDetailMenu(false); }} className="w-full flex items-center gap-3 px-4 py-3 text-sm text-red-400/60 hover:bg-red-500/10 hover:text-red-400 transition-colors touch-manipulation text-left">
                                    <Trash2 size={14} />Move to Bin
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                        <button onClick={() => { closeDetail(); setShowDetailMenu(false); }} className="p-2 text-gray-500 hover:text-white hover:bg-obsidian-600/60 rounded-xl transition-colors shrink-0 touch-manipulation">
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Stage progress strip */}
                  {(() => {
                    const dealLabel = detailLead.cashWorkOrder || detailLead.dealType === 'cash' ? 'Cash' : detailLead.loanWorkOrder || detailLead.dealType === 'loan' || (detailLead.loanStatus && detailLead.loanStatus !== 'not_started') ? 'Loan' : 'Deal';
                    const JOURNEY = ['Lead', 'Test Drive', 'Follow Up', dealLabel, 'Delivered'];
                    const currentIdx = detailLead.delivered ? 4 :
                      (detailLead.cashWorkOrder || detailLead.loanWorkOrder || detailLead.dealType || (detailLead.loanStatus && detailLead.loanStatus !== 'not_started')) ? 3 :
                      detailLead.leadStatus === 'follow_up' ? 2 :
                      detailLead.leadStatus === 'test_drive' ? 1 : 0;
                    return (
                      <div className="px-5 py-3 border-b border-obsidian-400/20 shrink-0">
                        <div className="flex items-center">
                          {JOURNEY.map((stage, i) => (
                            <React.Fragment key={i}>
                              <div className="flex flex-col items-center gap-1 shrink-0">
                                <div className={`rounded-full transition-all ${
                                  i === currentIdx ? 'w-3 h-3 bg-gold-400 shadow-[0_0_8px_rgba(234,184,32,0.8)]' :
                                  i < currentIdx ? 'w-2 h-2 bg-gold-400/50' : 'w-2 h-2 bg-obsidian-500'
                                }`} />
                                <span className={`text-[9px] font-medium leading-none whitespace-nowrap ${
                                  i === currentIdx ? 'text-gold-400' : i < currentIdx ? 'text-gray-600' : 'text-gray-700'
                                }`}>{stage}</span>
                              </div>
                              {i < JOURNEY.length - 1 && (
                                <div className={`flex-1 h-px mx-1.5 ${i < currentIdx ? 'bg-gold-400/40' : 'bg-obsidian-600'}`} />
                              )}
                            </React.Fragment>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Tabs */}
                  <div className="flex border-b border-obsidian-400/60 shrink-0">
                    <button onClick={() => setDetailTab('details')} className={`flex-1 py-3.5 text-xs font-semibold transition-colors touch-manipulation ${detailTab === 'details' ? 'text-white border-b-2 border-gold-500' : 'text-gray-500 hover:text-gray-300'}`}>Details</button>
                    {hasWorkOrder && <button onClick={() => setDetailTab('calculation')} className={`flex-1 py-3.5 text-xs font-semibold transition-colors touch-manipulation ${detailTab === 'calculation' ? 'text-white border-b-2 border-gold-500' : 'text-gray-500 hover:text-gray-300'}`}>Deal</button>}
                    <button onClick={() => setDetailTab('timeline')} className={`flex-1 py-3.5 text-xs font-semibold transition-colors touch-manipulation ${detailTab === 'timeline' ? 'text-white border-b-2 border-gold-500' : 'text-gray-500 hover:text-gray-300'}`}>Loans</button>
                  </div>

                  {/* Calculation Tab */}
                  {hasWorkOrder && detailTab === 'calculation' && (() => {
                    const lwo = detailLead.loanWorkOrder;
                    const cwo = detailLead.cashWorkOrder;
                    const sellingPrice = wo!.sellingPrice;
                    const insurance = wo!.insurance;
                    const bankProductItems = wo!.bankProductItems ?? (wo!.bankProduct > 0 ? [{ label: 'Bank Product', amount: wo!.bankProduct }] : []);
                    const bankProduct = bankProductItems.reduce((s, x) => s + x.amount, 0);
                    const additionalItems = wo!.additionalItems ?? [];
                    const bookingFee = wo!.bookingFee;
                    const discount = wo!.discount;
                    const loanAmount = lwo?.loanAmount ?? 0;
                    const downpayment = cwo?.downpayment ?? 0;
                    const additionalTotal = additionalItems.reduce((s, x) => s + (x.amount || 0), 0);
                    const finalDeal = sellingPrice + insurance + bankProduct + additionalTotal - discount;
                    const customerDownpayment = lwo ? finalDeal - loanAmount : 0;
                    const netTradeIn = wo!.hasTradeIn ? wo!.tradeInPrice - wo!.settlementFigure : 0;

                    const Row = ({ label, value, color = 'text-white', bold = false, sub = false }: { label: string; value: string; color?: string; bold?: boolean; sub?: boolean }) => (
                      <div className={`flex items-center justify-between px-4 py-2.5 border-b border-obsidian-400/20 ${sub ? 'bg-obsidian-800/40' : ''}`}>
                        <span className={`text-xs ${sub ? 'text-gray-500' : 'text-gray-400'}`}>{label}</span>
                        <span className={`text-sm ${color} ${bold ? 'font-bold' : 'font-medium'}`}>{value}</span>
                      </div>
                    );

                    return (
                      <div className="flex-1 overflow-y-auto min-h-0 pb-20">
                        {/* Total Final Deal — most important number, shown prominently at top */}
                        <div className="mx-4 mt-4 mb-2 bg-gold-500/10 border border-gold-500/30 rounded-2xl p-4 text-center">
                          <p className="text-gold-400/70 text-xs font-semibold uppercase tracking-wide mb-1">Total Final Deal</p>
                          <p className="text-gold-400 text-3xl font-bold">{formatRM(finalDeal)}</p>
                          {discount > 0 && <p className="text-gray-500 text-xs mt-1">{formatRM(sellingPrice)} − {formatRM(discount)} discount</p>}
                        </div>

                        {/* Car Deal */}
                        <div className="px-4 py-2.5 bg-obsidian-700/40 border-t border-b border-obsidian-400/30 mt-4">
                          <p className="text-white text-xs font-bold uppercase tracking-wide">Car Deal</p>
                        </div>
                        <Row label="Selling Price" value={formatRM(sellingPrice)} color="text-white" />
                        {discount > 0 && <Row label="Discount" value={`− ${formatRM(discount)}`} color="text-red-400" sub />}

                        {/* Others */}
                        {(insurance > 0 || bankProduct > 0 || additionalItems.length > 0) && (<>
                          <div className="px-4 py-2.5 bg-obsidian-700/40 border-t border-b border-obsidian-400/30 mt-2">
                            <p className="text-white text-xs font-bold uppercase tracking-wide">Others</p>
                          </div>
                          {insurance > 0 && <Row label="Insurance" value={formatRM(insurance)} />}
                          {bankProductItems.map((item, i) => <Row key={i} label={item.label || 'Bank Product'} value={formatRM(item.amount)} />)}
                          {additionalItems.map((item, i) => <Row key={i} label={item.label || 'Item'} value={formatRM(item.amount)} />)}
                        </>)}

                        {/* Payment */}
                        <div className="px-4 py-2.5 bg-obsidian-700/40 border-t border-b border-obsidian-400/30 mt-2">
                          <p className="text-white text-xs font-bold uppercase tracking-wide">Payment</p>
                        </div>
                        {isLoanWo && lwo && (<>
                          <Row label="Bank" value={lwo.bank} color="text-blue-300" />
                          <Row label="Loan Amount" value={formatRM(loanAmount)} color="text-blue-300" />
                          {bookingFee > 0 && <Row label="Booking Fee (paid)" value={`− ${formatRM(bookingFee)}`} color="text-gray-400" sub />}
                          {(() => {
                            const loanBalance = customerDownpayment - bookingFee;
                            const isOverLoan = loanBalance < 0;
                            return (
                              <Row
                                label={isOverLoan ? 'Refund to Customer' : 'Down payment'}
                                value={formatRM(Math.abs(loanBalance))}
                                color={isOverLoan ? 'text-green-400' : 'text-amber-300'}
                                bold
                              />
                            );
                          })()}
                        </>)}
                        {!isLoanWo && cwo && (<>
                          {bookingFee > 0 && <Row label="Booking Fee (paid)" value={`− ${formatRM(bookingFee)}`} color="text-gray-400" sub />}
                          {downpayment > 0 && <Row label="Downpayment (paid)" value={`− ${formatRM(downpayment)}`} color="text-gray-400" sub />}
                          {(() => {
                            const cashBalance = finalDeal - bookingFee - downpayment;
                            const isOverPaid = cashBalance < 0;
                            return (
                              <Row
                                label={isOverPaid ? 'Refund to Customer' : 'Balance Due from Customer'}
                                value={formatRM(Math.abs(cashBalance))}
                                color={isOverPaid ? 'text-green-400' : 'text-amber-300'}
                                bold
                              />
                            );
                          })()}
                        </>)}

                        {/* Trade-in */}
                        {wo!.hasTradeIn && (<>
                          <div className="px-4 py-2.5 bg-obsidian-700/40 border-t border-b border-obsidian-400/30 mt-2">
                            <p className="text-white text-xs font-bold uppercase tracking-wide">Trade-In</p>
                          </div>
                          <Row label={`${wo!.tradeInMake} ${wo!.tradeInModel} ${wo!.tradeInPlate}`} value="" color="text-gray-300" />
                          <Row label="Trade-In Value" value={formatRM(wo!.tradeInPrice)} color="text-green-400" />
                          {wo!.settlementFigure > 0 && <Row label="Settlement" value={`− ${formatRM(wo!.settlementFigure)}`} color="text-red-400" sub />}
                          {netTradeIn !== 0 && <Row label="Net Trade-In" value={formatRM(netTradeIn)} color={netTradeIn > 0 ? 'text-green-400' : 'text-red-400'} bold />}
                        </>)}

                        <div className="h-6" />
                      </div>
                    );
                  })()}

                  {/* Scrollable content — Details tab */}
                  {detailTab === 'details' && <div className="flex-1 overflow-y-auto p-5 space-y-5 min-h-0 pb-20">

                {canUsePapers(currentUser) && <CustomerPapers key={detailLead.id} customerId={detailLead.id} canAdd={isActiveCustomer(detailLead)} />}

                {/* Loan Documents */}
                {(() => {
                  // A customer can have one case per bank (LM, Toyota Capital, etc).
                  // Each bank only ever sees documents tagged with ITS OWN case id, so
                  // defaulting to a single "primary" case here silently hid documents
                  // from every other bank the case was submitted to. Let the salesman
                  // pick which bank's case they're attaching/viewing documents for.
                  const docCases = loanCases
                    .filter(c => c.customerId === detailLead.id)
                    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
                  if (!docCases.length) return null;
                  const primaryCase = docCases.find(c => c.id === docsCaseId) ?? docCases[0];
                  const applicantDocs = loanCaseDocuments.filter(d => d.caseId === primaryCase.id && d.type === 'applicant');
                  const guarantorDocs = loanCaseDocuments.filter(d => d.caseId === primaryCase.id && d.type === 'guarantor');
                  const additionalDocs = loanCaseDocuments.filter(d => d.caseId === primaryCase.id && d.type === 'additional');
                  const hasGuarantor = !!primaryCase.guarantorInterviewText || guarantorDocs.length > 0;

                  const DocRow = ({ doc, onDownload, onDelete }: { doc: typeof applicantDocs[0]; onDownload: () => void; onDelete?: () => void }) => (
                    <div className="flex items-center gap-2.5 px-4 py-2.5">
                      <FileText size={13} className="text-gold-400 shrink-0" />
                      <span className="text-xs text-gray-200 truncate flex-1">{doc.fileName}</span>
                      <button onClick={onDownload} className="text-gray-500 hover:text-white touch-manipulation shrink-0"><Download size={13} /></button>
                      {onDelete && <button onClick={onDelete} className="text-gray-500 hover:text-red-400 touch-manipulation shrink-0"><Trash2 size={13} /></button>}
                    </div>
                  );

                  const makeDownload = (doc: typeof applicantDocs[0]) => async () => {
                    const { supabase } = await import('../lib/supabase');
                    const { data } = await supabase.storage.from('loan-documents').createSignedUrl(doc.filePath, 60);
                    if (data) { const a = document.createElement('a'); a.href = data.signedUrl; a.download = doc.fileName; a.target = '_blank'; a.click(); }
                  };

                  const makeDelete = (doc: typeof applicantDocs[0]) => async () => {
                    if (!confirm(`Delete "${doc.fileName}"? This cannot be undone.`)) return;
                    await deleteLoanCaseDocument(doc.id);
                  };

                  const uploadDocs = async (files: File[], type: 'applicant' | 'guarantor' | 'additional', setUploading: (v: boolean) => void, fileInput: HTMLInputElement | null) => {
                    if (!files.length) return;
                    setUploading(true);
                    try {
                      const { supabase } = await import('../lib/supabase');
                      for (const file of files) {
                        const path = `${primaryCase.id}/${type}/${Date.now()}_${file.name}`;
                        await supabase.storage.from('loan-documents').upload(path, file);
                        await addLoanCaseDocument({ id: crypto.randomUUID(), caseId: primaryCase.id, type, fileName: file.name, filePath: path, uploadedAt: new Date().toISOString() });
                      }
                    } finally { setUploading(false); if (fileInput) fileInput.value = ''; }
                  };

                  return (
                    <div className="space-y-3">
                      {docCases.length > 1 && (
                        <div className="flex items-center gap-1.5 flex-wrap px-1">
                          {docCases.map(c => (
                            <button
                              key={c.id}
                              onClick={() => setDocsCaseId(c.id)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium touch-manipulation transition-colors ${
                                c.id === primaryCase.id
                                  ? 'bg-gold-500/20 border border-gold-500/40 text-gold-300'
                                  : 'bg-obsidian-700/60 border border-obsidian-400/50 text-gray-400'
                              }`}
                            >
                              {c.bank}
                            </button>
                          ))}
                        </div>
                      )}
                      {/* Applicant — blue */}
                      <section className="rounded-2xl border border-blue-500/40 overflow-hidden">
                        <div className="flex items-center gap-2 px-4 py-3 bg-blue-500/10 border-b border-blue-500/20">
                          <div className="p-1 rounded-lg bg-blue-500/15">
                            <FileText size={13} className="text-blue-300" />
                          </div>
                          <span className="text-sm font-semibold text-white">Applicant</span>
                          <div className="ml-auto flex items-center gap-2.5">
                            <span className="text-[11px] text-gray-500">{applicantDocs.length} doc{applicantDocs.length !== 1 ? 's' : ''}</span>
                            {canEditLoanDocs && !showEditApplicant && (
                              <button
                                onClick={() => { setApplicantText(primaryCase.applicantInterviewText ?? ''); setShowEditApplicant(true); }}
                                className="text-xs text-gold-400 hover:text-gold-300 font-medium touch-manipulation flex items-center gap-1"
                              >
                                <Edit2 size={11} />Edit
                              </button>
                            )}
                          </div>
                        </div>

                        {showEditApplicant && (
                          <div className="px-4 py-4 space-y-3 border-b border-blue-500/15">
                            <textarea
                              className="w-full bg-obsidian-600/60 border border-obsidian-400/50 rounded-xl p-3 text-white text-sm outline-none focus:border-blue-500/50 resize-none"
                              rows={3}
                              placeholder="Applicant interview notes..."
                              value={applicantText}
                              onChange={e => setApplicantText(e.target.value)}
                            />
                            <input ref={applicantFileRef} type="file" className="hidden" multiple
                              onChange={e => uploadDocs(Array.from(e.target.files ?? []), 'applicant', setApplicantUploading, applicantFileRef.current)}
                            />
                            <div className="flex gap-2">
                              <button onClick={() => applicantFileRef.current?.click()} disabled={applicantUploading} className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-obsidian-600/60 border border-obsidian-400/50 text-gray-300 text-xs font-medium touch-manipulation disabled:opacity-50">
                                <Upload size={12} />{applicantUploading ? 'Uploading...' : 'Upload'}
                              </button>
                              <button onClick={async () => { await updateLoanCase(primaryCase.id, { applicantInterviewText: applicantText.trim() }); setShowEditApplicant(false); }} className="flex-1 py-2 rounded-xl bg-blue-500/20 border border-blue-500/30 text-blue-300 text-xs font-semibold touch-manipulation">Save</button>
                              <button onClick={() => { setShowEditApplicant(false); setApplicantText(''); }} className="px-3 py-2 rounded-xl bg-obsidian-600/60 border border-obsidian-400/50 text-gray-500 text-xs touch-manipulation">Cancel</button>
                            </div>
                          </div>
                        )}

                        <div className="divide-y divide-blue-500/10">
                          {primaryCase.applicantInterviewText && (
                            <details>
                              <summary className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-blue-500/5 transition-colors list-none">
                                <span className="text-xs text-blue-300/80 font-medium">Interview Form</span>
                                <ChevronRight size={13} className="text-blue-400/50 rotate-90" />
                              </summary>
                              <pre className="text-xs text-gray-300 whitespace-pre-wrap font-sans leading-relaxed px-4 pb-4 max-h-48 overflow-y-auto">{primaryCase.applicantInterviewText}</pre>
                            </details>
                          )}
                          {applicantDocs.length > 0
                            ? applicantDocs.map(doc => <DocRow key={doc.id} doc={doc} onDownload={makeDownload(doc)} onDelete={canEditLoanDocs ? makeDelete(doc) : undefined} />)
                            : !primaryCase.applicantInterviewText && <p className="px-4 py-3 text-xs text-gray-600">No documents uploaded</p>
                          }
                        </div>
                      </section>

                      {/* Guarantor — purple */}
                      <section className="rounded-2xl border border-purple-500/40 overflow-hidden">
                        <div className="flex items-center gap-2 px-4 py-3 bg-purple-500/10 border-b border-purple-500/20">
                          <div className="p-1 rounded-lg bg-purple-500/15">
                            <FileText size={13} className="text-purple-300" />
                          </div>
                          <span className="text-sm font-semibold text-white">Guarantor</span>
                          <div className="ml-auto flex items-center gap-2.5">
                            {hasGuarantor && <span className="text-[11px] text-gray-500">{guarantorDocs.length} doc{guarantorDocs.length !== 1 ? 's' : ''}</span>}
                            {canEditLoanDocs && !showAddGuarantor && (
                              <button
                                onClick={() => { setGuarantorText(primaryCase.guarantorInterviewText ?? ''); setShowAddGuarantor(true); }}
                                className="text-xs text-gold-400 hover:text-gold-300 font-medium touch-manipulation flex items-center gap-1"
                              >
                                {hasGuarantor ? <><Edit2 size={11} />Edit</> : '+ Add'}
                              </button>
                            )}
                          </div>
                        </div>

                        {showAddGuarantor && (
                          <div className="px-4 py-4 space-y-3 border-b border-purple-500/15">
                            <textarea
                              className="w-full bg-obsidian-600/60 border border-obsidian-400/50 rounded-xl p-3 text-white text-sm outline-none focus:border-purple-500/50 resize-none"
                              rows={3}
                              placeholder="Guarantor interview notes..."
                              value={guarantorText}
                              onChange={e => setGuarantorText(e.target.value)}
                            />
                            <input ref={guarantorFileRef} type="file" className="hidden" multiple
                              onChange={e => uploadDocs(Array.from(e.target.files ?? []), 'guarantor', setGuarantorUploading, guarantorFileRef.current)}
                            />
                            <div className="flex gap-2">
                              <button onClick={() => guarantorFileRef.current?.click()} disabled={guarantorUploading} className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-obsidian-600/60 border border-obsidian-400/50 text-gray-300 text-xs font-medium touch-manipulation disabled:opacity-50">
                                <Upload size={12} />{guarantorUploading ? 'Uploading...' : 'Upload'}
                              </button>
                              <button onClick={async () => { await updateLoanCase(primaryCase.id, { guarantorInterviewText: guarantorText.trim() }); setShowAddGuarantor(false); }} className="flex-1 py-2 rounded-xl bg-purple-500/20 border border-purple-500/30 text-purple-300 text-xs font-semibold touch-manipulation">Save</button>
                              <button onClick={() => { setShowAddGuarantor(false); setGuarantorText(''); }} className="px-3 py-2 rounded-xl bg-obsidian-600/60 border border-obsidian-400/50 text-gray-500 text-xs touch-manipulation">Cancel</button>
                            </div>
                          </div>
                        )}

                        <div className="divide-y divide-purple-500/10">
                          {primaryCase.guarantorInterviewText && (
                            <details>
                              <summary className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-purple-500/5 transition-colors list-none">
                                <span className="text-xs text-purple-300/80 font-medium">Interview Form</span>
                                <ChevronRight size={13} className="text-purple-400/50 rotate-90" />
                              </summary>
                              <pre className="text-xs text-gray-300 whitespace-pre-wrap font-sans leading-relaxed px-4 pb-4 max-h-48 overflow-y-auto">{primaryCase.guarantorInterviewText}</pre>
                            </details>
                          )}
                          {guarantorDocs.length > 0
                            ? guarantorDocs.map(doc => <DocRow key={doc.id} doc={doc} onDownload={makeDownload(doc)} onDelete={canEditLoanDocs ? makeDelete(doc) : undefined} />)
                            : !hasGuarantor && !showAddGuarantor && <p className="px-4 py-3 text-xs text-gray-600">No guarantor added</p>
                          }
                        </div>
                      </section>

                      {/* Additional Docs — amber. For whatever else a bank asks
                          for on top of the standard applicant/guarantor paperwork;
                          same edit/notes pattern as those two sections. */}
                      <section className="rounded-2xl border border-amber-500/40 overflow-hidden">
                        <div className="flex items-center gap-2 px-4 py-3 bg-amber-500/10 border-b border-amber-500/20">
                          <div className="p-1 rounded-lg bg-amber-500/15">
                            <FileText size={13} className="text-amber-300" />
                          </div>
                          <span className="text-sm font-semibold text-white">Additional Docs</span>
                          <div className="ml-auto flex items-center gap-2.5">
                            <span className="text-[11px] text-gray-500">{additionalDocs.length} doc{additionalDocs.length !== 1 ? 's' : ''}</span>
                            {canEditLoanDocs && !showEditAdditional && (
                              <button
                                onClick={() => { setAdditionalText(primaryCase.additionalInterviewText ?? ''); setShowEditAdditional(true); }}
                                className="text-xs text-gold-400 hover:text-gold-300 font-medium touch-manipulation flex items-center gap-1"
                              >
                                <Edit2 size={11} />Edit
                              </button>
                            )}
                          </div>
                        </div>

                        {showEditAdditional && (
                          <div className="px-4 py-4 space-y-3 border-b border-amber-500/15">
                            <textarea
                              className="w-full bg-obsidian-600/60 border border-obsidian-400/50 rounded-xl p-3 text-white text-sm outline-none focus:border-amber-500/50 resize-none"
                              rows={3}
                              placeholder="Notes on additional documents..."
                              value={additionalText}
                              onChange={e => setAdditionalText(e.target.value)}
                            />
                            <input ref={additionalFileRef} type="file" className="hidden" multiple
                              onChange={e => uploadDocs(Array.from(e.target.files ?? []), 'additional', setAdditionalUploading, additionalFileRef.current)}
                            />
                            <div className="flex gap-2">
                              <button onClick={() => additionalFileRef.current?.click()} disabled={additionalUploading} className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-obsidian-600/60 border border-obsidian-400/50 text-gray-300 text-xs font-medium touch-manipulation disabled:opacity-50">
                                <Upload size={12} />{additionalUploading ? 'Uploading...' : 'Upload'}
                              </button>
                              <button onClick={async () => { await updateLoanCase(primaryCase.id, { additionalInterviewText: additionalText.trim() }); setShowEditAdditional(false); }} className="flex-1 py-2 rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-semibold touch-manipulation">Save</button>
                              <button onClick={() => { setShowEditAdditional(false); setAdditionalText(''); }} className="px-3 py-2 rounded-xl bg-obsidian-600/60 border border-obsidian-400/50 text-gray-500 text-xs touch-manipulation">Cancel</button>
                            </div>
                          </div>
                        )}

                        <div className="divide-y divide-amber-500/10">
                          {primaryCase.additionalInterviewText && (
                            <details>
                              <summary className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-amber-500/5 transition-colors list-none">
                                <span className="text-xs text-amber-300/80 font-medium">Notes</span>
                                <ChevronRight size={13} className="text-amber-400/50 rotate-90" />
                              </summary>
                              <pre className="text-xs text-gray-300 whitespace-pre-wrap font-sans leading-relaxed px-4 pb-4 max-h-48 overflow-y-auto">{primaryCase.additionalInterviewText}</pre>
                            </details>
                          )}
                          {additionalDocs.length > 0
                            ? additionalDocs.map(doc => <DocRow key={doc.id} doc={doc} onDownload={makeDownload(doc)} onDelete={canEditLoanDocs ? makeDelete(doc) : undefined} />)
                            : !primaryCase.additionalInterviewText && <p className="px-4 py-3 text-xs text-gray-600">No additional documents</p>
                          }
                        </div>
                      </section>
                    </div>
                  );
                })()}

                {/* Contact */}
                <div className="space-y-2">
                  <p className="text-gray-500 text-xs font-semibold uppercase tracking-wide">Contact</p>
                  <div className="bg-obsidian-700/60 border border-obsidian-400/70 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Phone size={13} className="text-gray-500 shrink-0" />
                        <span className="text-white text-sm">{detailLead.phone}</span>
                      </div>
                      <button
                        onClick={() => handleWhatsApp(detailLead.phone, detailLead.name)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-500/10 border border-green-500/20 text-green-400 text-xs font-semibold shrink-0 touch-manipulation"
                      >
                        <MessageCircle size={12} />WhatsApp
                      </button>
                    </div>
                    {detailLead.email && (
                      <div className="flex items-center gap-2.5">
                        <Mail size={13} className="text-gray-500 shrink-0" />
                        <span className="text-white text-sm">{detailLead.email}</span>
                      </div>
                    )}
                    {detailLead.employer && (
                      <div className="flex items-center gap-2.5">
                        <Briefcase size={13} className="text-gray-500 shrink-0" />
                        <span className="text-white text-sm">{detailLead.employer}</span>
                        {!!detailLead.monthlySalary && <span className="text-gray-500 text-xs ml-1">· {formatRM(detailLead.monthlySalary)}/mo</span>}
                      </div>
                    )}
                    {isDirectorLevel && (
                      <div className="flex items-center justify-between">
                        <span className="text-gray-500 text-xs">Salesperson</span>
                        <span className="text-white text-sm">{getSalesName(detailLead.assignedSalesId)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Interested Car — early-stage leads (no bank case yet) can change it directly here;
                    once a bank case exists, the Loans tab's per-case Change Car is the way to do it. */}
                {car && (() => {
                  const isEarlyStage = loanCases.filter(lc => lc.customerId === detailLead.id).length === 0;
                  const isPickerOpen = earlyStagePickerCustomerId === detailLead.id;
                  return (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-gray-500 text-xs font-semibold uppercase tracking-wide">Interested Car</p>
                        {isEarlyStage && !isShareHolder && !isPickerOpen && (
                          <button
                            onClick={() => { setEarlyStagePickerCustomerId(detailLead.id); setEarlyStagePickerSearch(''); }}
                            className="text-xs text-gold-400 hover:text-gold-300 font-medium touch-manipulation"
                          >
                            Change Car
                          </button>
                        )}
                      </div>
                      <div className="bg-obsidian-700/60 border border-obsidian-400/70 rounded-xl p-4 flex items-center gap-3">
                        {car.photo ? (
                          <img src={car.photo} alt="" className="w-16 h-16 rounded-xl object-cover shrink-0 border border-obsidian-400/40" />
                        ) : (
                          <div className="w-16 h-16 rounded-xl bg-gold-500/10 border border-gold-500/20 flex items-center justify-center shrink-0">
                            <Car size={22} className="text-gold-400" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-white text-sm font-semibold">{car.year} {car.make} {car.model}</p>
                          {car.variant && <p className="text-gray-400 text-xs mt-0.5">{car.variant}</p>}
                          <p className="text-gray-500 text-xs mt-0.5">{car.colour} · {car.sellingPrice > 0 ? formatRM(car.sellingPrice) : 'TBD'}</p>
                          {car.carPlate && <p className="text-gold-500/70 text-xs font-mono mt-0.5">{car.carPlate}</p>}
                        </div>
                      </div>
                      {isPickerOpen && (
                        <div className="space-y-2 rounded-xl border border-gold-500/30 bg-obsidian-800/60 p-2.5">
                          <div className="relative">
                            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-600" />
                            <input
                              type="text"
                              value={earlyStagePickerSearch}
                              onChange={e => setEarlyStagePickerSearch(e.target.value)}
                              placeholder="Search make, model, plate…"
                              autoFocus
                              className="w-full bg-obsidian-700 border border-obsidian-500/50 rounded-lg pl-7 pr-2.5 py-1.5 text-white text-xs placeholder-gray-600 focus:outline-none focus:border-gold-500/50"
                            />
                          </div>
                          <div className="space-y-1.5 max-h-52 overflow-y-auto">
                            {cars.filter(c => {
                              if (c.status === 'sold' || c.status === 'delivered' || c.status === 'deal_pending' || c.id === detailLead.interestedCarId) return false;
                              if (!earlyStagePickerSearch) return true;
                              const q = earlyStagePickerSearch.toLowerCase();
                              return `${c.year} ${c.make} ${c.model} ${c.carPlate ?? ''}`.toLowerCase().includes(q);
                            }).map(c => (
                              <div
                                key={c.id}
                                onClick={() => handleEarlyStagePickCar(detailLead.id, c.id)}
                                className="rounded-lg px-2.5 py-2 bg-obsidian-700/60 border border-obsidian-400/50 hover:border-gold-500/50 cursor-pointer"
                              >
                                <p className="text-white text-xs font-medium truncate">{c.year} {c.make} {c.model}</p>
                                <p className="text-gray-500 text-[11px]">{c.colour} · {c.sellingPrice > 0 ? formatRM(c.sellingPrice) : 'TBD'}</p>
                              </div>
                            ))}
                          </div>
                          <div
                            onClick={() => { setEarlyStagePickerCustomerId(null); setEarlyStagePickerSearch(''); }}
                            className="text-center text-xs text-gray-500 hover:text-gray-300 py-1 cursor-pointer"
                          >
                            Cancel
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Follow-up — always shown, inline date picker */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-gray-500 text-xs font-semibold uppercase tracking-wide">Follow-up</p>
                    {!isShareHolder && (
                      <button onClick={() => setShowInlineFollowup(v => !v)} className="text-xs text-gold-400 hover:text-gold-300 font-medium touch-manipulation">
                        {detailLead.followUpDate ? 'Change date' : '+ Set date'}
                      </button>
                    )}
                  </div>
                  {showInlineFollowup && (
                    <div className="bg-obsidian-800/80 border border-obsidian-400/50 rounded-2xl p-4">
                      <MiniCalendar
                        date={detailLead.followUpDate ?? ''}
                        time=""
                        onDate={d => {
                          updateCustomer(detailLead.id, { followUpDate: d || undefined });
                          setShowInlineFollowup(false);
                        }}
                        onTime={() => {}}
                      />
                    </div>
                  )}
                  {!showInlineFollowup && (
                    <div className="bg-obsidian-700/60 border border-obsidian-400/70 rounded-xl p-4 space-y-2">
                      {detailLead.followUpDate ? (() => {
                        const today = new Date(); today.setHours(0, 0, 0, 0);
                        const target = new Date(detailLead.followUpDate + 'T00:00:00');
                        const diff = Math.round((target.getTime() - today.getTime()) / 86400000);
                        const countdown = diff < 0 ? `Overdue ${Math.abs(diff)} day${Math.abs(diff) !== 1 ? 's' : ''}` :
                                          diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : `In ${diff} days`;
                        const urgent = diff <= 0;
                        return (
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <CalendarCheck size={13} className="text-gray-500 shrink-0" />
                              <span className="text-white text-sm">{target.toLocaleDateString('en-MY', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                            </div>
                            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full shrink-0 ${urgent ? 'bg-red-500/15 text-red-400 border border-red-500/25' : 'bg-obsidian-600/60 text-gray-400 border border-obsidian-500/30'}`}>{countdown}</span>
                          </div>
                        );
                      })() : (
                        <p className="text-gray-600 text-sm">No follow-up date set</p>
                      )}
                      {detailLead.followUpRemark && (
                        <p className="text-gray-300 text-sm pl-5">{detailLead.followUpRemark}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* Booking Fee */}
                <div className="space-y-2">
                  <p className="text-gray-500 text-xs font-semibold uppercase tracking-wide">Booking Fee</p>
                  {detailLead.bookingFee ? (
                    <div className="bg-obsidian-700/60 border border-obsidian-400/70 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                      <div>
                        <span className="text-gold-400 text-sm font-semibold">{formatRM(detailLead.bookingFee)}</span>
                        {detailLead.bookingFeeRecordedAt && (
                          <p className="text-gray-600 text-[11px] mt-0.5">
                            {new Date(detailLead.bookingFeeRecordedAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        {detailLead.bookingFeeReceiptUrl && (
                          <a
                            href={detailLead.bookingFeeReceiptUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={e => e.stopPropagation()}
                            className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                          >
                            <FileText size={12} />Proof
                          </a>
                        )}
                        {detailLead.bookingFeeDepositReceiptUrl && (
                          <a
                            href={detailLead.bookingFeeDepositReceiptUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={e => e.stopPropagation()}
                            className="flex items-center gap-1 text-xs text-green-400 hover:text-green-300"
                          >
                            <Receipt size={12} />Deposit Receipt
                          </a>
                        )}
                        {(!detailLead.bookingFeeLocked || isDirector) ? (
                          <button
                            onClick={() => openBookingFee(String(detailLead.bookingFee), detailLead.bookingFeeReceiptUrl ?? '')}
                            className="text-xs text-gold-400 hover:text-gold-300 font-medium"
                          >
                            Edit
                          </button>
                        ) : (
                          <span className="flex items-center gap-1 text-xs text-gray-600" title="Submitted — only a director can edit">
                            <Lock size={11} />Locked
                          </span>
                        )}
                        {!isShareHolder && (
                          <button
                            onClick={() => { setCancelRefundForm({ bank: '', accountNo: '', accountName: '' }); setShowCancelBookingModal(true); }}
                            className="text-xs text-red-400 hover:text-red-300 font-medium"
                          >
                            Cancel & Refund
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => openBookingFee('', '')}
                      className="w-full flex items-center justify-center gap-2 bg-obsidian-700/60 border border-dashed border-obsidian-400/70 hover:border-gold-500/50 rounded-xl px-4 py-3 text-gray-400 hover:text-gold-400 transition-colors text-sm font-medium"
                    >
                      <Banknote size={14} />+ Add Booking Fee
                    </button>
                  )}
                </div>

                {/* Payment method — only show when not yet tagged */}
                {detailLead.leadStatus === 'follow_up' && !detailLead.dealType && !detailLead.cashWorkOrder && !detailLead.loanWorkOrder && !isShareHolder && (
                  <div className="space-y-2">
                    <p className="text-gray-600 text-xs font-semibold uppercase tracking-wide text-center">How is customer paying?</p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => {
                          updateCustomer(detailLead.id, { dealType: 'loan' });
                        }}
                        className="flex items-center justify-center gap-2 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 text-purple-400 py-3 rounded-xl text-sm font-semibold transition-colors touch-manipulation"
                      >
                        <Banknote size={14} />Loan
                      </button>
                      <button
                        onClick={() => {
                          updateCustomer(detailLead.id, { dealType: 'cash' });
                        }}
                        className="flex items-center justify-center gap-2 bg-green-500/10 hover:bg-green-500/20 border border-green-500/30 text-green-400 py-3 rounded-xl text-sm font-semibold transition-colors touch-manipulation"
                      >
                        <Banknote size={14} />Cash
                      </button>
                    </div>
                  </div>
                )}

                {/* Cash lead — tagged, not yet work order */}
                {detailLead.dealType === 'cash' && !detailLead.cashWorkOrder && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-3 py-2.5 bg-green-500/5 border border-green-500/20 rounded-xl">
                      <div className="flex items-center gap-2">
                        <Banknote size={13} className="text-green-400" />
                        <span className="text-green-400 text-sm font-semibold">Cash Buyer</span>
                      </div>
                      <span className="text-gray-500 text-xs">Follow up to close</span>
                    </div>
                    {!isShareHolder && (
                      <button
                        onClick={() => {
                          const interestedCar = cars.find(car => car.id === detailLead.interestedCarId);
                          setLoanForm({ dealPrice: String(interestedCar?.sellingPrice ?? ''), carId: detailLead.interestedCarId ?? '' });
                          setSidebarLead(detailLead);
                          setSidebarCashFlow(true);
                          setSidebarView('car_select');
                          setDetailLead(null);
                        }}
                        className="w-full flex items-center justify-center gap-2 bg-obsidian-700/60 hover:bg-obsidian-600/60 border border-obsidian-400/50 text-gray-300 py-2.5 rounded-xl text-sm font-medium transition-colors touch-manipulation"
                      >
                        <ClipboardList size={14} />Create Cash Work Order
                      </button>
                    )}
                  </div>
                )}
              </div>}

              {/* Loans tab */}
              {detailTab === 'timeline' && (() => {
                const portalCases = loanCases
                  .filter(c => c.customerId === detailLead.id)
                  .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
                const LC_STATUS_COLORS: Record<string, string> = {
                  pending: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30',
                  under_review: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
                  approved: 'bg-green-500/15 text-green-300 border-green-500/30',
                  rejected: 'bg-red-500/15 text-red-300 border-red-500/30',
                  need_more_info: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
                  appeal: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
                  withdrawn: 'bg-gray-500/15 text-gray-400 border-gray-500/30',
                  cancelled: 'bg-gray-500/15 text-gray-400 border-gray-500/30',
                };
                const LC_STATUS_LABELS: Record<string, string> = {
                  pending: 'Pending', under_review: 'Submitted', approved: 'Approved',
                  rejected: 'Rejected', need_more_info: 'More Info Needed', appeal: 'Appeal',
                  withdrawn: 'Withdrawn', cancelled: 'Cancelled',
                };
                // Old-system submissions not yet in the portal
                const oldApps = (detailLead.loanApplications ?? []).filter(
                  app => !portalCases.some(pc => pc.bank === app.bank)
                );
                const OLD_APP_COLORS: Record<string, string> = {
                  submitted: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
                  approved: 'bg-green-500/15 text-green-300 border-green-500/30',
                  rejected: 'bg-red-500/15 text-red-300 border-red-500/30',
                  cancelled: 'bg-gray-500/15 text-gray-400 border-gray-500/30',
                };
                // If the customer's open cases point at more than one distinct car, surface
                // that here — it's a signal of which models they're actually torn between.
                const openCarIds = [...new Set(
                  portalCases
                    .filter(lc => !['rejected', 'cancelled', 'withdrawn'].includes(lc.status) && lc.carId)
                    .map(lc => lc.carId!)
                )];
                const interestedCars = openCarIds.map(id => getCar(id)).filter((c): c is NonNullable<typeof c> => !!c);

                // Group live cases by bank — more than one live case at the same bank is a
                // duplicate submission and must be resolved down to a single case.
                const liveByBank = new Map<string, LoanCase[]>();
                portalCases.filter(lc => DUPLICATE_CASE_STATUSES.includes(lc.status)).forEach(lc => {
                  const arr = liveByBank.get(lc.bank) ?? [];
                  arr.push(lc);
                  liveByBank.set(lc.bank, arr);
                });
                const duplicateCaseIds = new Set(
                  [...liveByBank.values()].filter(group => group.length > 1).flatMap(group => group.map(c => c.id))
                );

                return (
                  <div className="flex-1 overflow-y-auto min-h-0 p-5 pb-20 space-y-3">
                    {interestedCars.length > 1 && (
                      <p className="text-xs text-gray-400 bg-obsidian-700/40 border border-obsidian-400/40 rounded-xl px-3 py-2">
                        Interested in: <span className="text-white font-medium">{interestedCars.map(c => `${c.year} ${c.make} ${c.model}`).join(', ')}</span>
                      </p>
                    )}
                    {[...liveByBank.entries()].filter(([, group]) => group.length > 1).map(([bank, group]) => (
                      <div key={bank} onClick={e => e.stopPropagation()} className="rounded-2xl border border-red-500/40 bg-red-500/10 p-4 space-y-2.5">
                        <p className="text-red-300 text-xs font-semibold">
                          ⚠️ {group.length} duplicate submissions to {bank} — keep one, the rest will be cancelled.
                        </p>
                        <div className="space-y-1.5">
                          {group.map(dc => (
                            <div key={dc.id} className="flex items-center justify-between gap-2 bg-obsidian-800/50 border border-red-500/20 rounded-xl px-3 py-2">
                              <span className="text-xs text-gray-300">
                                RM {dc.loanAmount.toLocaleString()} · {new Date(dc.createdAt).toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                              </span>
                              <button
                                onClick={() => handleKeepThisCase(dc.id, group.filter(x => x.id !== dc.id).map(x => x.id))}
                                className="shrink-0 px-2.5 py-1 rounded-lg bg-red-500/20 border border-red-500/40 text-red-200 text-[11px] font-semibold hover:bg-red-500/30 transition-colors touch-manipulation"
                              >
                                Keep this one
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                    {portalCases.length === 0 && oldApps.length === 0 && (
                      <p className="text-center text-gray-500 text-sm pt-10">No bank submissions yet.</p>
                    )}
                    {/* Old loanApplications (no portal case) */}
                    {oldApps.map(app => {
                      const isUpdating = oldAppUpdateBank === app.bank;
                      return (
                      <div key={app.bank} className="rounded-2xl border border-obsidian-400/40 bg-obsidian-700/20 p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-white text-sm font-semibold">{app.bank}</span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${OLD_APP_COLORS[app.status] ?? ''}`}>
                              {app.status.charAt(0).toUpperCase() + app.status.slice(1)}
                            </span>
                          </div>
                          <span className="text-[10px] text-gray-500 bg-obsidian-600/40 px-2 py-0.5 rounded-full border border-obsidian-400/30">Not in portal</span>
                        </div>
                        {app.approvedAmount && <p className="text-xs text-green-300">Approved: RM {app.approvedAmount.toLocaleString()}</p>}
                        {app.interestRate && <p className="text-xs text-green-300/70">Interest: {app.interestRate}%</p>}
                        {app.rejectionReason && <p className="text-xs text-gray-500 italic">{app.rejectionReason}</p>}
                        {app.status === 'approved' && !detailLead.loanWorkOrder && !isShareHolder && (
                          <button
                            onClick={() => openFinalDeal(detailLead, app.bank, app.approvedAmount)}
                            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-green-500/15 border border-green-500/30 text-green-300 text-xs font-semibold touch-manipulation"
                          >
                            <CheckCircle size={12} />Confirm Deal
                          </button>
                        )}
                        {/* Salesman self-update: status buttons for submitted loans */}
                        {!isShareHolder && app.status === 'submitted' && !isUpdating && (
                          <div className="flex gap-2 pt-1">
                            <button
                              onClick={() => { setOldAppUpdateBank(app.bank); setOldAppNewStatus('approved'); setOldAppAmount(''); setOldAppRate(''); setOldAppReason(''); }}
                              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-green-500/10 border border-green-500/30 text-green-300 text-xs font-semibold touch-manipulation active:scale-[0.97]"
                            >
                              <CheckCircle size={12} />Approved
                            </button>
                            <button
                              onClick={() => { setOldAppUpdateBank(app.bank); setOldAppNewStatus('rejected'); setOldAppAmount(''); setOldAppRate(''); setOldAppReason(''); }}
                              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs font-semibold touch-manipulation active:scale-[0.97]"
                            >
                              <XCircle size={12} />Rejected
                            </button>
                          </div>
                        )}
                        {/* Expanded update form */}
                        {isUpdating && (
                          <div className="space-y-2 pt-1 border-t border-obsidian-400/30 mt-2">
                            <div className="flex gap-2">
                              <button
                                onClick={() => { setOldAppNewStatus('approved'); }}
                                className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${oldAppNewStatus === 'approved' ? 'bg-green-500/20 border-green-500/50 text-green-300' : 'border-obsidian-400/30 text-gray-400'}`}
                              >Approved</button>
                              <button
                                onClick={() => { setOldAppNewStatus('rejected'); }}
                                className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${oldAppNewStatus === 'rejected' ? 'bg-red-500/20 border-red-500/50 text-red-300' : 'border-obsidian-400/30 text-gray-400'}`}
                              >Rejected</button>
                            </div>
                            {oldAppNewStatus === 'approved' && (
                              <>
                                <input
                                  type="number"
                                  value={oldAppAmount}
                                  onChange={e => setOldAppAmount(e.target.value)}
                                  placeholder="Approved amount (RM)"
                                  className="w-full bg-obsidian-700 border border-obsidian-500/50 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-green-500/40"
                                />
                                <input
                                  type="number"
                                  value={oldAppRate}
                                  onChange={e => setOldAppRate(e.target.value)}
                                  placeholder="Interest rate % (optional)"
                                  className="w-full bg-obsidian-700 border border-obsidian-500/50 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-green-500/40"
                                  step="0.01"
                                />
                              </>
                            )}
                            {oldAppNewStatus === 'rejected' && (
                              <input
                                value={oldAppReason}
                                onChange={e => setOldAppReason(e.target.value)}
                                placeholder="Rejection reason (optional)"
                                className="w-full bg-obsidian-700 border border-obsidian-500/50 rounded-xl px-3 py-2.5 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-red-500/40"
                              />
                            )}
                            <div className="flex gap-2">
                              <button
                                onClick={() => setOldAppUpdateBank(null)}
                                className="flex-1 py-2 rounded-xl border border-obsidian-400/30 text-gray-400 text-xs font-semibold touch-manipulation"
                              >Cancel</button>
                              <button
                                onClick={() => {
                                  const updatedApps = (detailLead.loanApplications ?? []).map(a =>
                                    a.bank === app.bank
                                      ? {
                                          ...a,
                                          status: oldAppNewStatus as 'approved' | 'rejected',
                                          ...(oldAppNewStatus === 'approved' ? {
                                            approvedAmount: oldAppAmount ? Number(oldAppAmount) : undefined,
                                            interestRate: oldAppRate ? Number(oldAppRate) : undefined,
                                            approvedAt: new Date().toISOString(),
                                          } : {
                                            rejectionReason: oldAppReason || undefined,
                                          }),
                                        }
                                      : a
                                  );
                                  updateCustomer(detailLead.id, { loanApplications: updatedApps });
                                  setOldAppUpdateBank(null);
                                }}
                                className={`flex-1 py-2 rounded-xl text-white text-xs font-bold touch-manipulation ${oldAppNewStatus === 'approved' ? 'bg-green-600 active:bg-green-500' : 'bg-red-600 active:bg-red-500'}`}
                              >Confirm {oldAppNewStatus === 'approved' ? 'Approved' : 'Rejected'}</button>
                            </div>
                          </div>
                        )}
                        {!isShareHolder && app.status !== 'approved' && app.status !== 'cancelled' && !isUpdating && (
                          <button
                            onClick={() => {
                              setLoanSubmitInitial({ carId: detailLead.interestedCarId || undefined, amount: detailLead.dealPrice || undefined, banks: [app.bank] });
                              setLoanSubmitCustomer(detailLead);
                            }}
                            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl border border-dashed border-sky-500/30 text-xs text-sky-400 hover:border-sky-500/60 hover:text-sky-300 transition-colors touch-manipulation"
                          >
                            <ArrowRight size={12} />Send to Banker Portal
                          </button>
                        )}
                      </div>
                      );
                    })}
                    {portalCases.map(lc => {
                      const lcBanker = users.find(u => u.id === lc.bankerId);
                      const lcCar = cars.find(c => c.id === lc.carId);
                      const lastActivity = loanCaseActivities
                        .filter(a => a.caseId === lc.id)
                        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
                      const isPickerOpen = carPickerCaseId === lc.id;
                      const isConfirmOpen = carPickerConfirmCaseId === lc.id;
                      const isResubmitOpen = carPickerResubmitCaseId?.caseId === lc.id;
                      const resubmitCar = isResubmitOpen ? getCar(carPickerResubmitCaseId!.carId) : undefined;
                      return (
                        // A plain div, not a <button> — it wraps other interactive
                        // elements (the car search input, Change Car, Confirm Deal...),
                        // and a <button> can't legally contain nested interactive content.
                        // Nesting an <input> inside a real <button> broke the DOM enough
                        // that pressing Space while typing in the search box triggered this
                        // card's own click handler instead of typing a space character.
                        <div
                          key={lc.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => setSelectedLoanCaseId(lc.id)}
                          onKeyDown={e => { if (e.key === 'Enter') setSelectedLoanCaseId(lc.id); }}
                          className={`w-full text-left rounded-2xl border p-4 space-y-2 hover:border-gold-500/30 active:scale-[0.99] transition-all touch-manipulation cursor-pointer ${
                            duplicateCaseIds.has(lc.id) ? 'border-red-500/20 bg-obsidian-700/15 opacity-60' : 'border-obsidian-400/40 bg-obsidian-700/30'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-white text-sm font-semibold">{lc.bank}</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${LC_STATUS_COLORS[lc.status] ?? ''}`}>
                                {LC_STATUS_LABELS[lc.status] ?? lc.status}
                              </span>
                              {duplicateCaseIds.has(lc.id) && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-red-500/15 text-red-300 border-red-500/30">
                                  Duplicate — resolve above
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-gray-500 shrink-0">
                              {new Date(lc.createdAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}
                            </span>
                          </div>
                          <p className="text-xs text-gray-400">
                            RM {lc.loanAmount.toLocaleString()} · {lcBanker?.name ?? 'Unknown banker'}
                            {lcCar ? ` · ${lcCar.year} ${lcCar.make} ${lcCar.model}` : ''}
                          </p>
                          {lastActivity && lastActivity.type !== 'status_change' && (
                            <p className="text-xs text-gray-500 italic line-clamp-2">{lastActivity.content}</p>
                          )}
                          {lc.status === 'approved' && !detailLead.loanWorkOrder && !isShareHolder && !duplicateCaseIds.has(lc.id) && (
                            <div
                              onClick={e => { e.stopPropagation(); openFinalDeal(detailLead, lc.bank, lc.approvedAmount ?? lc.loanAmount, lc.carId); }}
                              className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-green-500/15 border border-green-500/30 text-green-300 text-xs font-semibold"
                            >
                              <CheckCircle size={12} />Confirm Deal
                            </div>
                          )}
                          {lc.carSoldAlert && !isShareHolder && (
                            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-2.5 space-y-2">
                              <p className="text-red-300 text-xs font-medium">⚠️ This unit is sold.</p>
                              {!isPickerOpen && (
                                <div
                                  onClick={e => { e.stopPropagation(); handleCaseChangeCarClick(lc); }}
                                  className="w-full flex items-center justify-center py-1.5 rounded-lg bg-red-500/20 border border-red-500/40 text-red-300 text-xs font-semibold"
                                >
                                  Convert Car
                                </div>
                              )}
                            </div>
                          )}
                          {lc.carChangeFollowUp?.type === 'lou_update' && !lc.carSoldAlert && !isShareHolder && (() => {
                            const followUp = lc.carChangeFollowUp!;
                            const toCar = cars.find(c => c.id === followUp.toCarId);
                            const toCarLabel = toCar ? `${toCar.year} ${toCar.make} ${toCar.model}` : 'the new car';
                            return (
                              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-2">
                                <p className="text-amber-300 text-xs font-medium">
                                  Car changed — {lc.bank} needs to reissue the LOU for {toCarLabel}.
                                </p>
                                {louUpdateCaseId === lc.id && (
                                  <div onClick={e => e.stopPropagation()} className="space-y-2 pt-1 border-t border-amber-500/20">
                                    <p className="text-amber-200/70 text-[11px]">New approved terms from {lc.bank} for {toCarLabel}:</p>
                                    <div className="grid grid-cols-3 gap-1.5">
                                      <input
                                        type="number"
                                        value={louUpdateForm.amount}
                                        onChange={e => setLouUpdateForm(f => ({ ...f, amount: e.target.value }))}
                                        placeholder="Amount (RM)"
                                        autoFocus
                                        className="col-span-1 bg-obsidian-800 border border-amber-500/30 rounded-lg px-2 py-1.5 text-white text-xs placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                                      />
                                      <input
                                        type="number"
                                        value={louUpdateForm.rate}
                                        onChange={e => setLouUpdateForm(f => ({ ...f, rate: e.target.value }))}
                                        placeholder="Rate %"
                                        step="0.01"
                                        className="col-span-1 bg-obsidian-800 border border-amber-500/30 rounded-lg px-2 py-1.5 text-white text-xs placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                                      />
                                      <input
                                        type="number"
                                        value={louUpdateForm.tenure}
                                        onChange={e => setLouUpdateForm(f => ({ ...f, tenure: e.target.value }))}
                                        placeholder="Months"
                                        className="col-span-1 bg-obsidian-800 border border-amber-500/30 rounded-lg px-2 py-1.5 text-white text-xs placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                                      />
                                    </div>
                                    <div className="flex gap-2">
                                      <div
                                        onClick={() => { setLouUpdateCaseId(null); setLouUpdateForm({ amount: '', rate: '', tenure: '' }); }}
                                        className="flex-1 flex items-center justify-center py-1.5 rounded-lg border border-obsidian-400/40 text-gray-400 text-xs"
                                      >
                                        Cancel
                                      </div>
                                      <div
                                        onClick={() => handleLouUpdateSubmit(lc)}
                                        className={`flex-1 flex items-center justify-center py-1.5 rounded-lg text-xs font-semibold ${louUpdateForm.amount ? 'bg-amber-500/30 border border-amber-500/60 text-amber-200' : 'bg-amber-500/10 border border-amber-500/20 text-amber-500/40'}`}
                                      >
                                        Save & Clear Flag
                                      </div>
                                    </div>
                                  </div>
                                )}
                                {louUpdateCaseId !== lc.id && (
                                  <div className="flex gap-2">
                                    <div
                                      onClick={e => {
                                        e.stopPropagation();
                                        setLouUpdateCaseId(lc.id);
                                        setLouUpdateForm({ amount: String(lc.loanAmount ?? ''), rate: lc.interestRate ? String(lc.interestRate) : '', tenure: lc.tenure ? String(lc.tenure) : '' });
                                      }}
                                      className="flex-1 flex items-center justify-center py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-semibold"
                                    >
                                      Mark LOU Updated
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                          {isConfirmOpen && (
                            <div onClick={e => e.stopPropagation()} className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-2.5 space-y-2">
                              <p className="text-blue-300 text-xs">This case is still with the bank. Replace car now, or wait for the decision?</p>
                              <div className="flex gap-2">
                                <div
                                  onClick={() => setCarPickerConfirmCaseId(null)}
                                  className="flex-1 flex items-center justify-center py-1.5 rounded-lg border border-obsidian-400/40 text-gray-400 text-xs"
                                >
                                  Wait for Approval
                                </div>
                                <div
                                  onClick={() => { setCarPickerConfirmCaseId(null); setCarPickerCaseId(lc.id); setCarPickerSearch(''); }}
                                  className="flex-1 flex items-center justify-center py-1.5 rounded-lg bg-blue-500/20 border border-blue-500/40 text-blue-300 text-xs font-semibold"
                                >
                                  Replace Car
                                </div>
                              </div>
                            </div>
                          )}
                          {isResubmitOpen && (
                            <div onClick={e => e.stopPropagation()} className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-2">
                              <p className="text-amber-300 text-xs font-medium">
                                Resubmit to {lc.bank} for {resubmitCar ? `${resubmitCar.year} ${resubmitCar.make} ${resubmitCar.model}` : 'the new car'}?
                              </p>
                              <div className="flex gap-2">
                                <div
                                  onClick={() => setCarPickerResubmitCaseId(null)}
                                  className="flex-1 flex items-center justify-center py-1.5 rounded-lg border border-obsidian-400/40 text-gray-400 text-xs"
                                >
                                  Cancel
                                </div>
                                <div
                                  onClick={handleCaseResubmitConfirm}
                                  className="flex-1 flex items-center justify-center py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-semibold"
                                >
                                  Resubmit to {lc.bank}
                                </div>
                              </div>
                            </div>
                          )}
                          {isPickerOpen && (
                            <div onClick={e => e.stopPropagation()} className="space-y-2 rounded-xl border border-blue-500/30 bg-obsidian-800/60 p-2.5">
                              <div className="relative">
                                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-600" />
                                <input
                                  type="text"
                                  value={carPickerSearch}
                                  onChange={e => setCarPickerSearch(e.target.value)}
                                  placeholder="Search make, model, plate…"
                                  autoFocus
                                  className="w-full bg-obsidian-700 border border-obsidian-500/50 rounded-lg pl-7 pr-2.5 py-1.5 text-white text-xs placeholder-gray-600 focus:outline-none focus:border-blue-500/50"
                                />
                              </div>
                              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                                {cars.filter(c => {
                                  // Still list the car already on this case — picking it again is how
                                  // you re-price a deal without actually switching to a different unit.
                                  const isCurrent = c.id === lc.carId;
                                  if (!isCurrent && (c.status === 'sold' || c.status === 'delivered' || c.status === 'deal_pending')) return false;
                                  if (!carPickerSearch) return true;
                                  const q = carPickerSearch.toLowerCase();
                                  return `${c.year} ${c.make} ${c.model} ${c.carPlate ?? ''}`.toLowerCase().includes(q);
                                }).map(c => (
                                  <div
                                    key={c.id}
                                    onClick={() => handleCasePickCar(lc, c.id)}
                                    className="rounded-lg px-2.5 py-2 bg-obsidian-700/60 border border-obsidian-400/50 hover:border-blue-500/50 cursor-pointer"
                                  >
                                    <p className="text-white text-xs font-medium truncate">
                                      {c.year} {c.make} {c.model}{c.id === lc.carId ? ' (current)' : ''}
                                    </p>
                                    <p className="text-gray-500 text-[11px]">{c.colour} · {c.sellingPrice > 0 ? formatRM(c.sellingPrice) : 'TBD'}</p>
                                  </div>
                                ))}
                              </div>
                              <div
                                onClick={() => { setCarPickerCaseId(null); setCarPickerSearch(''); }}
                                className="text-center text-xs text-gray-500 hover:text-gray-300 py-1"
                              >
                                Cancel
                              </div>
                            </div>
                          )}
                          {!isShareHolder && !lc.carSoldAlert && !isPickerOpen && !isConfirmOpen && !isResubmitOpen && (
                            <div
                              onClick={e => { e.stopPropagation(); handleCaseChangeCarClick(lc); }}
                              className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg border border-obsidian-400/40 text-gray-500 hover:text-gray-300 hover:border-obsidian-400/70 text-xs font-medium transition-colors"
                            >
                              <Repeat size={11} />Change Car
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {!isShareHolder && (
                      <button
                        onClick={() => { setLoanSubmitInitial({ carId: detailLead.interestedCarId || undefined, amount: detailLead.dealPrice || undefined }); setLoanSubmitCustomer(detailLead); }}
                        className="w-full flex items-center justify-center gap-1.5 py-3 rounded-2xl border border-dashed border-sky-500/30 text-xs text-sky-400 hover:text-sky-300 hover:border-sky-500/50 transition-colors touch-manipulation"
                      >
                        <Plus size={12} />Submit to Banker Portal
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Floating corner FAB — primary action only */}
              {(() => {
                if (detailLead.delivered) {
                  return (
                    <div className="absolute right-4 bottom-4 flex items-center gap-2 bg-green-500/10 border border-green-500/30 text-green-400 px-4 h-12 rounded-full text-sm font-semibold shadow-lg" style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}>
                      <CheckCircle size={15} />Delivered
                    </div>
                  );
                }
                if ((detailLead.cashWorkOrder || detailLead.loanWorkOrder) && !isShareHolder) {
                  return (
                    <button onClick={() => { setDeliveryPhotoUrl(''); setShowDeliveryModal(true); }} className="absolute right-4 bottom-4 flex items-center gap-2 bg-violet-500 hover:bg-violet-400 text-white px-4 h-12 rounded-full text-sm font-semibold shadow-[0_4px_20px_rgba(139,92,246,0.4)] transition-all touch-manipulation active:scale-95" style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}>
                      <Truck size={15} />Deliver
                    </button>
                  );
                }
                if (detailLead.leadStatus === 'test_drive' && !isShareHolder) {
                  return (
                    <button onClick={() => { openSidebar(detailLead); setDetailLead(null); }} className="absolute right-4 bottom-4 flex items-center gap-2 bg-yellow-400 hover:bg-yellow-300 text-obsidian-900 px-4 h-12 rounded-full text-sm font-bold shadow-[0_4px_20px_rgba(234,179,8,0.4)] transition-all touch-manipulation active:scale-95" style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}>
                      Next Step <ArrowRight size={15} />
                    </button>
                  );
                }
                if (detailLead.leadStatus === 'contacted' && !isShareHolder) {
                  return (
                    <button onClick={() => { openTdSchedule(detailLead); setDetailLead(null); }} className="absolute right-4 bottom-4 flex items-center gap-2 bg-yellow-400 hover:bg-yellow-300 text-obsidian-900 px-4 h-12 rounded-full text-sm font-bold shadow-[0_4px_20px_rgba(234,179,8,0.4)] transition-all touch-manipulation active:scale-95" style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}>
                      <Car size={15} />Test Drive
                    </button>
                  );
                }
                return null;
              })()}
                </div>
              </div>
            </div>
          </>,
          document.body,
        );
      })()}

      {/* ── Delivery Modal ───────────────────────────────── */}
      <Modal isOpen={showDeliveryModal} onClose={() => setShowDeliveryModal(false)} title="Confirm Delivery" maxWidth="max-w-sm">
        {detailLead && (
          <div className="space-y-4">
            <p className="text-gray-400 text-sm">Confirm that the car has been delivered and payment collected.</p>
            <div>
              <label className="block text-gray-300 text-xs font-medium mb-1.5">Delivery Photo <span className="text-gray-600">(optional)</span></label>
              {deliveryPhotoUrl ? (
                <div className="relative inline-block w-full">
                  <img src={deliveryPhotoUrl} alt="Delivery" className="w-full h-40 object-cover rounded-lg border border-obsidian-400/60" />
                  <button onClick={() => setDeliveryPhotoUrl('')} className="absolute top-2 right-2 bg-black/60 text-white rounded-full p-0.5"><X size={12} /></button>
                </div>
              ) : (
                <button
                  onClick={() => deliveryPhotoRef.current?.click()}
                  disabled={deliveryUploading}
                  className="w-full border-2 border-dashed border-obsidian-400/60 hover:border-green-500/50 rounded-lg p-4 flex flex-col items-center gap-2 text-gray-600 hover:text-green-400 transition-colors"
                >
                  {deliveryUploading ? <span className="text-xs">Uploading...</span> : <><Upload size={18} /><span className="text-xs">Upload delivery photo</span></>}
                </button>
              )}
              <input ref={deliveryPhotoRef} type="file" accept="image/*" className="hidden" onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setDeliveryUploading(true);
                try {
                  const url = await uploadToStorage(file, 'delivery');
                  setDeliveryPhotoUrl(url);
                } finally {
                  setDeliveryUploading(false);
                }
                e.target.value = '';
              }} />
            </div>
            <div className="flex gap-3">
              <button onClick={() => setShowDeliveryModal(false)} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
              <button onClick={() => handleDeliveryConfirm(detailLead)} className="flex-1 flex items-center justify-center gap-2 btn-gold px-4 py-2.5 rounded-lg text-sm font-medium">
                <Truck size={14} />Confirm Delivery
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Booking Fee Modal ──────────────────────────── */}
      <Modal isOpen={showBookingFeeModal} onClose={() => setShowBookingFeeModal(false)} title="Booking Fee" maxWidth="max-w-sm">
        {detailLead && (
          <div className="space-y-4">
            <div>
              <label className="block text-gray-300 text-xs font-medium mb-1.5">Amount (RM)</label>
              <div className="bg-obsidian-700/60 border border-obsidian-400/70 rounded-lg px-3 py-2.5 flex items-center gap-2">
                <span className="text-gray-500 text-sm">RM</span>
                <input
                  type="number"
                  autoFocus
                  className="flex-1 bg-transparent text-white text-sm outline-none"
                  placeholder="0"
                  value={bookingFeeAmount}
                  onChange={e => setBookingFeeAmount(e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="block text-gray-300 text-xs font-medium mb-1.5">Proof of Payment <span className="text-red-400">*</span></label>
              <p className="text-gray-600 text-[11px] mb-1.5 -mt-1">Required to submit — once submitted this locks and only a director can edit it.</p>
              {bookingFeeReceiptUrl ? (
                <div className="relative inline-block w-full">
                  <img src={bookingFeeReceiptUrl} alt="Receipt" className="w-full h-40 object-cover rounded-lg border border-obsidian-400/60" />
                  <button onClick={() => { setBookingFeeReceiptUrl(''); setBookingFeeFile(null); }} className="absolute top-2 right-2 bg-black/60 text-white rounded-full p-0.5"><X size={12} /></button>
                </div>
              ) : (
                <button
                  onClick={() => bookingFeeReceiptRef.current?.click()}
                  disabled={bookingFeeUploading}
                  className="w-full border-2 border-dashed border-obsidian-400/60 hover:border-gold-500/50 rounded-lg p-4 flex flex-col items-center gap-2 text-gray-600 hover:text-gold-400 transition-colors"
                >
                  {bookingFeeUploading ? <span className="text-xs">Uploading...</span> : <><Upload size={18} /><span className="text-xs">Upload receipt</span></>}
                </button>
              )}
              <input ref={bookingFeeReceiptRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setBookingFeeUploading(true);
                try {
                  const url = await uploadToStorage(file, 'booking-receipts');
                  setBookingFeeReceiptUrl(url);
                  setBookingFeeFile(file);
                } finally {
                  setBookingFeeUploading(false);
                }
                e.target.value = '';
              }} />
            </div>
            {isSalesperson && detailLead.interestedCarId && <div className="space-y-2" role="group" aria-label="Paid">
              <label className="block text-gray-300 text-xs font-medium">Date paid
                <input type="date" className="mt-1.5 w-full bg-obsidian-700/60 border border-obsidian-400/70 rounded-lg px-3 py-2.5 text-white text-sm outline-none" max={klToday()} value={bookingFeePaidOn} onChange={e => setBookingFeePaidOn(e.target.value)} />
              </label>
              <div role="radiogroup" aria-label="How paid" className="grid grid-cols-3 gap-2">
                {CLAIM_METHODS.map(m => <button key={m.id} type="button" role="radio" aria-checked={bookingFeeMethod === m.id} onClick={() => setBookingFeeMethod(m.id)}
                  className={`rounded-lg min-h-[40px] text-sm border ${bookingFeeMethod === m.id ? 'border-gold-500 bg-gold-500/15 text-gold-300' : 'border-obsidian-400/70 text-gray-300'}`}>{m.label}</button>)}
              </div>
            </div>}
            <div className="flex gap-3">
              <button onClick={() => setShowBookingFeeModal(false)} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
              <button
                disabled={!bookingFeeAmount || Number(bookingFeeAmount) <= 0 || !bookingFeeReceiptUrl || bookingFeeSubmitting
                  || (isSalesperson && !!detailLead.interestedCarId && (!bookingFeeFile || !bookingFeePaidOn || bookingFeePaidOn > klToday()))}
                onClick={async () => {
                  setBookingFeeSubmitting(true);
                  try {
                    const amount = Number(bookingFeeAmount);
                    const toDirector = isSalesperson && !!detailLead.interestedCarId && !!bookingFeeFile;
                    if (toDirector) await submitClaim({ carId: detailLead.interestedCarId!, piece: 'deposit', amountCents: Math.round(amount * 100), paidOn: bookingFeePaidOn,
                      method: bookingFeeMethod, note: 'Booking fee', requestId: bookingFeeRequest.current }, bookingFeeFile!);
                    const car = cars.find(c => c.id === detailLead.interestedCarId);
                    const carLabel = car ? `${car.year} ${car.make} ${car.model}${car.variant ? ' ' + car.variant : ''}` : undefined;
                    const salesmanName = users.find(u => u.id === detailLead.assignedSalesId)?.name ?? currentUser?.name ?? '-';
                    const bytes = await buildDepositReceiptPdf({
                      customerName: detailLead.name,
                      carLabel,
                      carPlate: car?.carPlate,
                      salesmanName,
                      amount,
                      generatedAt: new Date(),
                    });
                    const receiptUrl = await uploadDepositReceipt(bytes, detailLead.id, supabase.storage.from('car-photos'));
                    await updateCustomer(detailLead.id, {
                      bookingFee: amount,
                      bookingFeeReceiptUrl,
                      bookingFeeRecordedAt: new Date().toISOString(),
                      bookingFeeLocked: true,
                      bookingFeeDepositReceiptUrl: receiptUrl,
                      ...(toDirector ? { bookingFeeClaimed: true } : {}),
                      lastActionAt: new Date().toISOString(),
                    });
                    setShowBookingFeeModal(false);
                    if (toDirector) toast.success('Sent to director');
                  } catch (err: any) {
                    toast.error(err?.message ?? 'Failed to submit booking fee');
                  } finally {
                    setBookingFeeSubmitting(false);
                  }
                }}
                className="flex-1 flex items-center justify-center gap-2 btn-gold px-4 py-2.5 rounded-lg text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Banknote size={14} />{bookingFeeSubmitting ? 'Submitting…' : isSalesperson && detailLead.interestedCarId ? 'Send to director' : 'Submit'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Cancel Booking & Refund Modal ─────────────────
          Creates a customer_refund Payment — same type/flow Payments → Refund Claims
          already handles — then kills the lead, since a cancelled booking means the
          deal is off. Director transfers the money and uploads the receipt from
          Payments, same as every other refund claim in the app. */}
      <Modal isOpen={showCancelBookingModal} onClose={() => setShowCancelBookingModal(false)} title="Cancel Booking & Refund" maxWidth="max-w-sm">
        {detailLead && (
          <div className="space-y-4">
            <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2.5">
              <p className="text-red-300 text-xs">
                This refunds <span className="font-semibold">{formatRM(detailLead.bookingFee ?? 0)}</span> to {detailLead.name} and marks this lead as cancelled (dead). The director will see this under Payments → Refund Claims to transfer the money and upload the receipt.
              </p>
            </div>
            <div className="space-y-2">
              <input
                value={cancelRefundForm.bank}
                onChange={e => setCancelRefundForm(f => ({ ...f, bank: e.target.value }))}
                placeholder="Bank name (e.g. Maybank)"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-obsidian-400/40 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-gold-500/50 transition-colors"
              />
              <input
                value={cancelRefundForm.accountNo}
                onChange={e => setCancelRefundForm(f => ({ ...f, accountNo: e.target.value }))}
                placeholder="Account number"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-obsidian-400/40 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-gold-500/50 font-mono tracking-wider transition-colors"
              />
              <input
                value={cancelRefundForm.accountName}
                onChange={e => setCancelRefundForm(f => ({ ...f, accountName: e.target.value }))}
                placeholder="Account holder name"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-obsidian-400/40 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-gold-500/50 transition-colors"
              />
            </div>
            <div className="flex gap-3">
              <button onClick={() => setShowCancelBookingModal(false)} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Back</button>
              <button
                disabled={savingCancelRefund || !cancelRefundForm.bank.trim() || !cancelRefundForm.accountNo.trim() || !cancelRefundForm.accountName.trim()}
                onClick={() => handleCancelBookingRefund(detailLead)}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-red-500 hover:bg-red-600 text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {savingCancelRefund ? 'Submitting…' : 'Confirm Cancellation'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Next Step Modal ────────────────────────────── */}
      <Modal
        isOpen={!!sidebarLead}
        onClose={closeSidebar}
        title={sidebarView === 'car_select' ? 'Select Car' : sidebarView === 'cash' ? 'Cash Purchase' : 'Next Step'}
        maxWidth="max-w-lg"
      >
        {sidebarLead && (
          <div className="space-y-4 min-h-[360px]">
            {/* Customer info card — always visible */}
            <div className="bg-obsidian-700/60 border border-obsidian-400/70 rounded-xl px-3 py-2.5 flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-yellow-500/20 border border-yellow-500/30 flex items-center justify-center text-yellow-400 font-bold text-sm uppercase shrink-0">
                {sidebarLead.name.charAt(0)}
              </div>
              <div className="min-w-0">
                <p className="text-white font-medium text-sm truncate">{sidebarLead.name}</p>
                <p className="text-gray-500 text-xs">{sidebarLead.phone} · <span className="text-yellow-400">Test Drive Done</span></p>
              </div>
            </div>

            {/* ── Step 1: Options ── */}
            {sidebarView === 'options' && (
              <div className="space-y-2">
                <button
                  onClick={handleFollowUp}
                  className="w-full text-left bg-obsidian-700/60 hover:bg-obsidian-600/60 border border-obsidian-400/60 hover:border-gold-500/40 rounded-xl p-3 transition-all group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-gold-500/10 border border-gold-500/20 flex items-center justify-center shrink-0">
                      <CalendarCheck size={16} className="text-gold-400" />
                    </div>
                    <div className="flex-1">
                      <p className="text-white text-sm font-medium">Follow Up</p>
                      <p className="text-gray-500 text-xs">Continue nurturing this lead</p>
                    </div>
                    <ChevronRight size={15} className="text-gray-600 group-hover:text-gold-400 transition-colors shrink-0" />
                  </div>
                </button>

                <button
                  onClick={() => { setSidebarCashFlow(false); setSidebarView('car_select'); }}
                  className="w-full text-left bg-obsidian-700/60 hover:bg-obsidian-600/60 border border-obsidian-400/60 hover:border-green-500/40 rounded-xl p-3 transition-all group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-green-500/10 border border-green-500/20 flex items-center justify-center shrink-0">
                      <Banknote size={16} className="text-green-400" />
                    </div>
                    <div className="flex-1">
                      <p className="text-white text-sm font-medium">Proceed with Loan</p>
                      <p className="text-gray-500 text-xs">Submit loan application now</p>
                    </div>
                    <ChevronRight size={15} className="text-gray-600 group-hover:text-green-400 transition-colors shrink-0" />
                  </div>
                </button>

                <button
                  onClick={() => { setSidebarCashFlow(true); setSidebarView('car_select'); }}
                  className="w-full text-left bg-obsidian-700/60 hover:bg-obsidian-600/60 border border-obsidian-400/60 hover:border-purple-500/40 rounded-xl p-3 transition-all group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0">
                      <Banknote size={16} className="text-purple-400" />
                    </div>
                    <div className="flex-1">
                      <p className="text-white text-sm font-medium">Cash Purchase</p>
                      <p className="text-gray-500 text-xs">Customer paying in full cash</p>
                    </div>
                    <ChevronRight size={15} className="text-gray-600 group-hover:text-purple-400 transition-colors shrink-0" />
                  </div>
                </button>
              </div>
            )}

            {/* ── Step 2: Car Selection ── */}
            {sidebarView === 'car_select' && (
              <>
                <button
                  onClick={() => setSidebarView('options')}
                  className="flex items-center gap-1 text-xs text-gray-500 hover:text-white transition-colors"
                >
                  ← Back
                </button>
                <p className="text-gray-400 text-sm">Select the car to submit for loan. You can change the car or keep the current one.</p>
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {cars.filter(c => c.status !== 'sold' && c.status !== 'delivered').map(c => {
                    const isSelected = loanForm.carId === c.id;
                    const statusColors: Record<string, string> = {
                      coming_soon: 'text-purple-400 bg-purple-500/10 border-purple-500/20',
                      in_workshop: 'text-orange-400 bg-orange-500/10 border-orange-500/20',
                      ready: 'text-gold-400 bg-gold-500/10 border-gold-500/20',
                      photo_complete: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
                      submitted: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
                      deal_pending: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20',
                      available: 'text-green-400 bg-green-500/10 border-green-500/20',
                      reserved: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20',
                    };
                    const statusLabels: Record<string, string> = {
                      coming_soon: 'Coming Soon', in_workshop: 'Workshop', ready: 'Ready',
                      photo_complete: 'Photo Done', submitted: 'Submitted', deal_pending: 'Deal Pending',
                      available: 'Available', reserved: 'Reserved',
                    };
                    return (
                      <button
                        key={c.id}
                        onClick={() => setLoanForm({ ...loanForm, carId: c.id, dealPrice: String(c.sellingPrice > 0 ? c.sellingPrice : '') })}
                        className={`w-full text-left rounded-xl p-3 border transition-all ${
                          isSelected
                            ? 'bg-green-500/10 border-green-500/40'
                            : 'bg-obsidian-700/60 border-obsidian-400/60 hover:border-[#3C321E]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className={`text-sm font-medium truncate ${isSelected ? 'text-green-300' : 'text-white'}`}>
                              {c.year} {c.make} {c.model}
                            </p>
                            <p className="text-gray-500 text-xs mt-0.5">{c.colour} · {c.sellingPrice > 0 ? formatRM(c.sellingPrice) : 'TBD'}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`text-xs px-2 py-0.5 rounded-full border ${statusColors[c.status] ?? 'text-gray-400 bg-gray-500/10 border-gray-500/20'}`}>
                              {statusLabels[c.status] ?? c.status}
                            </span>
                            {isSelected && <span className="text-green-400 text-xs font-medium">✓</span>}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => {
                    const car = getCar(loanForm.carId);
                    if (sidebarCashFlow && sidebarLead) {
                      setWoForm({
                        ...emptyWorkOrder,
                        sellingPrice: car?.sellingPrice ?? 0,
                        bookingFee: sidebarLead.bookingFee ?? sidebarLead.loanWorkOrder?.bookingFee ?? sidebarLead.cashWorkOrder?.bookingFee ?? 0,
                        customerName: sidebarLead.name,
                        customerIc: sidebarLead.ic ?? '',
                        customerPhone: sidebarLead.phone,
                        customerEmail: sidebarLead.email ?? '',
                      });
                      setWorkOrderCarId(loanForm.carId);
                      setWorkOrderCustomer(sidebarLead);
                      setWorkOrderType('cash');
                      closeSidebar();
                    } else {
                      handleProceedLoan();
                    }
                  }}
                  disabled={!loanForm.carId}
                  className={`w-full disabled:opacity-50 disabled:cursor-not-allowed text-white py-2.5 rounded-lg text-sm font-medium transition-colors ${sidebarCashFlow ? 'bg-purple-600 hover:bg-purple-500' : 'bg-green-500 hover:bg-green-400'}`}
                >
                  {sidebarCashFlow ? 'Continue to Cash Deal' : 'Continue to Loan Submission'}
                </button>
              </>
            )}


          </div>
        )}
      </Modal>

      {/* Add/Edit Customer Modal */}
      <Modal isOpen={showModal} onClose={() => { setShowModal(false); setEditTarget(null); }} title={editTarget ? 'Edit Customer' : 'New Customer'} maxWidth="max-w-lg sm:max-w-2xl">
        <div className="space-y-5 form-lg">
          <FormField label="Full Name *" error={errors.name}>
            <input className={inputCls(errors.name)} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ahmad Bin Ismail" autoFocus />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Phone *" error={errors.phone}>
              <input className={inputCls(errors.phone)} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="+601X-XXXXXXX" />
            </FormField>
            <FormField label="Source">
              <select className={inputCls()} value={form.source} onChange={e => setForm({ ...form, source: e.target.value as Customer['source'] })}>
                <option value="walk_in">Walk-in</option>
                <option value="referral">Referral</option>
                <option value="fb_marketplace">FB Marketplace</option>
                <option value="fb_page">FB Page</option>
                <option value="mudah">Mudah</option>
                <option value="online">Online</option>
                <option value="repeat">Repeat Customer</option>
              </select>
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-4">
            {editTarget && (
              <FormField label="Lead Status">
                <select className={inputCls()} value={form.leadStatus} onChange={e => setForm({ ...form, leadStatus: e.target.value as Customer['leadStatus'] })}>
                  {(['contacted', 'test_drive', 'follow_up'] as Customer['leadStatus'][]).map(s => (
                    <option key={s} value={s}>{LEAD_STATUS_LABELS[s]}</option>
                  ))}
                </select>
              </FormField>
            )}
            <FormField label="Interested Car" className={editTarget ? '' : 'col-span-2'}>
              {(() => {
                const selectedCar = cars.find(car => car.id === form.interestedCarId);
                const availableCars = cars.filter(car => car.status !== 'sold');
                const q = carQuery.trim().toLowerCase();
                const filteredCars = !q ? availableCars : availableCars.filter(car =>
                  (car.carPlate ?? '').toLowerCase().includes(q) ||
                  car.make.toLowerCase().includes(q) ||
                  car.model.toLowerCase().includes(q) ||
                  String(car.year).includes(q)
                );
                return selectedCar ? (
                  <div className="flex items-center gap-3 bg-obsidian-700/60 border border-obsidian-400/60 rounded-lg pl-3 pr-2.5 py-2 sm:py-3.5">
                    {selectedCar.carPlate && (
                      <span className="shrink-0 font-mono font-semibold text-xs rounded bg-[#2C2415] text-gold-300 border border-[#3C321E] tracking-wider px-2 py-0.5">
                        {selectedCar.carPlate}
                      </span>
                    )}
                    <span className="flex-1 text-sm text-white truncate">{selectedCar.year} {selectedCar.make} {selectedCar.model}</span>
                    <button
                      type="button"
                      onClick={() => { setForm({ ...form, interestedCarId: '' }); setCarQuery(''); }}
                      className="shrink-0 p-1 rounded text-gray-500 hover:text-red-400 transition-colors"
                    >
                      <X size={15} />
                    </button>
                  </div>
                ) : (
                  <div className="relative" ref={carPickerRef}>
                    <div className="relative">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
                      <input
                        className={`${inputCls()} pl-9`}
                        placeholder="Search by plate, make or model..."
                        value={carQuery}
                        onChange={e => { setCarQuery(e.target.value); positionCarDropdown(); setShowCarDropdown(true); }}
                        onFocus={() => { positionCarDropdown(); setShowCarDropdown(true); }}
                      />
                    </div>
                    {showCarDropdown && createPortal(
                      <div
                        ref={carDropdownPanelRef}
                        className="fixed z-[600] overflow-y-auto rounded-xl bg-obsidian-800 border border-obsidian-400/60 shadow-card-lg divide-y divide-obsidian-400/20"
                        style={{ top: carDropdownPos.top, left: carDropdownPos.left, width: carDropdownPos.width, maxHeight: carDropdownPos.maxHeight }}
                      >
                        {filteredCars.length === 0 ? (
                          <p className="px-4 py-3 text-sm text-gray-600">No cars found</p>
                        ) : (
                          filteredCars.slice(0, 40).map(car => (
                            <button
                              key={car.id}
                              type="button"
                              onClick={() => { setForm({ ...form, interestedCarId: car.id }); setCarQuery(''); setShowCarDropdown(false); }}
                              className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-white/[0.06] transition-colors"
                            >
                              {car.carPlate && (
                                <span className="shrink-0 font-mono font-semibold text-xs rounded bg-[#2C2415] text-gold-300 border border-[#3C321E] tracking-wider px-2 py-0.5">
                                  {car.carPlate}
                                </span>
                              )}
                              <span className="text-sm text-gray-200 truncate">{car.year} {car.make} {car.model}</span>
                            </button>
                          ))
                        )}
                      </div>,
                      document.body
                    )}
                  </div>
                );
              })()}
            </FormField>
          </div>
          {isDirector && (
            <FormField label="Assigned Salesperson *" error={errors.assignedSalesId}>
              <select className={inputCls(errors.assignedSalesId)} value={form.assignedSalesId} onChange={e => setForm({ ...form, assignedSalesId: e.target.value })}>
                <option value="">— Select —</option>
                {salespeople.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </FormField>
          )}
        </div>
        <div className="flex justify-center gap-3 mt-5 sm:mt-7">
          <button onClick={() => { setShowModal(false); setEditTarget(null); }} className="px-6 py-2.5 sm:py-3.5 sm:px-8 btn-ghost rounded-lg text-sm">Cancel</button>
          <button onClick={handleSubmit} className="btn-gold px-6 py-2.5 sm:py-3.5 sm:px-8 rounded-lg text-sm">
            {editTarget ? 'Save Changes' : 'Add Customer'}
          </button>
        </div>
      </Modal>

      {/* Test Drive Scheduling Modal */}
      <Modal isOpen={showTdModal} onClose={() => { setShowTdModal(false); setTdCustomer(null); }} title="Schedule Test Drive" maxWidth="max-w-sm">
        {tdCustomer && (
          <div className="space-y-4">
            <div className="bg-obsidian-700/60 border border-obsidian-400/60 rounded-lg px-3 py-2.5">
              <p className="text-xs text-gray-500 mb-0.5">Customer</p>
              <p className="text-white text-sm font-medium">{tdCustomer.name}</p>
            </div>
            <MiniCalendar
              date={tdForm.date}
              time={tdForm.time}
              onDate={d => setTdForm(f => ({ ...f, date: d, time: '' }))}
              onTime={t => setTdForm(f => ({ ...f, time: t }))}
            />
            <button
              onClick={() => {
                if (!tdForm.date || !tdForm.time) return;
                addTestDrive({
                  id: generateId(),
                  customerId: tdCustomer.id,
                  carId: tdForm.carId,
                  scheduledAt: `${tdForm.date}T${tdForm.time}`,
                  status: 'scheduled',
                  notes: tdForm.notes || undefined,
                  salesId: tdCustomer.assignedSalesId || (currentUser?.id ?? ''),
                  createdAt: new Date().toISOString(),
                });
                updateCustomer(tdCustomer.id, { leadStatus: 'test_drive', lastActionAt: new Date().toISOString() });
                setShowTdModal(false);
                setTdCustomer(null);
              }}
              disabled={!tdForm.date || !tdForm.time}
              className="w-full btn-gold disabled:opacity-40 disabled:cursor-not-allowed py-2.5 rounded-lg text-sm font-medium"
            >
              Save to Calendar
            </button>
            <button
              onClick={() => {
                updateCustomer(tdCustomer.id, { leadStatus: 'test_drive', lastActionAt: new Date().toISOString() });
                setShowTdModal(false);
                openSidebar({ ...tdCustomer, leadStatus: 'test_drive' });
                setTdCustomer(null);
              }}
              className="w-full border border-obsidian-400/50 text-gray-400 hover:text-white py-2.5 rounded-lg text-sm transition-colors"
            >
              Skip Test Drive
            </button>
          </div>
        )}
      </Modal>

      {/* ── Work Order Overlay (Cash & Loan) ─────────── */}
      {workOrderCustomer && (() => {
        const car = getCar(workOrderCarId);
        const bpLiveTotal = woForm.bankProductItems.reduce((s, x) => s + (x.amount || 0), 0);
        const additionalTotal = woForm.additionalItems.reduce((s, x) => s + (x.amount || 0), 0);
        const totalFinalDeal = woForm.sellingPrice + woForm.insurance + bpLiveTotal + additionalTotal - woForm.discount;
        const effectiveBookingFee = woForm.bookingFee
          || workOrderCustomer?.bookingFee
          || workOrderCustomer?.loanWorkOrder?.bookingFee
          || workOrderCustomer?.cashWorkOrder?.bookingFee
          || 0;
        const formTrade = tradeInFigures(woForm);
        const netResult = (workOrderType === 'loan'
          ? totalFinalDeal - woForm.loanAmount - effectiveBookingFee
          : totalFinalDeal - effectiveBookingFee - woForm.downpayment) + formTrade.autoTopUp;
        const netTradeIn = woForm.tradeInPrice - woForm.settlementFigure;

        return createPortal(
          <div className="fixed inset-0 z-[400] bg-[#080808] overflow-y-auto">
            {/* Header */}
            <div className="sticky top-0 z-10 bg-[#0F0E0C] border-b border-obsidian-400/60 px-4 flex items-center justify-between"
              style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))', paddingBottom: '0.75rem' }}>
              <div>
                <p className="text-white font-semibold text-sm">{workOrderIsEdit ? 'Edit Work Order' : workOrderType === 'loan' ? 'Loan Work Order' : 'Cash Work Order'}</p>
                <p className="text-gray-500 text-xs">{workOrderCustomer.name} · {car ? `${car.year} ${car.make} ${car.model}` : ''}</p>
              </div>
              <button onClick={() => { setWorkOrderCustomer(null); setWorkOrderIsEdit(false); }} className="p-1.5 text-gray-500 hover:text-white hover:bg-obsidian-600/60 rounded-lg transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="max-w-lg mx-auto px-4 py-5 space-y-6 pb-32">

              {/* ── Section 1: Deal ── */}
              <div>
                <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest mb-3">Deal of the Car</p>
                <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden">
                  {/* Selling Price — always the car's listing price, never hand-typed */}
                  <div className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                    <span className="text-gray-400 text-sm flex-1">Selling Price</span>
                    <div className="flex items-center gap-2">
                      <span className="text-white text-sm font-medium">{formatRM(car?.sellingPrice ?? 0)}</span>
                      <Lock size={12} className="text-gray-600" />
                    </div>
                  </div>

                  {/* Insurance */}
                  <div className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                    <span className="text-gray-400 text-sm flex-1">Insurance</span>
                    <div className="flex items-center gap-1">
                      <span className="text-gray-600 text-xs">RM</span>
                      <input
                        type="number"
                        value={woForm.insurance || ''}
                        onChange={e => setWoForm(f => ({ ...f, insurance: Number(e.target.value) }))}
                        className="w-28 bg-transparent text-white text-sm text-right outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                        placeholder="0"
                      />
                    </div>
                  </div>

                  {/* Bank Products — item list */}
                  <div className="px-4 py-3 border-b border-obsidian-400/30 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-gray-400 text-sm">Bank Products</span>
                      <button type="button" onClick={() => setWoForm(f => ({ ...f, bankProductItems: [...f.bankProductItems, { label: '', amount: 0 }] }))} className="text-xs text-gold-400 hover:text-gold-300 font-medium">+ Add item</button>
                    </div>
                    {woForm.bankProductItems.length === 0 && (
                      <p className="text-xs text-gray-600 italic">No bank products</p>
                    )}
                    {woForm.bankProductItems.map((bp, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          value={bp.label}
                          onChange={e => setWoForm(f => ({ ...f, bankProductItems: f.bankProductItems.map((x, i) => i === idx ? { ...x, label: e.target.value } : x) }))}
                          placeholder="e.g. Takaful / Processing fee"
                          className="flex-1 bg-obsidian-700/40 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-gray-600 outline-none border border-obsidian-400/30 focus:border-gold-500/40"
                        />
                        <div className="flex items-center gap-1">
                          <span className="text-gray-600 text-xs">RM</span>
                          <input
                            type="number"
                            value={bp.amount || ''}
                            onChange={e => setWoForm(f => ({ ...f, bankProductItems: f.bankProductItems.map((x, i) => i === idx ? { ...x, amount: Number(e.target.value) } : x) }))}
                            className="w-24 bg-transparent text-white text-xs text-right outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                            placeholder="0"
                          />
                        </div>
                        <button type="button" onClick={() => setWoForm(f => ({ ...f, bankProductItems: f.bankProductItems.filter((_, i) => i !== idx) }))} className="text-gray-600 hover:text-red-400 text-xs">✕</button>
                      </div>
                    ))}
                    {woForm.bankProductItems.length > 0 && (
                      <div className="flex justify-end text-xs text-gray-500">Total: RM {woForm.bankProductItems.reduce((s, x) => s + (x.amount || 0), 0).toLocaleString()}</div>
                    )}
                  </div>

                  {/* Additional custom items */}
                  {woForm.additionalItems.map((item, idx) => (
                    <div key={idx} className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                      <input
                        value={item.label}
                        onChange={e => setWoForm(f => ({ ...f, additionalItems: f.additionalItems.map((x, i) => i === idx ? { ...x, label: e.target.value } : x) }))}
                        placeholder="Item name..."
                        className="flex-1 bg-transparent text-gray-300 text-sm outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-gray-600 text-xs">RM</span>
                        <input
                          type="number"
                          value={item.amount || ''}
                          onChange={e => setWoForm(f => ({ ...f, additionalItems: f.additionalItems.map((x, i) => i === idx ? { ...x, amount: Number(e.target.value) } : x) }))}
                          className="w-24 bg-transparent text-white text-sm text-right outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                          placeholder="0"
                        />
                        <button onClick={() => setWoForm(f => ({ ...f, additionalItems: f.additionalItems.filter((_, i) => i !== idx) }))} className="ml-1 text-gray-600 hover:text-red-400 transition-colors">
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  ))}

                  <button
                    onClick={() => setWoForm(f => ({ ...f, additionalItems: [...f.additionalItems, { label: '', amount: 0 }] }))}
                    className="w-full px-4 py-2.5 text-xs text-gray-600 hover:text-gold-400 text-left transition-colors border-b border-obsidian-400/30"
                  >
                    + Add item
                  </button>

                  {/* Reductions */}
                  <div className="px-4 py-2 bg-obsidian-700/30">
                    <p className="text-gray-600 text-xs uppercase tracking-wide">Reduction</p>
                  </div>

                  {/* Loan-specific: Approved Bank display + Loan Amount */}
                  {workOrderType === 'loan' && (
                    <>
                      <div className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                        <span className="text-gray-400 text-sm flex-1">Approved Bank</span>
                        <span className="text-green-400 text-sm font-medium">{woForm.approvedBank || '—'}</span>
                      </div>
                      <div className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                        <span className="text-gray-400 text-sm flex-1">Loan Amount</span>
                        <div className="flex items-center gap-1">
                          <span className="text-red-500/60 text-xs">- RM</span>
                          <input
                            type="number"
                            value={woForm.loanAmount || ''}
                            onChange={e => setWoForm(f => ({ ...f, loanAmount: Number(e.target.value) }))}
                            className="w-28 bg-transparent text-red-400 text-sm text-right outline-none border-b border-transparent focus:border-red-500/40 transition-colors"
                            placeholder="0"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {[
                    { label: 'Booking Fee', key: 'bookingFee' as const },
                    ...(workOrderType === 'cash' ? [{ label: 'Downpayment', key: 'downpayment' as const }] : []),
                    { label: 'Discount', key: 'discount' as const },
                  ].map(row => (
                    <div key={row.key} className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                      <span className="text-gray-400 text-sm flex-1">{row.label}</span>
                      <div className="flex items-center gap-1">
                        <span className="text-red-500/60 text-xs">- RM</span>
                        <input
                          type="number"
                          value={woForm[row.key] || ''}
                          onChange={e => setWoForm(f => ({ ...f, [row.key]: Number(e.target.value) }))}
                          className="w-28 bg-transparent text-red-400 text-sm text-right outline-none border-b border-transparent focus:border-red-500/40 transition-colors"
                          placeholder="0"
                        />
                      </div>
                    </div>
                  ))}
                  {(() => { const wc = getCar(workOrderCarId); return wc && !wc.investorFunded && !wc.investorId && !wc.consignment && !wc.outgoingConsignment; })() && (
                    <IntroducerRow value={woIntro} onChange={(v) => { setWoIntro(v); setWoIntroError(''); }} salespeople={users.filter(u => u.role === 'salesperson')} agents={externalSalesmen}
                      rowCls="flex items-center justify-between gap-3 px-4 py-3 border-b border-obsidian-400/30" inputCls="w-20 bg-transparent text-white text-sm text-right outline-none border-b border-white/15 focus:border-gold-400" />
                  )}
                  {woIntroError && <p role="alert" className="px-4 py-2 text-xs text-red-300 border-b border-obsidian-400/30">{woIntroError}</p>}
                  {woForm.discount > 0 && !isDirectorOrAdmin && (
                    <div className="px-4 py-2 flex items-center gap-2 bg-amber-500/5 border-b border-obsidian-400/30">
                      <AlertCircle size={12} className="text-amber-400 shrink-0" />
                      <p className="text-amber-400/80 text-xs">Discount requires director approval</p>
                    </div>
                  )}

                  {/* Calculation summary */}
                  <div className="px-4 pt-3 pb-1 bg-obsidian-900/50 border-t border-obsidian-400/20">
                    <p className="text-gray-600 text-[10px] uppercase tracking-widest mb-2">Calculation</p>
                    <div className="space-y-1.5">
                      {woForm.sellingPrice > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Selling Price</span>
                          <span className="text-white font-mono">+ {formatRM(woForm.sellingPrice)}</span>
                        </div>
                      )}
                      {woForm.insurance > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Insurance</span>
                          <span className="text-white font-mono">+ {formatRM(woForm.insurance)}</span>
                        </div>
                      )}
                      {woForm.bankProductItems.filter(x => x.amount > 0).map((x, i) => (
                        <div key={i} className="flex justify-between text-sm">
                          <span className="text-gray-400">{x.label || 'Bank Product'}</span>
                          <span className="text-white font-mono">+ {formatRM(x.amount)}</span>
                        </div>
                      ))}
                      {woForm.additionalItems.filter(x => x.amount > 0).map((x, i) => (
                        <div key={i} className="flex justify-between text-sm">
                          <span className="text-gray-400">{x.label || 'Item'}</span>
                          <span className="text-white font-mono">+ {formatRM(x.amount)}</span>
                        </div>
                      ))}
                      {workOrderType === 'loan' && woForm.loanAmount > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Loan Amount</span>
                          <span className="text-red-400 font-mono">− {formatRM(woForm.loanAmount)}</span>
                        </div>
                      )}
                      {effectiveBookingFee > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Booking Fee</span>
                          <span className="text-red-400 font-mono">− {formatRM(effectiveBookingFee)}</span>
                        </div>
                      )}
                      {workOrderType === 'cash' && woForm.downpayment > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Downpayment</span>
                          <span className="text-red-400 font-mono">− {formatRM(woForm.downpayment)}</span>
                        </div>
                      )}
                      {woForm.discount > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Discount</span>
                          <span className="text-red-400 font-mono">− {formatRM(woForm.discount)}</span>
                        </div>
                      )}
                      {formTrade.autoTopUp > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Trade-in settlement top-up (added by the app)</span>
                          <span className="text-amber-300 font-mono">+ {formatRM(formTrade.autoTopUp)}</span>
                        </div>
                      )}
                      <div className="border-t border-obsidian-400/40 pt-2 mt-1 flex items-center justify-between pb-2">
                        <span className={`text-sm font-bold ${netResult < 0 ? 'text-green-400' : netResult > 0 ? 'text-amber-300' : 'text-gold-400'}`}>
                          {netResult < 0 ? 'Refund to Customer' : netResult > 0 ? 'Balance Due' : 'Fully Settled'}
                        </span>
                        <span className={`text-lg font-bold font-mono ${netResult < 0 ? 'text-green-400' : netResult > 0 ? 'text-amber-300' : 'text-gold-400'}`}>
                          {netResult < 0 ? `− ${formatRM(Math.abs(netResult))}` : formatRM(netResult)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* ── Section 2: Customer Details ── */}
              <div>
                <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest mb-3">Customer Details</p>
                <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden divide-y divide-obsidian-400/30">
                  {[
                    { label: 'Full Name', key: 'customerName' as const, placeholder: 'Ahmad Bin Ismail', lower: false },
                    { label: 'IC Number', key: 'customerIc' as const, placeholder: '901231-14-5678', lower: true },
                    { label: 'Phone', key: 'customerPhone' as const, placeholder: '0123456789', lower: false },
                    { label: 'Email', key: 'customerEmail' as const, placeholder: 'email@example.com', lower: true },
                    { label: 'Address', key: 'customerAddress' as const, placeholder: 'Full address...', lower: false },
                  ].map(row => (
                    <div key={row.key} className="flex items-start gap-3 px-4 py-3">
                      <span className="text-gray-500 text-sm w-24 shrink-0 pt-0.5">{row.label}</span>
                      <input
                        value={woForm[row.key]}
                        onChange={e => setWoForm(f => ({ ...f, [row.key]: e.target.value }))}
                        placeholder={row.placeholder}
                        autoCapitalize={row.lower ? 'none' : undefined}
                        spellCheck={row.lower ? false : undefined}
                        className="flex-1 bg-transparent text-white text-sm outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* ── Section 3: Trade-in ── */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest">Trade-in</p>
                  <button
                    onClick={() => setWoForm(f => ({ ...f, hasTradeIn: !f.hasTradeIn }))}
                    className={`w-10 h-6 rounded-full border transition-colors relative ${woForm.hasTradeIn ? 'bg-gold-500 border-gold-500' : 'bg-obsidian-500 border-obsidian-400/60'}`}
                  >
                    <span className={`absolute left-0.5 top-0.5 w-5 h-5 bg-white rounded-full transition-transform shadow ${woForm.hasTradeIn ? 'translate-x-4' : 'translate-x-0'}`} />
                  </button>
                </div>

                {woForm.hasTradeIn && (
                  <div className="space-y-4">
                    {/* Trade-in vs Swap — Trade-in credits the value toward the deal
                        (customer may still owe/be refunded a balance). Swap means this
                        car is the entire consideration for the deal — its eventual
                        purchase price gets set to whatever the deal it settles actually
                        costs (payout/purchase + repair + misc + commission), computed
                        automatically once the deal is delivered, not this rough estimate. */}
                    <div className="flex bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl p-1 gap-1">
                      {([['trade_in', 'Trade-In'], ['swap', 'Swap']] as const).map(([val, label]) => (
                        <button
                          key={val}
                          onClick={() => setWoForm(f => ({ ...f, tradeInMode: val }))}
                          className={`flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${woForm.tradeInMode === val ? 'bg-gold-500 text-obsidian-950' : 'text-gray-400 hover:text-white'}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {woForm.tradeInMode === 'swap' && (
                      <p className="text-gray-500 text-xs px-1">
                        This car is the whole payment for the deal — its price will be set automatically from the full cost of this deal once delivered, not the estimate below.
                      </p>
                    )}

                    {/* Trade-in car details */}
                    <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden divide-y divide-obsidian-400/30">
                      {[
                        { label: 'Car Plate', key: 'tradeInPlate' as const, placeholder: 'WXX 1234' },
                        { label: 'Make', key: 'tradeInMake' as const, placeholder: 'Toyota' },
                        { label: 'Model', key: 'tradeInModel' as const, placeholder: 'Vios' },
                        { label: 'Variant', key: 'tradeInVariant' as const, placeholder: '1.5 E' },
                        { label: 'Colour', key: 'tradeInColour' as const, placeholder: 'White' },
                      ].map(row => (
                        <div key={row.key} className="flex items-center gap-3 px-4 py-3">
                          <span className="text-gray-500 text-sm w-20 shrink-0">{row.label}</span>
                          <input
                            value={woForm[row.key]}
                            onChange={e => setWoForm(f => ({ ...f, [row.key]: e.target.value }))}
                            placeholder={row.placeholder}
                            className="flex-1 bg-transparent text-white text-sm outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                          />
                        </div>
                      ))}
                      {[
                        { label: 'Year', key: 'tradeInYear' as const, placeholder: '2019' },
                        { label: 'Mileage', key: 'tradeInMileage' as const, placeholder: '60000' },
                      ].map(row => (
                        <div key={row.key} className="flex items-center gap-3 px-4 py-3">
                          <span className="text-gray-500 text-sm w-20 shrink-0">{row.label}</span>
                          <input
                            type="number"
                            value={woForm[row.key] ?? ''}
                            onChange={e => setWoForm(f => ({ ...f, [row.key]: e.target.value ? Number(e.target.value) : undefined }))}
                            placeholder={row.placeholder}
                            className="flex-1 bg-transparent text-white text-sm outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                          />
                        </div>
                      ))}
                      <div className="flex items-center gap-3 px-4 py-3">
                        <span className="text-gray-500 text-sm w-20 shrink-0">Condition</span>
                        <div className="flex-1 flex gap-1.5 flex-wrap justify-end">
                          {(['excellent', 'good', 'fair', 'poor'] as const).map(c => (
                            <button
                              key={c}
                              onClick={() => setWoForm(f => ({ ...f, tradeInCondition: f.tradeInCondition === c ? undefined : c }))}
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium capitalize border transition-colors ${woForm.tradeInCondition === c ? 'bg-gold-500/20 border-gold-500/50 text-gold-300' : 'border-obsidian-400/40 text-gray-500 hover:text-gray-300'}`}
                            >
                              {c}
                            </button>
                          ))}
                        </div>
                      </div>
                      {[
                        { label: 'Trade-in Price', key: 'tradeInPrice' as const },
                        { label: 'Settlement', key: 'settlementFigure' as const },
                      ].map(row => (
                        <div key={row.key} className="flex items-center gap-3 px-4 py-3">
                          <span className="text-gray-500 text-sm w-20 shrink-0">{row.label}</span>
                          <div className="flex items-center gap-1 flex-1 justify-end">
                            <span className="text-gray-600 text-xs">RM</span>
                            <input
                              type="number"
                              value={woForm[row.key] || ''}
                              onChange={e => setWoForm(f => ({ ...f, [row.key]: Number(e.target.value) }))}
                              className="w-32 bg-transparent text-white text-sm text-right outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                              placeholder="0"
                            />
                          </div>
                        </div>
                      ))}
                      {woForm.tradeInPrice > 0 && (
                        <div className="flex items-center justify-between px-4 py-3 bg-obsidian-700/30">
                          <span className="text-gray-500 text-xs">Net Trade-in</span>
                          <span className={`text-sm font-semibold ${netTradeIn >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                            {netTradeIn >= 0 ? '+' : ''}{formatRM(netTradeIn)}
                          </span>
                        </div>
                      )}
                      {formTrade.topUp > 0 && (
                        <p className="px-4 pb-3 text-[11px] text-gray-400">{formTrade.manualIndex >= 0 ? 'The settlement top-up is already in the extra items, so the app does not add it again.' : `The settlement is bigger than the trade-in, so the customer tops up ${formatRM(formTrade.topUp)}. The app adds it to the balance. Do not type it as an extra item.`}</p>
                      )}
                    </div>

                    {/* Car photos */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-gray-500 text-xs">Car Photos <span className="text-red-400">*min 4</span></p>
                        <span className={`text-xs ${woForm.tradeInPhotos.length >= 4 ? 'text-green-400' : 'text-gray-600'}`}>{woForm.tradeInPhotos.length} / 4+</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {woForm.tradeInPhotos.map((p, i) => (
                          <div key={i} className="relative w-20 h-20 rounded-xl overflow-hidden border border-obsidian-400/60">
                            <img src={p} alt="" className="w-full h-full object-cover" />
                            <button onClick={() => setWoForm(f => ({ ...f, tradeInPhotos: f.tradeInPhotos.filter((_, j) => j !== i) }))} className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 flex items-center justify-center text-white">
                              <X size={10} />
                            </button>
                          </div>
                        ))}
                        <button onClick={() => tiPhotoRef.current?.click()} className="w-20 h-20 rounded-xl border border-dashed border-obsidian-400/60 flex flex-col items-center justify-center text-gray-600 hover:text-gray-400 hover:border-obsidian-400 transition-colors">
                          <Camera size={18} />
                          <span className="text-[10px] mt-1">Add Photo</span>
                        </button>
                      </div>
                      <input ref={tiPhotoRef} type="file" accept="image/*" multiple className="hidden" onChange={e => handleWoPhoto(e, 'tradeIn')} />
                    </div>

                    {/* Green card photo */}
                    <div>
                      <p className="text-gray-500 text-xs mb-2">Green Card Photo</p>
                      {woForm.greenCardPhoto ? (
                        <div className="relative w-full h-36 rounded-xl overflow-hidden border border-obsidian-400/60">
                          <img src={woForm.greenCardPhoto} alt="" className="w-full h-full object-cover" />
                          <button onClick={() => setWoForm(f => ({ ...f, greenCardPhoto: '' }))} className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/70 flex items-center justify-center text-white">
                            <X size={11} />
                          </button>
                        </div>
                      ) : (
                        <button onClick={() => gcPhotoRef.current?.click()} className="w-full h-20 rounded-xl border border-dashed border-obsidian-400/60 flex flex-col items-center justify-center text-gray-600 hover:text-gray-400 hover:border-obsidian-400 transition-colors">
                          <Camera size={18} />
                          <span className="text-xs mt-1">Upload Green Card</span>
                        </button>
                      )}
                      <input ref={gcPhotoRef} type="file" accept="image/*" className="hidden" onChange={e => handleWoPhoto(e, 'greenCard')} />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Submit Footer */}
            <div className="fixed bottom-0 left-0 right-0 bg-[#0F0E0C] border-t border-obsidian-400/60 px-4 pt-4"
              style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}>
              <div className="max-w-lg mx-auto flex items-center justify-between gap-4">
                <div>
                  <p className="text-gray-500 text-xs">{netResult < 0 ? 'Refund to Customer' : netResult > 0 ? 'Balance Due' : 'Fully Settled'}</p>
                  <p className={`font-bold text-lg ${netResult < 0 ? 'text-green-400' : netResult > 0 ? 'text-amber-300' : 'text-gold-400'}`}>
                    {netResult < 0 ? `− ${formatRM(Math.abs(netResult))}` : formatRM(netResult)}
                  </p>
                </div>
                <button
                  onClick={workOrderType === 'loan' ? handleLoanWoSubmit : handleWorkOrderSubmit}
                  disabled={woForm.hasTradeIn && woForm.tradeInPhotos.length < 4}
                  className="btn-gold px-6 py-3 rounded-xl text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {woForm.hasTradeIn && woForm.tradeInPhotos.length < 4
                    ? `Need ${4 - woForm.tradeInPhotos.length} more photo(s)`
                    : workOrderIsEdit ? 'Save Changes' : 'Submit Work Order'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        );
      })()}
      <DeleteConfirmModal
        isOpen={!!binDeleteTarget}
        onClose={() => setBinDeleteTarget(null)}
        onConfirm={async () => { if (binDeleteTarget) { await deleteCustomer(binDeleteTarget.id); setBinDeleteTarget(null); } }}
        itemName={binDeleteTarget?.label ?? ''}
      />

      {/* Banker Portal Submission Modal */}
      {loanSubmitCustomer && (
        <LoanSubmitModal
          customer={loanSubmitCustomer}
          initialCarId={loanSubmitInitial.carId}
          initialAmount={loanSubmitInitial.amount}
          initialBanks={loanSubmitInitial.banks}
          onClose={() => setLoanSubmitCustomer(null)}
        />
      )}

      {selectedLoanCaseId && (() => {
        const lc = loanCases.find(c => c.id === selectedLoanCaseId);
        if (!lc) return null;
        const allForCustomer = loanCases.filter(c => c.customerId === lc.customerId);
        return createPortal(
          <LoanCaseDetail loanCase={lc} groupCases={allForCustomer} initialTab={lc.id} onClose={() => setSelectedLoanCaseId(null)} />,
          document.body
        );
      })()}

      {/* Mandatory re-price form — every car change (approved or in-flight) routes through
          here before anything commits, so pricing is always confirmed against the new unit. */}
      <Modal
        isOpen={!!carChangePending}
        onClose={() => setCarChangePending(null)}
        title="Confirm Deal for New Car"
        footer={
          <div className="flex gap-3">
            <button onClick={() => setCarChangePending(null)} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
            <button
              onClick={commitCarChange}
              disabled={!carChangeForm.sellingPrice}
              className="flex-1 btn-gold px-4 py-2.5 rounded-lg text-sm disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Confirm Change
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {carChangePending && (() => {
            const newCar = getCar(carChangePending.newCarId);
            return newCar ? (
              <div className="rounded-xl border border-gold-500/30 bg-gold-500/5 px-4 py-3">
                <p className="text-white text-sm font-semibold">{newCar.year} {newCar.make} {newCar.model}</p>
                <p className="text-gray-500 text-xs mt-0.5">{newCar.colour} · List price {formatRM(newCar.sellingPrice)}</p>
              </div>
            ) : null;
          })()}
          <p className="text-xs text-gray-500">
            Confirm the deal numbers for this car before the change is saved — this keeps the selling price from silently carrying over from the old unit.
          </p>

          <div className="space-y-1.5">
            <label className="text-xs text-gray-400 font-medium">Selling Price (RM)</label>
            <div className="w-full bg-obsidian-700 border border-obsidian-500/40 rounded-lg px-3 py-2 text-white text-sm flex items-center justify-between">
              <span>{formatRM(carChangeForm.sellingPrice)}</span>
              <Lock size={12} className="text-gray-600" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs text-gray-400 font-medium">Insurance (RM)</label>
              <input
                type="number"
                value={carChangeForm.insurance || ''}
                onChange={e => setCarChangeForm(f => ({ ...f, insurance: Number(e.target.value) }))}
                className="w-full bg-obsidian-700 border border-obsidian-500/40 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-gold-500/50"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-gray-400 font-medium">Bank Product (RM)</label>
              <input
                type="number"
                value={carChangeForm.bankProduct || ''}
                onChange={e => setCarChangeForm(f => ({ ...f, bankProduct: Number(e.target.value) }))}
                className="w-full bg-obsidian-700 border border-obsidian-500/40 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-gold-500/50"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-gray-400 font-medium">Discount (RM)</label>
            <input
              type="number"
              value={carChangeForm.discount || ''}
              onChange={e => setCarChangeForm(f => ({ ...f, discount: Number(e.target.value) }))}
              className="w-full bg-obsidian-700 border border-obsidian-500/40 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-gold-500/50"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs text-gray-400 font-medium block">Additional Items</label>
            {carChangeForm.additionalItems.map((item, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="text"
                  value={item.label}
                  onChange={e => setCarChangeForm(f => ({ ...f, additionalItems: f.additionalItems.map((x, idx) => idx === i ? { ...x, label: e.target.value } : x) }))}
                  placeholder="Item description"
                  className="flex-1 bg-obsidian-700 border border-obsidian-500/40 rounded-lg px-3 py-2 text-white text-xs focus:outline-none focus:border-gold-500/50"
                />
                <input
                  type="number"
                  value={item.amount || ''}
                  onChange={e => setCarChangeForm(f => ({ ...f, additionalItems: f.additionalItems.map((x, idx) => idx === i ? { ...x, amount: Number(e.target.value) } : x) }))}
                  placeholder="RM"
                  className="w-24 bg-obsidian-700 border border-obsidian-500/40 rounded-lg px-3 py-2 text-white text-xs focus:outline-none focus:border-gold-500/50 text-right"
                />
                <button onClick={() => setCarChangeForm(f => ({ ...f, additionalItems: f.additionalItems.filter((_, idx) => idx !== i) }))} className="text-gray-600 hover:text-red-400 text-xs shrink-0">✕</button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setCarChangeForm(f => ({ ...f, additionalItems: [...f.additionalItems, { label: '', amount: 0 }] }))}
              className="text-xs text-gold-400 hover:text-gold-300 font-medium"
            >
              + Add item
            </button>
          </div>

          <div className="flex justify-between items-center pt-3 mt-1 border-t border-obsidian-400/30">
            <span className="text-white font-semibold text-sm">Total</span>
            <span className="text-gold-400 font-bold text-base">
              {formatRM(carChangeForm.sellingPrice + carChangeForm.insurance + carChangeForm.bankProduct + carChangeForm.additionalItems.reduce((s, x) => s + (x.amount || 0), 0) - carChangeForm.discount)}
            </span>
          </div>
        </div>
      </Modal>
    </div>
  );
}


// ── Personal Kanban board (Leads/Cash/Loan) ─────────────────────────────────
// Columns are fully user-defined — not tied to leadStatus — so a column IS the
// personal tag/grouping (an "Urgent" column serves the same purpose a separate
// tag field would). Dragging a card is pure personal organization and never
// changes the customer's real pipeline data. Private per user: only the columns
// belonging to currentUserId render here, and loadAll only ever fetches the
// logged-in user's own kanban_columns rows (see store/index.ts).
//
// Uses plain useDraggable/useDroppable, NOT useSortable/SortableContext. The
// sortable primitives are built for reordering a single list and are known to
// resolve drops unreliably once you mix them with useDroppable containers for
// cross-container moves — cards kept snapping back to Unsorted instead of
// landing in the target column. Draggable+droppable is simpler and built
// exactly for "move an item to a different container", which is all this
// needs; the tradeoff is new arrivals always land at the end of a column
// rather than at a precise drop position.

// Column color is stored as a hex string, applied via inline styles rather than
// Tailwind classes — Tailwind only ships classes it can see as static strings at
// build time, so a genuinely free-pick color (from the native color wheel below)
// can't be expressed as a `bg-${color}-500`-style class. DEFAULT_COLUMN_COLOR
// matches this app's own gold accent (see tailwind.config.js).
const DEFAULT_COLUMN_COLOR = '#EAB820';
const PRESET_COLORS = [
  '#EAB820', '#EF4444', '#F97316', '#F59E0B', '#22C55E', '#10B981',
  '#3B82F6', '#0EA5E9', '#8B5CF6', '#A855F7', '#EC4899', '#6B7280',
];
// Columns created before this became a free color picker stored a palette key
// (e.g. "gold", "red") instead of a hex value — map those to a hex so old
// columns still render instead of falling through to black/invalid CSS.
const LEGACY_COLOR_KEYS: Record<string, string> = {
  gold: '#EAB820', red: '#EF4444', orange: '#F97316', amber: '#F59E0B',
  green: '#22C55E', emerald: '#10B981', blue: '#3B82F6', sky: '#0EA5E9',
  violet: '#8B5CF6', purple: '#A855F7', pink: '#EC4899', gray: '#6B7280',
};
function resolveColumnColor(color?: string): string {
  if (!color) return DEFAULT_COLUMN_COLOR;
  if (color.startsWith('#')) return color;
  return LEGACY_COLOR_KEYS[color] ?? DEFAULT_COLUMN_COLOR;
}

// Explicit rgba() rather than an appended hex alpha suffix (#rrggbbaa) — more
// reliably interpreted the same way everywhere than relying on 8-digit hex support.
function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return `rgba(234,184,32,${alpha})`;
  return `rgba(${r},${g},${b},${alpha})`;
}

// Recently-used swatches are shared across every column's picker (it's "colors
// I've used before", not a per-column thing) and persisted so they survive a
// reload. Capped at 15 + the wheel itself = 16 cells total, laid out 8-per-row
// so it reads as two rows. Oldest entry drops off (FIFO) once a new wheel pick
// would push the list past the cap — including original presets, which are
// just the seed values and are just as evictable as anything picked later.
const COLOR_HISTORY_KEY = 'kanban-color-history';
const MAX_HISTORY_COLORS = 15;

function loadColorHistory(): string[] {
  try {
    const raw = localStorage.getItem(COLOR_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.every(c => typeof c === 'string') && parsed.length > 0) {
      return parsed.slice(-MAX_HISTORY_COLORS);
    }
  } catch { /* ignore corrupt/missing storage, fall back to presets */ }
  return [...PRESET_COLORS];
}

// Bumps `hex` to the end (most-recently-used) and evicts from the front once
// over the cap. Only called for wheel picks — clicking an existing swatch just
// selects it, it doesn't reorder the history.
function pushColorHistory(hex: string): string[] {
  const withoutDupe = loadColorHistory().filter(c => c.toLowerCase() !== hex.toLowerCase());
  const next = [...withoutDupe, hex].slice(-MAX_HISTORY_COLORS);
  localStorage.setItem(COLOR_HISTORY_KEY, JSON.stringify(next));
  return next;
}

// `onChange` fires on every drag tick — callers must treat it as cheap/local-only
// (e.g. a preview, not a network write). `onDone(color)` fires once, when the user
// has actually finished picking — that's the only place a caller should persist.
// The final color is passed directly to onDone rather than read back out of state,
// since state set inside the same synchronous click handler (presets) hasn't
// flushed yet when onDone would otherwise run — reading it there would be stale.
function ColorSwatchPicker({ value, onChange, onDone }: { value: string; onChange: (color: string) => void; onDone?: (color: string) => void }) {
  const resolved = resolveColumnColor(value);
  const [historyColors, setHistoryColors] = useState<string[]>(() => loadColorHistory());

  const handleWheelDone = (hex: string) => {
    setHistoryColors(pushColorHistory(hex));
    onDone?.(hex);
  };

  return (
    <div className="grid grid-cols-8 gap-1.5 w-fit">
      {historyColors.map(hex => (
        <button
          key={hex}
          type="button"
          onClick={() => { onChange(hex); onDone?.(hex); }}
          title={hex}
          style={{ backgroundColor: hex }}
          className={`w-6 h-6 rounded-full transition-transform hover:scale-110 ${resolved.toLowerCase() === hex.toLowerCase() ? 'ring-2 ring-white ring-offset-2 ring-offset-obsidian-800' : ''}`}
        />
      ))}
      {/* Native color wheel — full spectrum, not limited to the swatches above.
          Always renders as the rainbow wheel itself, never swapped out for a solid
          swatch of the current color — that solid-swap used to make the wheel look
          like it "disappeared" once you picked a custom color. Picking a color now
          adds it as its own swatch above instead of consuming the wheel's own look.
          onChange fires repeatedly while the native picker is still open (not just
          once you're done), so it must NOT close the popover — that would yank the
          underlying input out of the DOM mid-pick and the wheel would vanish before
          you could use it. Only close via onBlur, once the browser actually reports
          you've finished with the native dialog. */}
      <label
        title="Custom color"
        className="relative w-6 h-6 rounded-full cursor-pointer transition-transform hover:scale-110 flex items-center justify-center overflow-hidden bg-[conic-gradient(from_0deg,red,yellow,lime,cyan,blue,magenta,red)]"
      >
        <input
          type="color"
          value={resolved}
          onChange={e => onChange(e.target.value)}
          onBlur={e => handleWheelDone(e.target.value)}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </label>
    </div>
  );
}

function KanbanBoard({
  customers, currentUserId, columns, addKanbanColumn, updateKanbanColumn, deleteKanbanColumn, getCar, onOpenCustomer,
  readOnly, viewerName, loading,
}: {
  customers: Customer[];
  currentUserId: string;
  columns: KanbanColumn[];
  addKanbanColumn: (c: KanbanColumn) => Promise<void>;
  updateKanbanColumn: (id: string, patch: Partial<KanbanColumn>) => Promise<void>;
  deleteKanbanColumn: (id: string) => Promise<void>;
  getCar: (id?: string) => CarType | undefined;
  onOpenCustomer: (c: Customer) => void;
  // A director/admin browsing a salesperson's own board — it stays that
  // salesperson's private arrangement, so no dragging or add/edit/delete here.
  readOnly?: boolean;
  viewerName?: string;
  // Fetch for this board is still in flight — render a skeleton instead of
  // `columns` (which may still hold a previously-viewed board, or nothing yet
  // for this one), so switching salesmen never flashes an empty-looking board.
  loading?: boolean;
}) {
  const myColumns = useMemo(
    () => columns.filter(c => c.userId === currentUserId).sort((a, b) => a.sortOrder - b.sortOrder),
    [columns, currentUserId]
  );
  const customersById = useMemo(() => new Map(customers.map(c => [c.id, c])), [customers]);
  const placedIds = useMemo(() => new Set(myColumns.flatMap(c => c.cardIds)), [myColumns]);
  const unsortedCustomers = useMemo(() => customers.filter(c => !placedIds.has(c.id)), [customers, placedIds]);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [showAddColumn, setShowAddColumn] = useState(false);
  const [newColumnName, setNewColumnName] = useState('');
  const [newColumnColor, setNewColumnColor] = useState(DEFAULT_COLUMN_COLOR);
  const [deleteColumnTarget, setDeleteColumnTarget] = useState<KanbanColumn | null>(null);

  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 8 } }));

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    if (readOnly) return;
    const { active, over } = event;
    if (!over) return;
    const draggedId = String(active.id);
    // over.id is always a column's (or "unsorted"'s) own droppable id now —
    // only columns are droppable, cards are draggable-only, so there is no
    // ambiguity to resolve here like there was with sortable items.
    const toContainer = String(over.id);
    const fromContainer = unsortedCustomers.some(c => c.id === draggedId)
      ? 'unsorted'
      : myColumns.find(c => c.cardIds.includes(draggedId))?.id ?? 'unsorted';

    if (fromContainer === toContainer) return;

    if (fromContainer !== 'unsorted') {
      const fromCol = myColumns.find(c => c.id === fromContainer);
      if (fromCol) updateKanbanColumn(fromCol.id, { cardIds: fromCol.cardIds.filter(id => id !== draggedId) });
    }
    if (toContainer !== 'unsorted') {
      const toCol = myColumns.find(c => c.id === toContainer);
      if (toCol && !toCol.cardIds.includes(draggedId)) {
        updateKanbanColumn(toCol.id, { cardIds: [...toCol.cardIds, draggedId] });
      }
    }
  };

  const activeCustomer = activeId ? customersById.get(activeId) : null;

  return (
    <div className="space-y-3">
      <p className="text-gray-500 text-xs">
        {readOnly
          ? `Viewing ${viewerName ?? "this salesperson"}'s personal board — read-only, only they can rearrange it.`
          : "Your personal board — drag cards into your own columns however you like. Only you see this arrangement; it doesn't change the lead's real status."}
      </p>
      {loading ? (
        <div className="flex gap-3 overflow-x-auto pb-3">
          {[0, 1, 2, 3].map(i => (
            <div key={i} className="shrink-0 w-64 space-y-2">
              <div className="h-4 w-24 rounded bg-obsidian-700/60 animate-pulse" />
              <div className="h-20 rounded-xl bg-obsidian-800/40 border border-obsidian-400/20 animate-pulse" />
              <div className="h-20 rounded-xl bg-obsidian-800/40 border border-obsidian-400/20 animate-pulse" />
            </div>
          ))}
        </div>
      ) : (
      <DndContext
        sensors={readOnly ? [] : sensors}
        collisionDetection={closestCenter}
        onDragStart={e => !readOnly && setActiveId(String(e.active.id))}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <div className="flex gap-3 overflow-x-auto pb-3">
          <KanbanColumnView
            id="unsorted"
            title="Unsorted"
            cards={unsortedCustomers}
            getCar={getCar}
            onOpenCustomer={onOpenCustomer}
            isUnsorted
            readOnly={readOnly}
          />
          {myColumns.map(col => (
            <KanbanColumnView
              key={col.id}
              id={col.id}
              title={col.name}
              color={col.color}
              onColorChange={readOnly ? undefined : c => updateKanbanColumn(col.id, { color: c })}
              cards={col.cardIds.map(cid => customersById.get(cid)).filter((c): c is Customer => !!c)}
              getCar={getCar}
              onOpenCustomer={onOpenCustomer}
              onDelete={readOnly ? undefined : () => setDeleteColumnTarget(col)}
              readOnly={readOnly}
            />
          ))}
          {!readOnly && <div className="shrink-0 w-64">
            {showAddColumn ? (
              <div className="bg-obsidian-800/60 border border-obsidian-400/40 rounded-xl p-3 space-y-3">
                <input
                  autoFocus
                  value={newColumnName}
                  onChange={e => setNewColumnName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && newColumnName.trim()) {
                      addKanbanColumn({ id: generateId(), userId: currentUserId, name: newColumnName.trim(), color: newColumnColor, cardIds: [], sortOrder: myColumns.length, createdAt: new Date().toISOString() });
                      setNewColumnName('');
                      setNewColumnColor(DEFAULT_COLUMN_COLOR);
                      setShowAddColumn(false);
                    }
                    if (e.key === 'Escape') { setShowAddColumn(false); setNewColumnName(''); setNewColumnColor(DEFAULT_COLUMN_COLOR); }
                  }}
                  placeholder="Column name, e.g. Urgent"
                  className="w-full px-3 py-2 rounded-lg bg-obsidian-700/60 border border-obsidian-400/40 text-white text-sm placeholder-gray-600 focus:outline-none focus:border-gold-500/50"
                />
                <ColorSwatchPicker value={newColumnColor} onChange={setNewColumnColor} />
                <div className="flex gap-2">
                  <button
                    onClick={() => { setShowAddColumn(false); setNewColumnName(''); setNewColumnColor(DEFAULT_COLUMN_COLOR); }}
                    className="flex-1 px-3 py-1.5 text-xs text-gray-400 hover:text-white border border-obsidian-400/40 rounded-lg"
                  >Cancel</button>
                  <button
                    disabled={!newColumnName.trim()}
                    onClick={() => {
                      addKanbanColumn({ id: generateId(), userId: currentUserId, name: newColumnName.trim(), color: newColumnColor, cardIds: [], sortOrder: myColumns.length, createdAt: new Date().toISOString() });
                      setNewColumnName('');
                      setNewColumnColor(DEFAULT_COLUMN_COLOR);
                      setShowAddColumn(false);
                    }}
                    className="flex-1 px-3 py-1.5 text-xs font-semibold text-obsidian-950 bg-gold-500 hover:bg-gold-400 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed"
                  >Add</button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setShowAddColumn(true)}
                className="w-full h-12 flex items-center justify-center gap-2 border-2 border-dashed border-obsidian-400/50 hover:border-gold-500/50 rounded-xl text-gray-500 hover:text-gold-400 text-sm font-medium transition-colors"
              >
                <Plus size={16} />Add Column
              </button>
            )}
          </div>}
        </div>
        <DragOverlay>
          {activeCustomer && <KanbanCardContent customer={activeCustomer} car={getCar(activeCustomer.interestedCarId)} overlay />}
        </DragOverlay>
      </DndContext>
      )}

      <DeleteConfirmModal
        isOpen={!!deleteColumnTarget}
        onClose={() => setDeleteColumnTarget(null)}
        onConfirm={async () => {
          if (deleteColumnTarget) await deleteKanbanColumn(deleteColumnTarget.id);
          setDeleteColumnTarget(null);
        }}
        itemName={deleteColumnTarget ? `the "${deleteColumnTarget.name}" column` : 'this column'}
      />
    </div>
  );
}

function KanbanColumnView({
  id, title, color, onColorChange, cards, getCar, onOpenCustomer, isUnsorted, onDelete, readOnly,
}: {
  id: string;
  title: string;
  color?: string;
  onColorChange?: (color: string) => void;
  cards: Customer[];
  getCar: (id?: string) => CarType | undefined;
  onOpenCustomer: (c: Customer) => void;
  isUnsorted?: boolean;
  onDelete?: () => void;
  readOnly?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const [showColorPicker, setShowColorPicker] = useState(false);
  // Live preview while the wheel is being dragged — kept purely local so dragging
  // never touches the store/network. Committing on every drag tick (which is what
  // happens if this writes straight through onColorChange) forces the whole board
  // to re-render and re-persist to Supabase dozens of times a second, which is what
  // made the wheel feel laggy. Only onDone (see ColorSwatchPicker) actually commits.
  const [previewColor, setPreviewColor] = useState<string | null>(null);
  const hex = resolveColumnColor(previewColor ?? color);

  // Close the popover on any click outside it — otherwise it just stays open
  // forever once opened, since nothing else in the app was closing it. Commits
  // whatever was last picked rather than discarding it: the native color wheel's
  // own "done" signal is onBlur, but clicking away to dismiss it removes the
  // input from the DOM in the same tick, which can beat the native blur/change
  // event — relying on that event alone silently lost the pick. Committing here
  // instead of discarding makes outside-click behave like every other color
  // picker (closing keeps your last pick, it doesn't cancel it).
  const pickerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showColorPicker) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        if (previewColor && onColorChange) {
          pushColorHistory(previewColor); // same bookkeeping ColorSwatchPicker's own onBlur path does — this route skips that component's handleWheelDone entirely, so it has to be done here too
          onColorChange(previewColor);
        }
        setShowColorPicker(false);
        setPreviewColor(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showColorPicker, previewColor, onColorChange]);

  return (
    <div className="shrink-0 w-64 flex flex-col">
      <div ref={pickerRef} className="flex items-center justify-between px-1 mb-2 relative">
        <div className="flex items-center gap-1.5 min-w-0">
          {onColorChange && (
            <button
              onClick={() => setShowColorPicker(v => !v)}
              style={{ backgroundColor: hex }}
              className="w-3 h-3 rounded-full shrink-0"
              title="Change column color"
            />
          )}
          <p
            style={isUnsorted ? undefined : { color: hex }}
            className={`text-xs font-semibold uppercase tracking-wide truncate ${isUnsorted ? 'text-gray-500' : ''}`}
          >
            {title} <span className="text-gray-600 font-normal">{cards.length}</span>
          </p>
        </div>
        {onDelete && (
          <button onClick={onDelete} className="text-gray-600 hover:text-red-400 transition-colors shrink-0" title="Delete column">
            <Trash2 size={12} />
          </button>
        )}
        {showColorPicker && onColorChange && (
          <div className="absolute top-6 left-0 z-10 bg-obsidian-800 border border-obsidian-400/60 rounded-xl p-2.5 shadow-xl">
            <ColorSwatchPicker
              value={hex}
              onChange={setPreviewColor}
              onDone={finalColor => {
                onColorChange?.(finalColor);
                setShowColorPicker(false);
                setPreviewColor(null);
              }}
            />
          </div>
        )}
      </div>
      <div
        ref={setNodeRef}
        style={isOver || isUnsorted ? undefined : { backgroundColor: hexToRgba(hex, 0.16), borderColor: hexToRgba(hex, 0.5) }}
        className={`flex-1 min-h-[120px] space-y-2 rounded-xl p-2 transition-colors border ${
          isOver ? 'bg-gold-500/10 border-gold-500/40' : isUnsorted ? 'bg-obsidian-800/40 border-obsidian-400/20' : ''
        }`}
      >
        {cards.map(c => (
          <DraggableCustomerCard key={c.id} customer={c} car={getCar(c.interestedCarId)} onOpen={() => onOpenCustomer(c)} readOnly={readOnly} />
        ))}
        {cards.length === 0 && (
          <p className="text-gray-700 text-xs text-center py-6">Drop cards here</p>
        )}
      </div>
    </div>
  );
}

function DraggableCustomerCard({ customer, car, onOpen, readOnly }: { customer: Customer; car?: CarType; onOpen: () => void; readOnly?: boolean }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: customer.id, disabled: readOnly });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
        opacity: isDragging ? 0.3 : 1,
        userSelect: 'none',
        zIndex: isDragging ? 10 : undefined,
        position: isDragging ? 'relative' : undefined,
      }}
      {...(readOnly ? {} : attributes)}
      {...(readOnly ? {} : listeners)}
      onClick={onOpen}
      onDragStart={(e) => e.preventDefault()}
      className={readOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing touch-none'}
    >
      <KanbanCardContent customer={customer} car={car} hideGrip={readOnly} />
    </div>
  );
}

function KanbanCardContent({ customer, car, overlay, hideGrip }: { customer: Customer; car?: CarType; overlay?: boolean; hideGrip?: boolean }) {
  // Solid opaque background, not the app's usual translucent bg-card-gradient —
  // that lets the column's colored background bleed straight through and tint the
  // card the same color, making it blend into the box instead of standing out in
  // front of it. A shadow adds a bit of visible lift on top of that.
  return (
    <div className={`bg-obsidian-700 shadow-card border border-obsidian-400/60 rounded-lg p-3 transition-colors ${overlay ? 'shadow-2xl rotate-2 w-60' : 'hover:border-gold-500/40'}`}>
      <div className="flex items-start gap-2">
        {!hideGrip && <GripVertical size={13} className="text-gray-700 mt-0.5 shrink-0" />}
        <div className="flex-1 min-w-0">
          <p className="text-white text-sm font-semibold truncate">{customer.name}</p>
          <p className="text-gray-500 text-xs truncate">{customer.phone}</p>
          {car && <p className="text-gray-400 text-xs truncate mt-0.5">{car.year} {car.make} {car.model}</p>}
          <span className="inline-block mt-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-obsidian-700/60 text-gray-400 border border-obsidian-500/30 capitalize">
            {customer.leadStatus.replace('_', ' ')}
          </span>
        </div>
      </div>
    </div>
  );
}
