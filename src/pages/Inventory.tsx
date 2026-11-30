import { salesCommission } from '../utils/salesCommission';
import { bookDelivery } from '../lib/bookDelivery';
import { RECON_COMMISSION_DEFAULT, registrationCommission } from '../utils/carRegistration';
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { thumbUrl } from '../utils/photoUrl';
import {
  Search,
  LayoutGrid,
  List,
  Plus,
  Filter,
  ChevronDown,
  Car as CarIcon,
  AlertCircle,
  ImagePlus,
  X,
  FileText,
  Upload,
  MapPin,
  Trash2,
  Users,
  Clock,
  ClipboardList,
  Edit2,
  Check,
  Lock,
  CheckCircle,
  XCircle,
  RotateCcw,
  Calendar,
  Ship,
  QrCode,
  LogOut,
} from 'lucide-react';
import { useStore, carToRow } from '../store';
import { investorRequest, useInvestorAction, useInvestorQuery, formatCents, parsePercentToBasisPoints, type ProfileList } from '../lib/investorFinance';
import { PendingSaves } from '../components/InvestorFinanceCar';
import { supabase } from '../lib/supabase';
import { toast } from '../utils/toast';
import { Car, Customer, LoanWorkOrder, CashWorkOrder, PostSaleChecklist } from '../types';
import ShipmentsPanel from '../components/ShipmentsPanel';
import MiniCalendar from '../components/MiniCalendar';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  useSensor,
  useSensors,
  closestCenter,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  rectSortingStrategy,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import DeleteConfirmModal from '../components/DeleteConfirmModal';
import { formatRM, formatMileage, generateId } from '../utils/format';
import { buildCarPurchaseEntry } from '../utils/generateJournalEntries';
import { companyBankPaymentsEnabled } from '../lib/companyBankPayments';
import { REGISTRATION_KEYS as INVESTOR_REGISTRATION_KEYS } from '../lib/companyPurchases';
import { consignmentBasisPoints } from '../../shared/consignmentRules.mjs';
import { SkeletonCard, SkeletonRow } from '../components/Skeleton';
import '../components/carSummary.css';
import './inventory.css';
import { GlassSheet, GSection, GField, GGrid, Seg, Choices, SwitchRow, Chips, COMING_SOON_TYPES, Plate, Slip, SlipRule, SlipCaption, SlipBill, SlipTotal, Checklist, gInput, rm } from '../components/carForm/Glass';


// Loan/deal status on the card — based purely on case/loan progress, not car location.
// Grey = nothing happening yet, blue = with a bank, gold = act now, green = sold.
interface DealBadge { tone: 'grey' | 'gold' | 'green' | 'blue'; label: string }

function getDealBadge(car: Car): DealBadge {
  if (car.status === 'coming_soon') return { tone: 'grey', label: 'Coming soon' };
  if (car.status === 'delivered') return { tone: 'green', label: 'Delivered' };
  if (car.status === 'sold' || car.finalDeal?.approvalStatus === 'approved') return { tone: 'green', label: 'Sold' };
  const submissions = car.loanSubmissions ?? [];
  if (submissions.some((s) => s.status === 'approved')) return { tone: 'gold', label: 'Loan approved' };
  if (submissions.some((s) => s.status === 'submitted')) return { tone: 'blue', label: 'Loan in process' };
  return { tone: 'grey', label: 'Available' };
}

// How a coming-soon car is arriving.
const COMING_SOON_TAG: Record<string, { tone: string; label: string }> = {
  trade_in: { tone: 'is-gold', label: 'Trade-in' },
  direct_purchase: { tone: 'is-blue', label: 'Direct purchase' },
  pending_shipment: { tone: 'is-amber', label: 'Pending shipment' },
  in_shipment: { tone: 'is-green', label: 'In shipment' },
};
const comingSoonTag = (car: Car) => car.comingSoonType ? (COMING_SOON_TAG[car.comingSoonType] ?? COMING_SOON_TAG.in_shipment) : null;

const CAR_MAKES = ['All', 'Perodua', 'Proton', 'Honda', 'Toyota', 'Nissan', 'Other'];



const emptyForm: Omit<Car, 'id' | 'dateAdded'> = {
  isRecon: false,
  salesCommission: undefined,
  make: '',
  model: '',
  variant: '',
  year: new Date().getFullYear(),
  carPlate: '',
  colour: '',
  mileage: 0,
  condition: 'good',
  purchasePrice: 0,
  sellingPrice: 0,
  transmission: 'auto',
  status: 'available',
  photo: '',
  photos: [],
  greenCard: '',
  assignedSalesperson: '',
  notes: '',
  currentLocation: 'Showroom',
  consignment: undefined,
  investorId: undefined,
  investorSplit: 50,
  sourceType: undefined,
  externalSalesmanId: undefined,
  sourceSalesmanId: undefined,
  sourceCommission: undefined,
  sourceSalesman: undefined,
  intakeCommission: undefined,
};

// ── Drag helpers ─────────────────────────────────────────────────────────────

function SortableCarItem({ id, children }: { id: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.2 : 1,
        userSelect: 'none',
      }}
      {...attributes}
      {...listeners}
      className="cursor-grab active:cursor-grabbing"
      onDragStart={(e) => e.preventDefault()}
    >
      {children}
    </div>
  );
}

