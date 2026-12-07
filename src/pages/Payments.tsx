import CompanyBankMonth from '../components/CompanyBankMonth';
import CompanyBankReceiptDialog from '../components/CompanyBankReceiptDialog';
import CompanyBankPaymentDialog from '../components/CompanyBankPaymentDialog';
import { companyBankPaymentsEnabled, companyBankRequest, paymentBalanceCents } from '../lib/companyBankPayments';
import { useState, useMemo, useEffect, useRef } from 'react';
import {
  Wallet, CheckCircle2, X, Search, CreditCard, Camera,
  Trash2, Plus, ChevronDown, ArrowUpRight, ArrowDownLeft, Receipt, CalendarDays,
  Users, Wrench, Building2, UserCircle, DollarSign, RefreshCw, TrendingDown, TrendingUp,
  Clock, AlertTriangle, Check, FileText, MoreVertical,
} from 'lucide-react';
import MissingDocuments from '../components/MissingDocuments';
import { BillsTiles, Chip, KindFilters, OwedList, PaidView, PayeeList, SelectionBar, UnpaidByMonth, type Tile, type TileKey } from '../components/BillsBoard';
import { ageDays, billBlock, billKind, billLinesFromMatches, docCoverage, docState, inNotPaidView, isPayroll, monthBuckets, myDay, myMonth, NOT_PAID_FROM, paidCents, paidGroups, payeeGroups, payeeKey, type BillKind } from '../lib/billsBoard';
import { useInvestorQuery, type Bank } from '../lib/investorFinance';
import { loadLines } from '../lib/bankCheckLines';
import { bankMoves, matchLines, type BankCheckLine } from '../lib/bankCheckMatch';
import { useStore } from '../store';
import { Payment, PaymentType, RecipientType } from '../types';
import { formatRM, generateId } from '../utils/format';
import { onPayslip } from '../utils/payrollMonth';
import { collectMissingPayments, findStaleDisbursements } from '../utils/generatePayments';
import { buildClaimConfirmedEntry, buildClaimPaidEntry, buildPayablePaidEntry, LEDGER_ACCOUNTS } from '../utils/generateJournalEntries';
import { supabase } from '../lib/supabase';
import Modal from '../components/Modal';
import DisbursementCollectModal from '../components/DisbursementCollectModal';
import CompanyPaymentDocuments from '../components/CompanyPaymentDocuments';
import { missingDocuments, privateCompanyEvidence, uploadCompanyEvidence } from '../lib/companyEvidence';
import InvestorClaimsPanel from '../components/InvestorClaimsPanel';

const isInvestorCommission = (p: Payment) => p.id.startsWith('uc_commission_');