function DragGhostCard({ car }: { car: Car }) {
  const photo = car.photos?.[0] || car.photo;
  return (
    <div className="inv-card pointer-events-none" style={{ width: 230, transform: 'rotate(2deg) scale(1.04)' }}>
      <div className="inv-photo">
        {photo ? <img src={photo} alt="" /> : <div className="inv-nophoto"><CarIcon size={28} /></div>}
      </div>
      <div className="inv-body">
        <p className="inv-name">{car.year} {car.make} {car.model}</p>
        <p className="inv-price mt-1">{formatRM(car.sellingPrice)}</p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

export default function Inventory() {
  const cars = useStore((s) => s.cars);
  const users = useStore((s) => s.users);
  const customers = useStore((s) => s.customers);
  const loanCases = useStore((s) => s.loanCases);
  const repairs = useStore((s) => s.repairs);
  const currentUser = useStore((s) => s.currentUser);
  const addJournalEntry = useStore((s) => s.addJournalEntry);
  const addCar = useStore((s) => s.addCar);
  const addPayment = useStore((s) => s.addPayment);
  const updateCar = useStore((s) => s.updateCar);
  const deleteCar = useStore((s) => s.deleteCar);
  const dealers = useStore((s) => s.dealers);
  const externalSalesmen = useStore((s) => s.externalSalesmen);
  const viewPreference = useStore((s) => s.viewPreference);
  const setViewPreference = useStore((s) => s.setViewPreference);
  const updateCustomer = useStore((s) => s.updateCustomer);
  const notifications = useStore((s) => s.notifications);
  const carNotifs = (carId: string) => notifications.filter(n => n.referenceId === carId && !n.isRead);
  const shipments = useStore((s) => s.shipments);
  const carMovements = useStore((s) => s.carMovements);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();

  const getLocation = (car: Car): string => {
    if (car.status === 'delivered') return 'Delivered';
    const activeRepair = repairs.some(r => r.carId === car.id && (r.status === 'pending' || r.status === 'in_progress'));
    return activeRepair ? (car.currentLocation ?? 'Showroom') : 'Showroom';
  };

  const isDirector = currentUser?.role === 'director';
  const isShareHolder = currentUser?.role === 'shareholder';
  const isDirectorView = isDirector || isShareHolder;
  // New investor-funded registration. Off unless VITE_INVESTOR_FINANCE==='1'; the server gates it too.
  const investorFinanceOn = import.meta.env.VITE_INVESTOR_FINANCE === '1' && isDirector;
  const loadAll = useStore((s) => s.loadAll);
  const [funding, setFunding] = useState<{ potId: string; percent: string; advanceReason?: string }>({ potId: '', percent: '40' });
  const investorAct = useInvestorAction(investorFinanceOn || companyBankPaymentsEnabled ? currentUser?.id : undefined);
  const [companySeller, setCompanySeller] = useState('');
  // Add car: "Investor" picked under Whose money bought it (the account itself is chosen below it).
  const [addOwnerInvestor, setAddOwnerInvestor] = useState(false);
  const pendingRegistrations = investorAct.pending.filter((p) => p.slot.startsWith('car-registration:'));
  const canAddCar = currentUser?.role === 'director' || currentUser?.role === 'salesperson';
  const viewKey = `${currentUser?.id}-inventory`;
  const view = viewPreference[viewKey] ?? 'grid';

  const [initialLoad, setInitialLoad] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setInitialLoad(false), 600);
    return () => clearTimeout(t);
  }, []);

  const tabParam = searchParams.get('tab');
  const stateTab = (location.state as any)?.inventoryTab as string | undefined;
  const [inventoryTab, setInventoryTab] = useState<'stock' | 'coming_soon' | 'pending_delivery' | 'pending_disbursement'>(() => {
    const t = tabParam || stateTab;
    if (t === 'coming_soon') return 'coming_soon';
    if (t === 'pending_delivery') return 'pending_delivery';
    if (t === 'pending_disbursement') return 'pending_disbursement';
    return 'stock';
  });
  const [search, setSearch] = useState('');
  const [filterMake, setFilterMake] = useState('All');
  const [filterTransmission, setFilterTransmission] = useState('All');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterComingSoonType, setFilterComingSoonType] = useState<string>('all');
  const [sortBy, setSortBy] = useState('dateAdded-desc');
  const [showModal, setShowModal] = useState(false);
  // Each time Add car opens it starts as a company car, so an investor picked last time is not used by mistake.
  useEffect(() => { if (showModal) { setAddOwnerInvestor(false); setFunding({ potId: '', percent: '40' }); } }, [showModal]);
  const investorProfiles = useInvestorQuery<ProfileList>(investorFinanceOn && showModal ? `inventory-profiles:${currentUser?.id}` : null, () => investorRequest<ProfileList>('list_profiles', {}));
  const [deleteCarId, setDeleteCarId] = useState<string | null>(null);
  const [woViewCar, setWoViewCar] = useState<{ car: Car; buyer: Customer } | null>(null);
  const [reviewDealCar, setReviewDealCar] = useState<Car | null>(null);
  const [woEditMode, setWoEditMode] = useState(false);
  const [woEditData, setWoEditData] = useState<Record<string, any>>({});
  const [woSaving, setWoSaving] = useState(false);
  const [woCancelConfirm, setWoCancelConfirm] = useState(false);
  const [woDeliveryConfirm, setWoDeliveryConfirm] = useState(false);
  const [woTab, setWoTab] = useState<'deal' | 'postsale'>('deal');
  const [form, setForm] = useState(emptyForm);
  const [dragActiveId, setDragActiveId] = useState<string | null>(null);
  const [stockOrder, setStockOrder] = useState<string[]>([]);
  const [comingSoonOrder, setComingSoonOrder] = useState<string[]>([]);
  const [pendingOrder, setPendingOrder] = useState<string[]>([]);
  const [comingSoonView, setComingSoonView] = useState<'cars' | 'shipments'>('cars');
  const [stockView, setStockView] = useState<'own' | 'consignment' | 'out' | 'unpriced'>('own');
  const [showQR, setShowQR] = useState(false);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
  );

  // Swipe to change tab (mobile) — document-level listeners bypass browser scroll interception
  const TAB_ORDER = ['stock', 'coming_soon', 'pending_delivery', 'pending_disbursement'] as const;
  const swipeStartX = useRef<number | null>(null);
  const swipeStartY = useRef<number | null>(null);
  const inventoryTabRef = useRef(inventoryTab);
  inventoryTabRef.current = inventoryTab;
  const dragActiveRef = useRef(false);
  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      swipeStartX.current = e.touches[0].clientX;
      swipeStartY.current = e.touches[0].clientY;
    };
    const onEnd = (e: TouchEvent) => {
      if (swipeStartX.current === null || swipeStartY.current === null) return;
      const dx = swipeStartX.current - e.changedTouches[0].clientX;
      const dy = swipeStartY.current - e.changedTouches[0].clientY;
      swipeStartX.current = null;
      swipeStartY.current = null;
      if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy)) return;
      // Don't swipe when a modal/sheet is open (z-[500] portals)
      if (document.querySelector('[data-modal-open]')) return;
      // Don't swipe when a card drag is in progress
      if (dragActiveRef.current) return;
      const idx = TAB_ORDER.indexOf(inventoryTabRef.current);
      if (dx > 0 && idx < TAB_ORDER.length - 1) {
        const next = TAB_ORDER[idx + 1];
        setInventoryTab(next);
        setSearchParams(next === 'stock' ? {} : { tab: next });
      } else if (dx < 0 && idx > 0) {
        const prev = TAB_ORDER[idx - 1];
        setInventoryTab(prev);
        setSearchParams(prev === 'stock' ? {} : { tab: prev });
      }
    };
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchend', onEnd);
    };
  }, []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // Auto-open add car modal when navigated here with ?add=1 (e.g. from QuickActions)
  useEffect(() => {
    if (searchParams.get('add') === '1' && canAddCar) {
      setForm(emptyForm);
      setErrors({});
      setSubmitError('');
      setShowModal(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams]);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const greenCardInputRef = useRef<HTMLInputElement>(null);
  const dragIndexRef = useRef<number | null>(null);
  const qrCanvasRef = useRef<HTMLCanvasElement>(null);

  const handleTouchMove = (e: React.TouchEvent) => {
    if (dragIndexRef.current === null) return;
    const touch = e.touches[0];
    const el = document.elementFromPoint(touch.clientX, touch.clientY);
    const photoEl = el?.closest('[data-photo-idx]') as HTMLElement | null;
    if (!photoEl) return;
    const targetIdx = Number(photoEl.dataset.photoIdx);
    const from = dragIndexRef.current;
    if (from === targetIdx) return;
    const updated = [...(form.photos ?? [])];
    const [moved] = updated.splice(from, 1);
    updated.splice(targetIdx, 0, moved);
    dragIndexRef.current = targetIdx;
    setForm((prev) => ({ ...prev, photos: updated, photo: updated[0] ?? '' }));
  };


  const compressImage = (file: File, maxWidth = 900, quality = 0.78): Promise<Blob> =>
    new Promise((resolve) => {
      const img = new Image();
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

  const handlePhotoFiles = async (files: FileList | null) => {
    if (!files) return;
    const valid = Array.from(files).filter((f) => f.type.startsWith('image/'));
    setUploadingPhotos(true);
    try {
      const urls = await Promise.all(valid.map((f) => uploadToStorage(f, 'cars')));
      const updated = [...(form.photos ?? []), ...urls].slice(0, 20);
      setForm((prev) => ({ ...prev, photos: updated, photo: updated[0] ?? prev.photo }));
      setErrors((prev) => ({ ...prev, photos: '' }));
    } catch (e) {
      setErrors((prev) => ({ ...prev, photos: 'Failed to upload photos. Please try again.' }));
    } finally {
      setUploadingPhotos(false);
    }
  };

  const removePhoto = (idx: number) => {
    const updated = (form.photos ?? []).filter((_, i) => i !== idx);
    setForm((prev) => ({ ...prev, photos: updated, photo: updated[0] ?? '' }));
  };

  const handleGreenCard = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const url = await uploadToStorage(file, 'greencards');
    setForm((prev) => ({ ...prev, greenCard: url }));
    setErrors((prev) => ({ ...prev, greenCard: '' }));
  };

  // Lead & deal stats per car
  const carStats = useMemo(() => {
    const map: Record<string, { leadCount: number }> = {};
    for (const c of customers) {
      if (c.interestedCarId) {
        map[c.interestedCarId] = { leadCount: (map[c.interestedCarId]?.leadCount ?? 0) + 1 };
      }
    }
    return map;
  }, [customers]);

  // Ongoing bank cases per car — lets a director see demand on a unit before it sells
  // out, so a same/near model can be lined up in advance for whoever loses the race.
  const carCaseCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const lc of loanCases) {
      if (lc.carId && !['rejected', 'cancelled', 'withdrawn'].includes(lc.status)) {
        map[lc.carId] = (map[lc.carId] ?? 0) + 1;
      }
    }
    return map;
  }, [loanCases]);

  // Final deal price per car (confirmed customers only)
  const confirmedDealPrice = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of customers) {
      const wo = c.loanWorkOrder ?? c.cashWorkOrder;
      if (wo && c.interestedCarId) {
        map[c.interestedCarId] = wo.sellingPrice - (wo.discount ?? 0);
      }
    }
    return map;
  }, [customers]);

  // Net profit per car matching director view formula
  const carProfitMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const car of cars) {
      const dealPrice = confirmedDealPrice[car.id] ?? car.finalDeal?.dealPrice ?? car.sellingPrice;
      const repairCosts = repairs.filter(r => r.carId === car.id && r.status === 'done').reduce((s, r) => s + (r.actualCost ?? r.totalCost), 0);
      const miscCosts = (car.miscCosts ?? []).reduce((s, m) => s + m.amount, 0);
      const profitBeforeComm = dealPrice - car.purchasePrice - repairCosts - miscCosts;
      const commission = salesCommission(car, customers);
      map[car.id] = profitBeforeComm - commission;
    }
    return map;
  }, [cars, customers, repairs, confirmedDealPrice]);

  const comingSoonFiltered = useMemo(() => {
    let result = cars.filter((c) => c.status === 'coming_soon');
    if (search) {
      const q = search.toLowerCase();
      result = result.filter((c) =>
        (c.make ?? '').toLowerCase().includes(q) ||
        (c.model ?? '').toLowerCase().includes(q) ||
        (c.colour ?? '').toLowerCase().includes(q) ||
        String(c.year).includes(q) ||
        (c.carPlate ?? '').toLowerCase().includes(q)
      );
    }
    if (filterMake !== 'All') result = result.filter((c) => c.make === filterMake);
    if (filterComingSoonType !== 'all') result = result.filter((c) => (c.comingSoonType ?? 'direct_purchase') === filterComingSoonType);
    return result.sort((a, b) => new Date(b.dateAdded).getTime() - new Date(a.dateAdded).getTime());
  }, [cars, search, filterMake, filterComingSoonType]);


  const pendingDelivery = useMemo(() =>
    cars.filter((c) => c.status === 'deal_pending'),
  [cars]);

  const filtered = useMemo(() => {
    // Stock tab: exclude delivered, coming_soon, deal_pending, and consigned-out cars
    let result = cars.filter((c) => c.status !== 'delivered' && c.status !== 'coming_soon' && c.status !== 'deal_pending' && !c.outgoingConsignment);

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
    if (filterMake !== 'All') result = result.filter((c) => c.make === filterMake);
    if (filterTransmission !== 'All')
      result = result.filter((c) => c.transmission === filterTransmission);
    if (filterStatus !== '')
      result = result.filter((c) => c.status === filterStatus);

    result.sort((a, b) => {
      switch (sortBy) {
        case 'dateAdded-desc':
          return new Date(b.dateAdded).getTime() - new Date(a.dateAdded).getTime();
        case 'dateAdded-asc':
          return new Date(a.dateAdded).getTime() - new Date(b.dateAdded).getTime();
        case 'price-asc':
          return a.sellingPrice - b.sellingPrice;
        case 'price-desc':
          return b.sellingPrice - a.sellingPrice;
        case 'brand-asc':
          return (a.make ?? '').localeCompare(b.make ?? '');
        default:
          return 0;
      }
    });

    return result;
  }, [cars, search, filterMake, filterTransmission, filterStatus, sortBy]);

  // Sync drag-order arrays — preserve user-defined order, only add/remove changed cars.
  // Return the SAME reference when the set of IDs is unchanged (data-only update like expenses)
  // so the order state is not disturbed.
  useEffect(() => {
    setStockOrder(prev => {
      const ids = filtered.map(c => c.id);
      const newSet = new Set(ids);
      const prevSet = new Set(prev);
      if (ids.every(id => prevSet.has(id)) && prev.every(id => newSet.has(id))) return prev;
      return [...prev.filter(id => newSet.has(id)), ...ids.filter(id => !prevSet.has(id))];
    });
  }, [filtered]);
  useEffect(() => {
    setComingSoonOrder(prev => {
      const ids = comingSoonFiltered.map(c => c.id);
      const newSet = new Set(ids);
      const prevSet = new Set(prev);
      if (ids.every(id => prevSet.has(id)) && prev.every(id => newSet.has(id))) return prev;
      return [...prev.filter(id => newSet.has(id)), ...ids.filter(id => !prevSet.has(id))];
    });
  }, [comingSoonFiltered]);
  useEffect(() => {
    setPendingOrder(prev => {
      const ids = pendingDelivery.map(c => c.id);
      const newSet = new Set(ids);
      const prevSet = new Set(prev);
      if (ids.every(id => prevSet.has(id)) && prev.every(id => newSet.has(id))) return prev;
      return [...prev.filter(id => newSet.has(id)), ...ids.filter(id => !prevSet.has(id))];
    });
  }, [pendingDelivery]);

  // Ordered views: use manual drag order, mapping back to car objects
  const unreadCarIds = useMemo(() => new Set(notifications.filter(n => !n.isRead).map(n => n.referenceId).filter(Boolean)), [notifications]);
  const filteredOrdered   = useMemo(() => {
    const ordered = stockOrder.map(id => filtered.find(c => c.id === id)).filter(Boolean) as Car[];
    return [...ordered].sort((a, b) => (unreadCarIds.has(a.id) ? 0 : 1) - (unreadCarIds.has(b.id) ? 0 : 1));
  }, [filtered, stockOrder, unreadCarIds]);
  const ownStockOrdered      = useMemo(() => filteredOrdered.filter(c => !c.consignment), [filteredOrdered]);
  const outOrdered           = useMemo(() => filteredOrdered.filter(c => {
    if (!c.consignment) return false;
    const movements = carMovements
      .filter(m => m.carId === c.id || (c.carPlate && m.carPlate === c.carPlate))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return movements[0]?.type === 'out';
  }), [filteredOrdered, carMovements]);
  const outCarIds            = useMemo(() => new Set(outOrdered.map(c => c.id)), [outOrdered]);
  const consignmentAll       = useMemo(() => filteredOrdered.filter(c => !!c.consignment && !outCarIds.has(c.id)), [filteredOrdered, outCarIds]);
  // Dealer chips inside the Consignment tab (e.g. only 2TN's stock).
  const [consignmentDealer, setConsignmentDealer] = useState('All');
  const consignmentDealers   = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of consignmentAll) { const d = c.consignment?.dealer?.trim() || 'Unknown dealer'; counts.set(d, (counts.get(d) ?? 0) + 1); }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [consignmentAll]);
  const consignmentOrdered   = useMemo(() => consignmentDealer === 'All' ? consignmentAll
    : consignmentAll.filter(c => (c.consignment?.dealer?.trim() || 'Unknown dealer').toLowerCase() === consignmentDealer.toLowerCase()), [consignmentAll, consignmentDealer]);
  // "Unpriced" is a director to-do overlay, not a bucket — a car stays visible in
  // Consignment/Out regardless of pricing, and also shows up here until it's
  // actually priced. A selling price is always required to sell it; a purchase
  // price is only required for fixed_amount terms (profit_split has no fixed cost
  // to the dealer, so purchasePrice can legitimately stay 0 forever).
  const unpricedOrdered      = useMemo(() => filteredOrdered.filter(c =>
    !!c.consignment && (!c.sellingPrice || (c.consignment.terms === 'fixed_amount' && !c.purchasePrice))
  ), [filteredOrdered]);
  // Post-it note on each Unpriced card — spells out exactly what a director still
  // needs to key in via Edit Car, instead of just "this car has no price yet".
  const missingPriceFields = (c: Car): string[] => {
    const missing: string[] = [];
    if (!c.sellingPrice) missing.push('Selling Price');
    if (c.consignment?.terms === 'fixed_amount' && !c.purchasePrice) missing.push("Dealer's Fixed Amount");
    return missing;
  };
  // Same post-it concept on Pending Delivery — what's actually blocking this car from
  // being marked Delivered, mirroring the same customerBalance formula CarDetail uses.
  const deliveryBlockers = (c: Car, buyer?: Customer): string[] => {
    const blockers: string[] = [];
    if (c.finalDeal?.approvalStatus === 'pending') blockers.push('Director Approval');
    if (!c.greenCard) blockers.push('Green Card');
    if (!c.sellerThumbprintSaved) blockers.push('Thumbprint');
    const wo = buyer?.loanWorkOrder ?? buyer?.cashWorkOrder;
    if (wo) {
      const addItems = (wo.additionalItems ?? []).reduce((s, i) => s + i.amount, 0);
      const total = (wo.sellingPrice - (wo.discount ?? 0)) + (wo.insurance ?? 0) + (wo.bankProduct ?? 0) + addItems - (wo.bookingFee ?? 0);
      const balance = buyer?.loanWorkOrder
        ? total - (c.disbursementExpectedAmount ?? c.disbursementAmount ?? buyer.loanWorkOrder.loanAmount ?? 0)
        : total - ((buyer?.cashWorkOrder as any)?.downpayment ?? 0);
      if (balance > 0) blockers.push(`Collect RM${balance.toLocaleString()}`);
      else if (balance < 0) blockers.push(`Refund RM${Math.abs(balance).toLocaleString()}`);
    }
    return blockers;
  };
  const comingSoonOrdered = useMemo(() => {
    const ordered = comingSoonOrder.map(id => comingSoonFiltered.find(c => c.id === id)).filter(Boolean) as Car[];
    return [...ordered].sort((a, b) => (unreadCarIds.has(a.id) ? 0 : 1) - (unreadCarIds.has(b.id) ? 0 : 1));
  }, [comingSoonFiltered, comingSoonOrder, unreadCarIds]);
  const pendingOrdered    = useMemo(() => {
    const ordered = pendingOrder.map(id => pendingDelivery.find(c => c.id === id)).filter(Boolean) as Car[];
    return [...ordered].sort((a, b) => (unreadCarIds.has(a.id) ? 0 : 1) - (unreadCarIds.has(b.id) ? 0 : 1));
  }, [pendingDelivery, pendingOrder, unreadCarIds]);

  const stockUnreadCount      = useMemo(() => cars.filter(c => c.status !== 'delivered' && c.status !== 'coming_soon' && c.status !== 'deal_pending' && !c.outgoingConsignment && unreadCarIds.has(c.id)).length, [cars, unreadCarIds]);
  const comingSoonUnreadCount = useMemo(() => cars.filter(c => c.status === 'coming_soon' && unreadCarIds.has(c.id)).length, [cars, unreadCarIds]);
  const pendingUnreadCount    = useMemo(() => pendingDelivery.filter(c => unreadCarIds.has(c.id)).length, [pendingDelivery, unreadCarIds]);

  const isComingSoon = form.status === 'coming_soon';

  const finishInvestorRegistration = async (carId: string) => {
    setShowModal(false);
    setForm(emptyForm);
    setFunding({ potId: '', percent: '40' });
    setErrors({});
    navigate(`/investor-finance?carId=${encodeURIComponent(carId)}`);
    void loadAll(true).catch(()=>toast.error('The car was saved. Refresh the stock list when your connection returns.'));
  };

  // Retries the stored original body (same car id and save reference) — never builds a new car.
  const retryInvestorRegistration = async (slot: string) => {
    setSubmitting(true);
    try {
      const result = await investorAct.retry<{ companyPurchase?: boolean; car: Record<string,unknown> & {id:string}; payments: Record<string,unknown>[]; journals: Record<string,unknown>[] }>(slot);
      if (result?.companyPurchase && currentUser && useStore.getState().currentUser?.id===currentUser.id) {useStore.getState().applyCompanyBankPayment(currentUser.id,result);setShowModal(false);setForm(emptyForm);setCompanySeller('');navigate(`/inventory/${encodeURIComponent(result.car.id)}`);}
      else if (result) await finishInvestorRegistration(result.car.id);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    const newErrors: Record<string, string> = {};
    let reconCommission: number | undefined;
    try { reconCommission = registrationCommission(!!form.isRecon, form.salesCommission, isDirector); }
    catch (e) { newErrors.salesCommission = (e as Error).message; }

    if (!form.make.trim()) newErrors.make = 'Make is required';
    if (!form.model.trim()) newErrors.model = 'Model is required';
    if (!form.colour.trim()) newErrors.colour = 'Colour is required';
    if(form.consignment?.terms==='profit_split'){try{consignmentBasisPoints(form.consignment.splitPercent??50);}catch{newErrors.consignment='Enter a dealer percentage from 0 to 100, with at most two decimal places.';}}
    const minPhotos = form.consignment ? 1 : 4;
    if (!isComingSoon && (form.photos?.length ?? 0) < minPhotos) {
      newErrors.photos = `Please upload at least ${minPhotos} photo${minPhotos > 1 ? 's' : ''}`;
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    const today = new Date().toISOString().split('T')[0];
    const newCar: Car = {
      ...form,
      salesCommission: reconCommission,
      id: generateId(),
      dateAdded: today,
      // Cars added directly (not through Coming Soon) skip the "Car In" click
      // that normally sets this — without it they'd never be eligible for
      // sourcing/intake commission, since those are keyed off carInDate.
      carInDate: isComingSoon ? undefined : today,
      consignment: form.consignment?.terms === 'fixed_amount'
        ? { ...form.consignment, fixedAmount: form.purchasePrice || 0 }
        : form.consignment,
    };

    if (investorFinanceOn && funding.potId) {
      // Investor-funded: one server transaction registers and funds the car.
      // No addCar, legacy journal or payment here — the purchase payment is recorded later.
      if (newCar.consignment || newCar.outgoingConsignment || newCar.tradeInSourceCarId || (newCar.settlementAmount ?? 0) > 0) {
        setSubmitError('Investor funding cannot be used for consignment cars, trade-ins or cars with a settlement to pay. Choose company funding instead.');
        return;
      }
      if (pendingRegistrations.length) {
        setSubmitError('An earlier investor car save is still waiting to be confirmed. Retry it below before registering another car.');
        return;
      }
      const basisPoints = parsePercentToBasisPoints(funding.percent);
      const profile = investorProfiles.data?.profiles.find((p) => p.potId === funding.potId);
      const purchaseCents = Math.round((newCar.purchasePrice ?? 0) * 100);
      if (basisPoints === null) { setSubmitError('Enter an investor profit share between 0% and 100%.'); return; }
      if (!profile) { setSubmitError('Choose an investor account from the list.'); return; }
      if (purchaseCents <= 0) { setSubmitError('Enter the purchase price before funding from an investor account.'); return; }
      const short = profile.position.availableCents < purchaseCents;
      if (short && (funding.advanceReason ?? '').trim().length < 3) { setSubmitError(`${profile.name} has ${formatCents(profile.position.availableCents)} available. Write a reason for the company to front the rest, or choose company funding.`); return; }
      const row = carToRow({ ...newCar, investorId: undefined, investorSplit: undefined }) as Record<string, unknown>;
      const car = Object.fromEntries(Object.entries(row).filter(([k, v]) => INVESTOR_REGISTRATION_KEYS.has(k) && v !== undefined && v !== null));
      setSubmitting(true);
      setSubmitError('');
      try {
        const result = await investorAct.run<{ car: { id: string } }>(`car-registration:${newCar.id}`, 'register_car', { car, potId: funding.potId, investorBasisPoints: basisPoints, ...(short ? { advanceReason: (funding.advanceReason ?? '').trim() } : {}) }, `Register ${newCar.year} ${newCar.make} ${newCar.model}`);
        if (result) await finishInvestorRegistration(result.car.id);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if(companyBankPaymentsEnabled && (newCar.settlementAmount??0)>(newCar.purchasePrice??0)){setSubmitError('The lender balance cannot be higher than the purchase price.');return;}
    if(companyBankPaymentsEnabled && (newCar.purchasePrice??0)>0 && !newCar.consignment && !newCar.outgoingConsignment && !newCar.tradeInSourceCarId && !newCar.investorId && currentUser){
      if(!companySeller.trim()){setSubmitError('Enter the seller name.');return;}
      if(pendingRegistrations.length){setSubmitError('Retry the earlier car save first.');return;}
      const row=carToRow(newCar) as Record<string,unknown>;
      const car=Object.fromEntries(Object.entries(row).filter(([k,v])=>INVESTOR_REGISTRATION_KEYS.has(k)&&v!==undefined&&v!==null));
      setSubmitting(true);setSubmitError('');
      try{
        const result=await investorAct.run<{car:Record<string,unknown>&{id:string};payments:Record<string,unknown>[];journals:Record<string,unknown>[]}>(`car-registration:${newCar.id}`,'register_company_car',{car,sellerName:companySeller.trim(),lenderCents:Math.round((newCar.settlementAmount??0)*100),...((newCar.settlementAmount??0)>0?{lenderName:newCar.settlementRecipient??''}:{})},`Register ${newCar.make} ${newCar.model}`);
        if(result && useStore.getState().currentUser?.id===currentUser.id){useStore.getState().applyCompanyBankPayment(currentUser.id,result);setShowModal(false);setForm(emptyForm);setCompanySeller('');setErrors({});navigate(`/inventory/${encodeURIComponent(result.car.id)}`);}
      }finally{setSubmitting(false);}
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      await addCar(newCar);
      // Dealer-consignment cars aren't ours to book — we never pay for or own
      // them, we're just selling on that dealer's behalf (existing, separate flow).
      if (!newCar.consignment && (newCar.purchasePrice ?? 0) > 0 && currentUser) {
        await addJournalEntry(buildCarPurchaseEntry({ car: newCar, createdBy: currentUser.id }));
      }
      if ((newCar.settlementAmount ?? 0) > 0 && currentUser) {
        await addPayment({
          id: generateId(), type: 'purchase_settlement', carId: newCar.id,
          recipientType: 'merchant', recipientId: newCar.settlementRecipient || 'Settlement', recipientName: newCar.settlementRecipient || 'Settlement',
          amount: newCar.settlementAmount!, description: `Settlement — ${newCar.year} ${newCar.make} ${newCar.model}`,
          status: 'pending', createdAt: new Date().toISOString(),
        });
      }
      setShowModal(false);
      setForm(emptyForm);
      setErrors({});
      if (newCar.status === 'coming_soon') { setInventoryTab('coming_soon'); setSearchParams({ tab: 'coming_soon' }); }
    } catch (e: any) {
      setSubmitError(e.message || 'Failed to save car. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const filtering = search.trim() !== '' || filterMake !== 'All' || filterTransmission !== 'All' || filterStatus !== '' || filterComingSoonType !== 'all';
  const clearFilters = () => { setSearch(''); setFilterMake('All'); setFilterTransmission('All'); setFilterStatus(''); setFilterComingSoonType('all'); };
  const stockCount = cars.filter(c => c.status !== 'delivered' && c.status !== 'coming_soon' && c.status !== 'deal_pending' && !c.outgoingConsignment).length;
  const comingSoonCount = cars.filter(c => c.status === 'coming_soon').length;

  return (
    <div className="inv-page">

      {/* Sticky header: tabs, search and filters */}
      <div className="inv-head sticky -top-4 md:-top-6 z-10 -mx-4 px-4 md:-mx-6 md:px-6 pt-3 pb-3 space-y-3">
        <div className="flex items-center gap-2">
          <div className="cs-tabs cs-tabs-fill flex-1 min-w-0 sm:flex-none" role="tablist" aria-label="Inventory">
            {([
              ['stock', 'Stock', 'Stock', stockCount, stockUnreadCount],
              ['coming_soon', 'Coming soon', 'Soon', comingSoonCount, comingSoonUnreadCount],
              ['pending_delivery', 'Pending delivery', 'Delivery', pendingDelivery.length, pendingUnreadCount],
            ] as const).map(([key, long, short, n, unread]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={inventoryTab === key}
                onClick={() => { setInventoryTab(key); setSearchParams(key === 'stock' ? {} : { tab: key }); if (key !== 'coming_soon') setFilterComingSoonType('all'); }}
                className="cs-tab inv-tab min-w-0 px-2 sm:px-4"
              >
                <span className="hidden sm:inline">{long}</span>
                <span className="sm:hidden">{short}</span>
                {n > 0 && <span className="inv-count">{n}</span>}
                {unread > 0 && <span className="inv-dot" aria-label="New updates" />}
              </button>
            ))}
          </div>
          {canAddCar && (
            <button
              type="button"
              onClick={() => { setForm(emptyForm); setErrors({}); setSubmitError(''); setShowModal(true); }}
              className="cs-btn-gold ml-auto shrink-0 !px-3 sm:!px-[18px]"
              aria-label="Add car"
            >
              <Plus size={17} />
              <span className="hidden sm:inline">Add car</span>
            </button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1 min-w-0 sm:min-w-[200px]">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8D929C] pointer-events-none" />
            <input
              type="text"
              placeholder="Search cars"
              aria-label="Search cars"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="inv-search"
            />
          </div>
          <div className="inv-scroll flex gap-2 -mx-4 px-4 sm:mx-0 sm:px-0">
            <Select value={filterMake} onChange={setFilterMake} options={CAR_MAKES} placeholder="Brand" />
            {inventoryTab === 'coming_soon' && (
              <Select
                value={filterComingSoonType}
                onChange={setFilterComingSoonType}
                options={['all', 'trade_in', 'direct_purchase', 'pending_shipment', 'in_shipment']}
                labels={['All types', 'Trade-in', 'Direct purchase', 'Pending shipment', 'In shipment']}
                placeholder="Type"
              />
            )}
            {inventoryTab === 'stock' && (
              <Select
                value={filterTransmission}
                onChange={setFilterTransmission}
                options={['All', 'auto', 'manual']}
                labels={['Gearbox', 'Auto', 'Manual']}
                placeholder="Gearbox"
              />
            )}
            {inventoryTab === 'stock' && (
              <Select
                value={filterStatus}
                onChange={setFilterStatus}
                options={['', 'available', 'coming_soon', 'in_workshop', 'ready', 'photo_complete', 'submitted', 'deal_pending', 'reserved', 'sold', 'delivered']}
                labels={['All status', 'Available', 'Coming soon', 'In workshop', 'Ready', 'Photo done', 'Submitted', 'Deal pending', 'Reserved', 'Sold', 'Delivered']}
                placeholder="Status"
              />
            )}
            <Select
              value={sortBy}
              onChange={setSortBy}
              options={['dateAdded-desc', 'dateAdded-asc', 'price-asc', 'price-desc', 'brand-asc']}
              labels={['Newest', 'Oldest', 'Price: low to high', 'Price: high to low', 'Brand A–Z']}
              placeholder="Sort"
            />
            <div className="cs-tabs shrink-0" style={{ padding: 3 }} role="radiogroup" aria-label="View">
              <button
                type="button"
                role="radio"
                aria-checked={view === 'grid'}
                onClick={() => setViewPreference(currentUser!.id, 'inventory', 'grid')}
                className="cs-tab inv-icon-tab"
                title="Grid view"
                aria-label="Grid view"
              >
                <LayoutGrid size={16} />
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={view === 'list'}
                onClick={() => setViewPreference(currentUser!.id, 'inventory', 'list')}
                className="cs-tab inv-icon-tab"
                title="List view"
                aria-label="List view"
              >
                <List size={16} />
              </button>
            </div>
          </div>
        </div>

      </div>

      <div className="space-y-4 pt-4">

      {/* Count, only while searching or filtering */}
      {filtering && inventoryTab !== 'pending_delivery' && (
        <p className="inv-summary">
          <b>{inventoryTab === 'coming_soon' ? comingSoonFiltered.length : (stockView === 'own' ? ownStockOrdered : stockView === 'out' ? outOrdered : stockView === 'unpriced' ? unpricedOrdered : consignmentOrdered).length}</b> found
          <button type="button" onClick={clearFilters} className="ml-3 text-[#F2CF5B] hover:text-[#F7DA72] font-medium">Clear</button>
        </p>
      )}

      {/* ── Pending Delivery tab ── */}
      {inventoryTab === 'pending_delivery' && (
        <>
          {pendingDelivery.length === 0 ? (
            <div className="inv-empty">
              <div className="inv-empty-icon"><Clock size={30} /></div>
              <p className="inv-empty-title">Nothing to deliver</p>
            </div>
          ) : view === 'grid' ? (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={(e) => { dragActiveRef.current = true; setDragActiveId(e.active.id as string); }}
              onDragEnd={(e) => {
                dragActiveRef.current = false;
                setDragActiveId(null);
                const { active, over } = e;
                if (!over || active.id === over.id) return;
                setPendingOrder(prev => {
                  const oi = prev.indexOf(active.id as string);
                  const ni = prev.indexOf(over.id as string);
                  return (oi >= 0 && ni >= 0) ? arrayMove(prev, oi, ni) : prev;
                });
              }}
              onDragCancel={() => { dragActiveRef.current = false; setDragActiveId(null); }}
            >
              <SortableContext items={pendingOrdered.map(c => c.id)} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {pendingOrdered.map((car) => {
                    const buyer = customers.find(c => c.interestedCarId === car.id && (c.loanWorkOrder || c.cashWorkOrder));
                    const isLoan = !!buyer?.loanWorkOrder;
                    const wo = buyer?.loanWorkOrder ?? buyer?.cashWorkOrder;
                    const daysPending = car.finalDeal?.submittedAt
                      ? Math.floor((Date.now() - new Date(car.finalDeal.submittedAt).getTime()) / 86400000)
                      : null;
                    const needsApproval = car.finalDeal?.approvalStatus === 'pending';
                    const unreadNotifs = carNotifs(car.id);
                    const hasUnread = unreadNotifs.length > 0;
                    const latestUnread = unreadNotifs[0] ?? null;
                    const blockers = deliveryBlockers(car, buyer);
                    return (
                      <SortableCarItem key={car.id} id={car.id}>
                        <div className="inv-cell">
                          <div
                            onClick={() => navigate(`/inventory/${car.id}`, { state: { inventoryTab } })}
                            className={`inv-card${hasUnread ? ' is-alert' : ''}`}
                          >
                            <div className="inv-photo">
                              {car.photo
                                ? <img src={thumbUrl(car.photo, 640, 72)!} alt="" loading="lazy" />
                                : <div className="inv-nophoto"><CarIcon size={36} /></div>}
                              {needsApproval && <span className="inv-on-photo top-2 left-2 inv-pill is-gold">Needs approval</span>}
                              {car.carPlate && <span className="inv-on-photo bottom-2 left-2 cs-plate inv-plate">{car.carPlate}</span>}
                              {/* Post-it note — what's blocking this car from being marked Delivered.
                                  Jumps straight to Progress & Post-Sale, since that's where every one
                                  of these blockers actually gets resolved. */}
                              {blockers.length > 0 && (
                                <div
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (buyer) { setWoTab('postsale'); setWoViewCar({ car, buyer }); }
                                    else navigate(`/inventory/${car.id}`, { state: { inventoryTab } });
                                  }}
                                  className="absolute z-[2] bottom-1.5 right-1.5 w-24 rotate-2 bg-yellow-300 hover:bg-yellow-200 text-obsidian-950 rounded-sm px-2 py-1 text-[10px] font-semibold leading-snug shadow-[2px_3px_6px_rgba(0,0,0,0.5)] cursor-pointer transition-transform hover:rotate-0 hover:scale-105"
                                >
                                  <div className="text-center leading-none mb-0.5">📌</div>
                                  {blockers.join(' + ')}
                                </div>
                              )}
                            </div>
                            <div className="inv-body">
                              <p className="inv-name">{car.year} {car.make} {car.model}</p>
                              <p className="inv-sub">{buyer ? buyer.name : car.colour}</p>
                              <div className="inv-price-row">
                                <p className="inv-price">{formatRM(((wo?.sellingPrice ?? car.finalDeal?.dealPrice ?? car.sellingPrice) - (wo?.discount ?? 0)) || car.sellingPrice)}</p>
                                <span className={`inv-tag ${isLoan ? 'is-blue' : 'is-green'}`}>{isLoan ? (wo as any)?.bank ?? 'Loan' : 'Cash'}</span>
                              </div>
                              <div className="inv-meta">
                                {daysPending !== null && <span className="inv-tag"><Clock size={10} />{daysPending === 0 ? 'Today' : `${daysPending}d ago`}</span>}
                              </div>
                              {isDirector && car.finalDeal && car.finalDeal.approvalStatus !== 'approved' ? (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); buyer ? setWoViewCar({ car, buyer }) : setReviewDealCar(car); }}
                                  className="inv-act is-gold"
                                >
                                  <AlertCircle size={14} />
                                  Review deal
                                </button>
                              ) : buyer && (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); setWoViewCar({ car, buyer }); }}
                                  className="inv-act is-green"
                                >
                                  <ClipboardList size={14} />
                                  Final deal
                                </button>
                              )}
                              {latestUnread && (
                                <div className="inv-alert">
                                  <span className="inv-alert-dot" />
                                  <span>{latestUnread.title}</span>
                                  {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 font-semibold">+{unreadNotifs.length - 1}</span>}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </SortableCarItem>
                    );
                  })}
                </div>
              </SortableContext>
              <DragOverlay dropAnimation={{ duration: 150, easing: 'ease' }}>
                {dragActiveId && (() => { const c = cars.find(x => x.id === dragActiveId); return c ? <DragGhostCard car={c} /> : null; })()}
              </DragOverlay>
            </DndContext>
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={(e) => { dragActiveRef.current = true; setDragActiveId(e.active.id as string); }}
                onDragEnd={(e) => {
                  dragActiveRef.current = false; setDragActiveId(null);
                  const { active, over } = e;
                  if (!over || active.id === over.id) return;
                  setPendingOrder(prev => {
                    const oi = prev.indexOf(active.id as string);
                    const ni = prev.indexOf(over.id as string);
                    return (oi >= 0 && ni >= 0) ? arrayMove(prev, oi, ni) : prev;
                  });
                }}
                onDragCancel={() => { dragActiveRef.current = false; setDragActiveId(null); }}
              >
              <SortableContext items={pendingOrdered.map(c => c.id)} strategy={verticalListSortingStrategy}>
              <div className="space-y-2">
                {pendingOrdered.map((car) => {
                  const buyer = customers.find(c => c.interestedCarId === car.id && (c.loanWorkOrder || c.cashWorkOrder));
                  const isLoan = !!buyer?.loanWorkOrder;
                  const wo = buyer?.loanWorkOrder ?? buyer?.cashWorkOrder;
                  const daysPending = car.finalDeal?.submittedAt
                    ? Math.floor((Date.now() - new Date(car.finalDeal.submittedAt).getTime()) / 86400000)
                    : null;
                  const needsApproval = car.finalDeal?.approvalStatus === 'pending';
                  const unreadNotifs = carNotifs(car.id);
                  const hasUnread = unreadNotifs.length > 0;
                  const latestUnread = unreadNotifs[0] ?? null;
                  const blockers = deliveryBlockers(car, buyer);
                  const openBlockers = (e: React.MouseEvent) => {
                    e.stopPropagation();
                    if (buyer) { setWoTab('postsale'); setWoViewCar({ car, buyer }); }
                    else navigate(`/inventory/${car.id}`, { state: { inventoryTab } });
                  };
                  return (
                    <SortableCarItem key={car.id} id={car.id}>
                    <div
                      onClick={() => navigate(`/inventory/${car.id}`, { state: { inventoryTab } })}
                      className={`inv-row${hasUnread ? ' is-alert' : ''}`}
                    >
                    <div className="flex gap-3">
                      <div className="relative shrink-0">
                        <div className="inv-thumb">
                          {car.photo
                            ? <img src={thumbUrl(car.photo, 300, 72)!} alt="" loading="lazy" />
                            : <CarIcon size={20} />}
                        </div>
                        {blockers.length > 0 && (
                          <div
                            onClick={openBlockers}
                            className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rotate-6 bg-yellow-300 hover:bg-yellow-200 rounded-sm shadow-[1px_2px_4px_rgba(0,0,0,0.5)] flex items-center justify-center text-[11px] cursor-pointer transition-transform hover:rotate-0 hover:scale-110"
                            title={blockers.join(' + ')}
                          >
                            📌
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="inv-row-name truncate">{car.year} {car.make} {car.model}</p>
                            <div className="flex items-center gap-2 mt-1 flex-wrap">
                              {car.carPlate && <span className="cs-plate inv-plate">{car.carPlate}</span>}
                              <span className="text-xs text-[#A7ACB6]">{car.colour}</span>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="inv-row-price">{formatRM(((wo?.sellingPrice ?? car.finalDeal?.dealPrice ?? car.sellingPrice) - (wo?.discount ?? 0)) || car.sellingPrice)}</p>
                            <span className={`inv-tag mt-1 ${isLoan ? 'is-blue' : 'is-green'}`}>{isLoan ? (wo as any)?.bank ?? 'Loan' : 'Cash'}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                          {buyer && <span className="inv-tag"><Users size={10} />{buyer.name}</span>}
                          {needsApproval && <span className="inv-tag is-gold"><AlertCircle size={10} />Needs approval</span>}
                          {!needsApproval && daysPending !== null && <span className="inv-tag"><Clock size={10} />{daysPending === 0 ? 'Today' : `${daysPending}d ago`}</span>}
                          {!car.greenCard && <span className="inv-tag is-red">No GC</span>}
                          {car.sellerThumbprintSaved && <span className="inv-tag is-green">Thumbprint ✓</span>}
                        </div>
                        {isDirector && car.finalDeal && car.finalDeal.approvalStatus !== 'approved' ? (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setReviewDealCar(car); }}
                            className="inv-act is-gold"
                          >
                            <AlertCircle size={14} />
                            Review deal
                          </button>
                        ) : buyer && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setWoViewCar({ car, buyer }); }}
                            className="inv-act is-green"
                          >
                            <ClipboardList size={14} />
                            Final deal
                          </button>
                        )}
                      </div>
                    </div>
                    {latestUnread && (
                      <div className="inv-alert">
                        <span className="inv-alert-dot" />
                        <span>{latestUnread.title}{latestUnread.body ? ` — ${latestUnread.body}` : ''}</span>
                        {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 font-semibold">+{unreadNotifs.length - 1}</span>}
                      </div>
                    )}
                    {blockers.length > 0 && (
                      <p onClick={openBlockers} className="mt-2 text-[11.5px] text-yellow-300 cursor-pointer hover:text-yellow-200">
                        📌 Need: {blockers.join(' + ')}
                      </p>
                    )}
                    </div>
                    </SortableCarItem>
                  );
                })}
              </div>
              </SortableContext>
              </DndContext>
            )}
        </>
      )}

      {/* ── Coming Soon tab ── */}
      {inventoryTab === 'coming_soon' && (
        <>
          {/* Sub-tab toggle: Cars vs Shipments */}
          <div className="cs-tabs w-fit" role="tablist" aria-label="Coming soon">
            <button type="button" role="tab" aria-selected={comingSoonView === 'cars'} onClick={() => setComingSoonView('cars')} className="cs-tab inv-tab">
              <CarIcon size={15} />
              Cars
            </button>
            <button type="button" role="tab" aria-selected={comingSoonView === 'shipments'} onClick={() => setComingSoonView('shipments')} className="cs-tab inv-tab">
              <Ship size={15} />
              Shipments
              {shipments.length > 0 && <span className="inv-count">{shipments.length}</span>}
            </button>
          </div>

          {/* ── Shipments view ── */}
          {comingSoonView === 'shipments' && (
            <ShipmentsPanel
              cars={cars}
              customers={customers}
              shipments={shipments}
              users={users}
              isDirector={isDirector}
              isDirectorView={isDirectorView}
              inventoryTab={inventoryTab}
              onNavigate={(carId) => navigate(`/inventory/${carId}`, { state: { inventoryTab } })}
            />
          )}

          {/* ── Cars view ── */}
          {comingSoonView === 'cars' && (comingSoonFiltered.length === 0 ? (
            <div className="inv-empty">
              <div className="inv-empty-icon"><CarIcon size={30} /></div>
              <p className="inv-empty-title">No coming soon cars</p>
            </div>
          ) : view === 'grid' ? (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={(e) => { dragActiveRef.current = true; setDragActiveId(e.active.id as string); }}
              onDragEnd={(e) => {
                dragActiveRef.current = false;
                setDragActiveId(null);
                const { active, over } = e;
                if (!over || active.id === over.id) return;
                setComingSoonOrder(prev => {
                  const oi = prev.indexOf(active.id as string);
                  const ni = prev.indexOf(over.id as string);
                  return (oi >= 0 && ni >= 0) ? arrayMove(prev, oi, ni) : prev;
                });
              }}
              onDragCancel={() => { dragActiveRef.current = false; setDragActiveId(null); }}
            >
              <SortableContext items={comingSoonOrdered.map(c => c.id)} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {comingSoonOrdered.map((car) => {
                    const inv = car.investorId ? users.find(u => u.id === car.investorId) : null;
                    const unreadNotifs = carNotifs(car.id);
                    const hasUnread = unreadNotifs.length > 0;
                    const latestUnread = unreadNotifs[0] ?? null;
                    const tag = comingSoonTag(car);
                    return (
                      <SortableCarItem key={car.id} id={car.id}>
                        <div className="inv-cell">
                          {isDirector && (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setDeleteCarId(car.id); }}
                              className="inv-del"
                              title="Delete car"
                              aria-label="Delete car"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                          <div
                            onClick={() => navigate(`/inventory/${car.id}`, { state: { inventoryTab } })}
                            className={`inv-card${hasUnread ? ' is-alert' : ''}`}
                          >
                            <div className="inv-photo">
                              {car.photo
                                ? <img src={thumbUrl(car.photo, 640, 72)!} alt="" loading="lazy" />
                                : <div className="inv-nophoto"><CarIcon size={36} /></div>}
                              <span className={`inv-on-photo top-2 left-2 inv-pill ${tag?.tone ?? ''}`}>{tag?.label ?? 'Coming soon'}</span>
                              {car.carPlate && <span className="inv-on-photo bottom-2 left-2 cs-plate inv-plate">{car.carPlate}</span>}
                            </div>
                            <div className="inv-body">
                              <p className="inv-name">{car.year} {car.make} {car.model}</p>
                              <p className="inv-sub">{[car.variant, car.colour, car.transmission].filter(Boolean).join(' · ')}</p>
                              <div className="inv-price-row">
                                <p className="inv-price">{formatRM(car.sellingPrice)}</p>
                                {isDirectorView && <p className="inv-cost">Cost {formatRM(car.purchasePrice)}</p>}
                              </div>
                              <div className="inv-meta">
                                {isDirectorView && inv && <span className="inv-tag is-gold">{inv.name} · {car.investorSplit ?? 50}%</span>}
                              </div>
                              {isDirector && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    updateCar(car.id, { status: 'available', carInDate: new Date().toISOString().split('T')[0] });
                                    setInventoryTab('stock');
                                    setSearchParams({});
                                  }}
                                  className="inv-act is-green"
                                >
                                  <Check size={14} />
                                  Car in
                                </button>
                              )}
                              {latestUnread && (
                                <div className="inv-alert">
                                  <span className="inv-alert-dot" />
                                  <span>{latestUnread.title}</span>
                                  {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 font-semibold">+{unreadNotifs.length - 1}</span>}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </SortableCarItem>
                    );
                  })}
                </div>
              </SortableContext>
              <DragOverlay dropAnimation={{ duration: 150, easing: 'ease' }}>
                {dragActiveId && (() => { const c = cars.find(x => x.id === dragActiveId); return c ? <DragGhostCard car={c} /> : null; })()}
              </DragOverlay>
            </DndContext>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={(e) => { dragActiveRef.current = true; setDragActiveId(e.active.id as string); }}
              onDragEnd={(e) => {
                dragActiveRef.current = false; setDragActiveId(null);
                const { active, over } = e;
                if (!over || active.id === over.id) return;
                setComingSoonOrder(prev => {
                  const oi = prev.indexOf(active.id as string);
                  const ni = prev.indexOf(over.id as string);
                  return (oi >= 0 && ni >= 0) ? arrayMove(prev, oi, ni) : prev;
                });
              }}
              onDragCancel={() => { dragActiveRef.current = false; setDragActiveId(null); }}
            >
            <SortableContext items={comingSoonOrdered.map(c => c.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-2">
              {comingSoonOrdered.map((car) => {
                const inv = car.investorId ? users.find(u => u.id === car.investorId) : null;
                const unreadNotifs = carNotifs(car.id);
                const hasUnread = unreadNotifs.length > 0;
                const latestUnread = unreadNotifs[0] ?? null;
                const tag = comingSoonTag(car);
                return (
                  <SortableCarItem key={car.id} id={car.id}>
                  <div
                    onClick={() => navigate(`/inventory/${car.id}`, { state: { inventoryTab } })}
                    className={`inv-row${hasUnread ? ' is-alert' : ''}`}
                  >
                  <div className="flex items-center gap-3">
                    <div className="inv-thumb">
                      {car.photo
                        ? <img src={thumbUrl(car.photo, 200, 70)!} alt="" loading="lazy" />
                        : <CarIcon size={18} />}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inv-row-name">{car.year} {car.make} {car.model}</span>
                        {car.carPlate && <span className="cs-plate inv-plate">{car.carPlate}</span>}
                      </div>
                      <p className="text-xs text-[#A7ACB6] mt-1 truncate">{[car.variant, car.colour, car.transmission].filter(Boolean).join(' · ')}</p>
                      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                        {tag && <span className={`inv-tag ${tag.tone}`}>{tag.label}</span>}
                        {isDirectorView && inv && <span className="inv-tag is-gold">{inv.name} · {car.investorSplit ?? 50}%</span>}
                        {car.notes && <span className="text-xs text-[#8D929C] italic truncate max-w-[200px]">{car.notes}</span>}
                      </div>
                    </div>

                    {/* Price + actions */}
                    <div className="flex items-center gap-2 shrink-0" onClick={e => e.stopPropagation()}>
                      <div className="text-right">
                        <p className="inv-row-price">{formatRM(car.sellingPrice)}</p>
                        {isDirectorView && <p className="inv-cost">Cost {formatRM(car.purchasePrice)}</p>}
                      </div>
                      {isDirector && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateCar(car.id, { status: 'available', carInDate: new Date().toISOString().split('T')[0] });
                            setInventoryTab('stock');
                            setSearchParams({});
                          }}
                          className="inv-mini is-green"
                        >
                          Car in
                        </button>
                      )}
                      {isDirector && (
                        <button type="button" onClick={() => setDeleteCarId(car.id)} className="inv-icon-btn" title="Delete car" aria-label="Delete car">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                  {latestUnread && (
                    <div className="inv-alert">
                      <span className="inv-alert-dot" />
                      <span>{latestUnread.title}{latestUnread.body ? ` — ${latestUnread.body}` : ''}</span>
                      {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 font-semibold">+{unreadNotifs.length - 1}</span>}
                    </div>
                  )}
                  </div>
                  </SortableCarItem>
                );
              })}
            </div>
            </SortableContext>
            </DndContext>
          ))}
        </>
      )}

      {/* ── Stock tab content ── */}
      {inventoryTab === 'stock' && <>

      {/* Sub-tab toggle */}
      <div className="flex items-center gap-2">
        <div className="inv-scroll min-w-0 -mx-4 px-4 sm:mx-0 sm:px-0">
          <div className="cs-tabs w-max" role="tablist" aria-label="Stock">
            {([
              ['own', 'Own stock', CarIcon, ownStockOrdered.length],
              ['consignment', 'Consignment', Users, consignmentOrdered.length],
              ['out', 'Out', LogOut, outOrdered.length],
              ['unpriced', 'Unpriced', AlertCircle, unpricedOrdered.length],
            ] as const).filter(([key]) => key !== 'unpriced' || isDirectorView).map(([key, label, Icon, n]) => (
              <button key={key} type="button" role="tab" aria-selected={stockView === key} onClick={() => setStockView(key)} className="cs-tab inv-tab">
                <Icon size={15} />
                {label}
                {n > 0 && <span className="inv-count">{n}</span>}
              </button>
            ))}
          </div>
        </div>
        {(stockView === 'consignment' || stockView === 'out' || stockView === 'unpriced') && isDirector && (
          <button type="button" onClick={() => setShowQR(true)} className="cs-btn ml-auto shrink-0" aria-label="Movement QR">
            <QrCode size={15} />
            <span className="hidden sm:inline">Movement QR</span>
          </button>
        )}
      </div>
      {stockView === 'consignment' && consignmentDealers.length > 1 && (
        <div className="inv-scroll flex gap-1.5 -mt-1 -mx-4 px-4 sm:mx-0 sm:px-0" role="group" aria-label="Filter consignment cars by dealer">
          {[['All', consignmentAll.length] as [string, number], ...consignmentDealers].map(([name, count]) => (
            <button key={name} type="button" aria-pressed={consignmentDealer === name} onClick={() => setConsignmentDealer(name)} className="inv-chip shrink-0">
              {name} <span className="inv-chip-n">{count}</span>
            </button>
          ))}
        </div>
      )}

      {/* QR Code modal */}
      {showQR && createPortal(
        <div className="fixed inset-0 z-[500] bg-black/80 flex items-center justify-center p-6" onClick={() => setShowQR(false)}>
          <div className="bg-obsidian-900 border border-obsidian-400/60 rounded-2xl p-8 flex flex-col items-center gap-5 max-w-xs w-full" onClick={(e) => e.stopPropagation()}>
            <p className="text-white font-bold text-lg">Car Movement QR</p>
            <p className="text-gray-400 text-xs text-center">Staff scan this to log car in / out</p>
            <div className="bg-white p-4 rounded-xl">
              <QRCodeCanvas
                ref={qrCanvasRef}
                value={`${window.location.origin}${window.location.pathname}#/movement`}
                size={200}
              />
            </div>
            <p className="text-gray-600 text-xs break-all text-center">{`${window.location.origin}${window.location.pathname}#/movement`}</p>
            <div className="flex gap-2 w-full">
              <button
                onClick={() => {
                  const canvas = qrCanvasRef.current;
                  if (!canvas) return;
                  const link = document.createElement('a');
                  link.download = 'autodream-movement-qr.png';
                  link.href = canvas.toDataURL('image/png');
                  link.click();
                }}
                className="flex-1 py-2.5 bg-gold-500 hover:bg-gold-400 text-black font-semibold rounded-xl text-sm transition-colors"
              >
                Download PNG
              </button>
              <button
                onClick={() => {
                  const canvas = qrCanvasRef.current;
                  if (!canvas) return;
                  const img = canvas.toDataURL('image/png');
                  const win = window.open('', '_blank');
                  if (!win) return;
                  win.document.write(`<html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff"><img src="${img}" style="width:300px;height:300px" /><script>window.onload=()=>{window.print();}<\/script></body></html>`);
                  win.document.close();
                }}
                className="flex-1 py-2.5 bg-obsidian-700 hover:bg-obsidian-600 text-gray-300 rounded-xl text-sm transition-colors"
              >
                Print
              </button>
            </div>
            <button onClick={() => setShowQR(false)} className="w-full py-2 text-gray-600 hover:text-gray-400 text-sm transition-colors">Close</button>
          </div>
        </div>,
        document.body
      )}

      {/* Empty state */}
      {!initialLoad && (stockView === 'own' ? ownStockOrdered : stockView === 'out' ? outOrdered : stockView === 'unpriced' ? unpricedOrdered : consignmentOrdered).length === 0 && (
        <div className="inv-empty">
          <div className="inv-empty-icon"><CarIcon size={30} /></div>
          <p className="inv-empty-title">{stockView === 'consignment' ? 'No consignment cars' : stockView === 'out' ? 'No cars out' : stockView === 'unpriced' ? 'No unpriced cars' : 'No cars found'}</p>
          {filtering && <button type="button" onClick={clearFilters} className="cs-btn mt-4">Clear filters</button>}
        </div>
      )}

      {/* Skeleton loaders on initial load */}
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

      {/* Grid view */}
      {!initialLoad && view === 'grid' && (stockView === 'own' ? ownStockOrdered : stockView === 'out' ? outOrdered : stockView === 'unpriced' ? unpricedOrdered : consignmentOrdered).length > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={(e) => { dragActiveRef.current = true; setDragActiveId(e.active.id as string); }}
          onDragEnd={(e) => {
            dragActiveRef.current = false;
            setDragActiveId(null);
            const { active, over } = e;
            if (!over || active.id === over.id) return;
            setStockOrder(prev => {
              const oi = prev.indexOf(active.id as string);
              const ni = prev.indexOf(over.id as string);
              return (oi >= 0 && ni >= 0) ? arrayMove(prev, oi, ni) : prev;
            });
          }}
          onDragCancel={() => { dragActiveRef.current = false; setDragActiveId(null); }}
        >
          <SortableContext items={(stockView === 'own' ? ownStockOrdered : stockView === 'out' ? outOrdered : stockView === 'unpriced' ? unpricedOrdered : consignmentOrdered).map(c => c.id)} strategy={rectSortingStrategy}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {(stockView === 'own' ? ownStockOrdered : stockView === 'out' ? outOrdered : stockView === 'unpriced' ? unpricedOrdered : consignmentOrdered).map((car, idx) => {
                const unreadNotifs = carNotifs(car.id);
                const hasUnread = unreadNotifs.length > 0;
                const latestUnread = unreadNotifs[0] ?? null;
                const badge = getDealBadge(car);
                const dealPrice = confirmedDealPrice[car.id];
                const profit = carProfitMap[car.id] ?? 0;
                const showProfit = isDirectorView && !(car.consignment && !car.purchasePrice);
                const leadCount = carStats[car.id]?.leadCount ?? 0;
                const caseCount = carCaseCounts[car.id] ?? 0;
                const pendingBanks = (car.loanSubmissions ?? []).filter((s) => s.status === 'submitted').length;
                const isOut = !!car.consignment && carMovements.find((m) => m.carId === car.id || (car.carPlate && m.carPlate === car.carPlate))?.type === 'out';
                const days = car.status === 'delivered' || car.status === 'sold' ? 0 : Math.floor((Date.now() - new Date(car.dateAdded).getTime()) / 86400000);
                const missing = stockView === 'unpriced' ? missingPriceFields(car) : [];
                return (
                <SortableCarItem key={car.id} id={car.id}>
                  <div className={`inv-cell stagger-enter stagger-${Math.min(idx + 1, 12)}`}>
                    {isDirector && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setDeleteCarId(car.id); }}
                        className="inv-del"
                        title="Delete car"
                        aria-label="Delete car"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    <div
                      onClick={() => navigate(`/inventory/${car.id}`, { state: { inventoryTab } })}
                      className={`inv-card${hasUnread ? ' is-alert' : ''}`}
                    >
                      <div className="inv-photo">
                        {car.photo
                          ? <img src={thumbUrl(car.photo, 640, 72)!} alt="" loading="lazy" />
                          : <div className="inv-nophoto"><CarIcon size={36} /></div>}
                        <span className={`inv-on-photo top-2 left-2 inv-pill is-${badge.tone}`}>{badge.label}</span>
                        {car.carPlate && <span className="inv-on-photo bottom-2 left-2 cs-plate inv-plate">{car.carPlate}</span>}
                        {car.status === 'delivered' && <div className="inv-sold"><span>SOLD</span></div>}
                        {/* Post-it note — stuck on the photo, not a banner below it */}
                        {missing.length > 0 && (
                          <div
                            onClick={(e) => { e.stopPropagation(); navigate(`/inventory/${car.id}`, { state: { inventoryTab, openEditForPricing: true } }); }}
                            className="absolute z-[2] top-10 right-2 w-24 rotate-3 bg-yellow-300 hover:bg-yellow-200 text-obsidian-950 rounded-sm px-2 py-1.5 text-[10px] font-semibold leading-snug shadow-[2px_3px_6px_rgba(0,0,0,0.5)] cursor-pointer transition-transform hover:rotate-0 hover:scale-105"
                          >
                            <div className="text-center leading-none mb-1">📌</div>
                            Need: {missing.join(' + ')}
                          </div>
                        )}
                      </div>

                      <div className="inv-body">
                        <p className="inv-name">{car.year} {car.make} {car.model}</p>
                        <p className="inv-sub">{[car.variant, car.colour, car.transmission, formatMileage(car.mileage)].filter(Boolean).join(' · ')}</p>
                        <div className="inv-price-row">
                          <div className="min-w-0">
                            {dealPrice != null && dealPrice !== car.sellingPrice && <p className="inv-was">{formatRM(car.sellingPrice)}</p>}
                            <p className="inv-price">{formatRM(dealPrice ?? car.sellingPrice)}</p>
                          </div>
                          {showProfit && <p className={`inv-profit${profit < 0 ? ' is-neg' : ''}`}>{profit >= 0 ? '+' : ''}{formatRM(profit)}</p>}
                        </div>
                        <div className="inv-meta">
                          {car.consignment && <span className="inv-tag"><Users size={10} />{car.consignment.dealer}</span>}
                          {isOut && <span className="inv-tag is-red"><LogOut size={10} />Out</span>}
                          {!car.greenCard && car.status !== 'coming_soon' && <span className="inv-tag is-red">No GC</span>}
                          {days >= 30 && <span className={`inv-tag ${days >= 90 ? 'is-red' : days >= 60 ? 'is-amber' : 'is-gold'}`}><Clock size={10} />{days}d</span>}
                          {leadCount > 0 && <span className="inv-tag">{leadCount} lead{leadCount > 1 ? 's' : ''}</span>}
                          {caseCount > 0 && <span className="inv-tag">{caseCount} case{caseCount > 1 ? 's' : ''}</span>}
                          {pendingBanks > 0 && <span className="inv-tag is-blue">{pendingBanks} pending</span>}
                          {car.finalDeal?.bank && <span className="inv-tag">{car.finalDeal.bank}</span>}
                        </div>
                        {latestUnread && (
                          <div className="inv-alert">
                            <span className="inv-alert-dot" />
                            <span>{latestUnread.title}</span>
                            {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 font-semibold">+{unreadNotifs.length - 1}</span>}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </SortableCarItem>
              );})}
            </div>
          </SortableContext>
          <DragOverlay dropAnimation={{ duration: 150, easing: 'ease' }}>
            {dragActiveId && (() => { const c = cars.find(x => x.id === dragActiveId); return c ? <DragGhostCard car={c} /> : null; })()}
          </DragOverlay>
        </DndContext>
      )}

      {/* List view */}
      {!initialLoad && view === 'list' && (stockView === 'own' ? ownStockOrdered : stockView === 'out' ? outOrdered : stockView === 'unpriced' ? unpricedOrdered : consignmentOrdered).length > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={(e) => { dragActiveRef.current = true; setDragActiveId(e.active.id as string); }}
          onDragEnd={(e) => {
            dragActiveRef.current = false; setDragActiveId(null);
            const { active, over } = e;
            if (!over || active.id === over.id) return;
            setStockOrder(prev => {
              const oi = prev.indexOf(active.id as string);
              const ni = prev.indexOf(over.id as string);
              return (oi >= 0 && ni >= 0) ? arrayMove(prev, oi, ni) : prev;
            });
          }}
          onDragCancel={() => { dragActiveRef.current = false; setDragActiveId(null); }}
        >
        <SortableContext items={(stockView === 'own' ? ownStockOrdered : stockView === 'out' ? outOrdered : stockView === 'unpriced' ? unpricedOrdered : consignmentOrdered).map(c => c.id)} strategy={verticalListSortingStrategy}>
        <div className="space-y-2">
          {(stockView === 'own' ? ownStockOrdered : stockView === 'out' ? outOrdered : stockView === 'unpriced' ? unpricedOrdered : consignmentOrdered).map((car, idx) => {
            const badge = getDealBadge(car);
            const leadCount = carStats[car.id]?.leadCount ?? 0;
            const submissions = car.loanSubmissions ?? [];
            const approved = submissions.filter((s) => s.status === 'approved');
            const pending  = submissions.filter((s) => s.status === 'submitted');
            const deal = car.finalDeal;
            const price = confirmedDealPrice[car.id] ?? car.sellingPrice;
            const profit = carProfitMap[car.id] ?? 0;
            const unreadNotifs = carNotifs(car.id);
            const hasUnread = unreadNotifs.length > 0;
            const latestUnread = unreadNotifs[0] ?? null;
            const missing = stockView === 'unpriced' ? missingPriceFields(car) : [];
            const isOut = !!car.consignment && carMovements.find((m) => m.carId === car.id || (car.carPlate && m.carPlate === car.carPlate))?.type === 'out';
            const days = car.status === 'delivered' || car.status === 'sold' ? 0 : Math.floor((Date.now() - new Date(car.dateAdded).getTime()) / 86400000);

            return (
              <SortableCarItem key={car.id} id={car.id}>
              <div
                onClick={() => navigate(`/inventory/${car.id}`, { state: { inventoryTab } })}
                className={`inv-row stagger-enter stagger-${Math.min(idx + 1, 12)}${car.status === 'delivered' ? ' is-muted' : ''}${hasUnread ? ' is-alert' : ''}`}
              >
              <div className="flex items-center gap-3 sm:gap-4">
                <div className="relative shrink-0">
                  <div className="inv-thumb">
                    {car.photo
                      ? <img src={thumbUrl(car.photo, 300, 72)!} alt={`${car.make} ${car.model}`} loading="lazy" />
                      : <CarIcon size={20} />}
                    {car.status === 'delivered' && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                        <span className="text-[9px] font-bold text-red-300 border border-red-400/60 rounded px-1 py-0.5 rotate-[-15deg] tracking-widest">SOLD</span>
                      </div>
                    )}
                  </div>
                  {/* Post-it pin — full note is too small to read stuck on a 96x64 thumbnail,
                      so this is a "stuck on the photo" cue; the readable note sits beside it */}
                  {missing.length > 0 && (
                    <div
                      onClick={(e) => { e.stopPropagation(); navigate(`/inventory/${car.id}`, { state: { inventoryTab, openEditForPricing: true } }); }}
                      className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rotate-6 bg-yellow-300 hover:bg-yellow-200 rounded-sm shadow-[1px_2px_4px_rgba(0,0,0,0.5)] flex items-center justify-center text-[11px] cursor-pointer transition-transform hover:rotate-0 hover:scale-110"
                      title={`Need: ${missing.join(' + ')}`}
                    >
                      📌
                    </div>
                  )}
                </div>

                {/* Car name + details */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inv-row-name">{car.year} {car.make} {car.model}{car.variant ? ` ${car.variant}` : ''}</span>
                    {car.carPlate && <span className="cs-plate inv-plate">{car.carPlate}</span>}
                  </div>
                  <div className="flex items-center gap-x-3 gap-y-1 mt-1 flex-wrap text-xs text-[#A7ACB6]">
                    <span>{car.colour} · {car.transmission} · {formatMileage(car.mileage)}</span>
                    {car.status !== 'coming_soon' && (
                      <span className="flex items-center gap-1"><MapPin size={11} />{getLocation(car)}</span>
                    )}
                    {days >= 30 && (
                      <span className={`flex items-center gap-0.5 font-medium ${days >= 90 ? 'text-[#FFB4A8]' : days >= 60 ? 'text-[#FDBA74]' : 'text-[#F3C969]'}`}><Clock size={10} />{days}d</span>
                    )}
                  </div>
                </div>

                {/* Deal summary */}
                <div className="hidden md:flex flex-col gap-1 min-w-[120px] text-xs">
                  {leadCount > 0 && <span className="flex items-center gap-1 text-[#A7ACB6]"><Users size={11} />{leadCount} lead{leadCount > 1 ? 's' : ''}</span>}
                  {pending.length > 0 && <span className="text-[#93CDFB]">{pending.length} pending</span>}
                  {approved.length > 0 && <span className="text-[#7CEBB5]">Approved</span>}
                  {deal && <span className="text-[#A7ACB6] truncate">{deal.bank}</span>}
                  {!leadCount && !submissions.length && !deal && <span className="text-[#6B717B]">No leads</span>}
                </div>

                {/* Status */}
                <div className="hidden sm:flex flex-col items-end gap-1.5 shrink-0">
                  <span className={`cs-chip cs-chip-${badge.tone}`}>{badge.label}</span>
                  {!car.greenCard && car.status !== 'coming_soon' && <span className="inv-tag is-red">No GC</span>}
                  {isOut && <span className="inv-tag is-red"><LogOut size={10} />Out</span>}
                </div>

                {/* Price + profit */}
                <div className="text-right shrink-0">
                  {confirmedDealPrice[car.id] != null && confirmedDealPrice[car.id] !== car.sellingPrice && (
                    <p className="inv-was">{formatRM(car.sellingPrice)}</p>
                  )}
                  <p className="inv-row-price">{formatRM(price)}</p>
                  {isDirectorView && !(car.consignment && !car.purchasePrice) && (
                    <p className={`inv-profit mt-0.5${profit < 0 ? ' is-neg' : ''}`}>{profit >= 0 ? '+' : ''}{formatRM(profit)}</p>
                  )}
                </div>

                {isDirector && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setDeleteCarId(car.id); }}
                    className="inv-icon-btn"
                    title="Delete car"
                    aria-label="Delete car"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              {latestUnread && (
                <div className="inv-alert">
                  <span className="inv-alert-dot" />
                  <span>{latestUnread.title}{latestUnread.body ? ` — ${latestUnread.body}` : ''}</span>
                  {unreadNotifs.length > 1 && <span className="ml-auto shrink-0 font-semibold">+{unreadNotifs.length - 1}</span>}
                </div>
              )}
              {missing.length > 0 && (
                <p className="mt-2 text-[11.5px] text-yellow-300">📌 Need: {missing.join(' + ')}</p>
              )}
              </div>
              </SortableCarItem>
            );
          })}
        </div>
        </SortableContext>
        </DndContext>
      )}


      </>}

      </div>

      <DeleteConfirmModal
        isOpen={!!deleteCarId}
        onClose={() => setDeleteCarId(null)}
        onConfirm={async () => {
          if (deleteCarId) await deleteCar(deleteCarId);
          setSearch('');
          setFilterStatus('');
          setFilterMake('All');
          setFilterTransmission('All');
        }}
        itemName={(() => { const c = cars.find((c) => c.id === deleteCarId); return c ? `${c.year} ${c.make} ${c.model}` : 'this car'; })()}
      />

      {/* Add Car sheet */}
      {(() => {
        const price = form.purchasePrice || 0;
        const loanOn = form.settlementAmount != null;
        const loan = loanOn ? (form.settlementAmount || 0) : 0;
        const legacyInvestors = !investorFinanceOn && isDirector ? users.filter(u => u.role === 'investor') : [];
        const investorChoice = isDirector && (investorFinanceOn || legacyInvestors.length > 0);
        const owner: 'company' | 'investor' | 'dealer' = form.consignment ? 'dealer' : addOwnerInvestor ? 'investor' : 'company';
        const profile = investorProfiles.data?.profiles.find((p) => p.potId === funding.potId);
        const investorName = investorFinanceOn ? profile?.name : users.find(u => u.id === form.investorId)?.name;
        const shortCents = investorFinanceOn && profile ? Math.round(price * 100) - profile.position.availableCents : 0;
        const photoMin = form.consignment ? 1 : 4;
        const photoCount = form.photos?.length ?? 0;
        // The year alone is not a name: wait for the make or model.
        const carName = form.make.trim() || form.model.trim() ? [form.year || '', form.make, form.model, form.variant].filter(Boolean).join(' ').trim() : '';
        const soonLabel = COMING_SOON_TYPES.find(t => t.value === form.comingSoonType)?.label.toLowerCase();
        const chooseOwner = (o: 'company' | 'investor' | 'dealer') => {
          setAddOwnerInvestor(o === 'investor');
          if (o !== 'investor') setFunding((f) => ({ ...f, potId: '' }));
          if (o === 'investor' && investorFinanceOn && !funding.potId) { const first = investorProfiles.data?.profiles[0]; if (first) setFunding((f) => ({ ...f, potId: first.potId })); }
          setForm((f) => ({
            ...f,
            consignment: o === 'dealer' ? (f.consignment ?? { dealer: '', terms: 'fixed_amount', fixedAmount: f.purchasePrice || 0 }) : undefined,
            outgoingConsignment: o === 'dealer' ? undefined : f.outgoingConsignment,
            investorId: o === 'investor' && !investorFinanceOn ? (f.investorId ?? legacyInvestors[0]?.id) : undefined,
            investorSplit: o === 'investor' && !investorFinanceOn ? (f.investorSplit ?? 50) : undefined,
            // An investor's car cannot carry a loan settlement.
            ...(o === 'investor' ? { settlementAmount: undefined, settlementRecipient: undefined } : {}),
          }));
        };
        // What saving makes, in plain words.
        let caption = '', bills: { who: string; note?: string; amount: string }[] = [], total: { label: string; amount: string } | null = null, after = '';
        if (owner === 'company') {
          if (price > 0) {
            caption = 'Unpaid bills in Payments';
            if (price - loan > 0) bills.push({ who: companySeller.trim() || 'Seller', note: 'Seller', amount: rm(price - loan) });
            if (loan > 0) bills.push({ who: form.settlementRecipient?.trim() || 'Bank or lender', note: 'Loan on the car', amount: rm(loan) });
            total = { label: 'Total owed', amount: rm(price) };
            after = bills.length > 1 ? 'Press Transfer on each bill in Payments when the bank pays it.' : 'Press Transfer on the bill in Payments when the bank pays it.';
          } else {
            caption = 'No price yet';
            after = 'No bills are made. Add the price later in Edit car.';
          }
        } else if (owner === 'investor') {
          caption = investorName ? `Added to ${investorName}'s investor account` : 'Choose the investor';
          if (price > 0) bills.push({ who: investorName || 'Investor', note: `Investor's money, ${investorFinanceOn ? funding.percent : form.investorSplit ?? 50}% of the profit to them`, amount: rm(price) });
          total = price > 0 ? { label: shortCents > 0 ? 'Company pays first' : 'From the investor’s money', amount: rm(shortCents > 0 ? shortCents / 100 : price) } : null;
          after = shortCents > 0 && profile ? `${profile.name} has ${formatCents(profile.position.availableCents)} available, so the company pays first until the capital comes in. No withdrawals until then.` : 'Record the bank payment later on the car’s investor page.';
        } else {
          caption = 'No bills now';
          const dealer = form.consignment?.dealer || 'Dealer';
          if (form.consignment?.terms === 'profit_split') {
            bills.push({ who: dealer, note: 'Paid when the car is delivered', amount: `${form.consignment.splitPercent ?? 50}% of profit` });
          } else {
            bills.push({ who: dealer, note: 'Fixed amount, paid when the car is delivered', amount: rm(Math.max(0, price - loan)) });
            total = { label: 'We pay the dealer when it sells', amount: rm(Math.max(0, price - loan)) };
          }
          after = 'The car stays theirs until it sells.';
        }
        const checks = [
          { text: 'Car details', done: !!(form.make.trim() && form.model.trim() && form.colour.trim()) },
          owner === 'company'
            ? { text: price <= 0 ? 'Price: can be added later' : companyBankPaymentsEnabled ? 'Price and seller' : 'Price', done: price <= 0 || !companyBankPaymentsEnabled || !!companySeller.trim() }
            : owner === 'investor'
              ? investorFinanceOn
                ? { text: shortCents > 0 && (funding.advanceReason ?? '').trim().length < 3 ? 'Why the company pays first' : 'Investor, share and price', done: !!funding.potId && price > 0 && parsePercentToBasisPoints(funding.percent) !== null && (shortCents <= 0 || (funding.advanceReason ?? '').trim().length >= 3) }
                : { text: 'Investor and share', done: !!form.investorId }
              : { text: 'Dealer and terms', done: !!form.consignment?.dealer },
          ...(loanOn ? [loan > price && loan > 0
            ? { text: 'Loan must not be more than the price', done: false }
            : { text: 'Loan details', done: !!form.settlementRecipient?.trim() && loan > 0 }] : []),
          isComingSoon
            ? { text: 'Photos: not needed yet', done: true }
            : photoCount >= photoMin ? { text: `Photos: ${photoCount} added`, done: true } : { text: `Add ${photoMin - photoCount} more photo${photoMin - photoCount > 1 ? 's' : ''}`, done: false },
        ];
        const missing = checks.find(c => !c.done);
        const busy = submitting || uploadingPhotos;
        const saveLabel = submitting ? 'Saving…' : uploadingPhotos ? 'Uploading photos…' : 'Add car';
        const problems = <>
          {submitError && <p role="alert" className="g-error m-0 flex items-start gap-1.5"><AlertCircle size={14} className="mt-0.5 shrink-0" />{submitError}</p>}
          {companyBankPaymentsEnabled && !investorFinanceOn && <PendingSaves pending={pendingRegistrations} busy={investorAct.busy} onRetry={s=>void retryInvestorRegistration(s)} onDiscard={investorAct.discard}/>}
          {investorFinanceOn && <PendingSaves pending={pendingRegistrations} busy={investorAct.busy} onRetry={(s) => void retryInvestorRegistration(s)} onDiscard={investorAct.discard} />}
          {investorAct.error && <p role="alert" className="g-error m-0">{investorAct.error.message}{investorAct.error.retryable && investorAct.error.slot.startsWith('car-registration:') ? ' Use Retry above. It resends the same car, never a new one.' : ''}</p>}
        </>;
        return (
          <GlassSheet
            open={showModal}
            onClose={() => !submitting && setShowModal(false)}
            title="Add a car"
            subtitle="Fill in what you know. The slip shows what the app will make."
            slip={
              <Slip>
                <SlipCaption>When you press Add car</SlipCaption>
                <div className="flex flex-col gap-2 items-start">
                  <Plate text={form.carPlate} />
                  <span className="text-[16px] font-medium">{carName || 'New car'}</span>
                  <span className="text-[13.5px] text-[#A7ACB6]">{isComingSoon ? `Goes to the stock list as coming soon${soonLabel ? `, ${soonLabel}` : ''}.` : 'Goes to the stock list as available.'}</span>
                </div>
                <SlipRule />
                <SlipCaption>{caption}</SlipCaption>
                {bills.map((b) => <SlipBill key={b.who + b.note} {...b} />)}
                {total && <><SlipRule /><SlipTotal {...total} /></>}
                {after && <p className="m-0 text-[13px] leading-relaxed text-[#C3C7CF]">{after}</p>}
                <SlipRule />
                <Checklist items={checks} />
                {problems}
              </Slip>
            }
            actions={<>
              <button type="button" className="g-gold" onClick={handleSubmit} disabled={busy || !!missing}>{saveLabel}</button>
              <p className="m-0 text-center text-[13px] text-[#A7ACB6]">{missing ? `Still needed: ${missing.text.charAt(0).toLowerCase()}${missing.text.slice(1)}.` : 'Everything needed is filled in.'}</p>
            </>}
            bar={<>
              <div className="flex items-end justify-between gap-3">
                <span className="min-w-0"><span className="block text-[12.5px] text-[#A7ACB6]">{total ? total.label : caption}</span>{total && <span className="g-total block !text-[24px]">{total.amount}</span>}</span>
                {missing && <span className="text-[12.5px] text-[#F2B266] text-right">{missing.text}</span>}
              </div>
              {submitError && <p role="alert" className="g-error m-0">{submitError}</p>}
              <button type="button" className="g-gold" onClick={handleSubmit} disabled={busy || !!missing}>{saveLabel}</button>
            </>}
          >
            <GSection title="What car is it?" lede="As written on the registration card.">
              <GGrid>
                <GField label="Make" error={errors.make}><input className={gInput(errors.make)} value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} placeholder="e.g. Perodua" /></GField>
                <GField label="Model" error={errors.model}><input className={gInput(errors.model)} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="e.g. Myvi" /></GField>
                <GField label="Variant"><input className={gInput()} value={form.variant ?? ''} onChange={(e) => setForm({ ...form, variant: e.target.value })} placeholder="e.g. 1.5 Advance" /></GField>
                <GField label="Year" error={errors.year}><input type="number" inputMode="numeric" className={`${gInput(errors.year)} g-num`} value={form.year} onChange={(e) => setForm({ ...form, year: Number(e.target.value) })} /></GField>
                <GField label="Car plate"><input className={gInput()} value={form.carPlate ?? ''} onChange={(e) => setForm({ ...form, carPlate: e.target.value.toUpperCase() })} placeholder="e.g. QAA 1234 A" /></GField>
                <GField label="Colour" error={errors.colour}><input className={gInput(errors.colour)} value={form.colour} onChange={(e) => setForm({ ...form, colour: e.target.value })} placeholder="e.g. White" /></GField>
                <GField label="Mileage (km)" error={errors.mileage}><input type="number" inputMode="numeric" className={`${gInput(errors.mileage)} g-num`} value={form.mileage} onChange={(e) => setForm({ ...form, mileage: Number(e.target.value) })} /></GField>
                <GField label="Gearbox" group><Seg label="Gearbox" value={form.transmission} onChange={(v) => setForm({ ...form, transmission: v })} options={[{ value: 'auto', label: 'Auto' }, { value: 'manual', label: 'Manual' }]} /></GField>
                <GField label="Type" group><Seg label="Used or recon" value={form.isRecon ? 'recon' : 'used'} onChange={(v) => setForm({ ...form, isRecon: v === 'recon', salesCommission: v === 'recon' ? RECON_COMMISSION_DEFAULT : undefined })} options={[{ value: 'used', label: 'Used' }, { value: 'recon', label: 'Recon' }]} /></GField>
                {form.isRecon && <GField label="Sales commission per unit (RM)" error={errors.salesCommission} help="Default RM 2,000. The Director can change it.">
                  <input type="number" min="0" max="100000" step="0.01" className={`${gInput(errors.salesCommission)} g-num`} value={form.salesCommission ?? ''} readOnly={!isDirector} onChange={e => isDirector && setForm({ ...form, salesCommission: e.target.value === '' ? undefined : Number(e.target.value) })} />
                </GField>}
              </GGrid>
            </GSection>

            <GSection title="Where is the car now?" lede="A coming-soon car can be added before photos.">
              <Seg label="Where is the car now" className="max-w-[400px]" value={isComingSoon ? 'soon' : 'shop'} onChange={(v) => setForm({ ...form, status: v === 'soon' ? 'coming_soon' : 'available' })} options={[{ value: 'shop', label: 'In the shop' }, { value: 'soon', label: 'Coming soon' }]} />
              {isComingSoon && <div className="mt-3.5"><Chips label="Coming soon type" value={form.comingSoonType} options={COMING_SOON_TYPES} onChange={(v) => setForm(f => ({ ...f, comingSoonType: v }))} /></div>}
            </GSection>

            <GSection title="Whose money bought it?" lede="This decides which bills the app makes.">
              <Choices label="Whose money bought it" value={owner} onChange={chooseOwner} options={[
                { value: 'company', title: 'Company', desc: 'AutoDream pays the seller' },
                ...(investorChoice ? [{ value: 'investor' as const, title: 'Investor', desc: "Investor's money, profit shared" }] : []),
                { value: 'dealer', title: 'Other dealer', desc: 'We sell it for them' },
              ]} />

              {owner === 'company' && <div className="flex flex-col gap-3.5 mt-[18px]">
                <GGrid>
                  <GField label="Purchase price (RM)" error={errors.purchasePrice} help={companyBankPaymentsEnabled ? 'Leave blank if the price is not agreed yet.' : undefined}><input type="number" inputMode="decimal" className={`${gInput(errors.purchasePrice)} g-num`} value={form.purchasePrice || ''} onChange={(e) => setForm({ ...form, purchasePrice: Number(e.target.value) })} /></GField>
                  {companyBankPaymentsEnabled && <GField label="Seller name"><input className={gInput()} value={companySeller} maxLength={150} onChange={e=>setCompanySeller(e.target.value)} /></GField>}
                </GGrid>
              </div>}

              {owner === 'investor' && <div className="flex flex-col gap-3.5 mt-[18px]">
                <GGrid>
                  {investorFinanceOn ? <GField label="Investor" error={investorProfiles.error?.message} help={investorProfiles.loading ? 'Loading investor accounts…' : undefined}>
                    <select className={gInput()} value={funding.potId} onChange={(e) => setFunding({ ...funding, potId: e.target.value })}>
                      <option value="">Choose the investor</option>
                      {(investorProfiles.data?.profiles ?? []).map((p) => <option key={p.potId} value={p.potId}>{p.name} ({formatCents(p.position.availableCents)} available)</option>)}
                    </select>
                  </GField> : <GField label="Investor">
                    <select className={gInput()} value={form.investorId ?? ''} onChange={(e) => setForm({ ...form, investorId: e.target.value || undefined })}>
                      {legacyInvestors.map(inv => <option key={inv.id} value={inv.id}>{inv.name}</option>)}
                    </select>
                  </GField>}
                  {investorFinanceOn
                    ? <GField label="Investor's share of profit (%)" help="AutoDream keeps the rest."><input type="number" min={0} max={100} step="0.01" className={`${gInput()} g-num`} value={funding.percent} onChange={(e) => setFunding({ ...funding, percent: e.target.value })} /></GField>
                    : <GField label="Investor's share of profit (%)" help={`AutoDream keeps ${100 - (form.investorSplit ?? 50)}%.`}><input type="number" min={1} max={99} className={`${gInput()} g-num`} value={form.investorSplit ?? 50} onChange={(e) => setForm({ ...form, investorSplit: Number(e.target.value) })} /></GField>}
                  <GField label="Purchase price (RM)" error={errors.purchasePrice}><input type="number" inputMode="decimal" className={`${gInput(errors.purchasePrice)} g-num`} value={form.purchasePrice || ''} onChange={(e) => setForm({ ...form, purchasePrice: Number(e.target.value) })} /></GField>
                </GGrid>
                {shortCents > 0 && profile && <div className="g-inset">
                  <p className="m-0 mb-3 text-[14px] leading-relaxed">{profile.name} has {formatCents(profile.position.availableCents)} available, so the company pays {formatCents(shortCents)} first until the capital comes in.</p>
                  <GField label="Why the company pays first"><input className={gInput()} maxLength={500} value={funding.advanceReason ?? ''} onChange={(e) => setFunding({ ...funding, advanceReason: e.target.value.replace(/[|]/g, '') })} placeholder="e.g. Capital coming from 2TN payouts" /></GField>
                </div>}
              </div>}

              {owner === 'dealer' && form.consignment && <div className="flex flex-col gap-3.5 mt-[18px]">
                <GGrid>
                  <GField label="Dealer" help={dealers.length === 0 ? 'No dealers yet. Add them in Data, under Car Dealers.' : undefined}>
                    <select className={gInput()} value={form.consignment.dealer} onChange={(e) => setForm({ ...form, consignment: { ...form.consignment!, dealer: e.target.value } })}>
                      <option value="">Choose the dealer</option>
                      {dealers.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
                    </select>
                  </GField>
                  <GField label="How we pay them" group>
                    <Seg label="How we pay the dealer" value={form.consignment.terms} onChange={(v) => setForm({ ...form, consignment: v === 'fixed_amount' ? { ...form.consignment!, terms: 'fixed_amount', fixedAmount: form.purchasePrice || form.consignment!.fixedAmount || 0 } : { ...form.consignment!, terms: 'profit_split', splitPercent: 50 } })} options={[{ value: 'fixed_amount', label: 'Fixed amount' }, { value: 'profit_split', label: 'Share profit' }]} />
                  </GField>
                  <GField label={form.consignment.terms === 'fixed_amount' ? 'Amount we pay them (RM)' : 'Purchase price (RM)'} error={errors.purchasePrice}><input type="number" inputMode="decimal" className={`${gInput(errors.purchasePrice)} g-num`} value={form.purchasePrice || ''} onChange={(e) => setForm({ ...form, purchasePrice: Number(e.target.value) })} /></GField>
                  {form.consignment.terms === 'profit_split' && <GField label="Dealer's share of profit (%)" error={errors.consignment}><input type="number" min={0} max={100} step="0.01" disabled={!isDirector} className={`${gInput(errors.consignment)} g-num`} value={form.consignment.splitPercent ?? 50} onChange={(e) => setForm({ ...form, consignment: { ...form.consignment!, splitPercent: Number(e.target.value) } })} /></GField>}
                </GGrid>
              </div>}

              {owner !== 'investor' && <div className="flex flex-col gap-3.5 mt-3.5">
                <SwitchRow on={loanOn} title="The car still has a loan" desc="Part of the price pays the bank or lender directly"
                  onToggle={() => setForm({ ...form, settlementAmount: loanOn ? undefined : 0, settlementRecipient: loanOn ? undefined : form.settlementRecipient })} />
                {loanOn && <div className="g-inset">
                  <GGrid>
                    <GField label="Pay the loan to"><input className={gInput()} value={form.settlementRecipient ?? ''} onChange={(e) => setForm({ ...form, settlementRecipient: e.target.value })} placeholder="e.g. Public Bank" /></GField>
                    <GField label="Loan amount (RM)"><input type="number" inputMode="decimal" className={`${gInput()} g-num`} value={form.settlementAmount || ''} onChange={(e) => setForm({ ...form, settlementAmount: Number(e.target.value) })} /></GField>
                  </GGrid>
                  <p className="g-help">{owner === 'dealer' ? 'The dealer gets the rest: ' : 'The seller gets the rest: '}<span className="g-num text-[#F4F5F7] font-semibold">{rm(Math.max(0, price - loan))}</span></p>
                </div>}
              </div>}
            </GSection>

            <GSection title="Selling price" lede={isDirector ? 'Only the Director can set these.' : 'Set by the Director.'}>
              <GGrid>
                <GField label="Selling price (RM)" error={errors.sellingPrice}><input type="number" inputMode="decimal" className={`${gInput(errors.sellingPrice)} g-num`} value={form.sellingPrice || ''} readOnly={!isDirector} placeholder={isDirector ? '' : 'Set by the Director'} onChange={(e) => isDirector && setForm({ ...form, sellingPrice: Number(e.target.value) })} /></GField>
                {isDirector && <GField label="Lowest deal allowed (RM)" help={form.isRecon ? 'Recon uses the commission per unit set above.' : 'At or above this, the salesperson earns RM 1,500. Below it, RM 1,000.'}>
                  <input type="number" inputMode="decimal" className={`${gInput()} g-num`} value={form.priceFloor ?? ''} onChange={(e) => setForm({ ...form, priceFloor: e.target.value ? Number(e.target.value) : undefined })} placeholder="e.g. 55800" />
                </GField>}
              </GGrid>
            </GSection>

            <GSection title="Who brought the car in?" lede="Only if someone gets a finder's commission.">
              <Seg label="Who brought the car in" className="max-w-[540px]" value={form.sourceType ?? 'none'}
                onChange={(v) => setForm({ ...form, sourceType: v === 'none' ? undefined : v, externalSalesmanId: undefined, sourceSalesmanId: undefined, sourceSalesman: undefined, ...(v === 'none' ? { sourceCommission: undefined, intakeCommission: undefined } : {}) })}
                options={[{ value: 'none', label: 'No one' }, { value: 'internal', label: 'Our salesperson' }, { value: 'external', label: 'Outside agent' }]} />
              {form.sourceType === 'internal' && <GGrid className="mt-3.5">
                <GField label="Salesperson"><select className={gInput()} value={form.sourceSalesmanId ?? ''} onChange={(e) => { const u = users.find(x => x.id === e.target.value); setForm({ ...form, sourceSalesmanId: e.target.value || undefined, sourceSalesman: u?.name }); }}>
                  <option value="">Choose a salesperson</option>
                  {users.filter(u => u.role === 'salesperson').map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select></GField>
                <GField label="Their commission (RM)"><input type="number" inputMode="decimal" className={`${gInput()} g-num`} value={form.sourceCommission ?? ''} placeholder="e.g. 500" onChange={e => setForm({ ...form, sourceCommission: e.target.value ? Number(e.target.value) : undefined })} /></GField>
              </GGrid>}
              {form.sourceType === 'external' && <div className="flex flex-col gap-3.5 mt-3.5">
                <GGrid>
                  <GField label="Agent" help={externalSalesmen.length === 0 ? 'No agents yet. Add them in Data, under Ext. Salesmen.' : undefined}><select className={gInput()} value={form.externalSalesmanId ?? ''} onChange={(e) => { const s = externalSalesmen.find(x => x.id === e.target.value); setForm({ ...form, externalSalesmanId: e.target.value || undefined, sourceSalesman: s?.name }); }}>
                    <option value="">Choose an agent</option>
                    {externalSalesmen.map(s => <option key={s.id} value={s.id}>{s.name}{s.ic ? ` (${s.ic})` : ''}</option>)}
                  </select></GField>
                  <GField label="Their commission (RM)"><input type="number" inputMode="decimal" className={`${gInput()} g-num`} value={form.sourceCommission ?? ''} placeholder="e.g. 500" onChange={e => setForm({ ...form, sourceCommission: e.target.value ? Number(e.target.value) : undefined })} /></GField>
                </GGrid>
                <GField label="Bonus for our salesperson who took the car in (RM)" group>
                  <Seg label="Intake bonus" className="max-w-[420px]" value={String(form.intakeCommission ?? 0) as '0' | '500' | '1000'} onChange={(v) => setForm({ ...form, intakeCommission: Number(v) as 0 | 500 | 1000 })} options={[{ value: '0', label: 'None' }, { value: '500', label: 'RM 500' }, { value: '1000', label: 'RM 1,000' }]} />
                </GField>
              </div>}
            </GSection>

            <GSection title="Photos and notes" lede={isComingSoon ? 'Photos can wait until the car arrives.' : form.consignment ? 'At least 1 photo. Drag to change the order; the first is the cover.' : 'At least 4 photos: front, back, sides and inside. Drag to change the order; the first is the cover.'}>
              {!isComingSoon && <>
                <div className="grid grid-cols-3 sm:grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2.5">
                  {(form.photos ?? []).map((src, idx) => (
                    <div
                      key={idx}
                      data-photo-idx={idx}
                      draggable
                      onDragStart={() => { dragIndexRef.current = idx; }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        const from = dragIndexRef.current;
                        if (from === null || from === idx) return;
                        const updated = [...(form.photos ?? [])];
                        const [moved] = updated.splice(from, 1);
                        updated.splice(idx, 0, moved);
                        dragIndexRef.current = idx;
                        setForm((prev) => ({ ...prev, photos: updated, photo: updated[0] ?? '' }));
                      }}
                      onDragEnd={() => { dragIndexRef.current = null; }}
                      onTouchStart={() => { dragIndexRef.current = idx; }}
                      onTouchMove={handleTouchMove}
                      onTouchEnd={() => { dragIndexRef.current = null; }}
                      style={{ touchAction: 'none' }}
                      className="g-photo group cursor-grab active:cursor-grabbing"
                    >
                      <img src={src} alt={`Photo ${idx + 1}`} className="absolute inset-0 w-full h-full object-cover pointer-events-none" />
                      <button type="button" onClick={() => removePhoto(idx)} aria-label={`Remove photo ${idx + 1}`} className="absolute top-1.5 right-1.5 bg-black/70 rounded-full p-1 z-10"><X size={12} className="text-white" /></button>
                      {idx === 0 && <span className="absolute bottom-0 inset-x-0 bg-black/60 text-[#F7D96A] text-[10px] text-center py-0.5">Cover</span>}
                    </div>
                  ))}
                  {uploadingPhotos && <div className="g-photo text-[#F2CF5B]" role="status"><svg className="w-5 h-5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>Uploading…</div>}
                  {!uploadingPhotos && !(form.consignment && photoCount >= 1) && (
                    <button type="button" onClick={() => photoInputRef.current?.click()} className="g-photo g-photo-add"><ImagePlus size={20} />Add photos</button>
                  )}
                </div>
                <p className={`g-help ${photoCount >= photoMin ? '!text-[#7FD1A0]' : ''}`}>{photoCount} of {photoMin} needed</p>
                <input ref={photoInputRef} type="file" accept="image/*" {...(!form.consignment && { multiple: true })} className="hidden" onChange={(e) => handlePhotoFiles(e.target.files)} />
                {errors.photos && <p className="g-error" role="alert">{errors.photos}</p>}
              </>}

              <div className="mt-[18px]">
                <span className="g-label">Green card (JPG, PNG or PDF)</span>
                {form.greenCard ? (
                  <div className="flex items-center gap-3 rounded-[14px] border border-white/10 bg-black/25 p-3">
                    {form.greenCard.startsWith('data:image')
                      ? <img src={form.greenCard} alt="Green card" className="w-16 h-12 object-cover rounded-lg" />
                      : <div className="w-16 h-12 rounded-lg bg-white/5 flex items-center justify-center"><FileText size={20} className="text-[#7FD1A0]" /></div>}
                    <p className="flex-1 m-0 text-[14px]">Green card added</p>
                    <button type="button" onClick={() => greenCardInputRef.current?.click()} className="text-[13px] text-[#F2CF5B] min-h-[44px] px-2">Replace</button>
                    <button type="button" onClick={() => setForm((prev) => ({ ...prev, greenCard: '' }))} className="text-[13px] text-[#FF9B8A] min-h-[44px] px-2">Remove</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => greenCardInputRef.current?.click()} className={`g-photo g-photo-add w-full !aspect-auto py-5 ${errors.greenCard ? '!border-[#FF9B8A]' : ''}`}><Upload size={20} />Upload green card</button>
                )}
                <input ref={greenCardInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => handleGreenCard(e.target.files)} />
                {errors.greenCard && <p className="g-error" role="alert">{errors.greenCard}</p>}
              </div>

              <GField label="Notes" className="mt-[18px]"><textarea className={gInput()} value={form.notes ?? ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Anything worth knowing about this car" /></GField>
            </GSection>
          </GlassSheet>
        );
      })()}

      {/* ── Director Deal Review Sheet (fallback: no WO on record) ── */}
      {reviewDealCar && (() => {
        const rc = cars.find(c => c.id === reviewDealCar.id) ?? reviewDealCar;
        const deal = rc.finalDeal!;
        const anyBuyer = customers.find(c => c.interestedCarId === rc.id && c.dealPrice);
        const discount = rc.sellingPrice - deal.dealPrice;
        const isLoanDeal = deal.bank !== 'Cash';
        return createPortal(
          <div className="fixed inset-0 z-50 flex flex-col bg-[#0a0f1e]">
            {/* Header */}
            <div className="flex items-center gap-3 px-4 py-4 border-b border-obsidian-400/30 shrink-0">
              <button onClick={() => setReviewDealCar(null)} className="p-2 rounded-xl hover:bg-obsidian-700/60 transition-colors">
                <X size={18} className="text-gray-400" />
              </button>
              <div className="flex-1 min-w-0">
                <p className="text-white font-semibold text-sm truncate">{rc.year} {rc.make} {rc.model}</p>
                <p className="text-amber-400 text-xs font-medium">Pending Director Approval</p>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              <div className="max-w-lg mx-auto px-4 py-5 space-y-5" style={{ paddingBottom: 'calc(2rem + env(safe-area-inset-bottom, 0px))' }}>

                {/* Financial summary — mirrors WO modal layout */}
                <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden">
                  {/* Charges */}
                  <div className="px-4 pt-3 pb-1">
                    <p className="text-[10px] uppercase tracking-widest text-gray-600 mb-2">Charges</p>
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-sm">
                        <span className="text-gray-400">Selling Price</span>
                        <span className="text-white font-mono">+ {formatRM(rc.sellingPrice)}</span>
                      </div>
                    </div>
                  </div>
                  {/* Deductions */}
                  <div className="px-4 pt-2 pb-1 border-t border-obsidian-400/20">
                    <p className="text-[10px] uppercase tracking-widest text-gray-600 mb-2">Deductions</p>
                    <div className="space-y-1.5">
                      {discount > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-400">Discount</span>
                          <span className="flex items-center gap-1.5 font-mono">
                            <span className="text-gray-600 line-through text-xs">RM 0</span>
                            <span className="text-red-400 text-xs">›</span>
                            <span className="text-red-400 font-bold">− {formatRM(discount)}</span>
                          </span>
                        </div>
                      )}
                      {discount === 0 && (
                        <p className="text-gray-600 text-xs italic">No deductions</p>
                      )}
                    </div>
                  </div>
                  {/* Balance */}
                  <div className="flex items-center gap-3 px-4 py-3 border-t border-obsidian-400/40 bg-obsidian-700/30">
                    <span className="text-white font-bold text-sm flex-1">Deal Price</span>
                    <span className="text-gold-400 font-bold text-base font-mono">{formatRM(deal.dealPrice)}</span>
                  </div>
                </div>

                {/* Deal meta */}
                <div>
                  <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest mb-3">Submission</p>
                  <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden divide-y divide-obsidian-400/30">
                    <div className="flex items-center gap-3 px-4 py-3">
                      <span className="text-gray-400 text-sm flex-1">Type</span>
                      <span className="text-white text-sm">{isLoanDeal ? `Loan · ${deal.bank}` : 'Cash'}</span>
                    </div>
                    {anyBuyer && (
                      <div className="flex items-center gap-3 px-4 py-3">
                        <span className="text-gray-400 text-sm flex-1">Buyer</span>
                        <span className="text-white text-sm">{anyBuyer.name}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-3 px-4 py-3">
                      <span className="text-gray-400 text-sm flex-1">Submitted by</span>
                      <span className="text-white text-sm">{deal.submittedBy}</span>
                    </div>
                    <div className="flex items-center gap-3 px-4 py-3">
                      <span className="text-gray-400 text-sm flex-1">Submitted at</span>
                      <span className="text-white text-sm">{new Date(deal.submittedAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                    </div>
                    {deal.notes && (
                      <div className="flex items-start gap-3 px-4 py-3">
                        <span className="text-gray-400 text-sm flex-1">Notes</span>
                        <span className="text-white text-sm text-right max-w-[60%]">{deal.notes}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-3 px-4 py-3">
                      <span className="text-gray-400 text-sm flex-1">Approval</span>
                      <span className="text-amber-400 text-sm font-semibold">Pending</span>
                    </div>
                  </div>
                </div>

                {/* Approve / Reject */}
                <div className="flex gap-3">
                  <button
                    onClick={() => {
                      updateCar(rc.id, { finalDeal: { ...deal, approvalStatus: 'approved', approvedBy: currentUser!.name, approvedAt: new Date().toISOString() } });
                      setReviewDealCar(null);
                    }}
                    className="flex-1 flex items-center justify-center gap-2 py-3.5 rounded-xl bg-green-500/15 hover:bg-green-500/25 border border-green-500/40 text-green-400 font-semibold transition-colors"
                  >
                    <CheckCircle size={16} /> Approve
                  </button>
                  <button
                    onClick={() => {
                      window.prompt('Reason for rejection (optional):');
                      // Clear the submitting customer's work order so the card snaps back to the right salesman
                      const dealBuyer = customers.find(c => c.interestedCarId === rc.id && (c.loanWorkOrder || c.cashWorkOrder));
                      if (dealBuyer) {
                        if (dealBuyer.loanWorkOrder) {
                          updateCustomer(dealBuyer.id, { loanWorkOrder: undefined, dealPrice: 0, loanStatus: 'submitted' });
                          supabase.from('customers').update({ loan_work_order: null, deal_price: 0 }).eq('id', dealBuyer.id);
                        } else {
                          updateCustomer(dealBuyer.id, { cashWorkOrder: undefined, dealPrice: 0, leadStatus: 'follow_up' });
                          supabase.from('customers').update({ cash_work_order: null, deal_price: 0 }).eq('id', dealBuyer.id);
                        }
                      }
                      updateCar(rc.id, { status: 'available', finalDeal: undefined });
                      setReviewDealCar(null);
                    }}
                    className="flex-1 flex items-center justify-center gap-2 py-3.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-400 font-semibold transition-colors"
                  >
                    <XCircle size={16} /> Reject
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {/* ── Work Order View / Edit Sheet ── */}
      {woViewCar && (() => {
        const car = cars.find(c => c.id === woViewCar.car.id) ?? woViewCar.car;
        const buyer = customers.find(c => c.id === woViewCar.buyer.id) ?? woViewCar.buyer;
        const isLoan = !!buyer.loanWorkOrder;

        const handleCancelDeal = async () => {
          if (buyer.delivered || car.status === 'delivered') { toast.error('Delivered deals cannot be cancelled.'); return; }
          const { updateCar } = useStore.getState();
          // Close overlay first — the optimistic store update below causes a re-render
          // while the sheet is still open, which crashes because loanWorkOrder becomes undefined.
          setWoViewCar(null);
          setWoCancelConfirm(false);
          if (isLoan) {
            updateCustomer(buyer.id, { loanWorkOrder: undefined, dealPrice: 0, loanStatus: 'submitted' });
            await supabase.from('customers').update({ loan_work_order: null, deal_price: 0 }).eq('id', buyer.id);
          } else {
            updateCustomer(buyer.id, { cashWorkOrder: undefined, dealPrice: 0, leadStatus: 'follow_up' });
            await supabase.from('customers').update({ cash_work_order: null, deal_price: 0 }).eq('id', buyer.id);
          }
          await updateCar(car.id, { status: 'available', finalDeal: undefined });
        };

        const handleDelivery = async () => {
          const { updateCar } = useStore.getState();
          const commission = salesCommission(car, customers);
          try {
            // Car first — it's what actually pulls the unit out of Stock. These
            // used to fire independently with no error handling, so a failed
            // updateCar could leave the deal marked Delivered while the car
            // silently stayed listed as available stock forever.
            await updateCar(car.id, {
              status: 'delivered',
              deliveryCollected: true,
              ...(buyer.assignedSalesId && !car.assignedSalesperson ? { assignedSalesperson: buyer.assignedSalesId } : {}),
            });
            await updateCustomer(buyer.id, {
              delivered: true,
              deliveredAt: new Date().toISOString(),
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
          setWoViewCar(null);
          setWoDeliveryConfirm(false);
        };
        const lwo = buyer.loanWorkOrder as LoanWorkOrder | undefined;
        const cwo = buyer.cashWorkOrder as CashWorkOrder | undefined;
        const activeWo = (lwo ?? cwo)!;

        // Use edit data in edit mode, otherwise use activeWo
        const d: any = woEditMode ? woEditData : activeWo;
        const editExtras: { label: string; amount: number }[] = woEditMode ? (woEditData.additionalItems ?? []) : (activeWo.additionalItems ?? []);

        const editNetTradeIn = (d.hasTradeIn ? ((Number(d.tradeInPrice) || 0) - (Number(d.settlementFigure) || 0)) : 0);
        const viewNetTradeIn = (activeWo.hasTradeIn ? (activeWo.tradeInPrice - activeWo.settlementFigure) : 0);

        const calcTotal = (src: any, extras: { label: string; amount: number }[]) =>
          (Number(src.sellingPrice) || 0)
          - (isLoan ? (Number(src.loanAmount) || 0) : 0)
          - (!isLoan ? (Number(src.downpayment) || 0) : 0)
          - (Number(src.bookingFee) || 0)
          - (Number(src.discount) || 0)
          + (Number(src.insurance) || 0)
          + (Number(src.bankProduct) || 0)
          + extras.reduce((s, i) => s + (Number(i.amount) || 0), 0)
          - (src.hasTradeIn ? ((Number(src.tradeInPrice) || 0) - (Number(src.settlementFigure) || 0)) : 0);

        // View mode (not editing) should reflect what the bank actually disbursed/expects,
        // not the stale as-submitted work order figure — same fallback used in CarDetail's
        // Collection Balance panel, so the two screens never disagree on the same deal.
        const viewLoanAmount = car.disbursementExpectedAmount ?? car.disbursementAmount ?? lwo?.loanAmount ?? 0;
        const displayTotal = woEditMode
          ? calcTotal({ ...woEditData, sellingPrice: car.sellingPrice }, editExtras)
          : calcTotal({ ...activeWo, loanAmount: viewLoanAmount }, activeWo.additionalItems ?? []);

        const setD = (patch: Record<string, any>) => setWoEditData((prev: any) => ({ ...prev, ...patch }));

        const handleSave = async () => {
          setWoSaving(true);
          try {
            // Selling price is never hand-typed here — force it back to the car's current
            // listing price so a stale/incorrect stored value self-heals on every save.
            const updated = { ...activeWo, ...woEditData, sellingPrice: car.sellingPrice, additionalItems: editExtras };
            if (isLoan) {
              await updateCustomer(buyer.id, { loanWorkOrder: updated as LoanWorkOrder });
            } else {
              await updateCustomer(buyer.id, { cashWorkOrder: updated as CashWorkOrder });
            }
            // Keep finalDeal.dealPrice in sync with the edited selling price/discount —
            // it's what the Pending Delivery card and profit calcs actually read, and
            // was previously left stale (still whatever it was at submission) after an edit here.
            // Also re-queue for director approval whenever a salesman edits the deal.
            if (car.finalDeal) {
              const newDealPrice = (Number(updated.sellingPrice) || 0) - (Number(updated.discount) || 0);
              await updateCar(car.id, {
                finalDeal: {
                  ...car.finalDeal,
                  dealPrice: newDealPrice,
                  ...(!isDirector ? { approvalStatus: 'pending' as const, approvedBy: undefined, approvedAt: undefined } : {}),
                },
              });
            }
            setWoEditMode(false);
          } catch (e) {
            console.error(e);
          } finally {
            setWoSaving(false);
          }
        };

        const numInput = (field: string, label: string, prefix = 'RM') => (
          <div className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
            <span className="text-gray-400 text-sm flex-1">{label}</span>
            <div className="flex items-center gap-1">
              <span className="text-gray-600 text-xs">{prefix}</span>
              <input
                type="number"
                value={d[field] || ''}
                onChange={e => setD({ [field]: Number(e.target.value) })}
                className="w-28 bg-transparent text-white text-sm text-right outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                placeholder="0"
              />
            </div>
          </div>
        );

        const txtInput = (field: string, label: string, multiline = false) => (
          <div className="flex items-start gap-3 px-4 py-3 border-b border-obsidian-400/30">
            <span className="text-gray-400 text-sm flex-1 pt-0.5">{label}</span>
            {multiline ? (
              <textarea
                value={d[field] || ''}
                onChange={e => setD({ [field]: e.target.value })}
                rows={2}
                className="w-40 bg-transparent text-white text-sm text-right outline-none border-b border-transparent focus:border-gold-500/60 transition-colors resize-none"
                placeholder="—"
              />
            ) : (
              <input
                type="text"
                value={d[field] || ''}
                onChange={e => setD({ [field]: e.target.value })}
                className="w-40 bg-transparent text-white text-sm text-right outline-none border-b border-transparent focus:border-gold-500/60 transition-colors"
                placeholder="—"
              />
            )}
          </div>
        );

        return createPortal(
          <div className="fixed inset-0 z-[500] bg-[#080808] overflow-y-auto">
            {/* Header */}
            <div
              className="sticky top-0 z-10 bg-[#0F0E0C] border-b border-obsidian-400/60 px-4 flex items-center justify-between gap-3"
              style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))', paddingBottom: '0.75rem' }}
            >
              <div className="min-w-0">
                <p className="text-white font-semibold text-sm">{isLoan ? 'Loan Work Order' : 'Cash Work Order'}</p>
                <p className="text-gray-500 text-xs truncate">{car.year} {car.make} {car.model} · {buyer.name}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {woTab === 'deal' && (woEditMode ? (
                  <>
                    <button
                      onClick={() => setWoEditMode(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-gray-400 border border-obsidian-400/60 rounded-lg hover:bg-obsidian-700/60 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleSave}
                      disabled={woSaving}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-obsidian-900 bg-gold-500 hover:bg-gold-400 rounded-lg transition-colors disabled:opacity-60"
                    >
                      {woSaving ? <><svg className="w-3 h-3 animate-spin" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>Saving</> : <><Check size={13} />Save</>}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => { setWoEditData({ ...activeWo }); setWoEditMode(true); }}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-gold-400 border border-gold-500/40 rounded-lg hover:bg-gold-500/10 transition-colors"
                    >
                      <Edit2 size={12} />
                      Edit
                    </button>
                    <button
                      onClick={() => setWoCancelConfirm(true)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-400 border border-red-500/30 rounded-lg hover:bg-red-500/10 transition-colors"
                    >
                      <RotateCcw size={12} />
                      Cancel Deal
                    </button>
                  </>
                ))}
                <button
                  onClick={() => { setWoViewCar(null); setWoEditMode(false); setWoCancelConfirm(false); setWoDeliveryConfirm(false); setWoTab('deal'); }}
                  className="p-1.5 text-gray-500 hover:text-white hover:bg-obsidian-600/60 rounded-lg transition-colors"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            {/* Tabs */}
            <div className="border-b border-obsidian-400/60 bg-[#0F0E0C] flex justify-center">
              <div className="flex gap-1">
                <button onClick={() => setWoTab('deal')} className={`px-5 py-2.5 text-xs font-semibold transition-colors ${woTab === 'deal' ? 'text-white border-b-2 border-gold-500' : 'text-gray-500 hover:text-gray-300'}`}>Work Order</button>
                <button onClick={() => { setWoTab('postsale'); setWoEditMode(false); }} className={`px-5 py-2.5 text-xs font-semibold transition-colors ${woTab === 'postsale' ? 'text-white border-b-2 border-gold-500' : 'text-gray-500 hover:text-gray-300'}`}>Progress & Post-Sale</button>
              </div>
            </div>

            {woTab === 'deal' && <div className="max-w-lg mx-auto px-4 py-5 space-y-6" style={{ paddingBottom: 'calc(2rem + env(safe-area-inset-bottom, 0px))' }}>

              {/* ── Deal Section ── */}
              <div>
                <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest mb-3">Deal of the Car</p>
                <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden divide-y divide-obsidian-400/30">
                  {woEditMode ? (
                    <>
                      {/* Charges group */}
                      <div className="px-4 pt-3 pb-1">
                        <p className="text-[10px] uppercase tracking-widest text-gray-600 mb-1">Charges</p>
                      </div>
                      {/* Selling Price — always the car's listing price, never hand-typed */}
                      <div className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                        <span className="text-gray-400 text-sm flex-1">Selling Price</span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-white text-sm">{formatRM(car.sellingPrice)}</span>
                          <Lock size={12} className="text-gray-600" />
                        </div>
                      </div>
                      {numInput('insurance', 'Insurance')}
                      {numInput('bankProduct', 'Bank Product')}
                      {editExtras.map((item, idx) => (
                        <div key={idx} className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                          <input
                            value={item.label}
                            onChange={e => setD({ additionalItems: editExtras.map((x, i) => i === idx ? { ...x, label: e.target.value } : x) })}
                            placeholder="Item name..."
                            className="flex-1 bg-transparent text-gray-300 text-sm outline-none border-b border-transparent focus:border-gold-500/60"
                          />
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-gray-600 text-xs">RM</span>
                            <input
                              type="number"
                              value={item.amount || ''}
                              onChange={e => setD({ additionalItems: editExtras.map((x, i) => i === idx ? { ...x, amount: Number(e.target.value) } : x) })}
                              className="w-24 bg-transparent text-white text-sm text-right outline-none border-b border-transparent focus:border-gold-500/60"
                              placeholder="0"
                            />
                            <button onClick={() => setD({ additionalItems: editExtras.filter((_, i) => i !== idx) })} className="ml-1 text-gray-600 hover:text-red-400 transition-colors">
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                      <button
                        onClick={() => setD({ additionalItems: [...editExtras, { label: '', amount: 0 }] })}
                        className="w-full px-4 py-2.5 text-xs text-gray-600 hover:text-gold-400 text-left transition-colors border-b border-obsidian-400/30"
                      >
                        + Add item
                      </button>

                      {/* Payments Received group */}
                      <div className="px-4 pt-3 pb-1 border-t border-obsidian-400/20">
                        <p className="text-[10px] uppercase tracking-widest text-gray-600 mb-1">Payments Received</p>
                      </div>
                      {isLoan && (
                        <>
                          <div className="flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/30">
                            <span className="text-gray-400 text-sm flex-1">Approved Bank</span>
                            <span className="text-green-400 text-sm font-medium">{lwo?.bank ?? '—'}</span>
                          </div>
                          {numInput('loanAmount', 'Loan Amount')}
                        </>
                      )}
                      {!isLoan && numInput('downpayment', 'Downpayment')}
                      {numInput('bookingFee', 'Booking Fee')}
                      {numInput('discount', 'Discount')}
                    </>
                  ) : (
                    <>
                      {/* Additions */}
                      <div className="px-4 pt-3 pb-1">
                        <p className="text-[10px] uppercase tracking-widest text-gray-600 mb-2">Charges</p>
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-sm">
                            <span className="text-gray-400">Selling Price</span>
                            {isDirector && car.finalDeal?.approvalStatus !== 'approved' && activeWo.sellingPrice !== car.sellingPrice ? (
                              <span className="flex items-center gap-1.5 font-mono">
                                <span className="text-gray-600 line-through text-xs">+ {formatRM(car.sellingPrice)}</span>
                                <span className="text-red-400 text-xs">›</span>
                                <span className="text-red-400 font-bold">+ {formatRM(activeWo.sellingPrice)}</span>
                              </span>
                            ) : (
                              <span className="text-white font-mono">+ {formatRM(activeWo.sellingPrice)}</span>
                            )}
                          </div>
                          {activeWo.insurance > 0 && (
                            <div className="flex justify-between text-sm">
                              <span className="text-gray-400">Insurance</span>
                              <span className="text-white font-mono">+ {formatRM(activeWo.insurance)}</span>
                            </div>
                          )}
                          {activeWo.bankProduct > 0 && (
                            <div className="flex justify-between text-sm">
                              <span className="text-gray-400">Bank Product</span>
                              <span className="text-white font-mono">+ {formatRM(activeWo.bankProduct)}</span>
                            </div>
                          )}
                          {(activeWo.additionalItems ?? []).filter(x => x.amount > 0).map((item, i) => (
                            <div key={i} className="flex justify-between text-sm">
                              <span className="text-gray-400">{item.label || 'Extra'}</span>
                              <span className="text-white font-mono">+ {formatRM(item.amount)}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Deductions */}
                      <div className="px-4 pt-2 pb-1 border-t border-obsidian-400/20">
                        <p className="text-[10px] uppercase tracking-widest text-gray-600 mb-2">Payments Received</p>
                        <div className="space-y-1.5">
                          {isLoan && lwo && (
                            <div className="flex justify-between text-sm">
                              <span className="text-gray-400">Loan ({lwo.bank})</span>
                              <span className="text-red-400 font-mono">− {formatRM(viewLoanAmount)}</span>
                            </div>
                          )}
                          {!isLoan && cwo && (cwo.downpayment ?? 0) > 0 && (
                            <div className="flex justify-between text-sm">
                              <span className="text-gray-400">Downpayment</span>
                              <span className="text-red-400 font-mono">− {formatRM(cwo.downpayment)}</span>
                            </div>
                          )}
                          {(activeWo.bookingFee ?? 0) > 0 && (
                            <div className="flex justify-between text-sm">
                              <span className="text-gray-400">Booking Fee</span>
                              <span className="text-red-400 font-mono">− {formatRM(activeWo.bookingFee)}</span>
                            </div>
                          )}
                          {activeWo.discount > 0 && (
                            <div className="flex justify-between text-sm">
                              <span className="text-gray-400">Discount</span>
                              {isDirector && car.finalDeal?.approvalStatus !== 'approved' ? (
                                <span className="flex items-center gap-1.5 font-mono">
                                  <span className="text-gray-600 line-through text-xs">RM 0</span>
                                  <span className="text-red-400 text-xs">›</span>
                                  <span className="text-red-400 font-bold">− {formatRM(activeWo.discount)}</span>
                                </span>
                              ) : (
                                <span className="text-red-400 font-mono">− {formatRM(activeWo.discount)}</span>
                              )}
                            </div>
                          )}
                          {activeWo.hasTradeIn && viewNetTradeIn > 0 && (
                            <div className="flex justify-between text-sm">
                              <span className="text-gray-400">Trade-In (net)</span>
                              <span className="text-red-400 font-mono">− {formatRM(viewNetTradeIn)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                  {/* Balance row */}
                  <div className={`mx-3 mb-3 mt-2 rounded-xl px-4 py-3 border ${
                    displayTotal < 0
                      ? 'bg-blue-500/10 border-blue-500/30'
                      : displayTotal > 0
                      ? 'bg-amber-500/10 border-amber-500/30'
                      : 'bg-green-500/10 border-green-500/30'
                  }`}>
                    <div className="flex items-center justify-between">
                      <span className={`font-bold text-sm ${displayTotal < 0 ? 'text-blue-300' : displayTotal > 0 ? 'text-amber-300' : 'text-green-400'}`}>
                        {displayTotal < 0 ? 'We Owe Customer' : displayTotal > 0 ? 'Customer Owes Us' : 'Fully Settled'}
                      </span>
                      <span className={`font-bold text-base font-mono ${displayTotal < 0 ? 'text-blue-300' : displayTotal > 0 ? 'text-amber-300' : 'text-green-400'}`}>
                        {formatRM(Math.abs(displayTotal))}
                      </span>
                    </div>
                    {displayTotal !== 0 && (
                      <p className={`text-xs mt-1 ${displayTotal < 0 ? 'text-blue-400/70' : 'text-amber-400/70'}`}>
                        {displayTotal < 0
                          ? `Transfer ${formatRM(Math.abs(displayTotal))} to customer`
                          : `Collect ${formatRM(displayTotal)} from customer`}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* ── Customer Section ── */}
              <div>
                <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest mb-3">Customer Info</p>
                <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden divide-y divide-obsidian-400/30">
                  {woEditMode ? (
                    <>
                      {txtInput('customerName', 'Name')}
                      {txtInput('customerIc', 'IC')}
                      {txtInput('customerPhone', 'Phone')}
                      {txtInput('customerEmail', 'Email')}
                      {txtInput('customerAddress', 'Address', true)}
                    </>
                  ) : (
                    <>
                      <Row label="Name" value={activeWo.customerName} />
                      <Row label="IC" value={activeWo.customerIc || '—'} />
                      <Row label="Phone" value={activeWo.customerPhone || '—'} />
                      {activeWo.customerEmail && <Row label="Email" value={activeWo.customerEmail} />}
                      {activeWo.customerAddress && <Row label="Address" value={activeWo.customerAddress} />}
                    </>
                  )}
                </div>
              </div>

              {/* ── Trade-In Section ── */}
              {(activeWo.hasTradeIn || (woEditMode && d.hasTradeIn)) && (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest">Trade-In</p>
                    {woEditMode && (
                      <button
                        onClick={() => setD({ hasTradeIn: !d.hasTradeIn })}
                        className="text-xs text-red-400 hover:text-red-300 transition-colors"
                      >
                        Remove trade-in
                      </button>
                    )}
                  </div>
                  <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden divide-y divide-obsidian-400/30">
                    {woEditMode ? (
                      <>
                        {txtInput('tradeInPlate', 'Plate')}
                        {txtInput('tradeInMake', 'Make')}
                        {txtInput('tradeInModel', 'Model')}
                        {txtInput('tradeInVariant', 'Variant')}
                        {numInput('tradeInPrice', 'Trade-In Value')}
                        {numInput('settlementFigure', 'Settlement')}
                        <div className="flex items-center gap-3 px-4 py-3 bg-obsidian-700/30">
                          <span className="text-gray-400 text-sm flex-1">Net Trade-In</span>
                          <span className="text-white font-semibold text-sm">{formatRM(editNetTradeIn)}</span>
                        </div>
                      </>
                    ) : (
                      <>
                        <Row label="Plate" value={activeWo.tradeInPlate || '—'} />
                        <Row label="Car" value={`${activeWo.tradeInMake} ${activeWo.tradeInModel}${activeWo.tradeInVariant ? ` ${activeWo.tradeInVariant}` : ''}`} />
                        <Row label="Trade-In Value" value={formatRM(activeWo.tradeInPrice)} valueClass="text-green-400" />
                        {activeWo.settlementFigure > 0 && <Row label="Settlement" value={`- ${formatRM(activeWo.settlementFigure)}`} valueClass="text-red-400" />}
                        <Row label="Net Trade-In" value={formatRM(viewNetTradeIn)} valueClass="text-white font-semibold" />
                      </>
                    )}
                  </div>
                </div>
              )}
              {woEditMode && !d.hasTradeIn && (
                <button
                  onClick={() => setD({ hasTradeIn: true, tradeInPlate: '', tradeInMake: '', tradeInModel: '', tradeInVariant: '', tradeInPrice: 0, settlementFigure: 0 })}
                  className="w-full py-2.5 text-xs font-semibold text-gray-500 border border-dashed border-obsidian-400/40 rounded-xl hover:border-gold-500/40 hover:text-gold-400 transition-colors"
                >
                  + Add Trade-In
                </button>
              )}

              {/* ── Meta Section ── */}
              <div>
                <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest mb-3">Submission</p>
                <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden divide-y divide-obsidian-400/30">
                  <Row label="Submitted by" value={activeWo.submittedBy} />
                  <Row label="Submitted at" value={activeWo.createdAt ? new Date(activeWo.createdAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'} />
                  {car.finalDeal?.approvalStatus && (
                    <Row
                      label="Approval"
                      value={car.finalDeal.approvalStatus === 'approved' ? 'Approved' : car.finalDeal.approvalStatus === 'rejected' ? 'Rejected' : 'Pending'}
                      valueClass={car.finalDeal.approvalStatus === 'approved' ? 'text-green-400' : car.finalDeal.approvalStatus === 'rejected' ? 'text-red-400' : 'text-amber-400'}
                    />
                  )}
                  {car.finalDeal?.approvedBy && <Row label="Approved by" value={car.finalDeal.approvedBy} />}
                  {car.finalDeal?.notes && <Row label="Notes" value={car.finalDeal.notes} />}
                </div>

                {/* Director approve / reject — shown when pending or unset (legacy deals) */}
                {isDirector && car.finalDeal && car.finalDeal.approvalStatus !== 'approved' && (
                  <div className="mt-3 flex gap-2">
                    <button
                      onClick={() => {
                        updateCar(car.id, {
                          finalDeal: {
                            ...car.finalDeal!,
                            approvalStatus: 'approved',
                            approvedBy: currentUser!.name,
                            approvedAt: new Date().toISOString(),
                          },
                        });
                      }}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-green-500/15 hover:bg-green-500/25 border border-green-500/40 text-green-400 text-sm font-semibold transition-colors"
                    >
                      <CheckCircle size={14} /> Approve
                    </button>
                    <button
                      onClick={() => {
                        window.prompt('Reason for rejection (optional):');
                        // Clear buyer's work order so the card snaps back to the right salesman/customer
                        if (buyer) {
                          if (buyer.loanWorkOrder) {
                            updateCustomer(buyer.id, { loanWorkOrder: undefined, dealPrice: 0, loanStatus: 'submitted' });
                            supabase.from('customers').update({ loan_work_order: null, deal_price: 0 }).eq('id', buyer.id);
                          } else {
                            updateCustomer(buyer.id, { cashWorkOrder: undefined, dealPrice: 0, leadStatus: 'follow_up' });
                            supabase.from('customers').update({ cash_work_order: null, deal_price: 0 }).eq('id', buyer.id);
                          }
                        }
                        updateCar(car.id, { status: 'available', finalDeal: undefined });
                        setWoViewCar(null);
                      }}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-400 text-sm font-semibold transition-colors"
                    >
                      <XCircle size={14} /> Reject
                    </button>
                  </div>
                )}
              </div>

            </div>}

            {woTab === 'postsale' && (
              <div className="max-w-lg mx-auto px-4 py-5 space-y-4" style={{ paddingBottom: 'calc(2rem + env(safe-area-inset-bottom, 0px))' }}>
                <PostSalePanel buyerId={buyer.id} car={car} />

                {/* Deliver — only show for undelivered cars */}
                {car.status !== 'delivered' && (!woDeliveryConfirm ? (
                  <button
                    onClick={() => setWoDeliveryConfirm(true)}
                    className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl text-sm font-semibold bg-violet-600 hover:bg-violet-500 text-white transition-colors"
                  >
                    <ClipboardList size={15} />
                    Confirm Delivery
                  </button>
                ) : (
                  <div className="bg-violet-500/10 border border-violet-500/30 rounded-xl p-4 space-y-3">
                    <p className="text-violet-200 text-sm font-semibold text-center">Mark as delivered?</p>
                    <p className="text-violet-300/60 text-xs text-center">Car moves to delivered, deal archived.</p>
                    <div className="flex gap-2">
                      <button onClick={() => setWoDeliveryConfirm(false)} className="flex-1 py-2.5 text-xs font-semibold text-gray-400 border border-obsidian-400/50 rounded-lg hover:bg-obsidian-700/60 transition-colors">Cancel</button>
                      <button onClick={handleDelivery} className="flex-1 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors">Yes, Delivered</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Cancel Deal confirmation banner — floats above both tabs */}
            {woCancelConfirm && (
              <div className="max-w-lg mx-auto px-4 pb-4">
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <AlertCircle size={16} className="text-red-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-red-400 text-sm font-semibold">Cancel this deal?</p>
                      <p className="text-red-400/70 text-xs mt-0.5">Work order will be removed, car returns to available, and customer reverts to lead.</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setWoCancelConfirm(false)} className="flex-1 py-2 text-xs font-semibold text-gray-400 border border-obsidian-400/50 rounded-lg hover:bg-obsidian-700/60 transition-colors">Keep Deal</button>
                    <button onClick={handleCancelDeal} className="flex-1 py-2 text-xs font-semibold text-white bg-red-500 hover:bg-red-600 rounded-lg transition-colors">Yes, Cancel</button>
                  </div>
                </div>
              </div>
            )}
          </div>,
          document.body,
        );
      })()}
    </div>
  );
}

function PostSalePanel({ buyerId, car }: { buyerId: string; car: Car }) {
  const buyer = useStore((s) => s.customers.find((c) => c.id === buyerId));
  const updateCustomer = useStore((s) => s.updateCustomer);
  const updateCar = useStore((s) => s.updateCar);
  const addPersonalReminder = useStore((s) => s.addPersonalReminder);
  const updatePersonalReminder = useStore((s) => s.updatePersonalReminder);
  const deletePersonalReminder = useStore((s) => s.deletePersonalReminder);
  const [showDeliveryCalendar, setShowDeliveryCalendar] = React.useState(false);

  // Local state drives all toggles immediately — avoids realtime-overwrite flicker.
  // Backfilled once from the legacy car-side "Deal Progress" checklist (retired —
  // Puspakom/insurance/name-transfer used to be tracked twice, once here and once
  // on Car.dealProgress, under different field names, so ticking one didn't tick
  // the other). OR'd in so nobody's already-ticked steps look reset by the merge;
  // every write from here on only ever goes to postSaleChecklist.
  const [cl, setCl] = React.useState<PostSaleChecklist>(() => {
    const ps = buyer?.postSaleChecklist ?? {};
    const dp = car.dealProgress;
    if (!dp) return ps;
    return {
      ...ps,
      puspakomBooked: ps.puspakomBooked || !!dp.puspakomBookedDate,
      puspakomDate: ps.puspakomDate ?? dp.puspakomBookedDate,
      puspakomDone: ps.puspakomDone || !!dp.puspakomDoneDate,
      puspakomType: ps.puspakomType ?? dp.puspakomType,
      ehakRequestedDate: ps.ehakRequestedDate ?? dp.ehakRequestedDate,
      ehakReceivedDate: ps.ehakReceivedDate ?? dp.ehakReceivedDate,
      insuranceCoverNote: ps.insuranceCoverNote || !!dp.insuranceCovernoteDone,
      nameChangeMethod: ps.nameChangeMethod ?? dp.nameChangeMethod,
      nameTransferDone: ps.nameTransferDone || !!dp.nameChangeDone,
      deliveryOrderSigned: ps.deliveryOrderSigned || !!dp.deliveryOrderSigned,
      documentsSubmittedDate: ps.documentsSubmittedDate ?? dp.documentsSubmittedDate,
      disbursementReceived: ps.disbursementReceived || !!dp.disbursementReceived,
      fullPaymentCollected: ps.fullPaymentCollected || !!dp.fullPaymentCollected,
    };
  });

  // Auto-open calendar the moment "Book Puspakom" is first ticked
  const dateInputRef = React.useRef<HTMLInputElement>(null);
  const prevBooked = React.useRef(!!buyer?.postSaleChecklist?.puspakomBooked);
  React.useLayoutEffect(() => {
    if (!prevBooked.current && cl.puspakomBooked && dateInputRef.current) {
      try { dateInputRef.current.showPicker(); } catch { dateInputRef.current.click(); }
    }
    prevBooked.current = !!cl.puspakomBooked;
  }, [cl.puspakomBooked]);

  if (!buyer) return null;

  const isLoan = !!buyer.loanWorkOrder;
  const bankName = buyer.loanWorkOrder?.bank ?? '';
  const today = () => new Date().toISOString().slice(0, 10);

  const update = (patch: Partial<PostSaleChecklist>) => {
    const newCl = { ...cl, ...patch };
    setCl(newCl);
    updateCustomer(buyerId, { postSaleChecklist: newCl });
  };

  // Keeps a PersonalReminder (shown on the assigned salesperson's dashboard) in sync
  // with the estimated delivery date — updates the same reminder in place on change
  // instead of creating a new one each time, and removes it if the date is cleared.
  const setDeliveryDate = (d: string | undefined) => {
    // Fire-and-forget — the store already applies these optimistically before its
    // own network await, so awaiting here would just delay the calendar closing.
    if (d) {
      const title = `Deliver — ${car.year} ${car.make} ${car.model} to ${buyer.name}`;
      if (cl.deliveryReminderId) {
        updatePersonalReminder(cl.deliveryReminderId, { dueAt: d, title, isCompleted: false });
        update({ estimatedDeliveryDate: d });
      } else {
        const reminderId = generateId();
        addPersonalReminder({
          id: reminderId,
          userId: buyer.assignedSalesId,
          title,
          dueAt: d,
          isCompleted: false,
          createdAt: new Date().toISOString(),
        });
        update({ estimatedDeliveryDate: d, deliveryReminderId: reminderId });
      }
    } else {
      if (cl.deliveryReminderId) deletePersonalReminder(cl.deliveryReminderId);
      update({ estimatedDeliveryDate: undefined, deliveryReminderId: undefined });
    }
    setShowDeliveryCalendar(false);
  };

  // B5 (+ B7 for loan) are automatically obtained once Puspakom Done is ticked
  const puspakomDone = !!cl.puspakomDone;
  const canEHak = isLoan && puspakomDone;
  const canInsurance = isLoan ? !!cl.eHakDone : puspakomDone;
  const canTransfer = !!cl.insuranceCoverNote;

  const dateStep = (value: string | undefined, label: string, onSet: (v: string | undefined) => void, sub?: string) => (
    <div className={`flex items-start gap-3 px-4 py-3 border-b border-obsidian-400/20 ${value ? 'opacity-80' : ''}`}>
      <button
        type="button"
        onClick={() => onSet(value ? undefined : today())}
        className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${value ? 'border-emerald-500 bg-emerald-500' : 'border-gray-600 hover:border-amber-400'}`}
      >
        {value && <Check size={11} className="text-white" />}
      </button>
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium ${value ? 'text-gray-400' : 'text-white'}`}>{label}</p>
        {sub && !value && <p className="text-gray-600 text-xs mt-0.5">{sub}</p>}
        {value && (
          <input
            type="date"
            value={value}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onSet(e.target.value || undefined)}
            className="mt-1 bg-transparent text-emerald-400 text-xs outline-none border-b border-emerald-500/30 focus:border-emerald-400"
          />
        )}
      </div>
    </div>
  );

  // Progress steps
  const allSteps: boolean[] = [
    !!cl.agreementSigned,
    !!cl.thumbprintDone,
    !!car.sellerThumbprintSaved,
    !!cl.puspakomBooked,
    ...(cl.wantsCustomPlate ? [!!cl.b2Booked, !!cl.b2Obtained] : []),
    puspakomDone,
    ...(isLoan ? [!!cl.ehakRequestedDate, !!cl.ehakReceivedDate, !!cl.eHakDone] : []),
    !!cl.insuranceCoverNote,
    !!cl.nameTransferDone,
    !!cl.deliveryOrderSigned,
    !!cl.documentsSubmittedDate,
    isLoan ? !!cl.disbursementReceived : !!cl.fullPaymentCollected,
  ];
  const doneCt = allSteps.filter(Boolean).length;
  const totalCt = allSteps.length;
  const pct = totalCt === 0 ? 0 : Math.round((doneCt / totalCt) * 100);

  return (
    <div className="space-y-4">
      {/* Estimated Delivery Date — sets/updates a PersonalReminder on the assigned
          salesperson's dashboard, kept in sync as this date changes or is cleared */}
      <div className={`rounded-xl overflow-hidden transition-all ${
        cl.estimatedDeliveryDate
          ? 'bg-[#0F0E0C] border border-obsidian-400/60'
          : 'bg-amber-500/10 border border-amber-500/50 shadow-[0_4px_18px_rgba(245,158,11,0.2)]'
      }`}>
        <button
          type="button"
          onClick={() => setShowDeliveryCalendar(v => !v)}
          className={`w-full flex items-center justify-between px-4 py-3 text-left transition-colors ${cl.estimatedDeliveryDate ? 'hover:bg-obsidian-700/40' : 'hover:bg-amber-500/15'}`}
        >
          <div className="flex items-center gap-2.5">
            <Calendar size={15} className={`shrink-0 ${cl.estimatedDeliveryDate ? 'text-gold-400' : 'text-amber-400'}`} />
            <div>
              <p className={`text-sm font-medium ${cl.estimatedDeliveryDate ? 'text-white' : 'text-amber-300'}`}>Estimated Delivery Date</p>
              <p className={`text-xs mt-0.5 ${cl.estimatedDeliveryDate ? 'text-gray-500' : 'text-amber-400/80'}`}>
                {cl.estimatedDeliveryDate
                  ? new Date(cl.estimatedDeliveryDate + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })
                  : 'Not set — tap to schedule'}
              </p>
            </div>
          </div>
          <span className={`text-xs font-medium shrink-0 ${cl.estimatedDeliveryDate ? 'text-gold-400' : 'text-amber-300'}`}>{cl.estimatedDeliveryDate ? 'Change' : '+ Set'}</span>
        </button>
        {showDeliveryCalendar && (
          <div className={`border-t p-4 ${cl.estimatedDeliveryDate ? 'border-obsidian-400/30' : 'border-amber-500/30'}`}>
            <MiniCalendar
              date={cl.estimatedDeliveryDate ?? ''}
              time=""
              onDate={(d) => setDeliveryDate(d || undefined)}
              onTime={() => {}}
            />
            {cl.estimatedDeliveryDate && (
              <button
                type="button"
                onClick={() => setDeliveryDate(undefined)}
                className="w-full mt-3 text-center text-xs text-red-400 hover:text-red-300 py-1.5"
              >
                Clear date
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between">
        <p className="text-gray-400 text-xs font-semibold uppercase tracking-widest">Post-Sale Checklist</p>
        <span className={`text-xs font-bold ${pct === 100 ? 'text-green-400' : pct >= 60 ? 'text-gold-400' : 'text-gray-400'}`}>{doneCt}/{totalCt} · {pct}%</span>
      </div>
      <div className="h-1.5 bg-obsidian-700 rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${pct === 100 ? 'bg-green-500' : 'bg-gold-500'}`} style={{ width: `${pct}%` }} />
      </div>

      {/* ── Sale Agreement ── */}
      <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden">
        <div className="px-4 py-2 bg-obsidian-700/40 border-b border-obsidian-400/30">
          <p className="text-white text-[10px] font-bold uppercase tracking-wide">Sale Agreement</p>
        </div>
        <PSStep
          done={!!cl.agreementSigned}
          label={isLoan ? `Sign Loan Agreement · ${bankName}` : 'Sign S&P Agreement'}
          onToggle={() => update({ agreementSigned: !cl.agreementSigned })}
        />
        <PSStep
          done={!!cl.thumbprintDone}
          label="Buyer Thumbprint"
          onToggle={() => update({ thumbprintDone: !cl.thumbprintDone })}
        />
        <PSStep
          done={!!car.sellerThumbprintSaved}
          label="Seller Thumbprint (eAuto)"
          onToggle={() => updateCar(car.id, { sellerThumbprintSaved: !car.sellerThumbprintSaved })}
        />
      </div>

      {/* ── Puspakom ── */}
      <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden">
        <div className="px-4 py-2 bg-obsidian-700/40 border-b border-obsidian-400/30">
          <p className="text-white text-[10px] font-bold uppercase tracking-wide">Puspakom</p>
        </div>
        <PSStep
          done={!!cl.puspakomBooked}
          label="Book Puspakom"
          sub={isLoan ? 'Will obtain: B5 + B7' : 'Will obtain: B5'}
          onToggle={() => update({ puspakomBooked: !cl.puspakomBooked })}
        />
        {/* Date picker slides in after booking */}
        {cl.puspakomBooked && (
          <div className="relative border-b border-obsidian-400/20 bg-obsidian-800/30">
            <div className="flex items-center justify-between px-4 py-3 pointer-events-none">
              <span className="text-xs text-gray-400 flex items-center gap-2">
                <Calendar size={13} />
                Appointment Date
              </span>
              <span className={`text-xs font-medium ${cl.puspakomDate ? 'text-white' : 'text-gray-600'}`}>
                {cl.puspakomDate
                  ? new Date(cl.puspakomDate + 'T00:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })
                  : 'Tap to pick date'}
              </span>
            </div>
            <input
              ref={dateInputRef}
              type="date"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              value={cl.puspakomDate ?? ''}
              onChange={e => {
                const newDate = e.target.value;
                update({ puspakomDate: newDate || undefined });
                if (newDate && buyer.assignedSalesId) {
                  addPersonalReminder({
                    id: generateId(),
                    userId: buyer.assignedSalesId,
                    title: `Puspakom appointment – ${buyer.name}`,
                    dueAt: newDate,
                    isCompleted: false,
                    createdAt: new Date().toISOString(),
                  });
                }
              }}
            />
          </div>
        )}
        {/* Custom plate toggle */}
        <div className="px-4 py-3 border-b border-obsidian-400/20 flex items-center justify-between">
          <div>
            <p className="text-white text-sm font-medium">Custom Plate (B2)</p>
            <p className="text-gray-600 text-xs">Customer wants to change plate number</p>
          </div>
          <button
            onClick={() => update({ wantsCustomPlate: !cl.wantsCustomPlate })}
            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${cl.wantsCustomPlate ? 'bg-gold-500' : 'bg-obsidian-500'}`}
          >
            <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${cl.wantsCustomPlate ? 'left-5' : 'left-0.5'}`} />
          </button>
        </div>
        {cl.wantsCustomPlate && (
          <>
            <PSStep done={!!cl.b2Booked} label="Book B2" sub="Custom plate application" onToggle={() => update({ b2Booked: !cl.b2Booked })} />
            <PSStep done={!!cl.b2Obtained} label="B2 Obtained" onToggle={() => update({ b2Obtained: !cl.b2Obtained })} />
          </>
        )}
        {/* Puspakom Done — auto-implies B5 (+ B7 for loan) obtained */}
        <PSStep
          done={puspakomDone}
          locked={!cl.puspakomBooked}
          label="Puspakom Done"
          sub={!cl.puspakomBooked ? 'Book puspakom first' : undefined}
          onToggle={() => update({ puspakomDone: !cl.puspakomDone })}
        />
        {/* Show B5 / B7 as auto-obtained once done */}
        {puspakomDone && (
          <div className="px-4 py-2.5 flex items-center gap-3 bg-green-500/5 border-t border-green-500/10">
            <CheckCircle size={14} className="text-green-500 shrink-0" />
            <span className="text-xs text-green-400">{isLoan ? 'B5 + B7 obtained' : 'B5 obtained'}</span>
          </div>
        )}
        {/* Which cert types were actually obtained — informational, doesn't gate anything */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-t border-obsidian-400/20">
          <span className="text-gray-500 text-xs">Cert types obtained:</span>
          {(['B2', 'B5', 'B7'] as const).map(t => (
            <button
              key={t}
              onClick={() => {
                const cur = cl.puspakomType ?? [];
                update({ puspakomType: cur.includes(t) ? cur.filter(x => x !== t) : [...cur, t] });
              }}
              className={`px-2 py-0.5 rounded text-xs font-semibold border transition-colors ${cl.puspakomType?.includes(t) ? 'bg-blue-500/20 text-blue-300 border-blue-500/40' : 'border-obsidian-400/40 text-gray-500 hover:text-gray-300'}`}
            >{t}</button>
          ))}
        </div>
      </div>

      {/* ── eHak (loan only) ── */}
      {isLoan && (
        <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden">
          <div className="px-4 py-2 bg-obsidian-700/40 border-b border-obsidian-400/30">
            <p className="text-white text-[10px] font-bold uppercase tracking-wide">eHak</p>
          </div>
          {dateStep(cl.ehakRequestedDate, 'eHak Requested', v => update({ ehakRequestedDate: v }), 'Request eHak from bank')}
          {dateStep(cl.ehakReceivedDate, 'eHak Received', v => update({ ehakReceivedDate: v }), 'eHak document from bank received')}
          <PSStep
            done={!!cl.eHakDone}
            locked={!canEHak}
            label="eHak Done"
            sub={!canEHak ? 'Complete Puspakom first' : 'Hire purchase ownership transfer'}
            onToggle={() => update({ eHakDone: !cl.eHakDone })}
          />
        </div>
      )}

      {/* ── Insurance & Transfer ── */}
      <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden">
        <div className="px-4 py-2 bg-obsidian-700/40 border-b border-obsidian-400/30">
          <p className="text-white text-[10px] font-bold uppercase tracking-wide">Insurance & Transfer</p>
        </div>
        <PSStep
          done={!!cl.insuranceCoverNote}
          locked={!canInsurance}
          label="Insurance Cover Note"
          sub={!canInsurance ? (isLoan ? 'Complete eHak first' : 'Complete Puspakom first') : undefined}
          onToggle={() => update({ insuranceCoverNote: !cl.insuranceCoverNote })}
        />
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-obsidian-400/20">
          <span className="text-gray-500 text-xs">Transfer method:</span>
          {(['eauto', 'jpj'] as const).map(m => (
            <button
              key={m}
              onClick={() => update({ nameChangeMethod: cl.nameChangeMethod === m ? undefined : m })}
              className={`px-2 py-0.5 rounded text-xs font-semibold border transition-colors ${cl.nameChangeMethod === m ? 'bg-violet-500/20 text-violet-300 border-violet-500/40' : 'border-obsidian-400/40 text-gray-500 hover:text-gray-300'}`}
            >{m.toUpperCase()}</button>
          ))}
        </div>
        <PSStep
          done={!!cl.nameTransferDone}
          locked={!canTransfer}
          label="Name Transfer"
          sub={!canTransfer ? 'Requires insurance cover note' : cl.nameChangeMethod === 'eauto' ? 'eAuto — seller thumbprint required' : cl.nameChangeMethod === 'jpj' ? 'JPJ — buyer + seller in person' : undefined}
          onToggle={() => update({ nameTransferDone: !cl.nameTransferDone })}
        />
      </div>

      {/* ── Delivery & Disbursement ── */}
      <div className="bg-[#0F0E0C] border border-obsidian-400/60 rounded-xl overflow-hidden">
        <div className="px-4 py-2 bg-obsidian-700/40 border-b border-obsidian-400/30">
          <p className="text-white text-[10px] font-bold uppercase tracking-wide">Delivery{isLoan ? ' & Disbursement' : ''}</p>
        </div>
        <PSStep
          done={!!cl.deliveryOrderSigned}
          label="Delivery Order Signed"
          onToggle={() => update({ deliveryOrderSigned: !cl.deliveryOrderSigned })}
        />
        {isLoan && dateStep(cl.documentsSubmittedDate, 'Documents Submitted', v => update({ documentsSubmittedDate: v }), 'Delivery order + B5/B7 sent to bank')}
        {isLoan ? (
          <PSStep
            done={!!cl.disbursementReceived}
            label="Disbursement Received"
            onToggle={() => {
              const next = !cl.disbursementReceived;
              update({ disbursementReceived: next });
              updateCar(car.id, { disbursementDate: next ? today() : undefined });
            }}
          />
        ) : (
          <PSStep
            done={!!cl.fullPaymentCollected}
            label="Full Payment Collected"
            onToggle={() => update({ fullPaymentCollected: !cl.fullPaymentCollected })}
          />
        )}
      </div>
    </div>
  );
}

function PSStep({ done, locked, label, sub, onToggle }: { done: boolean; locked?: boolean; label: string; sub?: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={!!locked}
      className={`w-full flex items-center gap-3 px-4 py-3 border-b border-obsidian-400/20 text-left transition-colors ${locked ? 'opacity-40 cursor-not-allowed' : 'hover:bg-obsidian-700/40'}`}
    >
      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${done ? 'bg-green-500 border-green-500' : locked ? 'border-gray-600' : 'border-gray-500'}`}>
        {done && <CheckCircle size={12} className="text-white" />}
        {locked && !done && <Lock size={9} className="text-gray-600" />}
      </div>
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium ${done ? 'text-green-400 line-through opacity-60' : locked ? 'text-gray-600' : 'text-white'}`}>{label}</p>
        {sub && <p className="text-xs text-gray-600 mt-0.5">{sub}</p>}
      </div>
    </button>
  );
}

function Row({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span className="text-gray-400 text-sm flex-1">{label}</span>
      <span className={`text-sm text-right max-w-[60%] ${valueClass ?? 'text-white'}`}>{value}</span>
    </div>
  );
}

function Select({
  value,
  onChange,
  options,
  labels,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  labels?: string[];
  placeholder?: string;
}) {
  return (
    <div className="relative shrink-0">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="inv-select"
      >
        {options.map((opt, i) => (
          <option key={opt} value={opt}>
            {labels ? labels[i] : opt === 'All' ? placeholder ?? opt : opt}
          </option>
        ))}
      </select>
      <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#A7ACB6] pointer-events-none" />
    </div>
  );
}

// Export Filter icon for use
export { Filter };