async function uploadReceipt(file: File): Promise<string> {
  const ext = file.type === 'application/pdf' ? 'pdf' : 'jpg';
  const path = `receipts/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error } = await supabase.storage.from('car-photos').upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from('car-photos').getPublicUrl(path);
  return data.publicUrl;
}

// ── Labels / colors ───────────────────────────────────────────────────────────

const TYPE_LABELS: Record<PaymentType, string> = {
  salesman_commission:    'Commission',
  intake_bonus:           'Intake Bonus',
  campaign_bonus:         'Campaign Bonus',
  salary:                 'Basic Salary',
  allowance:              'Allowance',
  source_commission:      'Source Comm.',
  repair:                 'Workshop',
  misc_cost:              'Misc Cost',
  consignment_payout:     'Consign Payout',
  consignment_collection: 'Consign Collect',
  supplier_credit_collection:'Supplier refund',
  panel_charge:           'Panel Charge',
  investor_payout:        'Investor Payout',
  customer_refund:        'Customer Refund',
  customer_collection:    'Cash Collection',
  loan_disbursement:      'Loan Disbursement',
  expense_claim:          'Expense Claim',
  purchase_settlement:    'Settlement',
};

const TYPE_COLORS: Record<PaymentType, string> = {
  salesman_commission:    'bg-gold-500/20 text-gold-300 border-gold-500/20',
  intake_bonus:           'bg-purple-500/20 text-purple-300 border-purple-500/20',
  campaign_bonus:         'bg-amber-500/20 text-amber-300 border-amber-500/20',
  salary:                 'bg-sky-500/20 text-sky-300 border-sky-500/20',
  allowance:              'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/20',
  source_commission:      'bg-blue-500/20 text-blue-300 border-blue-500/20',
  repair:                 'bg-orange-500/20 text-orange-300 border-orange-500/20',
  misc_cost:              'bg-pink-500/20 text-pink-300 border-pink-500/20',
  consignment_payout:     'bg-green-500/20 text-green-300 border-green-500/20',
  supplier_credit_collection:'bg-emerald-500/20 text-emerald-300 border-emerald-500/20',
  consignment_collection: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/20',
  panel_charge:           'bg-teal-500/20 text-teal-300 border-teal-500/20',
  investor_payout:        'bg-indigo-500/20 text-indigo-300 border-indigo-500/20',
  customer_refund:        'bg-red-500/20 text-red-300 border-red-500/20',
  customer_collection:    'bg-lime-500/20 text-lime-300 border-lime-500/20',
  loan_disbursement:      'bg-cyan-500/20 text-cyan-300 border-cyan-500/20',
  expense_claim:          'bg-amber-500/20 text-amber-300 border-amber-500/20',
  purchase_settlement:    'bg-orange-500/20 text-orange-300 border-orange-500/20',
};

// Payments we RECEIVE (not pay out)
const INBOUND_TYPES = new Set<PaymentType>(['customer_collection', 'loan_disbursement', 'consignment_collection','supplier_credit_collection']);

const RECIPIENT_ICON: Record<RecipientType, React.ElementType> = {
  user:             UserCircle,
  external_salesman: Users,
  workshop:         Wrench,
  dealer:           Building2,
  merchant:         Receipt,
  customer:         UserCircle,
};

const RECIPIENT_COLORS: Record<RecipientType, string> = {
  user:             'bg-gold-500/20 text-gold-300',
  external_salesman: 'bg-purple-500/20 text-purple-300',
  workshop:         'bg-orange-500/20 text-orange-300',
  dealer:           'bg-teal-500/20 text-teal-300',
  merchant:         'bg-pink-500/20 text-pink-300',
  customer:         'bg-emerald-500/20 text-emerald-300',
};

const RECIPIENT_TYPE_LABELS: Record<RecipientType, string> = {
  user:             'Staff',
  external_salesman: 'Ext. Salesman',
  workshop:         'Workshop',
  dealer:           'Dealer',
  merchant:         'Merchant',
  customer:         'Customer',
};

type StatusTab = 'to_pay' | 'to_collect' | 'transferred' | 'all' | 'refund_claims' | 'expense_claims' | 'documents';

const EMPTY_ADD = {
  type: '' as PaymentType | '',
  recipientType: '' as RecipientType | '',
  recipientId: '',
  amount: '',
  description: '',
  carId: '',
};

// ── Transfer / Collect modal ──────────────────────────────────────────────────
export interface TransferModalProps {
  paymentIds?: string[];
  count: number;
  totalAmount: number;
  isCollect?: boolean;
  onConfirm: (date: string, notes: string, actualReceived?: number, receiptUrl?: string) => Promise<void>;
  onClose: () => void;
}

export function TransferModal({ count, totalAmount, isCollect, onConfirm, onClose, paymentIds }: TransferModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [actualStr, setActualStr] = useState('');
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const actual = parseFloat(actualStr) || 0;
  const overpaid = isCollect && actual > 0 && actual > totalAmount ? actual - totalAmount : 0;
  const underpaid = isCollect && actual > 0 && actual < totalAmount ? totalAmount - actual : 0;

  const handlePickReceipt = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReceiptFile(file);
    setReceiptPreview(URL.createObjectURL(file));
  };

  const isPdfReceipt = receiptFile?.type === 'application/pdf';

  const handleConfirm = async () => {
    if (saving) return;
    if (privateCompanyEvidence && (!receiptFile || !paymentIds?.length)) { setSaveError('Upload the payment receipt first.'); return; }
    setSaving(true);
    setSaveError('');
    try {
      let receiptUrl: string | undefined;
      if (receiptFile) {
        if (privateCompanyEvidence) { for (const paymentId of paymentIds ?? []) await uploadCompanyEvidence(paymentId, 'payment', receiptFile); }
        else receiptUrl = await uploadReceipt(receiptFile);
      }
      await onConfirm(date, notes, isCollect && actual > 0 ? actual : undefined, receiptUrl);
    } catch (e) { setSaveError(e instanceof Error ? e.message : 'Could not record payment. Please try again.'); }
    finally { setSaving(false); }
  };

  const title = isCollect ? 'Mark as Collected' : 'Mark as Transferred';
  const btnLabel = isCollect ? 'Confirm Collected' : 'Confirm Transfer';

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/85 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-sm glass-panel shadow-card-lg rounded-xl overflow-hidden max-h-[90vh] overflow-y-auto overscroll-contain">
        <div className="absolute top-0 left-0 right-0 h-[2px] rounded-t-xl bg-gold-gradient opacity-80" />
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
          <div>
            <h3 className="text-sm font-semibold text-white">{title}</h3>
            <p className="text-xs text-gray-400 mt-0.5">
              {count === 1 ? '1 payment' : `${count} payments`} · {formatRM(totalAmount)}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-obsidian-500/60 transition-colors">
            <X size={16} />
          </button>
        </div>
        <div className="p-5 space-y-4">
          {isCollect && count === 1 && (
            <div>
              <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">
                Actual Amount Received (RM)
              </label>
              <input
                type="number"
                value={actualStr}
                onChange={e => setActualStr(e.target.value)}
                placeholder={totalAmount.toFixed(2)}
                min="0"
                step="0.01"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm placeholder-gray-500 focus:outline-none focus:border-gold-500/50 transition-colors"
              />
              {overpaid > 0 && (
                <div className="mt-2 flex items-center gap-2 rounded-lg bg-amber-500/10 border border-amber-500/20 px-3 py-2">
                  <TrendingDown size={12} className="text-amber-400 shrink-0" />
                  <p className="text-xs text-amber-300">
                    Overpaid by <span className="font-bold">{formatRM(overpaid)}</span> — a refund entry will be created automatically.
                  </p>
                </div>
              )}
              {underpaid > 0 && (
                <div className="mt-2 flex items-center gap-2 rounded-lg bg-red-500/10 border border-red-500/20 px-3 py-2">
                  <TrendingDown size={12} className="text-red-400 shrink-0" />
                  <p className="text-xs text-red-300">
                    Short by <span className="font-bold">{formatRM(underpaid)}</span> — balance remains outstanding.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Receipt upload */}
          <div>
            <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">
              <span className="flex items-center gap-1"><Receipt size={10} />Transaction Receipt</span>
            </label>
            <input ref={fileRef} type="file" accept="image/*,.pdf,application/pdf" onChange={handlePickReceipt} className="hidden" />
            {receiptPreview ? (
              <div className="relative">
                {isPdfReceipt ? (
                  <div className="w-full flex items-center gap-2 py-3 px-3 rounded-lg border border-white/20 text-gray-300 text-sm">
                    <FileText size={18} className="text-red-400 shrink-0" />
                    <span className="truncate">{receiptFile?.name}</span>
                  </div>
                ) : (
                  <img src={receiptPreview} alt="Receipt" className="w-full rounded-lg object-cover max-h-48" />
                )}
                <button
                  onClick={() => { setReceiptPreview(null); setReceiptFile(null); if (fileRef.current) fileRef.current.value = ''; }}
                  className="absolute top-2 right-2 p-1 rounded-full bg-black/60 text-white hover:bg-red-500/80 transition-colors"
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <button
                onClick={() => fileRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-lg border border-dashed border-white/20 text-gray-400 hover:text-white hover:border-gold-500/40 transition-colors text-sm"
              >
                <Camera size={16} />
                Take photo / upload receipt (PDF OK)
              </button>
            )}
          </div>

          <div>
            <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">
              <span className="flex items-center gap-1"><CalendarDays size={10} />{isCollect ? 'Collection Date' : 'Transfer Date'}</span>
            </label>
            <input
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm focus:outline-none focus:border-gold-500/50 transition-colors"
            />
          </div>
          <div>
            <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">Notes (optional)</label>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder={isCollect ? 'e.g. Cash received at counter' : 'e.g. Via Maybank transfer'}
              rows={2}
              className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm placeholder-gray-500 focus:outline-none focus:border-gold-500/50 transition-colors resize-none"
            />
          </div>
          <button
            onClick={handleConfirm}
            disabled={saving || (privateCompanyEvidence && !receiptFile)}
            className="w-full py-2.5 rounded-lg bg-gold-gradient text-obsidian-950 text-sm font-bold shadow-gold-sm hover:opacity-90 active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving...' : btnLabel}
          </button>
          {saveError && <p role="alert" className="text-xs text-red-400">{saveError}</p>}
        </div>
      </div>
    </div>
  );
}

// ── Bulk attach bills ──────────────────────────────────────────────────────────
// Drop in a stack of bill photos, then quick-assign each one to the payment
// record it belongs to — replaces attaching receipts one payment at a time.
interface BulkAttachReceiptsModalProps {
  payments: Payment[];
  onConfirm: (assignments: { paymentId: string; file: File }[]) => Promise<void>;
  onClose: () => void;
}

function BulkAttachReceiptsModal({ payments, onConfirm, onClose }: BulkAttachReceiptsModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [assignments, setAssignments] = useState<(string | null)[]>([]);
  const [saving, setSaving] = useState(false);

  const addFiles = (picked: FileList | null) => {
    if (!picked) return;
    const newFiles = Array.from(picked);
    setFiles(f => [...f, ...newFiles]);
    setPreviews(p => [...p, ...newFiles.map(f => URL.createObjectURL(f))]);
    setAssignments(a => [...a, ...newFiles.map(() => null)]);
  };

  const removeFile = (idx: number) => {
    URL.revokeObjectURL(previews[idx]);
    setFiles(f => f.filter((_, i) => i !== idx));
    setPreviews(p => p.filter((_, i) => i !== idx));
    setAssignments(a => a.filter((_, i) => i !== idx));
  };

  const assign = (idx: number, paymentId: string) => {
    setAssignments(a => a.map((pid, i) => {
      if (i === idx) return paymentId || null;
      // A payment can only be assigned to one photo — bump it off whichever other photo held it.
      return pid === paymentId && paymentId ? null : pid;
    }));
  };

  const assignedCount = assignments.filter(Boolean).length;

  const handleConfirm = async () => {
    setSaving(true);
    try {
      const pairs = files
        .map((file, i) => ({ file, paymentId: assignments[i] }))
        .filter((x): x is { file: File; paymentId: string } => !!x.paymentId);
      await onConfirm(pairs);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full sm:max-w-lg bg-obsidian-800 sm:rounded-2xl rounded-t-2xl border border-white/[0.08] shadow-2xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06] shrink-0">
          <div>
            <p className="text-white font-bold text-sm">Attach Bills</p>
            <p className="text-gray-500 text-xs mt-0.5">Drop the bill photos, then assign each to a payment</p>
          </div>
          <button onClick={onClose} className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-500 hover:text-white hover:bg-white/[0.06] transition-colors">
            <X size={15} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 overflow-y-auto flex-1">
          <button
            onClick={() => fileRef.current?.click()}
            className="w-full border-2 border-dashed border-white/[0.1] hover:border-gold-500/40 rounded-lg p-4 flex flex-col items-center gap-2 text-gray-500 hover:text-gold-400 transition-colors"
          >
            <Camera size={18} />
            <span className="text-xs">Add bill photos</span>
          </button>
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />

          {files.length > 0 && (
            <div className="space-y-2">
              {files.map((file, i) => (
                <div key={i} className="flex items-center gap-2.5 bg-obsidian-700/40 border border-white/[0.06] rounded-lg p-2">
                  <img src={previews[i]} alt={file.name} className="w-12 h-12 object-cover rounded shrink-0" />
                  <select
                    value={assignments[i] ?? ''}
                    onChange={e => assign(i, e.target.value)}
                    className="flex-1 min-w-0 bg-obsidian-800 border border-white/[0.08] text-white text-xs rounded-lg px-2 py-1.5 focus:outline-none focus:border-gold-500/50"
                  >
                    <option value="">Assign to...</option>
                    {payments.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.recipientName} — {formatRM(p.amount)}{assignments.includes(p.id) && assignments[i] !== p.id ? ' (assigned)' : ''}
                      </option>
                    ))}
                  </select>
                  <button onClick={() => removeFile(i)} className="text-gray-600 hover:text-red-400 transition-colors shrink-0">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-white/[0.06] shrink-0">
          <button
            onClick={handleConfirm}
            disabled={assignedCount === 0 || saving}
            className="w-full py-2.5 rounded-lg bg-gold-gradient text-obsidian-950 text-sm font-bold shadow-gold-sm hover:opacity-90 active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Attaching...' : `Attach ${assignedCount || ''} Bill${assignedCount === 1 ? '' : 's'}`.trim()}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
// start: open on one list, when Accounting → This month sends you here.
interface PaymentsProps { embedded?: boolean; start?: 'documents' | 'deletes'; }
export default function Payments({ embedded, start }: PaymentsProps) {
  const {
    payments, addPayment, batchAddPayments, updatePayment, deletePayment,
    currentUser, users, externalSalesmen, workshops, dealers, merchants, cars, customers, repairs, financeLoaded,
    addRepair, addMiscCost, deleteRepair, deleteMiscCost, addJournalEntry, voidJournalEntry, journalEntries,
    updateCar, ledgerAccounts, addLedgerAccount,
  } = useStore(s => ({
    payments:          s.payments,
    addPayment:        s.addPayment,
    batchAddPayments:  s.batchAddPayments,
    updatePayment:     s.updatePayment,
    deletePayment:     s.deletePayment,
    currentUser:       s.currentUser,
    users:             s.users,
    externalSalesmen:  s.externalSalesmen,
    workshops:         s.workshops,
    dealers:           s.dealers,
    merchants:         s.merchants,
    cars:              s.cars,
    customers:         s.customers,
    repairs:           s.repairs,
    financeLoaded:     s.financeLoaded,
    addRepair:         s.addRepair,
    addMiscCost:       s.addMiscCost,
    deleteRepair:      s.deleteRepair,
    deleteMiscCost:    s.deleteMiscCost,
    addJournalEntry:   s.addJournalEntry,
    voidJournalEntry:  s.voidJournalEntry,
    journalEntries:    s.journalEntries,
    updateCar:         s.updateCar,
    ledgerAccounts:    s.ledgerAccounts,
    addLedgerAccount:  s.addLedgerAccount,
  }));

  const [tab, setTab] = useState<StatusTab>(start === 'deletes' ? 'all' : start === 'documents' ? 'documents' : 'to_pay');
  const [typeFilter, setTypeFilter] = useState<PaymentType | ''>('');
  const [monthFilter, setMonthFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showBulkAttach, setShowBulkAttach] = useState(false);
  const [transferTarget, setTransferTarget] = useState<'single' | 'batch' | null>(null);
  const [documentPaymentId, setDocumentPaymentId] = useState<string | null>(null);
  const [financeError, setFinanceError] = useState('');
  const [singleId, setSingleId] = useState<string | null>(null);
  // Loan disbursements collect through their own deal-summary modal instead
  // of the generic transfer flow — see DisbursementCollectModal.
  const [collectingDisbursementId, setCollectingDisbursementId] = useState<string | null>(null);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  // Bills and money due: the kind chip, the month bar and the paid month picked.
  // Payroll's Pay button opens on staff pay bills.
  const [kindPick, setKindPick] = useState<BillKind | null>(() => (!embedded && new URLSearchParams(window.location.search).get('kind') === 'staff_pay' ? 'staff_pay' : null));
  const [monthPick, setMonthPick] = useState<string | null>(null);
  const [paidMonth, setPaidMonth] = useState(() => myMonth(new Date().toISOString()));
  const [bankLines, setBankLines] = useState<BankCheckLine[]>([]);
  const [banks, setBanks] = useState<Bank[]>([]);
  // Director: show only the bills someone asked to delete.
  const [deleteOnly, setDeleteOnly] = useState(start === 'deletes');
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ ...EMPTY_ADD });
  const [addSaving, setAddSaving] = useState(false);
  const [showTypeDropdown, setShowTypeDropdown] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [backfillResult, setBackfillResult] = useState<number | null>(null);

  // Auto-backfill once, but only after the real bill list has loaded. It used to run
  // as soon as cars loaded, while the bill list was still empty, so it could add a
  // second bill for repairs and car costs that already had one.
  const BACKFILL_KEY = 'autodream-payment-backfill-v2';
  useEffect(() => {
    if (!financeLoaded) return;
    if (localStorage.getItem(BACKFILL_KEY)) return;
    localStorage.setItem(BACKFILL_KEY, 'done');
    const missing = collectMissingPayments({ bankReceiptMode: companyBankPaymentsEnabled, cars, customers, repairs, users, externalSalesmen, dealers, workshops, merchants, payments });
    if (missing.length > 0) batchAddPayments(missing).catch((e) => console.warn('Adding missing bills stopped:', e));
  }, [financeLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Filters ─────────────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    return payments.filter(p => {
      if (tab === 'documents') return false;
      if (deleteOnly && !p.deleteRequestedBy) return false;
      if(p.obligationReplaced&&p.status==='pending')return false;
      if (tab === 'to_pay'    && (p.status !== 'pending' || INBOUND_TYPES.has(p.type) || onPayslip(p))) return false;
      if (tab === 'to_collect'&& (p.status !== 'pending' || !INBOUND_TYPES.has(p.type))) return false;
      if (tab === 'transferred' && p.status !== 'transferred') return false;
      if (tab === 'refund_claims' && p.type !== 'customer_refund') return false;
      if (tab === 'expense_claims' && p.type !== 'expense_claim') return false;
      if (typeFilter && p.type !== typeFilter) return false;
      if (monthFilter && !p.createdAt.startsWith(monthFilter)) return false;
      if (search) {
        const q = search.toLowerCase();
        if (!p.recipientName.toLowerCase().includes(q) && !p.description?.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [payments, tab, typeFilter, monthFilter, search, deleteOnly]);

  // ── Stats ───────────────────────────────────────────────────────────────────
  const pendingPayments = payments.filter(p => p.status === 'pending' && !p.obligationReplaced);
  const pendingInbound = pendingPayments.filter(p => INBOUND_TYPES.has(p.type));
  const pendingRefundClaims = pendingPayments.filter(p => p.type === 'customer_refund');
  const pendingExpenseClaims = pendingPayments.filter(p => p.type === 'expense_claim');
  const toCollectTotal = pendingInbound.reduce((s, p) => s + (companyBankPaymentsEnabled ? paymentBalanceCents(p) / 100 : p.amount), 0);

  // Loan disbursements the car already shows as received, but whose payment
  // record never got flipped to collected — see generateLoanDisbursement.
  const staleDisbursements = useMemo(() => companyBankPaymentsEnabled ? [] : findStaleDisbursements(cars, payments), [cars, payments]);
  const [syncingDisbursements, setSyncingDisbursements] = useState(false);
  const handleSyncDisbursements = async () => {
    setSyncingDisbursements(true);
    try {
      await Promise.all(staleDisbursements.map(({ payment, car }) => updatePayment(payment.id, {
        status: 'transferred',
        transferredAt: car.disbursementDate ?? payment.createdAt,
        transferredBy: currentUser?.id,
      })));
    } finally {
      setSyncingDisbursements(false);
    }
  };

  // ── Recipient options ────────────────────────────────────────────────────────
  function recipientOptions(type: RecipientType | '') {
    if (type === 'user') return users.map(u => ({ id: u.id, name: u.name, bankName: u.bankName, accountNumber: u.bankAccountNumber, accountHolder: u.bankAccountHolder }));
    if (type === 'external_salesman') return externalSalesmen.map(e => ({ id: e.id, name: e.name, bankName: e.bank, accountNumber: e.bankAccount, accountHolder: undefined }));
    if (type === 'workshop') return workshops.map(w => ({ id: w.id, name: w.name, bankName: w.bankName, accountNumber: w.bankAccountNumber, accountHolder: w.bankAccountHolder }));
    if (type === 'dealer') return dealers.map(d => ({ id: d.id, name: d.name, bankName: d.bankName, accountNumber: d.bankAccountNumber, accountHolder: d.bankAccountHolder }));
    if (type === 'merchant') return merchants.map(m => ({ id: m.id, name: m.name, bankName: m.bankName, accountNumber: m.bankAccountNumber, accountHolder: m.bankAccountHolder }));
    if (type === 'customer') return customers.map(c => ({ id: c.id, name: c.name, bankName: undefined, accountNumber: undefined, accountHolder: undefined }));
    return [];
  }

  // ── Selection helpers ────────────────────────────────────────────────────────
  const toggleSelect = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const selectAll = () => {
    const pendingIds = filtered
      .filter(p => p.status === 'pending' && !p.obligationReplaced && !onPayslip(p) && !isInvestorCommission(p) && !(p.type === 'customer_refund' && !p.bankName) && !(p.type === 'expense_claim' && (!p.claimConfirmedBy || (p.recipientType !== 'user' && !p.recipientId))))
      .map(p => p.id);
    setSelected(prev => pendingIds.length === prev.size && pendingIds.every(id => prev.has(id)) ? new Set() : new Set(pendingIds));
  };

  // On To pay the ticks stay when the list is narrowed by month, kind or search.
  const selectedPending = tab === 'to_pay'
    ? payments.filter(p => selected.has(p.id) && !INBOUND_TYPES.has(p.type) && !billBlock(p))
    : filtered.filter(p => p.status === 'pending' && !p.obligationReplaced && !isInvestorCommission(p) && selected.has(p.id));
  const selectedTotal = selectedPending.reduce((s, p) => s + (companyBankPaymentsEnabled ? paymentBalanceCents(p) / 100 : p.amount), 0);

  // ── Transfer / Collect ────────────────────────────────────────────────────────
  const handleTransfer = async (date: string, notes: string, actualReceived?: number, receiptUrl?: string) => {
    const now = new Date().toISOString();
    const ids = transferTarget === 'batch' ? selectedPending.map(p => p.id) : singleId ? [singleId] : [];
    await Promise.all(ids.map(id =>
      updatePayment(id, {
        status: 'transferred',
        transferredAt: date ? new Date(date).toISOString() : now,
        transferredBy: currentUser?.id,
        // Only overwrite receiptUrl if a new one was actually uploaded — some payments
        // (expense claims, workshop invoices) already carry a receipt from submission,
        // and updatePayment's local merge would otherwise blank it out mid-transfer.
        ...(receiptUrl ? { receiptUrl } : {}),
        notes: notes || undefined,
      })
    ));
    // Paying a confirmed claim clears the payable it was posted against
    if (currentUser) {
      const claimsBeingPaid = ids
        .map(id => payments.find(p => p.id === id))
        .filter((p): p is Payment => !!p && p.type === 'expense_claim');
      await Promise.all(claimsBeingPaid.map(claim => {
        const claimCar = claim.carId ? cars.find(c => c.id === claim.carId) : undefined;
        return addJournalEntry(buildClaimPaidEntry({ claim, car: claimCar, createdBy: currentUser.id }));
      }));
      // Commission/intake bonus/source commission/repair/misc cost were all
      // recognized (Dr expense-or-inventory / Cr payable) already, at
      // delivery or when incurred — paying them out just clears that same
      // payable. Refunds and investor payouts are the same shape, but clear
      // their own dedicated payable instead of the general one. Settlement is
      // only a real payable for non-consignment cars — consignment purchases
      // were never posted to the ledger in the first place (see
      // buildCarPurchaseEntry), so there's nothing to clear there.
      const payablesBeingPaid = ids
        .map(id => payments.find(p => p.id === id))
        .filter((p): p is Payment => !!p && (
          p.type === 'salesman_commission' || p.type === 'intake_bonus' || p.type === 'customer_refund'
          || p.type === 'source_commission' || p.type === 'repair' || p.type === 'misc_cost' || p.type === 'investor_payout'
          || (p.type === 'purchase_settlement' && !cars.find(c => c.id === p.carId)?.consignment)
        ));
      const PAYABLE_LABELS: Partial<Record<PaymentType, string>> = {
        salesman_commission: 'Commission', intake_bonus: 'Intake bonus', customer_refund: 'Refund',
        source_commission: 'Source commission', repair: 'Repair', misc_cost: 'Misc cost',
        investor_payout: 'Investor payout', purchase_settlement: 'Settlement',
      };
      const PAYABLE_ACCOUNT_OVERRIDES: Partial<Record<PaymentType, string>> = {
        customer_refund: LEDGER_ACCOUNTS.customerRefundsPayable,
        investor_payout: LEDGER_ACCOUNTS.investorPayable,
      };
      await Promise.all(payablesBeingPaid.map(payable => {
        const payableCar = payable.carId ? cars.find(c => c.id === payable.carId) : undefined;
        const label = PAYABLE_LABELS[payable.type] ?? payable.type;
        return addJournalEntry(buildPayablePaidEntry({
          amount: payable.amount,
          description: `${label} paid — ${payable.recipientName}`,
          car: payableCar,
          sourceType: `${payable.type}_paid`,
          sourceId: payable.id,
          createdBy: currentUser.id,
          ...(PAYABLE_ACCOUNT_OVERRIDES[payable.type] ? { payableAccountId: PAYABLE_ACCOUNT_OVERRIDES[payable.type] } : {}),
        }));
      }));
    }
    // Auto-create refund if customer overpaid
    if (actualReceived !== undefined && transferTarget === 'single' && singleId) {
      const payment = payments.find(p => p.id === singleId);
      if (payment && INBOUND_TYPES.has(payment.type) && actualReceived > payment.amount) {
        const overpaid = actualReceived - payment.amount;
        await addPayment({
          id: generateId(),
          type: 'customer_refund',
          carId: payment.carId,
          recipientType: 'customer',
          recipientId: payment.recipientId,
          recipientName: payment.recipientName,
          amount: Math.round(overpaid * 100) / 100,
          description: `Refund — overpaid ${formatRM(overpaid)}`,
          status: 'pending',
          createdAt: now,
        });
      }
    }
    setTransferTarget(null);
    setSingleId(null);
    setSelected(new Set());
  };

  // ── Bulk attach bills — upload each assigned photo and attach it to its
  // payment's receiptUrl. Purely additive: doesn't touch status/transfer date,
  // so it works whether done before or after marking payments paid. ──
  const handleBulkAttach = async (assignments: { paymentId: string; file: File }[]) => {
    await Promise.all(assignments.map(async ({ paymentId, file }) => {
      if (privateCompanyEvidence) { await uploadCompanyEvidence(paymentId, 'invoice', file); return; }
      const receiptUrl = await uploadReceipt(file);
      await updatePayment(paymentId, { receiptUrl });
    }));
    setSelected(new Set());
  };

  // ── Expense claim review ─────────────────────────────────────────────────────
  // Confirming is also the moment a claim starts counting toward the car's
  // profit numbers — it writes into the same repair/misc-cost records every
  // other page already reads, so nothing else needs to change to pick it up.
  // A claim being approved right now: a second tap must not add its cost twice.
  const confirmingClaims = useRef(new Set<string>());
  const handleConfirmClaim = async (id: string) => {
    const claim = payments.find(p => p.id === id);
    if (!claim || claim.claimConfirmedBy || confirmingClaims.current.has(id)) return;
    confirmingClaims.current.add(id);
    try {
    await updatePayment(id, { claimConfirmedBy: currentUser?.id, claimConfirmedAt: new Date().toISOString() });
    if (currentUser) {
      const claimCar = claim.carId ? cars.find(c => c.id === claim.carId) : undefined;
      await addJournalEntry(buildClaimConfirmedEntry({ claim, car: claimCar, createdBy: currentUser.id }));
    }
    if (!claim.carId) return;
    const vendorName = claim.recipientType !== 'user' ? claim.recipientName : undefined;
    // Store the new record's id back on the claim so deleting a wrongly-added
    // claim later can clean up the ledger entry it created, not just itself.
    if (claim.claimKind === 'repair') {
      const repairJobId = generateId();
      await addRepair({
        id: repairJobId,
        carId: claim.carId,
        typeOfRepair: claim.claimCategory || claim.description || 'Repair',
        parts: [],
        labourCost: 0,
        totalCost: claim.amount,
        status: 'done',
        location: vendorName,
        receiptPhoto: claim.receiptUrl,
        completedAt: new Date().toISOString(),
        notes: claim.description,
        createdAt: claim.createdAt,
      });
      await updatePayment(id, { repairJobId });
    } else if (claim.claimKind === 'misc') {
      const miscCostId = generateId();
      const cost = {
        id: miscCostId,
        description: claim.claimCategory || claim.description || 'Misc',
        amount: claim.amount,
        category: claim.claimCategory,
        merchant: vendorName,
        createdAt: claim.createdAt,
        createdBy: claim.recipientId || undefined,
      };
      // One retry; the claim is already approved, so say so if the cost still won't save.
      if (!(await addMiscCost(claim.carId, cost)) && !(await addMiscCost(claim.carId, cost))) {
        throw new Error('The claim is approved, but its cost could not be added to the car, so the car’s profit does not include it yet. Tell the director.');
      }
      await updatePayment(id, { miscCostId });
    }
    } finally { confirmingClaims.current.delete(id); }
  };

  // ── Link an unregistered claim to a real Workshop/Merchant ─────────────────────
  const [linkVendorTarget, setLinkVendorTarget] = useState<string | null>(null);
  const [vendorQuery, setVendorQuery] = useState('');

  const vendorOptions = useMemo(() => [
    ...workshops.map(w => ({ id: w.id, name: w.name, kind: 'workshop' as const, bankName: w.bankName, accountNumber: w.bankAccountNumber, accountHolder: w.bankAccountHolder })),
    ...merchants.map(m => ({ id: m.id, name: m.name, kind: 'merchant' as const, bankName: m.bankName, accountNumber: m.bankAccountNumber, accountHolder: m.bankAccountHolder })),
  ], [workshops, merchants]);

  const filteredVendors = useMemo(() => {
    const q = vendorQuery.trim().toLowerCase();
    return !q ? vendorOptions : vendorOptions.filter(v => v.name.toLowerCase().includes(q));
  }, [vendorOptions, vendorQuery]);

  const handleLinkVendor = async (vendor: typeof vendorOptions[number]) => {
    if (!linkVendorTarget) return;
    await updatePayment(linkVendorTarget, {
      recipientType: vendor.kind,
      recipientId: vendor.id,
      recipientName: vendor.name,
      bankName: vendor.bankName,
      accountNumber: vendor.accountNumber,
      accountHolder: vendor.accountHolder,
    });
    setLinkVendorTarget(null);
    setVendorQuery('');
  };

  // ── Add payment ───────────────────────────────────────────────────────────────
  const handleAdd = async () => {
    if (!addForm.type || !addForm.recipientType || !addForm.recipientId || !addForm.amount) return;
    const opts = recipientOptions(addForm.recipientType);
    const rec = opts.find(o => o.id === addForm.recipientId);
    if (!rec) return;
    setAddSaving(true);
    await addPayment({
      id: generateId(),
      type: addForm.type,
      recipientType: addForm.recipientType,
      recipientId: addForm.recipientId,
      recipientName: rec.name,
      bankName: rec.bankName,
      accountNumber: rec.accountNumber,
      accountHolder: rec.accountHolder,
      amount: parseFloat(addForm.amount),
      description: addForm.description || undefined,
      carId: addForm.carId || undefined,
      status: 'pending',
      createdAt: new Date().toISOString(),
    });
    setAddSaving(false);
    setShowAdd(false);
    setAddForm({ ...EMPTY_ADD });
  };

  const isAdmin     = currentUser?.role === 'admin';
  const isDirectorView = currentUser?.role === 'director' || currentUser?.role === 'shareholder';

  // ── Delete ────────────────────────────────────────────────────────────────────
  // A confirmed claim may have already written a repair job / misc cost onto its
  // car — deleting a wrongly-added claim needs to clean that up too, not just
  // the payment itself, or the car's cost numbers would still show the mistake.
  const handleDelete = async (id: string) => {
    const claim = payments.find(p => p.id === id);
    if (!confirm('Delete this payment entry?')) return;
    if (claim?.repairJobId) await deleteRepair(claim.repairJobId);
    if (claim?.carId && claim?.miscCostId && !(await deleteMiscCost(claim.carId, claim.miscCostId))) {
      setFinanceError('Could not remove this claim’s cost from the car, so the claim was not deleted. Try again.');
      return;
    }
    // Ledger entries are never hard-deleted — void them so the mistake and its
    // correction both stay on record, instead of quietly vanishing with the payment.
    const linkedEntries = journalEntries.filter(e => e.sourceId === id && !e.voided);
    if (linkedEntries.length > 0 && currentUser) {
      await Promise.all(linkedEntries.map(e => voidJournalEntry(e.id, currentUser.id, 'Source payment deleted')));
    }
    await deletePayment(id);
  };

  const handleRequestDelete = async (id: string) => {
    await updatePayment(id, {
      deleteRequestedBy: currentUser!.id,
      deleteRequestedAt: new Date().toISOString(),
    });
  };

  const handleApproveDelete = (id: string) => {
    if (confirm('Approve deletion of this payment?')) deletePayment(id);
  };

  const handleRejectDelete = async (id: string) => {
    await updatePayment(id, { deleteRequestedBy: undefined, deleteRequestedAt: undefined });
  };

  // ── Backfill ──────────────────────────────────────────────────────────────────
  const handleBackfill = async () => {
    if (!financeLoaded) { setFinanceError('The bills are still loading. Try again in a moment.'); return; }
    setBackfilling(true);
    const missing = collectMissingPayments({ cars, customers, repairs, users, externalSalesmen, dealers, workshops, merchants, payments });
    try {
      if (missing.length > 0) await batchAddPayments(missing);
      setBackfillResult(missing.length);
    } catch (e) {
      setFinanceError(e instanceof Error ? e.message : 'Could not add the missing bills.');
      setBackfillResult(0);
    }
    setBackfilling(false);
    setTimeout(() => setBackfillResult(null), 4000);
  };

  // ── Car lookup ────────────────────────────────────────────────────────────────
  const carMap = useMemo(() => {
    const m: Record<string, string> = {};
    cars.forEach(c => { m[c.id] = `${c.make} ${c.model}${c.carPlate ? ` · ${c.carPlate}` : ''}`; });
    return m;
  }, [cars]);

  // ── Bills and money due ───────────────────────────────────────────────────────
  // What each bill still needs, by payee, by month keyed, and by payment.
  const centsOf = (p: Payment) => companyBankPaymentsEnabled ? paymentBalanceCents(p) : Math.round(p.amount * 100);
  const nowIso = new Date().toISOString();
  const nowMonth = myMonth(nowIso);
  const today = myDay(nowIso);
  const carOf = (p: Payment) => (p.carId && carMap[p.carId]) || '';
  const canSeeDocs = currentUser?.role === 'director' || currentUser?.role === 'admin';
  const evidenceActor = privateCompanyEvidence && canSeeDocs && currentUser ? currentUser.id : null;
  const missingQ = useInvestorQuery(evidenceActor ? `bills-missing:${evidenceActor}` : null, missingDocuments);
  const coverage = useMemo(() => missingQ.data ? docCoverage(missingQ.data.items, missingQ.data.total) : null, [missingQ.data]);
  const docOf = coverage ? (p: Payment) => docState(coverage, p) : undefined;
  const onDocs = privateCompanyEvidence ? (p: Payment) => setDocumentPaymentId(p.id) : undefined;
  const billHelpers = { docOf, onDocs, carOf, centsOf };

  // Paperwork changes once a pay or documents window closes: refresh the flags.
  const reloadMissing = missingQ.reload;
  const hadDialog = useRef(false);
  useEffect(() => {
    const open = !!transferTarget || !!documentPaymentId;
    if (hadDialog.current && !open) void reloadMissing();
    hadDialog.current = open;
  }, [transferTarget, documentPaymentId, reloadMissing]);

  const boardSearch = search.trim().toLowerCase();
  const searchHit = (p: Payment) => !boardSearch || [p.recipientName, p.description, carOf(p)].some(s => s?.toLowerCase().includes(boardSearch));
  // Nothing picked: bills keyed from 1 Nov. Older ones wait behind one button until Bank check is done.
  const monthHit = (p: Payment) => inNotPaidView(p, monthPick);
  // Staff pay is paid on Payroll, so it is not listed here one by one.
  const unpaidOut = useMemo(() => payments.filter(p => p.status === 'pending' && !p.obligationReplaced && !INBOUND_TYPES.has(p.type) && !onPayslip(p)), [payments]);
  const staffUnpaid = useMemo(() => payments.filter(p => p.status === 'pending' && !p.obligationReplaced && onPayslip(p)), [payments]);
  const staffUnpaidCents = staffUnpaid.reduce((s, p) => s + centsOf(p), 0);
  const staffSinceFromCents = staffUnpaid.filter(p => myMonth(p.createdAt) >= NOT_PAID_FROM).reduce((s, p) => s + centsOf(p), 0);
  const unpaidGroups = useMemo(
    () => payeeGroups(unpaidOut, centsOf, p => (!kindPick || billKind(p.type) === kindPick) && monthHit(p) && searchHit(p)),
    [unpaidOut, kindPick, monthPick, boardSearch, carMap], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const unpaidInView = useMemo(() => unpaidOut.filter(monthHit), [unpaidOut, monthPick]); // eslint-disable-line react-hooks/exhaustive-deps
  const unpaidSinceFrom = useMemo(() => unpaidOut.filter(p => myMonth(p.createdAt) >= NOT_PAID_FROM), [unpaidOut]);
  const unpaidOfKind = useMemo(() => unpaidOut.filter(p => !kindPick || billKind(p.type) === kindPick), [unpaidOut, kindPick]);
  const buckets = useMemo(() => monthBuckets(unpaidOfKind, centsOf, nowMonth, 8), [unpaidOfKind, nowMonth]); // eslint-disable-line react-hooks/exhaustive-deps
  const olderUnpaid = useMemo(() => {
    let count = 0, cents = 0;
    for (const p of unpaidOfKind) if (myMonth(p.createdAt) < NOT_PAID_FROM) { count++; cents += centsOf(p); }
    return { count, cents };
  }, [unpaidOfKind]); // eslint-disable-line react-hooks/exhaustive-deps
  const payeeCount = useMemo(() => new Set(unpaidSinceFrom.map(payeeKey)).size, [unpaidSinceFrom]);
  const sinceFromTotal = unpaidSinceFrom.reduce((s, p) => s + centsOf(p), 0) / 100;
  const fromDay = '1 ' + new Date(NOT_PAID_FROM + '-01T00:00:00').toLocaleDateString('en-MY', { month: 'short' });

  const paidOut = useMemo(() => payments.filter(p => p.status === 'transferred' && !INBOUND_TYPES.has(p.type)), [payments]);
  const paidMonthOf = (p: Payment) => myMonth(p.transferredAt || p.createdAt);
  const paidMonths = useMemo(() => {
    const s = new Set(paidOut.map(paidMonthOf).filter(Boolean));
    s.add(nowMonth);
    return [...s].sort().reverse().slice(0, 6);
  }, [paidOut, nowMonth]); // eslint-disable-line react-hooks/exhaustive-deps
  // Which statement line paid each bill, the same way Bank check decides a line is Done.
  const statementBills = useMemo(() => {
    const accounts = ledgerAccounts.filter(a => a.id.startsWith('acct-bank-uc-'));
    const matches = new Map<string, string[]>();
    for (const b of banks) {
      const account = accounts.find(a => a.name === b.name) ?? (banks.length === 1 && accounts.length === 1 ? accounts[0] : undefined);
      if (!account) continue;
      matchLines(bankLines.filter(l => l.details.bankId === b.id), bankMoves(journalEntries, account.id)).forEach((ids, lineId) => matches.set(lineId, ids));
    }
    return billLinesFromMatches(matches, journalEntries);
  }, [banks, bankLines, journalEntries, ledgerAccounts]);
  const paidShown = useMemo(
    () => paidGroups(paidOut.filter(p => (paidMonth === 'all' || paidMonthOf(p) === paidMonth) && searchHit(p)), bankLines, statementBills),
    [paidOut, paidMonth, bankLines, statementBills, boardSearch, carMap], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const paidNow = useMemo(() => paidGroups(paidOut.filter(p => paidMonthOf(p) === nowMonth), bankLines, statementBills), [paidOut, nowMonth, bankLines, statementBills]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bills ticked in Bank check show as one payment. Without access, bills group by payee and day.
  const loadsLines = companyBankPaymentsEnabled && canSeeDocs;
  useEffect(() => {
    if (!loadsLines) return;
    let live = true;
    loadLines().then(r => { if (live) setBankLines(r.lines); }).catch(() => { /* payee-and-day grouping still works */ });
    companyBankRequest<{ banks: Bank[] }>('banks').then(r => { if (live) setBanks(r.banks ?? []); }).catch(() => { /* only the Director can list banks */ });
    return () => { live = false; };
  }, [loadsLines, tab === 'transferred']); // eslint-disable-line react-hooks/exhaustive-deps

  const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-MY', { month: 'long' });
  const tiles: Tile[] = [
    // The total still counts staff pay owed (paid on Payroll), so it is unchanged.
    { key: 'to_pay', title: 'Not paid', value: formatRM(sinceFromTotal + staffSinceFromCents / 100), note:`${unpaidSinceFrom.length.toLocaleString('en-MY')} bills since ${fromDay}, ${payeeCount} payees`, icon: 'notyet' },
    { key: 'transferred', title: `Paid in ${monthName(nowMonth)}`, value: formatRM(paidNow.reduce((s, g) => s + g.cents, 0) / 100), note: `${paidNow.length} payments, ${paidNow.reduce((s, g) => s + g.bills.length, 0)} bills`, icon: 'done' },
    ...(canSeeDocs ? [{ key: 'documents' as const, title: 'Missing a document', value: missingQ.data ? `${missingQ.data.total.toLocaleString('en-MY')} bills` : missingQ.error ? 'Open list' : '…', note: 'No invoice or no slip yet', icon: 'missing' as const }] : []),
    { key: 'to_collect', title: 'Owed to us', value: formatRM(toCollectTotal), note: `${pendingInbound.length} amounts to collect`, icon: 'owed' },
  ];
  const pickTab = (key: StatusTab) => {
    setTab(key); setSelected(new Set()); setTypeFilter(''); setMonthFilter(''); setKindPick(null); setMonthPick(null); setDeleteOnly(false);
  };

  // The pay bar: one receipt for every ticked bill.
  const selPayees = new Set(selectedPending.map(payeeKey)).size;
  const selProblem = !companyBankPaymentsEnabled ? null
    : selectedPending.length > 50 ? 'One payment can cover up to 50 bills. Untick some first.'
    : selectedPending.some(isPayroll) && selectedPending.some(p => !isPayroll(p)) ? 'Pay salary and bonuses apart from other bills.'
    : null;
  const selWarning = selPayees > 1 ? `These bills go to ${selPayees} payees. Use one receipt only if one bank transfer paid them all.` : null;
  const setMany = (ids: string[], on: boolean) => setSelected(prev => {
    const next = new Set(prev);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    return next;
  });
  const owedAge = (p: Payment) => ageDays(p.createdAt, today);

  // ── Render row ────────────────────────────────────────────────────────────────
  function PaymentRow({ p }: { p: Payment }) {
    const Icon = RECIPIENT_ICON[p.recipientType] ?? UserCircle;
    const isPending = p.status === 'pending' && !p.obligationReplaced;
    const isChecked = selected.has(p.id);
    const isInbound = INBOUND_TYPES.has(p.type);
    const hasDeleteRequest = !!p.deleteRequestedBy;
    const refundMissingBankDetails = p.type === 'customer_refund' && !p.bankName;
    const claimNeedsVendor = p.type === 'expense_claim' && p.recipientType !== 'user' && !p.recipientId;
    const unconfirmedClaim = p.type === 'expense_claim' && !p.claimConfirmedBy;

    return (
      <div className={`flex items-center gap-3 px-4 py-3 border-b border-white/[0.04] last:border-0 transition-colors ${hasDeleteRequest && isDirectorView ? 'bg-red-500/5 border-l-2 border-l-red-500/40' : isChecked ? 'bg-gold-500/5' : 'hover:bg-white/[0.02]'}`}>
        {/* Checkbox — only for pending, not for claims that still need review */}
        {isPending && !isInvestorCommission(p) && !refundMissingBankDetails && !unconfirmedClaim && !claimNeedsVendor ? (
          <button
            onClick={() => toggleSelect(p.id)}
            className={`shrink-0 w-4 h-4 rounded border transition-colors ${isChecked ? 'bg-gold-500 border-gold-500' : 'border-white/20 hover:border-gold-400/50'}`}
          >
            {isChecked && <svg viewBox="0 0 12 12" fill="none" className="w-4 h-4 -m-px"><path d="M2.5 6l2.5 2.5 4.5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-obsidian-950" /></svg>}
          </button>
        ) : (
          <div className="shrink-0 w-4" />
        )}

        {/* Recipient icon */}
        <div className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${RECIPIENT_COLORS[p.recipientType]}`}>
          <Icon size={14} />
        </div>

        {/* Info */}
        <div className="flex-1 min-w-0">
          {companyBankPaymentsEnabled && p.status === 'pending' && !p.obligationReplaced && !!p.bankPaidCents && <p className="text-[11px] text-amber-300 mb-1">{INBOUND_TYPES.has(p.type) ? 'Covered' : 'Paid'} {formatRM(p.bankPaidCents / 100)} · unpaid {formatRM(paymentBalanceCents(p) / 100)}</p>}
          {isInvestorCommission(p) && <a className="text-[11px] text-gold-400" href={`#/investor-finance?carId=${encodeURIComponent(p.carId || '')}`}>Open car bill</a>}
          {privateCompanyEvidence && !isInvestorCommission(p) && <button className="text-[11px] text-gold-400 mb-1" onClick={() => setDocumentPaymentId(p.id)}>Invoices & receipts</button>}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm text-white font-medium truncate">{p.recipientName}</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${TYPE_COLORS[p.type]}`}>
              {TYPE_LABELS[p.type]}
            </span>
          </div>
          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
            <span className="text-[11px] text-gray-500">{RECIPIENT_TYPE_LABELS[p.recipientType]}</span>
            {p.description && <span className="text-[11px] text-gray-500 truncate">· {p.description}</span>}
            {p.carId && carMap[p.carId] && (
              <span className="text-[11px] text-gray-600 truncate">· {carMap[p.carId]}</span>
            )}
            {p.bankName && (
              <span className="text-[11px] text-gray-600 hidden sm:inline">· {p.bankName} {p.accountNumber}</span>
            )}
          </div>
          {(p.status === 'transferred' || !!p.receiptUrl || (p.type === 'expense_claim' && !!p.claimConfirmedBy)) && (
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              {p.status === 'transferred' && p.transferredAt && (
                <span className="text-[10px] text-gray-600">
                  {new Date(p.transferredAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}
                </span>
              )}
              {p.type === 'expense_claim' && p.claimConfirmedBy && (
                <span className="text-[10px] text-sky-400 flex items-center gap-1">
                  <Check size={9} /> Confirmed{p.claimConfirmedAt ? ` ${new Date(p.claimConfirmedAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}` : ''}
                </span>
              )}
              {p.receiptUrl && (
                <a href={p.receiptUrl} target="_blank" rel="noopener noreferrer"
                  className="text-[10px] bg-green-500/10 text-green-400 px-1.5 py-0.5 rounded border border-green-500/20 flex items-center gap-1 hover:bg-green-500/20 transition-colors">
                  <Receipt size={9} />Receipt
                </a>
              )}
            </div>
          )}
        </div>

        {/* Amount + actions */}
        <div className="shrink-0 flex items-center gap-2">
          <div className="flex items-center gap-1">
            {isInbound && <TrendingUp size={11} className="text-emerald-400" />}
            {!isInbound && isPending && <TrendingDown size={11} className="text-red-400/60" />}
            <span className={`text-sm font-bold tabular-nums ${isPending ? (isInbound ? 'text-emerald-300' : 'text-white') : 'text-gray-400'}`}>
              {formatRM(p.amount)}
            </span>
          </div>
          {isPending ? (
            refundMissingBankDetails ? (
              <span
                title="Salesperson hasn't submitted the customer's refund bank details yet"
                className="flex items-center gap-1 text-[10px] text-amber-400 px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 whitespace-nowrap"
              >
                <Clock size={10} /> Awaiting details
              </span>
            ) : claimNeedsVendor ? (
              (isDirectorView || isAdmin) ? (
                <button
                  onClick={() => setLinkVendorTarget(p.id)}
                  title="This vendor isn't registered yet — add them in Data before this can be confirmed"
                  className="flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg border transition-colors whitespace-nowrap bg-violet-500/20 text-violet-300 border-violet-500/20 hover:bg-violet-500/30"
                >
                  <Building2 size={11} /> Register Vendor
                </button>
              ) : (
                <span
                  title="Waiting for the vendor to be registered before this can be reviewed"
                  className="flex items-center gap-1 text-[10px] text-amber-400 px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 whitespace-nowrap"
                >
                  <Clock size={10} /> Needs vendor
                </span>
              )
            ) : unconfirmedClaim ? (
              (isDirectorView || isAdmin) ? (
                <button
                  onClick={() => { setFinanceError(''); void handleConfirmClaim(p.id).catch((e) => setFinanceError(e instanceof Error ? e.message : 'Could not approve this claim.')); }}
                  title="Check the receipt matches the amount, then confirm"
                  className="flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg border transition-colors whitespace-nowrap bg-sky-500/20 text-sky-300 border-sky-500/20 hover:bg-sky-500/30"
                >
                  <Check size={11} /> Confirm
                </button>
              ) : (
                <span
                  title="Waiting for admin to check the receipt before this can be paid"
                  className="flex items-center gap-1 text-[10px] text-amber-400 px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 whitespace-nowrap"
                >
                  <Clock size={10} /> Awaiting review
                </span>
              )
            ) : (
              <button
                onClick={() => { if (isInvestorCommission(p)) { window.location.hash = '/investor-finance?carId=' + encodeURIComponent(p.carId || ''); return; } setSingleId(p.id); setTransferTarget('single'); }}
                className={`text-[11px] px-2.5 py-1 rounded-lg border transition-colors whitespace-nowrap ${
                  isInbound
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/20 hover:bg-emerald-500/30'
                    : 'bg-gold-500/20 text-gold-300 border-gold-500/20 hover:bg-gold-500/30'
                }`}
              >
                {isInvestorCommission(p) ? 'Open car bill' : isInbound ? 'Collect' : 'Transfer'}
              </button>
            )
          ) : (
            <CheckCircle2 size={14} className="text-green-400 opacity-60" />
          )}
          {/* Delete / Request Delete */}
          {p.type === 'campaign_bonus' || isInvestorCommission(p) ? null : isDirectorView && p.deleteRequestedBy ? (
            <div className="flex items-center gap-1">
              <button
                onClick={() => handleApproveDelete(p.id)}
                title="Approve deletion"
                className="p-1 rounded text-red-400 hover:bg-red-500/20 transition-colors"
              >
                <Check size={12} />
              </button>
              <button
                onClick={() => handleRejectDelete(p.id)}
                title="Reject deletion"
                className="p-1 rounded text-gray-500 hover:text-gray-300 transition-colors"
              >
                <X size={12} />
              </button>
            </div>
          ) : isAdmin ? (
            p.deleteRequestedBy ? (
              <span title="Pending director approval" className="flex items-center gap-1 text-[10px] text-amber-400 px-1.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20">
                <Clock size={10} /> Pending
              </span>
            ) : (
              <button
                onClick={() => handleRequestDelete(p.id)}
                title="Request deletion"
                className="p-1 rounded text-gray-600 hover:text-red-400 transition-colors"
              >
                <Trash2 size={12} />
              </button>
            )
          ) : isDirectorView ? (
            <button
              onClick={() => handleDelete(p.id)}
              className="p-1 rounded text-gray-600 hover:text-red-400 transition-colors"
            >
              <Trash2 size={12} />
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  // Buttons on one unpaid bill (pay it alone, approve a claim, delete) — the
  // same rules the old To Pay table had.
  function deleteControls(p: Payment) {
    const menuOpen = openRowMenuId === p.id;
    if (p.type === 'campaign_bonus' || isInvestorCommission(p)) return null;
    return (
      <>
        {isDirectorView && (
          p.deleteRequestedBy ? (
            <span className="flex items-center gap-1">
              <button onClick={() => handleApproveDelete(p.id)} title="Approve deletion" aria-label="Approve deletion" className="p-1.5 rounded text-red-400 hover:bg-red-500/20 transition-colors"><Check size={13} /></button>
              <button onClick={() => handleRejectDelete(p.id)} title="Reject deletion" aria-label="Reject deletion" className="p-1.5 rounded text-gray-500 hover:text-gray-300 transition-colors"><X size={13} /></button>
            </span>
          ) : (
            <button
              onClick={() => setOpenRowMenuId(menuOpen ? null : p.id)}
              aria-label="More"
              className={`p-1.5 rounded-lg transition-colors ${menuOpen ? 'text-white bg-white/[0.08]' : 'text-white/30 hover:text-white'}`}
            >
              <MoreVertical size={14} />
            </button>
          )
        )}
        {isAdmin && !isDirectorView && (
          p.deleteRequestedBy ? (
            <span title="Pending director approval" className="flex items-center gap-1 text-[10px] text-amber-400 px-1.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20">
              <Clock size={10} /> Pending
            </span>
          ) : (
            <button onClick={() => handleRequestDelete(p.id)} title="Request deletion" aria-label="Request deletion" className="p-1.5 rounded-lg text-white/30 hover:text-red-400 transition-colors">
              <Trash2 size={14} />
            </button>
          )
        )}
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setOpenRowMenuId(null)} />
            <div className="absolute right-0 top-9 z-20 w-36 rounded-xl bg-obsidian-800 border border-white/10 shadow-card-lg overflow-hidden">
              <button
                onClick={() => { handleDelete(p.id); setOpenRowMenuId(null); }}
                className="w-full flex items-center gap-2 px-3 py-2.5 text-xs text-white/60 hover:bg-red-500/10 hover:text-red-400 transition-colors"
              >
                <Trash2 size={12} /> Delete
              </button>
            </div>
          </>
        )}
      </>
    );
  }

  function billActions(p: Payment) {
    const refundMissingBankDetails = p.type === 'customer_refund' && !p.bankName;
    const claimNeedsVendor = p.type === 'expense_claim' && p.recipientType !== 'user' && !p.recipientId;
    const unconfirmedClaim = p.type === 'expense_claim' && !p.claimConfirmedBy;
    const pill = 'min-h-[32px] inline-flex items-center gap-1.5 text-xs font-semibold px-3 rounded-full whitespace-nowrap transition-colors';
    return (
      <>
        {refundMissingBankDetails ? null : claimNeedsVendor ? (
          (isDirectorView || isAdmin) ? (
            <button onClick={() => setLinkVendorTarget(p.id)} title="This vendor isn't registered yet — add them in Data before this can be confirmed" className={`${pill} text-violet-200 bg-violet-500/20 border border-violet-500/30 hover:bg-violet-500/30`}>
              <Building2 size={12} /> Register vendor
            </button>
          ) : null
        ) : unconfirmedClaim ? (
          (isDirectorView || isAdmin) ? (
            <button onClick={() => { setFinanceError(''); void handleConfirmClaim(p.id).catch((e) => setFinanceError(e instanceof Error ? e.message : 'Could not approve this claim.')); }} title="Check the receipt matches the amount, then confirm" className={`${pill} text-sky-200 bg-sky-500/20 border border-sky-500/30 hover:bg-sky-500/30`}>
              <Check size={12} /> Confirm
            </button>
          ) : null
        ) : isInvestorCommission(p) ? (
          <a href={`#/investor-finance?carId=${encodeURIComponent(p.carId || '')}`} className={`${pill} text-gold-300 border border-gold-500/30 hover:bg-gold-500/10`}>Open car bill</a>
        ) : (
          <button onClick={() => { setSingleId(p.id); setTransferTarget('single'); }} className={`${pill} text-gold-200 border border-gold-500/40 hover:bg-gold-500/15`}>
            <ArrowUpRight size={12} /> Pay
          </button>
        )}
        {deleteControls(p)}
      </>
    );
  }

  function owedActions(p: Payment) {
    return (
      <>
        <button
          onClick={() => {
            if (p.type === 'loan_disbursement') setCollectingDisbursementId(p.id);
            else { setSingleId(p.id); setTransferTarget('single'); }
          }}
          className="min-h-[36px] inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 rounded-full text-obsidian-950 whitespace-nowrap hover:opacity-90"
          style={{ background: '#7FB3E6' }}
        >
          <ArrowDownLeft size={12} /> Money came in
        </button>
        {isDirectorView && deleteControls(p)}
      </>
    );
  }

  const transferPayments = transferTarget === 'batch' ? selectedPending : singleId ? payments.filter(p => p.id === singleId) : [];
  const transferTotal = transferPayments.reduce((s, p) => s + p.amount, 0);

  return (
    <div className={embedded ? 'pb-10' : 'min-h-screen bg-obsidian-950 pb-32'}>
      {financeError && <p role="alert" className="text-sm text-red-400 p-4">{financeError}</p>}
      {/* Header */}
      <div className={embedded ? 'mb-1' : 'bg-obsidian-950 border-b border-white/[0.06]'}>
        <div className={embedded ? 'pb-3' : 'px-4 pt-4 pb-3'}>
          {!embedded && (
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Wallet size={18} className="text-gold-400" />
                <h1 className="font-display text-white font-semibold text-base tracking-wide">Payments</h1>
              </div>
              <button
                onClick={() => setShowAdd(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gold-gradient text-obsidian-950 text-xs font-bold shadow-gold-sm hover:opacity-90 active:scale-95 transition-all"
              >
                <Plus size={13} />
                Add
              </button>
            </div>
          )}

          {/* The four tiles are the main switch */}
          <BillsTiles tiles={tiles} active={tab} onPick={(k: TileKey) => pickTab(k)} />

          {/* Less-used lists */}
          <div className="flex flex-wrap gap-1.5 mb-3">
            <Chip on={tab === 'refund_claims'} onClick={() => pickTab('refund_claims')}>Refund claims{pendingRefundClaims.length ? ` ${pendingRefundClaims.length}` : ''}</Chip>
            <Chip on={tab === 'expense_claims'} onClick={() => pickTab('expense_claims')}>Expense claims{pendingExpenseClaims.length ? ` ${pendingExpenseClaims.length}` : ''}</Chip>
            <Chip on={tab === 'all'} onClick={() => pickTab('all')}>All bills</Chip>
          </div>

          {(tab === 'transferred' || tab === 'to_collect') && (
            <div className="relative sm:w-72 mb-1">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search payee, car or what for"
                aria-label="Search"
                className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-obsidian-800/60 border border-white/[0.08] text-white text-sm placeholder-gray-500 focus:outline-none focus:border-gold-500/40"
              />
            </div>
          )}

          {/* Filters */}
          {(tab === 'refund_claims' || tab === 'expense_claims' || tab === 'all') && (
          <div className="flex gap-2">
            {/* Search */}
            <div className="relative flex-1">
              <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search recipient..."
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-obsidian-800/60 border border-white/[0.06] text-white text-xs placeholder-gray-600 focus:outline-none focus:border-gold-500/30 transition-colors"
              />
            </div>
            {/* Type filter */}
            <div className="relative">
              <button
                onClick={() => setShowTypeDropdown(v => !v)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-obsidian-800/60 border border-white/[0.06] text-xs text-gray-300 hover:text-white transition-colors whitespace-nowrap"
              >
                <DollarSign size={11} className="text-gray-500" />
                {typeFilter ? TYPE_LABELS[typeFilter] : 'All Types'}
                <ChevronDown size={11} className="text-gray-500" />
              </button>
              {showTypeDropdown && (
                <div className="absolute right-0 top-full mt-1 w-44 rounded-xl bg-obsidian-800 border border-white/[0.08] shadow-card-lg overflow-hidden z-50">
                  {[{ value: '' as const, label: 'All Types' },
                    ...Object.entries(TYPE_LABELS).map(([v, l]) => ({ value: v as PaymentType, label: l }))
                  ].map(opt => (
                    <button
                      key={opt.value}
                      onClick={() => { setTypeFilter(opt.value as PaymentType | ''); setShowTypeDropdown(false); }}
                      className={`w-full text-left px-3 py-2 text-xs transition-colors ${typeFilter === opt.value ? 'text-gold-300 bg-gold-500/10' : 'text-gray-300 hover:bg-white/[0.05]'}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {/* Month filter */}
            <input
              type="month"
              value={monthFilter}
              onChange={e => setMonthFilter(e.target.value)}
              className="px-2 py-2 rounded-lg bg-obsidian-800/60 border border-white/[0.06] text-xs text-gray-300 focus:outline-none focus:border-gold-500/30 transition-colors w-[110px]"
            />
          </div>
          )}
        </div>
      </div>

      {/* Delete-request banner for directors */}
      {isDirectorView && payments.some(p => p.deleteRequestedBy) && (
        <div className="px-4 pt-3">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 mb-1">
            <AlertTriangle size={13} className="text-red-400 shrink-0" />
            <p className="flex-1 text-xs text-red-300 font-medium">
              {payments.filter(p => p.deleteRequestedBy).length} {payments.filter(p => p.deleteRequestedBy).length === 1 ? 'bill' : 'bills'} waiting for you to approve deleting{deleteOnly ? '. Tick ✓ to delete or ✕ to keep.' : ''}
            </p>
            <button
              type="button"
              aria-pressed={deleteOnly}
              onClick={() => { if (deleteOnly) { pickTab('to_pay'); } else { pickTab('all'); setDeleteOnly(true); } }}
              className="min-h-[32px] px-3 rounded-lg border border-red-400/40 text-xs text-red-200 hover:bg-red-500/15"
            >
              {deleteOnly ? 'Back to bills' : 'Show them'}
            </button>
          </div>
        </div>
      )}

      {/* List */}
      <div className={`px-4 pt-3 ${tab === 'to_collect' ? 'relative' : ''}`}>
        {tab === 'to_collect' && (
          <>
            {/* Ambient wash — gives the glass cards below something to actually
                refract. Flat backgrounds make backdrop-blur invisible; this is
                what turns it from "translucent rectangle" into real glass. */}
            <div className="absolute -top-16 left-[8%] w-[420px] h-[420px] rounded-full pointer-events-none opacity-[0.10] -z-10" style={{ background: 'radial-gradient(circle, #EAB820 0%, transparent 70%)', filter: 'blur(90px)' }} />
            <div className="absolute top-40 right-[5%] w-[380px] h-[380px] rounded-full pointer-events-none opacity-[0.08] -z-10" style={{ background: 'radial-gradient(circle, #34D399 0%, transparent 70%)', filter: 'blur(100px)' }} />
          </>
        )}

        {tab === 'to_collect' && staleDisbursements.length > 0 && (
          <div
            className="relative overflow-hidden rounded-[22px] p-5 mb-4 flex items-center gap-4 flex-wrap"
            style={{
              background: 'linear-gradient(160deg, rgba(251,191,36,0.07) 0%, rgba(255,255,255,0.02) 100%)',
              backdropFilter: 'blur(24px) saturate(160%)', WebkitBackdropFilter: 'blur(24px) saturate(160%)',
              border: '1px solid rgba(251,191,36,0.2)',
              boxShadow: '0 8px 32px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.06)',
            }}
          >
            <div className="shrink-0 w-11 h-11 rounded-2xl flex items-center justify-center text-amber-300"
              style={{ background: 'radial-gradient(circle at 30% 30%, rgba(251,191,36,0.2), rgba(251,191,36,0.04))', border: '1px solid rgba(251,191,36,0.22)' }}>
              <RefreshCw size={17} strokeWidth={1.5} className={syncingDisbursements ? 'animate-spin' : ''} />
            </div>
            <div className="flex-1 min-w-[200px]">
              <p className="text-white text-sm font-medium">
                {staleDisbursements.length} disbursement{staleDisbursements.length === 1 ? '' : 's'} already received on the car, not yet marked collected here
              </p>
              <p className="text-white/40 text-xs mt-0.5">These fell out of sync before the fix — sync them to mark all as Collected.</p>
            </div>
            <button
              onClick={handleSyncDisbursements}
              disabled={syncingDisbursements}
              className="shrink-0 flex items-center gap-1.5 text-xs font-semibold px-4 py-2.5 rounded-full text-obsidian-950 transition-all hover:scale-[1.02] active:scale-95 disabled:opacity-50"
              style={{ background: 'linear-gradient(135deg, #FDE68A 0%, #F7D96A 40%, #EAB820 100%)', boxShadow: '0 4px 16px rgba(234,184,32,0.3)' }}
            >
              {syncingDisbursements ? 'Syncing…' : `Sync ${staleDisbursements.length}`}
            </button>
          </div>
        )}

        {tab === 'documents' ? <MissingDocuments /> : tab === 'to_pay' ? (
          <>
            <UnpaidByMonth buckets={buckets} active={monthPick} onPick={setMonthPick} currentMonth={nowMonth} from={NOT_PAID_FROM} older={olderUnpaid} />
            <KindFilters search={search} onSearch={setSearch} bills={unpaidInView} kind={kindPick} onKind={setKindPick} />
            {staffUnpaidCents > 0 && <a href="#/payroll" className="flex items-center justify-between gap-3 rounded-2xl border border-[#EAB820]/30 bg-[#EAB820]/[0.06] px-4 py-3 mb-3 min-h-[48px]" aria-label="Staff pay is on Payroll"><span className="text-sm text-white">Staff pay <span className="text-gray-400">· on payslips</span></span><span className="flex items-center gap-3"><span className="text-sm text-white tabular-nums">{formatRM(staffUnpaidCents / 100)}</span><span className="text-sm font-semibold text-[#EAB820]">Payroll →</span></span></a>}
            <PayeeList groups={unpaidGroups} selected={selected} onSetMany={setMany} actions={billActions} h={billHelpers} />
            {selectedPending.length > 0 && <div className="h-40" aria-hidden />}
          </>
        ) : tab === 'transferred' ? (
          <PaidView
            groups={paidShown}
            months={paidMonths}
            month={paidMonth}
            onMonth={setPaidMonth}
            h={{ ...billHelpers, centsOf: paidCents }}
            top={companyBankPaymentsEnabled && currentUser?.role === 'director' ? <div className="sm:max-w-xs"><CompanyBankMonth key={currentUser.id} actorId={currentUser.id} payments={payments} /></div> : undefined}
          />
        ) : tab === 'to_collect' ? (
          <OwedList
            items={filtered}
            ageOf={owedAge}
            kindOf={p => TYPE_LABELS[p.type]}
            actions={owedActions}
            selected={companyBankPaymentsEnabled ? undefined : selected}
            onToggle={companyBankPaymentsEnabled ? undefined : toggleSelect}
            h={billHelpers}
          />
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3">
            <Wallet size={40} className="text-gray-700" />
            <p className="text-gray-500 text-sm">No payments found</p>
            {tab === 'refund_claims' && (
              <p className="text-gray-600 text-xs text-center max-w-xs">
                Claims appear once a salesperson submits the customer's refund bank details on a loan deal with money owed back.
              </p>
            )}
            {tab === 'expense_claims' && (
              <p className="text-gray-600 text-xs text-center max-w-xs">
                Claims appear here once staff submit a petrol/bill receipt from the Claims page.
              </p>
            )}
          </div>
        ) : (
          <div className="rounded-xl overflow-hidden border border-white/[0.06] bg-obsidian-900/40">
            {/* Select-all bar for pending tabs */}
            {(tab === 'refund_claims' || tab === 'expense_claims') && filtered.some(p => p.status === 'pending' && !p.obligationReplaced) && (
              <div className="flex items-center gap-3 px-4 py-2.5 border-b border-white/[0.06] bg-obsidian-800/40">
                <button
                  onClick={selectAll}
                  className="text-[11px] text-gray-400 hover:text-white transition-colors"
                >
                  {selected.size > 0 ? `${selected.size} selected` : 'Select all'}
                </button>
                {selected.size > 0 && (
                  <>
                    <span className="text-gray-600 text-[11px]">·</span>
                    <span className="text-[11px] text-gold-400 font-medium">{formatRM(selectedTotal)}</span>
                    <button
                      onClick={() => setSelected(new Set())}
                      className="ml-auto text-[11px] text-gray-500 hover:text-white transition-colors"
                    >
                      Clear
                    </button>
                  </>
                )}
              </div>
            )}
            {filtered.map(p => <PaymentRow key={p.id} p={p} />)}
          </div>
        )}
      </div>

      {/* Pay bar: one receipt for every ticked bill */}
      {tab === 'to_pay' && selectedPending.length > 0 && (
        <SelectionBar
          bills={selectedPending}
          cents={selectedPending.reduce((sum, p) => sum + centsOf(p), 0)}
          onClear={() => setSelected(new Set())}
          onPay={() => setTransferTarget('batch')}
          onAttach={() => setShowBulkAttach(true)}
          problem={selProblem}
          warning={selWarning}
          payLabel={selectedPending.length === 1 ? 'Pay this bill' : 'Pay with one receipt'}
        />
      )}

      {/* Batch transfer bar */}
      {tab !== 'to_pay' && selectedPending.length > 0 && (
        <div className="fixed bottom-20 left-0 right-0 z-40 px-4">
          <div className="rounded-xl bg-obsidian-800 border border-gold-500/30 shadow-card-lg p-3 flex items-center gap-3">
            <div className="flex-1">
              <p className="text-sm font-bold text-white">{selectedPending.length} selected</p>
              <p className="text-xs text-gray-400">{formatRM(selectedTotal)} total</p>
            </div>
            <button
              onClick={() => setShowBulkAttach(true)}
              className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-obsidian-700/60 border border-white/[0.08] text-gray-300 text-sm font-medium hover:text-white hover:border-gold-500/30 active:scale-95 transition-all"
            >
              <Camera size={15} />
              Attach Bills
            </button>
            <button
              onClick={() => setTransferTarget('batch')}
              className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-gold-gradient text-obsidian-950 text-sm font-bold shadow-gold-sm hover:opacity-90 active:scale-95 transition-all"
            >
              {tab === 'to_collect' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
              {tab === 'to_collect' ? 'Collect All' : 'Transfer All'}
            </button>
          </div>
        </div>
      )}

      <details className="px-4 mt-8">
        <summary className="cursor-pointer text-xs text-[#8C8679] hover:text-white w-fit">Repair tools</summary>
        <div className="mt-2 max-w-md rounded-xl border border-amber-500/20 bg-amber-500/[0.04] p-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-white">Add missing bills from old data</p>
            <p className="text-[11px] text-[#ABA597]">Only for old repairs or deals that never got a bill.</p>
          </div>
          <button
            onClick={handleBackfill}
            disabled={backfilling}
            className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-obsidian-700/60 border border-white/[0.08] text-xs text-gray-300 hover:text-white hover:border-gold-500/30 transition-colors disabled:opacity-40"
          >
            <RefreshCw size={11} className={backfilling ? 'animate-spin' : ''} />
            {backfilling ? '...' : backfillResult !== null ? `+${backfillResult}` : 'Run'}
          </button>
        </div>
      </details>

      {/* Bulk attach bills modal */}
      {showBulkAttach && (
        <BulkAttachReceiptsModal
          payments={selectedPending}
          onConfirm={handleBulkAttach}
          onClose={() => setShowBulkAttach(false)}
        />
      )}

      {/* Transfer modal */}
      {tab === 'expense_claims' && import.meta.env.VITE_INVESTOR_FINANCE === '1' && (isDirectorView || isAdmin) && <InvestorClaimsPanel />}
      {documentPaymentId && <CompanyPaymentDocuments paymentId={documentPaymentId} onClose={() => setDocumentPaymentId(null)} />}
      {transferTarget && (companyBankPaymentsEnabled && currentUser && transferPayments.length > 0 && transferPayments.every(p => !INBOUND_TYPES.has(p.type)) ? <CompanyBankPaymentDialog key={currentUser.id + ":" + transferPayments.map(p => p.id).sort().join(",")} actorId={currentUser.id} payments={transferPayments} onClose={() => { setTransferTarget(null); setSingleId(null); setSelected(new Set()); }} /> : companyBankPaymentsEnabled && currentUser && transferPayments.length === 1 && (['customer_collection', 'loan_disbursement','supplier_credit_collection'].includes(transferPayments[0].type) || transferPayments[0].type==='consignment_collection' && cars.some(c=>c.id===transferPayments[0].carId&&(c.consignmentFinanceOpen||!!c.outgoingConsignment))) ? <CompanyBankReceiptDialog key={currentUser.id + ':' + transferPayments[0].id} actorId={currentUser.id} payment={transferPayments[0]} onClose={() => { setTransferTarget(null); setSingleId(null); setSelected(new Set()); }} /> : companyBankPaymentsEnabled && transferPayments.some(p => INBOUND_TYPES.has(p.type)) ? <Modal isOpen title="Record money received" onClose={() => { setTransferTarget(null); setSingleId(null); }}><p className="text-sm text-gray-300">{transferPayments.some(p => p.type === 'consignment_collection') ? 'This dealer collection needs its separate settlement workflow.' : 'Choose one cash or bank-loan receipt at a time.'}</p></Modal> : <TransferModal
          paymentIds={transferPayments.map((p) => p.id)}
          count={transferPayments.length}
          totalAmount={transferTotal}
          isCollect={transferTarget === 'single' && singleId ? INBOUND_TYPES.has(payments.find(p => p.id === singleId)?.type ?? 'repair') : false}
          onConfirm={handleTransfer}
          onClose={() => { setTransferTarget(null); setSingleId(null); }}
        />
      )}

      {/* Collect a loan disbursement — shows the deal it's attached to first */}
      {collectingDisbursementId && (() => {
        const payment = payments.find(p => p.id === collectingDisbursementId);
        const car = payment?.carId ? cars.find(c => c.id === payment.carId) : undefined;
        if (!payment || !car || !currentUser) { setCollectingDisbursementId(null); return null; }
        if (companyBankPaymentsEnabled && !car.investorFunded && (!car.consignment || car.consignmentFinanceOpen) && !car.outgoingConsignment) return <CompanyBankReceiptDialog key={currentUser.id + ':' + payment.id} payment={payment} actorId={currentUser.id} onClose={() => setCollectingDisbursementId(null)} />;
        const wo = customers.find(c => c.interestedCarId === car.id && c.loanWorkOrder)?.loanWorkOrder;
        const dealInfo = wo ? {
          bank: wo.bank,
          sellingPrice: wo.sellingPrice ?? 0,
          discount: wo.discount ?? 0,
          insurance: wo.insurance ?? 0,
          bankProduct: wo.bankProduct ?? 0,
          additionalTotal: (wo.additionalItems ?? []).reduce((s, i) => s + (i.amount || 0), 0),
          bookingFee: wo.bookingFee ?? 0,
          loanAmount: wo.loanAmount ?? 0,
        } : null;
        return (
          <DisbursementCollectModal
            payment={payment}
            car={car}
            dealInfo={dealInfo}
            currentUserId={currentUser.id}
            onClose={() => setCollectingDisbursementId(null)}
            updateCar={updateCar}
            payments={payments}
            addPayment={addPayment}
            updatePayment={updatePayment}
            ledgerAccounts={ledgerAccounts}
            addLedgerAccount={addLedgerAccount}
            journalEntries={journalEntries}
            addJournalEntry={addJournalEntry}
            voidJournalEntry={voidJournalEntry}
          />
        );
      })()}

      {/* Link claim to a registered vendor */}
      <Modal isOpen={!!linkVendorTarget} onClose={() => { setLinkVendorTarget(null); setVendorQuery(''); }} title="Register Vendor" maxWidth="max-w-sm">
        <div className="space-y-3">
          <p className="text-gray-400 text-xs">
            Pick the workshop or merchant this bill is going to. Not on the list yet? Add them in Data first, then come back here.
          </p>
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              autoFocus
              value={vendorQuery}
              onChange={(e) => setVendorQuery(e.target.value)}
              placeholder="Search workshops & merchants..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-obsidian-800/60 border border-white/[0.08] text-white text-sm placeholder-gray-600 focus:outline-none focus:border-gold-500/40 transition-colors"
            />
          </div>
          <div className="max-h-64 overflow-y-auto rounded-lg border border-white/[0.06] divide-y divide-white/[0.05]">
            {filteredVendors.length === 0 ? (
              <p className="px-3 py-3 text-xs text-gray-600 text-center">No matching workshop or merchant — add them in Data first.</p>
            ) : (
              filteredVendors.map((v) => (
                <button
                  key={`${v.kind}-${v.id}`}
                  onClick={() => handleLinkVendor(v)}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-white/[0.05] transition-colors"
                >
                  {v.kind === 'workshop' ? <Wrench size={13} className="text-orange-400 shrink-0" /> : <Receipt size={13} className="text-pink-400 shrink-0" />}
                  <span className="flex-1 text-sm text-gray-200 truncate">{v.name}</span>
                  {!v.bankName && <span className="shrink-0 text-[10px] text-amber-400">no bank details</span>}
                </button>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* Add payment modal */}
      {showAdd && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/85 backdrop-blur-sm" onClick={() => setShowAdd(false)} />
          <div className="relative w-full max-w-sm glass-panel shadow-card-lg rounded-xl overflow-hidden max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="absolute top-0 left-0 right-0 h-[2px] rounded-t-xl bg-gold-gradient opacity-80" />
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
              <h3 className="text-sm font-semibold text-white">Add Payment Entry</h3>
              <button onClick={() => setShowAdd(false)} className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-obsidian-500/60 transition-colors">
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              {/* Type */}
              <div>
                <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">Payment Type <span className="text-red-400">*</span></label>
                <select
                  value={addForm.type}
                  onChange={e => setAddForm(f => ({ ...f, type: e.target.value as PaymentType }))}
                  className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm focus:outline-none focus:border-gold-500/50 transition-colors"
                >
                  <option value="">Select type…</option>
                  {Object.entries(TYPE_LABELS).filter(([v])=>v!=='campaign_bonus').map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              {/* Recipient type */}
              <div>
                <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">Recipient Type <span className="text-red-400">*</span></label>
                <select
                  value={addForm.recipientType}
                  onChange={e => setAddForm(f => ({ ...f, recipientType: e.target.value as RecipientType, recipientId: '' }))}
                  className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm focus:outline-none focus:border-gold-500/50 transition-colors"
                >
                  <option value="">Select recipient type…</option>
                  {Object.entries(RECIPIENT_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              {/* Recipient */}
              {addForm.recipientType && (
                <div>
                  <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">Recipient <span className="text-red-400">*</span></label>
                  <select
                    value={addForm.recipientId}
                    onChange={e => setAddForm(f => ({ ...f, recipientId: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm focus:outline-none focus:border-gold-500/50 transition-colors"
                  >
                    <option value="">Select recipient…</option>
                    {recipientOptions(addForm.recipientType).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </div>
              )}
              {/* Bank preview */}
              {addForm.recipientId && (() => {
                const opts = recipientOptions(addForm.recipientType);
                const rec = opts.find(o => o.id === addForm.recipientId);
                if (!rec?.bankName) return null;
                return (
                  <div className="rounded-lg bg-obsidian-700/30 border border-white/[0.06] px-3 py-2.5 flex items-center gap-2">
                    <CreditCard size={12} className="text-gold-400 shrink-0" />
                    <div className="text-xs text-gray-300">
                      <span className="font-medium">{rec.bankName}</span>
                      {rec.accountNumber && <span className="text-gray-500"> · {rec.accountNumber}</span>}
                      {rec.accountHolder && <span className="text-gray-500 block text-[11px]">{rec.accountHolder}</span>}
                    </div>
                  </div>
                );
              })()}
              {/* Amount */}
              <div>
                <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">Amount (RM) <span className="text-red-400">*</span></label>
                <input
                  type="number"
                  value={addForm.amount}
                  onChange={e => setAddForm(f => ({ ...f, amount: e.target.value }))}
                  placeholder="0.00"
                  min="0"
                  step="0.01"
                  className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm placeholder-gray-500 focus:outline-none focus:border-gold-500/50 transition-colors"
                />
              </div>
              {/* Description */}
              <div>
                <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">Description</label>
                <input
                  value={addForm.description}
                  onChange={e => setAddForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="e.g. June commission for Proton Saga"
                  className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm placeholder-gray-500 focus:outline-none focus:border-gold-500/50 transition-colors"
                />
              </div>
              {/* Car (optional) */}
              <div>
                <label className="text-[11px] text-gray-400 font-medium uppercase tracking-wider block mb-1.5">Link to Car (optional)</label>
                <select
                  value={addForm.carId}
                  onChange={e => setAddForm(f => ({ ...f, carId: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-obsidian-700/40 border border-white/[0.08] text-white text-sm focus:outline-none focus:border-gold-500/50 transition-colors"
                >
                  <option value="">None</option>
                  {cars.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.make} {c.model} {c.carPlate ? `(${c.carPlate})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <button
                onClick={handleAdd}
                disabled={!addForm.type || !addForm.recipientType || !addForm.recipientId || !addForm.amount || addSaving}
                className="w-full py-2.5 rounded-lg bg-gold-gradient text-obsidian-950 text-sm font-bold shadow-gold-sm hover:opacity-90 active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {addSaving ? 'Adding...' : 'Add Payment Entry'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
