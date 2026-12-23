import type { CompanyBankSave } from '../lib/companyBankPayments';
import { garageSessionRequest, secureGarageLoginEnabled } from '../lib/garageSession';
import { mergeLegacyIdentity } from '../utils/garageIdentity';
import { mergeBonusRows, type BonusPayrollSnapshot } from '../utils/campaignPayroll';
import { bonusCampaignRequest } from '../lib/bonusCampaigns';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { supabase } from '../lib/supabase';
import { financeFrom } from '../lib/privateFinance';
import { forgetQueries } from '../lib/investorFinance';
import { privateFinanceCacheJson } from '../utils/privateFinanceCache';
import { applyStaffPayFixes, staffPayFixes } from '../lib/staffPayFollowsCar';
import { applySpotterStep, introChanged, introducerBillPlan, introLockProblem, spotChanged, spotterBillPlan, spotterLockProblem } from '../lib/spotterBill';
import { payrollLockProblem, type DirectorAmounts, type DirectorFee, type PayrollMonth } from '../utils/payrollMonth';
import { carInDateOnLeavingComingSoon } from '../utils/generatePayments';
import { User, Car, RepairJob, Quotation, Instruction, Customer, TestDrive, PersonalReminder, Dealer, Workshop, Supplier, Merchant, ClaimCategory, LedgerAccount, JournalEntry, JournalLine, MiscCost, ExternalSalesman, Banker, LoanCase, LoanCaseDocument, LoanCaseActivity, Payment, AppNotification, InvestorTransaction, Shipment, CarMovement, KanbanColumn, Payslip, BankStatementUpload, BankTransaction } from '../types';
import { sendPush } from '../utils/sendPush';
import { bankHasBankerPortal } from '../lib/loanBankNotifications';
import { hashPassword, verifyPassword } from '../utils/password';

// ── Notification helpers ─────────────────────────────────────────────────────
const dirIds      = (users: User[]) => users.filter(u => u.role === 'director').map(u => u.id);
const mechIds     = (users: User[]) => users.filter(u => u.role === 'mechanic').map(u => u.id);
const adminIds    = (users: User[]) => users.filter(u => u.role === 'admin').map(u => u.id);
const mgmtIds     = (users: User[]) => users.filter(u => u.role === 'director' || u.role === 'shareholder' || u.role === 'admin').map(u => u.id);
function instrRecipients(i: Instruction, users: User[]): string[] {
  if (i.toType === 'all') return users.filter(u => u.id !== i.fromId).map(u => u.id);
  if (i.toType === 'department') {
    const role = i.toDepartment === 'salesman' ? 'salesperson' : 'mechanic';
    return users.filter(u => u.role === role).map(u => u.id);
  }
  return i.toIds ?? [];
}
const SCHED_KEY = 'autodream-sched-notif-date';
// Once per day per user per device. Daily reminders are only ever sent to the
// user whose device this is (see loadAll), so each person gets one copy a day
// instead of one copy from every staff member's phone that opened the app.
function scheduledNotifAllowed(userId: string): boolean {
  const today = new Date().toDateString();
  const key = `${SCHED_KEY}:${userId}`;
  try {
    if (localStorage.getItem(key) === today) return false;
    localStorage.setItem(key, today);
  } catch { /* storage blocked — still send */ }
  return true;
}

async function confirmFinanceWrite(query: PromiseLike<any>): Promise<any> {
  const result=await query;
  if(result.error)throw new Error(result.error.message || 'The finance change was not saved.');
  return result;
}

// Runs query-producing thunks with at most `concurrency` in flight at once, instead of
// all at once. loadAll's data is now cached locally and rendered before this ever runs
// (see the persist config below), so nothing is waiting on this anymore — it's a
// background refresh. The project's compute tier has a small connection limit and has
// been observed hitting multi-minute statement timeouts under bursty concurrent load,
// so there's no upside left to firing all ~26 queries in one wave.
//
// This is a worker-pool, NOT fixed sequential chunks — each of the `concurrency` lanes
// pulls the next thunk as soon as it's free. A first version used sequential chunks
// (wait for a whole group of N to finish before starting the next N), which meant one
// query hitting a multi-minute timeout blocked every later chunk from even starting —
// journal_entries/loan_case_activity/loan_case_documents/payments happened to land in
// later chunks behind cars/loan_cases, which are the queries most often hit by the
// timeout, so loan case and accounting data was the most visibly delayed. With a pool,
// a stuck query only ties up its own lane; the other lanes keep pulling independently.
async function runBatched<T>(thunks: (() => PromiseLike<T>)[], concurrency: number): Promise<T[]> {
  const results: T[] = new Array(thunks.length);
  let next = 0;
  async function lane() {
    while (next < thunks.length) {
      const i = next++;
      results[i] = await thunks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, thunks.length) }, lane));
  return results;
}

// PostgREST caps an unbounded `select` at its configured max rows (1000 on this project)
// and returns exactly that many with no error and no signal more rows exist. Once a table
// crosses the cap, rows past it are silently dropped from every fetch — e.g. a document
// upload that writes to the DB fine but never appears in the app because the array it
// would've landed in was already full. Every full-table load needs paging past that limit.
// `.order('id', ...)` is appended as a stable tie-breaker so page boundaries are
// deterministic even when a query already orders by a non-unique column (date, created_at).
const PAGE_SIZE = 1000;
// The full load now running, and for whom (a different account starts its own).
let loadAllRunning: { promise: Promise<void>; owner: string } | null = null;
async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>
): Promise<{ data: T[] | null; error: any }> {
  let all: T[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) return { data: all.length ? all : null, error };
    if (!data || data.length === 0) break;
    all = all.concat(data);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return { data: all, error: null };
}

interface StoreState {
  currentUser: User | null;
  users: User[];
  cars: Car[];
  repairs: RepairJob[];
  quotations: Quotation[];
  instructions: Instruction[];
  customers: Customer[];
  testDrives: TestDrive[];
  personalReminders: PersonalReminder[];
  kanbanColumns: KanbanColumn[];
  dealers: Dealer[];
  workshops: Workshop[];
  suppliers: Supplier[];
  merchants: Merchant[];
  claimCategories: ClaimCategory[];
  ledgerAccounts: LedgerAccount[];
  journalEntries: JournalEntry[];
  externalSalesmen: ExternalSalesman[];
  bankers: Banker[];
  shipments: Shipment[];
  carMovements: CarMovement[];
  loanCases: LoanCase[];
  loanCaseDocuments: LoanCaseDocument[];
  loanCaseActivities: LoanCaseActivity[];
  viewPreference: Record<string, 'grid' | 'list' | 'board'>;
  notifications: AppNotification[];
  bankerOpenCaseId: string | null;
  loaded: boolean;
  phase2Loaded: boolean;
  /** Payments and the books were freshly loaded this session (never true from the saved copy). Anything that creates bills or books entries waits for it. */
  financeLoaded: boolean;
  lastFetched: number | null;

  // Init
  loadAll: (force?: boolean) => Promise<void>;

  // Auth
  login: (username: string, password: string) => Promise<boolean>;
  logout: (options?:{revokeSession?:boolean}) => Promise<void>;

  // Cars
  addCar: (car: Car) => Promise<void>;
  updateCar: (id: string, car: Partial<Car>) => Promise<void>;
  deleteCar: (id: string) => Promise<void>;

  // Repairs
  // record: an old, finished job keyed in afterwards: never moves the car or alerts
  // the workshop, and fails loudly so no bill is made without its repair.
  addRepair: (repair: RepairJob, opts?: { record?: boolean }) => Promise<void>;
  updateRepair: (id: string, repair: Partial<RepairJob>) => Promise<void>;
  applySavedInvestorRepair: (actorId:string,row:any)=>void;
  deleteRepair: (id: string) => Promise<void>;

  // Quotations
  addQuotation: (quotation: Quotation) => Promise<void>;
  updateQuotation: (id: string, quotation: Partial<Quotation>) => Promise<void>;
  deleteQuotation: (id: string) => Promise<void>;

  // Instructions
  addInstruction: (instruction: Instruction) => Promise<void>;
  updateInstruction: (id: string, instruction: Partial<Instruction>) => Promise<void>;
  deleteInstruction: (id: string) => Promise<void>;

  // Users
  addUser: (user: User) => Promise<void>;
  updateUser: (id: string, user: Partial<User>) => Promise<void>;
  deleteUser: (id: string) => Promise<void>;

  // Customers
  addCustomer: (customer: Customer) => Promise<void>;
  updateCustomer: (id: string, customer: Partial<Customer>) => Promise<void>;
  deleteCustomer: (id: string) => Promise<void>;

  // Test Drives
  addTestDrive: (testDrive: TestDrive) => Promise<void>;
  updateTestDrive: (id: string, testDrive: Partial<TestDrive>) => Promise<void>;
  deleteTestDrive: (id: string) => Promise<void>;

  // Personal Reminders
  addPersonalReminder: (reminder: PersonalReminder) => Promise<void>;
  updatePersonalReminder: (id: string, reminder: Partial<PersonalReminder>) => Promise<void>;
  deletePersonalReminder: (id: string) => Promise<void>;

  // Personal Kanban columns (Leads/Cash/Loan board)
  addKanbanColumn: (column: KanbanColumn) => Promise<void>;
  updateKanbanColumn: (id: string, patch: Partial<KanbanColumn>) => Promise<void>;
  deleteKanbanColumn: (id: string) => Promise<void>;
  // Directors don't carry their own board — this loads (read-only) another
  // user's personal kanban columns into state so a director can browse a
  // salesperson's board without that board being shipped to every client by default.
  loadKanbanColumnsForUser: (userId: string) => Promise<void>;

  // Dealers
  addDealer: (dealer: Dealer) => Promise<void>;
  updateDealer: (id: string, updates: Partial<Dealer>) => Promise<void>;
  deleteDealer: (id: string) => Promise<void>;

  // Workshops
  addWorkshop: (workshop: Workshop) => Promise<void>;
  updateWorkshop: (id: string, updates: Partial<Workshop>) => Promise<void>;
  deleteWorkshop: (id: string) => Promise<void>;

  // Suppliers
  addSupplier: (supplier: Supplier) => Promise<void>;
  deleteSupplier: (id: string) => Promise<void>;

  // Merchants
  addMerchant: (merchant: Merchant) => Promise<boolean>;
  setMiscCostShop: (carId: string, miscId: string, shop: string) => Promise<void>;
  applyTallyPay: (actor: string, saved: { payments?: Record<string, unknown>[]; journals?: Record<string, unknown>[]; cars?: { id: string; misc_costs: unknown }[] }) => void;
  updateMerchant: (id: string, updates: Partial<Merchant>) => Promise<void>;
  deleteMerchant: (id: string) => Promise<void>;

  // Claim categories
  addClaimCategory: (category: ClaimCategory) => Promise<void>;
  deleteClaimCategory: (id: string) => Promise<void>;

  // Chart of Accounts
  addLedgerAccount: (account: LedgerAccount) => Promise<void>;
  deleteLedgerAccount: (id: string) => Promise<void>;

  // General Ledger
  addJournalEntry: (entry: JournalEntry) => Promise<void>;
  batchAddJournalEntries: (entries: JournalEntry[]) => Promise<void>;
  voidJournalEntry: (id: string, voidedBy: string, reason: string) => Promise<void>;
  restoreJournalEntry: (id: string) => Promise<void>;

  // Payments
  payments: Payment[];
  addPayment: (payment: Payment) => Promise<void>;
  batchAddPayments: (payments: Payment[]) => Promise<void>;
  applyBonusPayrollPosting: (actor: string, snapshot: BonusPayrollSnapshot) => void;
  applyCompanyBankPayment: (actor: string, saved: Pick<CompanyBankSave, 'payments' | 'journals'> & { car?: Record<string, unknown>; repairs?: Record<string, unknown>[] }) => void;
  updatePayment: (id: string, updates: Partial<Payment>) => Promise<void>;
  deletePayment: (id: string) => Promise<void>;

  // Bank statement reconciliation
  bankStatementUploads: BankStatementUpload[];
  bankTransactions: BankTransaction[];
  addBankStatementUpload: (upload: BankStatementUpload) => Promise<void>;
  updateBankStatementUpload: (id: string, updates: Partial<BankStatementUpload>) => Promise<void>;
  addBankTransactions: (txns: BankTransaction[]) => Promise<void>;
  updateBankTransaction: (id: string, updates: Partial<BankTransaction>) => Promise<void>;

  // External Salesmen
  addExternalSalesman: (s: ExternalSalesman) => Promise<string>;
  updateExternalSalesman: (id: string, s: Partial<ExternalSalesman>) => Promise<void>;
  deleteExternalSalesman: (id: string) => Promise<void>;

  // Bankers
  addBanker: (b: Banker) => Promise<void>;
  updateBanker: (id: string, b: Partial<Banker>) => Promise<void>;
  deleteBanker: (id: string) => Promise<void>;

  // Car Movements
  addCarMovement: (m: CarMovement) => Promise<void>;

  // Shipments
  addShipment: (s: Shipment) => Promise<void>;
  updateShipment: (id: string, s: Partial<Shipment>) => Promise<void>;
  deleteShipment: (id: string) => Promise<void>;

  // Loan Cases
  addLoanCase: (loanCase: LoanCase) => Promise<void>;
  updateLoanCase: (id: string, updates: Partial<LoanCase>) => Promise<void>;
  addLoanCaseActivity: (activity: LoanCaseActivity) => Promise<void>;
  addLoanCaseDocument: (doc: LoanCaseDocument) => Promise<void>;
  deleteLoanCaseDocument: (id: string) => Promise<void>;

  // Misc Costs
  addMiscCost: (carId: string, misc: MiscCost) => Promise<boolean>;
  deleteMiscCost: (carId: string, miscId: string) => Promise<boolean>;

  // View preference
  setViewPreference: (userId: string, page: string, view: 'grid' | 'list' | 'board') => void;

  // Investor Transactions
  investorTransactions: InvestorTransaction[];
  addInvestorTransaction: (txn: InvestorTransaction) => Promise<void>;
  updateInvestorTransaction: (id: string, updates: Partial<InvestorTransaction>) => Promise<void>;

  // Payslips — immutable once generated, no update/delete
  payslips: Payslip[];
  addPayslip: (p: Payslip) => Promise<void>;
  updatePayslip: (p: Payslip) => Promise<void>;

  // Payroll months saved by "Confirm payroll". A saved month is locked.
  // Private, so never kept on the device; loaded fresh for Director and shareholders.
  payrollMonths: PayrollMonth[];
  payrollMonthsReady: boolean;
  loadPayrollMonths: () => Promise<boolean>;
  lockPayrollMonth: (m: PayrollMonth) => Promise<void>;
  unlockPayrollMonth: (month: string) => Promise<void>;
  directorFees: DirectorFee[];
  saveDirectorFee: (month: string, userId: string, amounts: DirectorAmounts) => Promise<void>;
  setDirectorFeeConfirmed: (month: string, userId: string, links: { paymentId: string | null; allowancePaymentId: string | null } | false) => Promise<void>;
  deletePayslip: (id: string) => Promise<void>;

  // Notifications
  markNotificationsReadByRef: (referenceId: string) => Promise<void>;
  markNotificationReadById: (id: string) => Promise<void>;
  setBankerOpenCaseId: (id: string | null) => void;
  toastQueue: AppNotification[];
  drainToastQueue: () => void;
}

// Supabase realtime can send JSONB columns as serialized strings instead of parsed objects.
// This helper handles both so REST and realtime payloads work the same way.
// Adds or removes ONE car cost inside the database (uc_car_misc_cost_add /
// uc_car_misc_cost_remove), against the list as it is right now. Writing the
// whole list from this device's copy could wipe out a cost someone else had
// just added, leaving its bill behind. Falls back to read-then-write while the
// database functions are not installed. Returns the car's list after the
// change, or null when nothing was saved.
async function saveCarCost(carId: string, change: { add: MiscCost } | { remove: string }): Promise<MiscCost[] | null> {
  const rpc = 'add' in change
    ? await supabase.rpc('uc_car_misc_cost_add', { p_car_id: carId, p_misc: change.add })
    : await supabase.rpc('uc_car_misc_cost_remove', { p_car_id: carId, p_misc_id: change.remove });
  if (!rpc.error) return parseJsonField<MiscCost[]>(rpc.data) ?? [];
  // P0001 is the database saying no on purpose (a bad cost, no such car, a locked bill).
  // Anything else (function missing, not allowed): fall back so costs can still be saved.
  if (rpc.error.code === 'P0001') { console.error('Saving a car cost failed:', rpc.error.message); return null; }
  console.warn('Car cost function unavailable, saving the careful way:', rpc.error.message);
  const latest = await supabase.from('cars').select('misc_costs').eq('id', carId).single();
  if (latest.error) { console.error('Saving a car cost failed:', latest.error.message); return null; }
  const current = parseJsonField<MiscCost[]>(latest.data?.misc_costs) ?? [];
  const next = 'add' in change
    ? (current.some((m) => m.id === change.add.id) ? current : [...current, change.add])
    : current.filter((m) => m.id !== change.remove);
  const { error } = await supabase.from('cars').update({ misc_costs: next }).eq('id', carId);
  if (error) { console.error('Saving a car cost failed:', error.message); return null; }
  return next;
}

function parseJsonField<T>(v: any): T | undefined {
  if (v == null) return undefined;
  if (typeof v === 'string') { try { return JSON.parse(v) as T; } catch { return undefined; } }
  return v as T;
}

// Map snake_case DB row to camelCase Car
// The introducer columns exist only once SQL 20261222020000 is run. Until then a car save must not send them.
let introducerColumnsLive = false;
function rowToCar(r: any): Car {
  if (r && 'introducer_type' in r) introducerColumnsLive = true;
  return {
    isRecon: r.is_recon ?? false,
    investorFunded: r.investor_funded === true,
    companyPurchaseRecorded: r.company_purchase_recorded === true,
    consignmentFinanceOpen: r.consignment_finance_open === true,
    consignmentSettlement: r.consignment_settlement ?? undefined,
    salesCommission: r.sales_commission ?? undefined,
    id: r.id,
    make: r.make ?? '',
    model: r.model ?? '',
    variant: r.variant,
    year: r.year,
    carPlate: r.car_plate,
    colour: r.colour ?? '',
    mileage: r.mileage,
    condition: r.condition,
    purchasePrice: r.purchase_price,
    sellingPrice: r.selling_price,
    transmission: r.transmission,
    status: r.status,
    photo: r.photo,
    photos: parseJsonField<string[]>(r.photos) ?? [],
    greenCard: r.green_card,
    thumbprintDone: r.thumbprint_done,
    intakeComplete: r.intake_complete,
    assignedSalesperson: r.assigned_salesperson,
    dateAdded: r.date_added,
    notes: r.notes,
    currentLocation: r.current_location,
    checklistItems: parseJsonField<any[]>(r.checklist_items) ?? [],
    photoTakenBy: parseJsonField<string[]>(r.photo_taken_by) ?? [],
    loanSubmissions: parseJsonField<any[]>(r.loan_submissions) ?? [],
    finalDeal: parseJsonField(r.final_deal),
    deliveryPhoto: r.delivery_photo,
    deliveryCollected: r.delivery_collected,
    consignment: parseJsonField(r.consignment),
    outgoingConsignment: parseJsonField(r.outgoing_consignment),
    moneyReceived: r.money_received ?? undefined,
    priceFloor: r.price_floor ?? undefined,
    isStaffSale: r.is_staff_sale ?? false,
    waiveCommission: r.waive_commission ?? false,
    commissionCreditedEarly: r.commission_credited_early ?? false,
    commissionCreditedMonth: r.commission_credited_month ?? undefined,
    sourceCreditedMonth: r.source_credited_month ?? undefined,
    commissionSettledOutside: r.commission_settled_outside === true,
    miscCosts: parseJsonField<any[]>(r.misc_costs) ?? [],
    investorId: r.investor_id ?? undefined,
    investorSplit: r.investor_split ?? undefined,
    sourceSalesman: r.source_salesman ?? undefined,
    sourceType: r.source_type ?? undefined,
    externalSalesmanId: r.external_salesman_id ?? undefined,
    sourceSalesmanId: r.source_salesman_id ?? undefined,
    sourceCommission: r.source_commission == null ? undefined : Number(r.source_commission), // numeric column: may arrive as text
    intakeCommission: r.intake_commission ?? undefined,
    introducerType: r.introducer_type ?? undefined,
    introducerUserId: r.introducer_user_id ?? undefined,
    introducerAgentId: r.introducer_agent_id ?? undefined,
    introducerCommission: r.introducer_commission == null ? undefined : Number(r.introducer_commission),
    carInDate: r.car_in_date ?? undefined,
    disbursementAmount: r.disbursement_amount ?? undefined,
    disbursementDate: r.disbursement_date ?? undefined,
    disbursementStatus: r.disbursement_status ?? undefined,
    disbursementExpectedAmount: r.disbursement_expected_amount ?? undefined,
    disbursementCharges: r.disbursement_charges ?? undefined,
    comingSoonType: r.coming_soon_type ?? undefined,
    tradeInSourceCarId: r.trade_in_source_car_id ?? undefined,
    shipmentId: r.shipment_id ?? undefined,
    panelDealerId: r.panel_dealer_id ?? undefined,
    panelChargeAmount: r.panel_charge_amount ?? undefined,
    sellerThumbprintSaved: r.seller_thumbprint_saved ?? false,
    dealProgress: parseJsonField<any>(r.deal_progress) ?? undefined,
    collectionReceiptUrl: r.collection_receipt_url ?? undefined,
    dealReceiptUrl: r.deal_receipt_url ?? undefined,
    dealReceiptGeneratedAt: r.deal_receipt_generated_at ?? undefined,
    settlementAmount: r.settlement_amount ?? undefined,
    settlementRecipient: r.settlement_recipient ?? undefined,
  };
}

function rowToExternalSalesman(r: any): ExternalSalesman {
  return {
    id: r.id,
    name: r.name,
    ic: r.ic ?? undefined,
    phone: r.phone ?? undefined,
    email: r.email ?? undefined,
    bank: r.bank ?? undefined,
    bankAccount: r.bank_account ?? undefined,
    notes: r.notes ?? undefined,
    createdAt: r.created_at,
  };
}

function externalSalesmanToRow(s: Partial<ExternalSalesman>) {
  const row: any = {};
  if (s.id !== undefined) row.id = s.id;
  if (s.name !== undefined) row.name = s.name;
  if (s.ic !== undefined) row.ic = s.ic;
  if (s.phone !== undefined) row.phone = s.phone;
  if (s.email !== undefined) row.email = s.email;
  if (s.bank !== undefined) row.bank = s.bank;
  if (s.bankAccount !== undefined) row.bank_account = s.bankAccount;
  if (s.notes !== undefined) row.notes = s.notes;
  if (s.createdAt !== undefined) row.created_at = s.createdAt;
  return row;
}

function rowToWorkshop(r: any): Workshop {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone ?? undefined,
    speciality: r.speciality ?? undefined,
    bankName: r.bank_name ?? undefined,
    bankAccountNumber: r.bank_account_number ?? undefined,
    bankAccountHolder: r.bank_account_holder ?? undefined,
    paymentTerms: r.payment_terms ?? undefined,
    companyDocPath: r.company_doc_path ?? undefined,
    companyDocName: r.company_doc_name ?? undefined,
    deleteRequestedBy: r.delete_requested_by ?? undefined,
    deleteRequestedAt: r.delete_requested_at ?? undefined,
  };
}

// The dealers table uses snake_case bank columns, like workshops.
function rowToDealer(r: any): Dealer {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone ?? undefined,
    bankName: r.bank_name ?? undefined,
    bankAccountNumber: r.bank_account_number ?? undefined,
    bankAccountHolder: r.bank_account_holder ?? undefined,
  };
}

function dealerToRow(d: Partial<Dealer>) {
  const row: any = {};
  if ('id' in d) row.id = d.id;
  if ('name' in d) row.name = d.name;
  if ('phone' in d) row.phone = d.phone ?? null;
  if ('bankName' in d) row.bank_name = d.bankName ?? null;
  if ('bankAccountNumber' in d) row.bank_account_number = d.bankAccountNumber ?? null;
  if ('bankAccountHolder' in d) row.bank_account_holder = d.bankAccountHolder ?? null;
  return row;
}

function workshopToRow(w: Partial<Workshop>) {
  // Use `in` rather than `!== undefined` so callers can explicitly clear a field
  // by passing `undefined` (e.g. rejecting a delete request nulls deleteRequestedBy) —
  // a strict undefined check can't tell "clear this" apart from "field not touched".
  const row: any = {};
  if ('id' in w) row.id = w.id;
  if ('name' in w) row.name = w.name;
  if ('phone' in w) row.phone = w.phone ?? null;
  if ('speciality' in w) row.speciality = w.speciality ?? null;
  if ('bankName' in w) row.bank_name = w.bankName ?? null;
  if ('bankAccountNumber' in w) row.bank_account_number = w.bankAccountNumber ?? null;
  if ('bankAccountHolder' in w) row.bank_account_holder = w.bankAccountHolder ?? null;
  if ('paymentTerms' in w) row.payment_terms = w.paymentTerms ?? null;
  if ('companyDocPath' in w) row.company_doc_path = w.companyDocPath ?? null;
  if ('companyDocName' in w) row.company_doc_name = w.companyDocName ?? null;
  if ('deleteRequestedBy' in w) row.delete_requested_by = w.deleteRequestedBy ?? null;
  if ('deleteRequestedAt' in w) row.delete_requested_at = w.deleteRequestedAt ?? null;
  return row;
}

function rowToLedgerAccount(r: any): LedgerAccount {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    investorTagged: r.investor_tagged ?? undefined,
    notes: r.notes ?? undefined,
  };
}
function ledgerAccountToRow(a: Partial<LedgerAccount>) {
  const row: any = {};
  if ('id' in a) row.id = a.id;
  if ('name' in a) row.name = a.name;
  if ('type' in a) row.type = a.type;
  if ('investorTagged' in a) row.investor_tagged = a.investorTagged ?? null;
  if ('notes' in a) row.notes = a.notes ?? null;
  return row;
}

function rowToJournalEntry(r: any): JournalEntry {
  return {
    id: r.id,
    date: r.date,
    description: r.description,
    lines: parseJsonField<JournalLine[]>(r.lines) ?? [],
    sourceType: r.source_type ?? undefined,
    sourceId: r.source_id ?? undefined,
    carId: r.car_id ?? undefined,
    createdBy: r.created_by ?? undefined,
    createdAt: r.created_at,
    voided: r.voided ?? undefined,
    voidedBy: r.voided_by ?? undefined,
    voidedAt: r.voided_at ?? undefined,
    voidReason: r.void_reason ?? undefined,
  };
}
function journalEntryToRow(e: Partial<JournalEntry>) {
  const row: any = {};
  if ('id' in e) row.id = e.id;
  if ('date' in e) row.date = e.date;
  if ('description' in e) row.description = e.description;
  if ('lines' in e) row.lines = e.lines;
  if ('sourceType' in e) row.source_type = e.sourceType ?? null;
  if ('sourceId' in e) row.source_id = e.sourceId ?? null;
  if ('carId' in e) row.car_id = e.carId ?? null;
  if ('createdBy' in e) row.created_by = e.createdBy ?? null;
  if ('createdAt' in e) row.created_at = e.createdAt;
  if ('voided' in e) row.voided = e.voided ?? null;
  if ('voidedBy' in e) row.voided_by = e.voidedBy ?? null;
  if ('voidedAt' in e) row.voided_at = e.voidedAt ?? null;
  if ('voidReason' in e) row.void_reason = e.voidReason ?? null;
  return row;
}

function rowToBanker(r: any): Banker {
  return {
    id: r.id,
    name: r.name,
    bank: r.bank,
    phone: r.phone ?? undefined,
    email: r.email ?? undefined,
    notes: r.notes ?? undefined,
    userId: r.user_id ?? undefined,
    createdAt: r.created_at,
  };
}

function bankerToRow(b: Partial<Banker>) {
  const row: any = {};
  if (b.id !== undefined) row.id = b.id;
  if (b.name !== undefined) row.name = b.name;
  if (b.bank !== undefined) row.bank = b.bank;
  if (b.phone !== undefined) row.phone = b.phone;
  if (b.email !== undefined) row.email = b.email;
  if (b.notes !== undefined) row.notes = b.notes;
  if (b.userId !== undefined) row.user_id = b.userId;
  if (b.createdAt !== undefined) row.created_at = b.createdAt;
  return row;
}

function rowToCarMovement(r: any): CarMovement {
  return {
    id: r.id,
    carId: r.car_id ?? undefined,
    carPlate: r.car_plate,
    type: r.type,
    userId: r.user_id,
    userName: r.user_name,
    reason: r.reason ?? undefined,
    notes: r.notes ?? undefined,
    destinationType: r.destination_type ?? undefined,
    destinationName: r.destination_name ?? undefined,
    createdAt: r.created_at,
  };
}

function rowToShipment(r: any): Shipment {
  return {
    id: r.id,
    vesselName: r.vessel_name,
    shippingLine: r.shipping_line ?? undefined,
    originPort: r.origin_port,
    destinationPort: r.destination_port,
    etd: r.etd,
    eta: r.eta,
    freightCost: r.freight_cost ?? undefined,
    paymentStatus: r.payment_status,
    notes: r.notes ?? undefined,
    createdAt: r.created_at,
  };
}

function shipmentToRow(s: Partial<Shipment>) {
  const row: any = {};
  if (s.id !== undefined) row.id = s.id;
  if (s.vesselName !== undefined) row.vessel_name = s.vesselName;
  if (s.shippingLine !== undefined) row.shipping_line = s.shippingLine;
  if (s.originPort !== undefined) row.origin_port = s.originPort;
  if (s.destinationPort !== undefined) row.destination_port = s.destinationPort;
  if (s.etd !== undefined) row.etd = s.etd;
  if (s.eta !== undefined) row.eta = s.eta;
  if (s.freightCost !== undefined) row.freight_cost = s.freightCost;
  if (s.paymentStatus !== undefined) row.payment_status = s.paymentStatus;
  if (s.notes !== undefined) row.notes = s.notes;
  if (s.createdAt !== undefined) row.created_at = s.createdAt;
  return row;
}

export function carToRow(c: Partial<Car>) {
  const row: any = {};
  if (c.isRecon !== undefined) row.is_recon = c.isRecon;
  if ('salesCommission' in c) row.sales_commission = c.salesCommission ?? null;
  if (c.id !== undefined) row.id = c.id;
  if (c.make !== undefined) row.make = c.make;
  if (c.model !== undefined) row.model = c.model;
  if (c.variant !== undefined) row.variant = c.variant;
  if (c.year !== undefined) row.year = c.year;
  if (c.carPlate !== undefined) row.car_plate = c.carPlate;
  if (c.colour !== undefined) row.colour = c.colour;
  if (c.mileage !== undefined) row.mileage = c.mileage;
  if (c.condition !== undefined) row.condition = c.condition;
  if (c.purchasePrice !== undefined) row.purchase_price = c.purchasePrice;
  if (c.sellingPrice !== undefined) row.selling_price = c.sellingPrice;
  if (c.transmission !== undefined) row.transmission = c.transmission;
  if (c.status !== undefined) row.status = c.status;
  if (c.photo !== undefined) row.photo = c.photo;
  if (c.photos !== undefined) row.photos = c.photos;
  if (c.greenCard !== undefined) row.green_card = c.greenCard;
  if (c.thumbprintDone !== undefined) row.thumbprint_done = c.thumbprintDone;
  if (c.intakeComplete !== undefined) row.intake_complete = c.intakeComplete;
  if (c.assignedSalesperson !== undefined) row.assigned_salesperson = c.assignedSalesperson;
  if (c.dateAdded !== undefined) row.date_added = c.dateAdded;
  if (c.notes !== undefined) row.notes = c.notes;
  if (c.currentLocation !== undefined) row.current_location = c.currentLocation;
  if (c.checklistItems !== undefined) row.checklist_items = c.checklistItems;
  if (c.photoTakenBy !== undefined) row.photo_taken_by = c.photoTakenBy;
  if (c.loanSubmissions !== undefined) row.loan_submissions = c.loanSubmissions;
  if ('finalDeal' in c) row.final_deal = c.finalDeal ?? null;
  if (c.deliveryPhoto !== undefined) row.delivery_photo = c.deliveryPhoto;
  if (c.deliveryCollected !== undefined) row.delivery_collected = c.deliveryCollected;
  if ('consignment' in c) row.consignment = c.consignment ?? null;
  if ('outgoingConsignment' in c) row.outgoing_consignment = c.outgoingConsignment ?? null;
  if ('moneyReceived' in c) row.money_received = c.moneyReceived ?? null;
  if (c.priceFloor !== undefined) row.price_floor = c.priceFloor;
  if ('isStaffSale' in c) row.is_staff_sale = c.isStaffSale ?? false;
  if ('waiveCommission' in c) row.waive_commission = c.waiveCommission ?? false;
  if ('commissionCreditedEarly' in c) row.commission_credited_early = c.commissionCreditedEarly ?? false;
  if ('commissionCreditedMonth' in c) row.commission_credited_month = c.commissionCreditedMonth ?? null;
  // Sent only when set (empty string clears), so other car saves never need the column.
  if (c.sourceCreditedMonth !== undefined) row.source_credited_month = c.sourceCreditedMonth || null;
  if (c.miscCosts !== undefined) row.misc_costs = c.miscCosts;
  if (c.investorId !== undefined) row.investor_id = c.investorId;
  if (c.investorSplit !== undefined) row.investor_split = c.investorSplit;
  if ('sourceSalesman' in c) row.source_salesman = c.sourceSalesman ?? null; // cleared in the form = cleared in the database
  if ('sourceType' in c) row.source_type = c.sourceType ?? null; // cleared in the form = cleared in the database
  if ('externalSalesmanId' in c) row.external_salesman_id = c.externalSalesmanId ?? null; // cleared in the form = cleared in the database
  if ('sourceSalesmanId' in c) row.source_salesman_id = c.sourceSalesmanId ?? null; // cleared in the form = cleared in the database
  if ('sourceCommission' in c) row.source_commission = c.sourceCommission ?? null; // cleared in the form = cleared in the database
  if ('intakeCommission' in c) row.intake_commission = c.intakeCommission ?? null; // cleared in the form = cleared in the database
  const introSet = c.introducerType != null || c.introducerUserId != null || c.introducerAgentId != null || c.introducerCommission != null;
  if (introducerColumnsLive || introSet) {
    if ('introducerType' in c) row.introducer_type = c.introducerType ?? null;
    if ('introducerUserId' in c) row.introducer_user_id = c.introducerUserId ?? null;
    if ('introducerAgentId' in c) row.introducer_agent_id = c.introducerAgentId ?? null;
    if ('introducerCommission' in c) row.introducer_commission = c.introducerCommission ?? null;
  }
  if (c.carInDate !== undefined) row.car_in_date = c.carInDate;
  if (c.disbursementAmount !== undefined) row.disbursement_amount = c.disbursementAmount;
  if (c.disbursementDate !== undefined) row.disbursement_date = c.disbursementDate;
  if (c.disbursementStatus !== undefined) row.disbursement_status = c.disbursementStatus;
  if (c.disbursementExpectedAmount !== undefined) row.disbursement_expected_amount = c.disbursementExpectedAmount;
  if (c.disbursementCharges !== undefined) row.disbursement_charges = c.disbursementCharges;
  if (c.comingSoonType !== undefined) row.coming_soon_type = c.comingSoonType;
  if (c.tradeInSourceCarId !== undefined) row.trade_in_source_car_id = c.tradeInSourceCarId;
  if ('shipmentId' in c) row.shipment_id = c.shipmentId ?? null;
  if (c.panelDealerId !== undefined) row.panel_dealer_id = c.panelDealerId;
  if (c.panelChargeAmount !== undefined) row.panel_charge_amount = c.panelChargeAmount;
  if (c.sellerThumbprintSaved !== undefined) row.seller_thumbprint_saved = c.sellerThumbprintSaved;
  if ('dealProgress' in c) row.deal_progress = c.dealProgress ?? null;
  if (c.collectionReceiptUrl !== undefined) row.collection_receipt_url = c.collectionReceiptUrl;
  if (c.dealReceiptUrl !== undefined) row.deal_receipt_url = c.dealReceiptUrl;
  if (c.dealReceiptGeneratedAt !== undefined) row.deal_receipt_generated_at = c.dealReceiptGeneratedAt;
  if (c.settlementAmount !== undefined) row.settlement_amount = c.settlementAmount;
  if (c.settlementRecipient !== undefined) row.settlement_recipient = c.settlementRecipient;
  return row;
}

function rowToRepair(r: any): RepairJob {
  return {
    id: r.id,
    carId: r.car_id,
    typeOfRepair: r.type_of_repair,
    parts: r.parts ?? [],
    labourCost: r.labour_cost,
    totalCost: r.total_cost,
    status: r.status,
    location: r.location,
    receiptPhoto: r.receipt_photo,
    actualCost: r.actual_cost,
    completedAt: r.completed_at,
    notes: r.notes,
    createdAt: r.created_at,
    sentBy: r.sent_by ?? undefined,
    collectedAt: r.collected_at ?? undefined,
    collectedPhoto: r.collected_photo ?? undefined,
  };
}

function repairToRow(r: Partial<RepairJob>) {
  const row: any = {};
  if (r.id !== undefined) row.id = r.id;
  if (r.carId !== undefined) row.car_id = r.carId;
  if (r.typeOfRepair !== undefined) row.type_of_repair = r.typeOfRepair;
  if (r.parts !== undefined) row.parts = r.parts;
  if (r.labourCost !== undefined) row.labour_cost = r.labourCost;
  if (r.totalCost !== undefined) row.total_cost = r.totalCost;
  if (r.status !== undefined) row.status = r.status;
  if (r.location !== undefined) row.location = r.location;
  if (r.receiptPhoto !== undefined) row.receipt_photo = r.receiptPhoto;
  if (r.actualCost !== undefined) row.actual_cost = r.actualCost;
  if (r.completedAt !== undefined) row.completed_at = r.completedAt;
  if (r.notes !== undefined) row.notes = r.notes;
  if (r.createdAt !== undefined) row.created_at = r.createdAt;
  if (r.sentBy !== undefined) row.sent_by = r.sentBy;
  if (r.collectedAt !== undefined) row.collected_at = r.collectedAt;
  if (r.collectedPhoto !== undefined) row.collected_photo = r.collectedPhoto;
  return row;
}

function rowToQuotation(r: any): Quotation {
  return {
    id: r.id,
    type: r.type,
    contactName: r.contact_name,
    phone: r.phone,
    make: r.make,
    model: r.model,
    year: r.year,
    mileage: r.mileage,
    offeredPrice: r.offered_price,
    expiryDate: r.expiry_date,
    status: r.status,
    photo: r.photo,
    notes: r.notes,
    createdAt: r.created_at,
  };
}

function quotationToRow(q: Partial<Quotation>) {
  const row: any = {};
  if (q.id !== undefined) row.id = q.id;
  if (q.type !== undefined) row.type = q.type;
  if (q.contactName !== undefined) row.contact_name = q.contactName;
  if (q.phone !== undefined) row.phone = q.phone;
  if (q.make !== undefined) row.make = q.make;
  if (q.model !== undefined) row.model = q.model;
  if (q.year !== undefined) row.year = q.year;
  if (q.mileage !== undefined) row.mileage = q.mileage;
  if (q.offeredPrice !== undefined) row.offered_price = q.offeredPrice;
  if (q.expiryDate !== undefined) row.expiry_date = q.expiryDate;
  if (q.status !== undefined) row.status = q.status;
  if (q.photo !== undefined) row.photo = q.photo;
  if (q.notes !== undefined) row.notes = q.notes;
  if (q.createdAt !== undefined) row.created_at = q.createdAt;
  return row;
}

function rowToInstruction(r: any): Instruction {
  return {
    id: r.id,
    type: r.type,
    fromId: r.from_id,
    toType: r.to_type,
    toDepartment: r.to_department,
    toIds: r.to_ids ?? [],
    title: r.title,
    message: r.message,
    status: r.status,
    requestCategory: r.request_category,
    requestTarget: r.request_target,
    amount: r.amount,
    createdAt: r.created_at,
  };
}

function instructionToRow(i: Partial<Instruction>) {
  const row: any = {};
  if (i.id !== undefined) row.id = i.id;
  if (i.type !== undefined) row.type = i.type;
  if (i.fromId !== undefined) row.from_id = i.fromId;
  if (i.toType !== undefined) row.to_type = i.toType;
  if (i.toDepartment !== undefined) row.to_department = i.toDepartment;
  if (i.toIds !== undefined) row.to_ids = i.toIds;
  if (i.title !== undefined) row.title = i.title;
  if (i.message !== undefined) row.message = i.message;
  if (i.status !== undefined) row.status = i.status;
  if (i.requestCategory !== undefined) row.request_category = i.requestCategory;
  if (i.requestTarget !== undefined) row.request_target = i.requestTarget;
  if (i.amount !== undefined) row.amount = i.amount;
  if (i.createdAt !== undefined) row.created_at = i.createdAt;
  return row;
}

function rowToCustomer(r: any): Customer {
  return {
    id: r.id,
    name: r.name,
    ic: r.ic,
    phone: r.phone,
    email: r.email,
    employer: r.employer,
    monthlySalary: r.monthly_salary,
    source: r.source,
    leadStatus: r.lead_status,
    interestedCarId: r.interested_car_id,
    assignedSalesId: r.assigned_sales_id,
    notes: r.notes,
    followUpDate: r.follow_up_date,
    dealPrice: r.deal_price,
    loanStatus: r.loan_status,
    loanBankSubmitted: r.loan_bank_submitted,
    loanApplications: r.loan_applications ?? [],
    followUpRemark: r.follow_up_remark ?? undefined,
    tradeIn: r.trade_in ?? undefined,
    cashWorkOrder: r.cash_work_order ?? undefined,
    loanWorkOrder: r.loan_work_order ?? undefined,
    loanOrder: parseJsonField(r.loan_order),
    delivered: r.delivered ?? false,
    deliveredAt: r.delivered_at ?? undefined,
    deliveryPhoto: r.delivery_photo_customer ?? undefined,
    postSaleChecklist: r.post_sale_checklist ?? undefined,
    lastActionAt: r.last_action_at ?? undefined,
    isDead: r.is_dead ?? false,
    deadAt: r.dead_at ?? undefined,
    isTrashed: r.is_trashed ?? false,
    trashedAt: r.trashed_at ?? undefined,
    commission: r.commission ?? undefined,
    dealType: r.deal_type ?? undefined,
    bookingFee: r.booking_fee ?? undefined,
    bookingFeeReceiptUrl: r.booking_fee_receipt_url ?? undefined,
    bookingFeeRecordedAt: r.booking_fee_recorded_at ?? undefined,
    bookingFeeLocked: r.booking_fee_locked ?? undefined,
    bookingFeeDepositReceiptUrl: r.booking_fee_deposit_receipt_url ?? undefined,
    bookingFeeClaimed: r.booking_fee_claimed ?? undefined,
    createdAt: r.created_at,
  };
}

function customerToRow(c: Partial<Customer>) {
  const row: any = {};
  if (c.id !== undefined) row.id = c.id;
  if (c.name !== undefined) row.name = c.name;
  if (c.ic !== undefined) row.ic = c.ic;
  if (c.phone !== undefined) row.phone = c.phone;
  if (c.email !== undefined) row.email = c.email;
  if (c.employer !== undefined) row.employer = c.employer;
  if (c.monthlySalary !== undefined) row.monthly_salary = c.monthlySalary;
  if (c.source !== undefined) row.source = c.source;
  if (c.leadStatus !== undefined) row.lead_status = c.leadStatus;
  if (c.interestedCarId !== undefined) row.interested_car_id = c.interestedCarId;
  if (c.assignedSalesId !== undefined) row.assigned_sales_id = c.assignedSalesId;
  if (c.notes !== undefined) row.notes = c.notes;
  if (c.followUpDate !== undefined) row.follow_up_date = c.followUpDate;
  if (c.dealPrice !== undefined) row.deal_price = c.dealPrice;
  if (c.loanStatus !== undefined) row.loan_status = c.loanStatus;
  if (c.loanBankSubmitted !== undefined) row.loan_bank_submitted = c.loanBankSubmitted;
  if (c.loanApplications !== undefined) row.loan_applications = c.loanApplications;
  if (c.followUpRemark !== undefined) row.follow_up_remark = c.followUpRemark;
  if (c.tradeIn !== undefined) row.trade_in = c.tradeIn;
  if (c.cashWorkOrder !== undefined) row.cash_work_order = c.cashWorkOrder;
  if (c.loanWorkOrder !== undefined) row.loan_work_order = c.loanWorkOrder;
  if (c.loanOrder !== undefined) row.loan_order = c.loanOrder;
  if (c.delivered !== undefined) row.delivered = c.delivered;
  if (c.deliveredAt !== undefined) row.delivered_at = c.deliveredAt;
  if (c.deliveryPhoto !== undefined) row.delivery_photo_customer = c.deliveryPhoto;
  if (c.postSaleChecklist !== undefined) row.post_sale_checklist = c.postSaleChecklist;
  if (c.lastActionAt !== undefined) row.last_action_at = c.lastActionAt;
  if (c.isDead !== undefined) row.is_dead = c.isDead;
  if (c.deadAt !== undefined) row.dead_at = c.deadAt;
  if (c.isTrashed !== undefined) row.is_trashed = c.isTrashed;
  if (c.trashedAt !== undefined) row.trashed_at = c.trashedAt;
  if (c.commission !== undefined) row.commission = c.commission;
  if (c.dealType !== undefined) row.deal_type = c.dealType;
  if (c.bookingFee !== undefined) row.booking_fee = c.bookingFee;
  if (c.bookingFeeReceiptUrl !== undefined) row.booking_fee_receipt_url = c.bookingFeeReceiptUrl;
  if (c.bookingFeeRecordedAt !== undefined) row.booking_fee_recorded_at = c.bookingFeeRecordedAt;
  if (c.bookingFeeLocked !== undefined) row.booking_fee_locked = c.bookingFeeLocked;
  if (c.bookingFeeDepositReceiptUrl !== undefined) row.booking_fee_deposit_receipt_url = c.bookingFeeDepositReceiptUrl;
  if (c.bookingFeeClaimed !== undefined) row.booking_fee_claimed = c.bookingFeeClaimed;
  if (c.createdAt !== undefined) row.created_at = c.createdAt;
  return row;
}

function rowToTestDrive(r: any): TestDrive {
  return {
    id: r.id,
    customerId: r.customer_id,
    carId: r.car_id,
    scheduledAt: r.scheduled_at,
    status: r.status,
    notes: r.notes,
    salesId: r.sales_id,
    createdAt: r.created_at,
  };
}

function testDriveToRow(t: Partial<TestDrive>) {
  const row: any = {};
  if (t.id !== undefined) row.id = t.id;
  if (t.customerId !== undefined) row.customer_id = t.customerId;
  if (t.carId !== undefined) row.car_id = t.carId;
  if (t.scheduledAt !== undefined) row.scheduled_at = t.scheduledAt;
  if (t.status !== undefined) row.status = t.status;
  if (t.notes !== undefined) row.notes = t.notes;
  if (t.salesId !== undefined) row.sales_id = t.salesId;
  if (t.createdAt !== undefined) row.created_at = t.createdAt;
  return row;
}

function rowToUser(r: any): User {
  return {
    id: r.id,
    name: r.name,
    username: r.username,
    password: r.password,
    role: r.role,
    businessAccess: r.business_access ?? 'used_car',
    phone: r.phone,
    monthlyTarget: r.monthly_target,
    carsInMonth: r.cars_in_month,
    employmentType: r.employment_type ?? undefined,
    basicSalary: r.basic_salary ?? undefined,
    allowance: r.allowance ?? undefined,
    salaryIncrement: r.salary_increment ?? undefined,
    temporaryBoost: r.temporary_boost ?? undefined,
    temporaryBoostUntil: r.temporary_boost_until ?? undefined,
    statutoryDeductions: r.statutory_deductions ?? undefined,
    employeeId: r.employee_id ?? undefined,
    department: r.department ?? undefined,
    joiningDate: r.joining_date ?? undefined,
    capitalAmount: r.capital_amount ?? undefined,
    banks: r.banks ?? [],
    avatar: r.avatar ?? undefined,
    position: r.position ?? undefined,
    bio: r.bio ?? undefined,
    email: r.email ?? undefined,
    whatsapp: r.whatsapp ?? undefined,
    instagram: r.instagram ?? undefined,
    facebook: r.facebook ?? undefined,
    website: r.website ?? undefined,
    bankName: r.bank_name ?? undefined,
    bankAccountNumber: r.bank_account_number ?? undefined,
    bankAccountHolder: r.bank_account_holder ?? undefined,
  };
}

function userToRow(u: Partial<User>) {
  const row: any = {};
  if (u.id !== undefined) row.id = u.id;
  if (u.name !== undefined) row.name = u.name;
  if (u.username !== undefined) row.username = u.username;
  if (u.password !== undefined) row.password = u.password;
  if (u.role !== undefined) row.role = u.role;
  if (u.businessAccess !== undefined) row.business_access = u.businessAccess;
  if (u.phone !== undefined) row.phone = u.phone;
  if (u.monthlyTarget !== undefined) row.monthly_target = u.monthlyTarget;
  if (u.carsInMonth !== undefined) row.cars_in_month = u.carsInMonth;
  if (u.employmentType !== undefined) row.employment_type = u.employmentType;
  if (u.basicSalary !== undefined) row.basic_salary = u.basicSalary;
  if (u.allowance !== undefined) row.allowance = u.allowance;
  if (u.salaryIncrement !== undefined) row.salary_increment = u.salaryIncrement;
  if (u.temporaryBoost !== undefined) row.temporary_boost = u.temporaryBoost;
  if (u.temporaryBoostUntil !== undefined) row.temporary_boost_until = u.temporaryBoostUntil;
  if (u.statutoryDeductions !== undefined) row.statutory_deductions = u.statutoryDeductions;
  if (u.employeeId !== undefined) row.employee_id = u.employeeId;
  if (u.department !== undefined) row.department = u.department;
  if (u.joiningDate !== undefined) row.joining_date = u.joiningDate;
  if (u.capitalAmount !== undefined) row.capital_amount = u.capitalAmount;
  if (u.banks !== undefined) row.banks = u.banks;
  if (u.avatar !== undefined) row.avatar = u.avatar;
  if (u.position !== undefined) row.position = u.position;
  if (u.bio !== undefined) row.bio = u.bio;
  if (u.email !== undefined) row.email = u.email;
  if (u.whatsapp !== undefined) row.whatsapp = u.whatsapp;
  if (u.instagram !== undefined) row.instagram = u.instagram;
  if (u.facebook !== undefined) row.facebook = u.facebook;
  if (u.website !== undefined) row.website = u.website;
  if (u.bankName !== undefined) row.bank_name = u.bankName;
  if (u.bankAccountNumber !== undefined) row.bank_account_number = u.bankAccountNumber;
  if (u.bankAccountHolder !== undefined) row.bank_account_holder = u.bankAccountHolder;
  return row;
}

function rowToLoanCase(r: any): LoanCase {
  return {
    id: r.id,
    customerId: r.customer_id ?? '',
    carId: r.car_id ?? undefined,
    salesmanId: r.salesman_id,
    bankerId: r.banker_id,
    bankerName: r.banker_name ?? undefined,
    bank: r.bank,
    loanAmount: r.loan_amount,
    applicantInterviewText: r.applicant_interview_text ?? undefined,
    guarantorInterviewText: r.guarantor_interview_text ?? undefined,
    additionalInterviewText: r.additional_interview_text ?? undefined,
    status: r.status,
    approvedAmount: r.approved_amount ?? undefined,
    interestRate: r.interest_rate ?? undefined,
    tenure: r.tenure ?? undefined,
    bankProducts: r.bank_products ?? undefined,
    carChangeFollowUp: r.car_change_follow_up ?? undefined,
    carSoldAlert: r.car_sold_alert ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToNotification(r: any): AppNotification {
  return {
    id: r.id,
    userId: r.user_id,
    title: r.title,
    body: r.body ?? undefined,
    url: r.url ?? '/',
    referenceId: r.reference_id ?? undefined,
    isRead: r.is_read ?? false,
    createdAt: r.created_at,
  };
}

function rowToLoanCaseDocument(r: any): LoanCaseDocument {
  return {
    id: r.id,
    caseId: r.case_id,
    type: r.type,
    fileName: r.file_name,
    filePath: r.file_path,
    uploadedAt: r.uploaded_at,
  };
}

function rowToLoanCaseActivity(r: any): LoanCaseActivity {
  return {
    id: r.id,
    caseId: r.case_id,
    userId: r.user_id,
    userName: r.user_name,
    userRole: r.user_role,
    type: r.type,
    content: r.content ?? undefined,
    oldStatus: r.old_status ?? undefined,
    newStatus: r.new_status ?? undefined,
    createdAt: r.created_at,
  };
}

function rowToReminder(r: any): PersonalReminder {
  return {
    id: r.id,
    userId: r.user_id,
    title: r.title,
    dueAt: r.due_at,
    isCompleted: r.is_completed,
    createdAt: r.created_at,
  };
}

function reminderToRow(r: Partial<PersonalReminder>) {
  const row: any = {};
  if (r.id !== undefined) row.id = r.id;
  if (r.userId !== undefined) row.user_id = r.userId;
  if (r.title !== undefined) row.title = r.title;
  if (r.dueAt !== undefined) row.due_at = r.dueAt;
  if (r.isCompleted !== undefined) row.is_completed = r.isCompleted;
  if (r.createdAt !== undefined) row.created_at = r.createdAt;
  return row;
}

function rowToKanbanColumn(r: any): KanbanColumn {
  return {
    id: r.id,
    userId: r.user_id,
    name: r.name,
    color: r.color ?? 'gold',
    cardIds: r.card_ids ?? [],
    sortOrder: r.sort_order ?? 0,
    createdAt: r.created_at,
  };
}

function kanbanColumnToRow(c: Partial<KanbanColumn>) {
  const row: any = {};
  if (c.id !== undefined) row.id = c.id;
  if (c.userId !== undefined) row.user_id = c.userId;
  if (c.name !== undefined) row.name = c.name;
  if (c.color !== undefined) row.color = c.color;
  if (c.cardIds !== undefined) row.card_ids = c.cardIds;
  if (c.sortOrder !== undefined) row.sort_order = c.sortOrder;
  if (c.createdAt !== undefined) row.created_at = c.createdAt;
  return row;
}

export function rowToPayment(r: any): Payment {
  return {
    bonusCampaignId: r.bonus_campaign_id ?? undefined,
    bonusMonth: r.bonus_month ?? undefined,
    bankPaidCents: r.bank_paid_cents ?? undefined,
    id: r.id,
    type: r.type,
    carId: r.car_id ?? undefined,
    repairJobId: r.repair_job_id ?? undefined,
    miscCostId: r.misc_cost_id ?? undefined,
    recipientType: r.recipient_type,
    recipientId: r.recipient_id,
    recipientName: r.recipient_name,
    bankName: r.bank_name ?? undefined,
    accountNumber: r.account_number ?? undefined,
    accountHolder: r.account_holder ?? undefined,
    amount: r.amount,
    description: r.description ?? undefined,
    status: r.status,
    obligationReplaced:r.obligation_replaced===true,
    transferredAt: r.transferred_at ?? undefined,
    transferredBy: r.transferred_by ?? undefined,
    referenceNumber: r.reference_number ?? undefined,
    receiptUrl: r.receipt_url ?? undefined,
    notes: r.notes ?? undefined,
    deleteRequestedBy: r.delete_requested_by ?? undefined,
    deleteRequestedAt: r.delete_requested_at ?? undefined,
    claimConfirmedBy: r.claim_confirmed_by ?? undefined,
    claimConfirmedAt: r.claim_confirmed_at ?? undefined,
    claimKind: r.claim_kind ?? undefined,
    claimCategory: r.claim_category ?? undefined,
    batchId: r.batch_id ?? undefined,
    periodStart: r.period_start ?? undefined,
    periodEnd: r.period_end ?? undefined,
    createdAt: r.created_at,
  };
}

function paymentToRow(p: Partial<Payment>) {
  const row: any = {};
  if (p.id !== undefined) row.id = p.id;
  if (p.type !== undefined) row.type = p.type;
  if (p.carId !== undefined) row.car_id = p.carId;
  if (p.repairJobId !== undefined) row.repair_job_id = p.repairJobId;
  if (p.miscCostId !== undefined) row.misc_cost_id = p.miscCostId;
  if (p.recipientType !== undefined) row.recipient_type = p.recipientType;
  if (p.recipientId !== undefined) row.recipient_id = p.recipientId;
  if (p.recipientName !== undefined) row.recipient_name = p.recipientName;
  if (p.bankName !== undefined) row.bank_name = p.bankName;
  if (p.accountNumber !== undefined) row.account_number = p.accountNumber;
  if (p.accountHolder !== undefined) row.account_holder = p.accountHolder;
  if (p.amount !== undefined) row.amount = p.amount;
  if (p.description !== undefined) row.description = p.description;
  if (p.status !== undefined) row.status = p.status;
  if (p.transferredAt !== undefined) row.transferred_at = p.transferredAt;
  if (p.transferredBy !== undefined) row.transferred_by = p.transferredBy;
  if (p.referenceNumber !== undefined) row.reference_number = p.referenceNumber;
  if (p.receiptUrl !== undefined) row.receipt_url = p.receiptUrl;
  if (p.notes !== undefined) row.notes = p.notes;
  if (p.deleteRequestedBy !== undefined) row.delete_requested_by = p.deleteRequestedBy ?? null;
  if (p.deleteRequestedAt !== undefined) row.delete_requested_at = p.deleteRequestedAt ?? null;
  if (p.claimConfirmedBy !== undefined) row.claim_confirmed_by = p.claimConfirmedBy ?? null;
  if (p.claimConfirmedAt !== undefined) row.claim_confirmed_at = p.claimConfirmedAt ?? null;
  if (p.claimKind !== undefined) row.claim_kind = p.claimKind ?? null;
  if (p.claimCategory !== undefined) row.claim_category = p.claimCategory ?? null;
  if (p.batchId !== undefined) row.batch_id = p.batchId;
  if (p.periodStart !== undefined) row.period_start = p.periodStart;
  if (p.periodEnd !== undefined) row.period_end = p.periodEnd;
  if (p.createdAt !== undefined) row.created_at = p.createdAt;
  return row;
}

function rowToBankStatementUpload(r: any): BankStatementUpload {
  return {
    id: r.id,
    filePath: r.file_path,
    fileName: r.file_name,
    uploadedBy: r.uploaded_by,
    uploadedAt: r.uploaded_at,
    status: r.status,
  };
}

function bankStatementUploadToRow(u: Partial<BankStatementUpload>) {
  const row: any = {};
  if (u.id !== undefined) row.id = u.id;
  if (u.filePath !== undefined) row.file_path = u.filePath;
  if (u.fileName !== undefined) row.file_name = u.fileName;
  if (u.uploadedBy !== undefined) row.uploaded_by = u.uploadedBy;
  if (u.uploadedAt !== undefined) row.uploaded_at = u.uploadedAt;
  if (u.status !== undefined) row.status = u.status;
  return row;
}

function rowToBankTransaction(r: any): BankTransaction {
  return {
    id: r.id,
    uploadId: r.upload_id,
    txnDate: r.txn_date,
    description: r.description,
    amount: r.amount,
    direction: r.direction,
    suggestedPaymentId: r.suggested_payment_id ?? undefined,
    matchedPaymentId: r.matched_payment_id ?? undefined,
    status: r.status,
    resolvedBy: r.resolved_by ?? undefined,
    resolvedAt: r.resolved_at ?? undefined,
    createdAt: r.created_at,
  };
}

function bankTransactionToRow(t: Partial<BankTransaction>) {
  const row: any = {};
  if (t.id !== undefined) row.id = t.id;
  if (t.uploadId !== undefined) row.upload_id = t.uploadId;
  if (t.txnDate !== undefined) row.txn_date = t.txnDate;
  if (t.description !== undefined) row.description = t.description;
  if (t.amount !== undefined) row.amount = t.amount;
  if (t.direction !== undefined) row.direction = t.direction;
  if (t.suggestedPaymentId !== undefined) row.suggested_payment_id = t.suggestedPaymentId ?? null;
  if (t.matchedPaymentId !== undefined) row.matched_payment_id = t.matchedPaymentId ?? null;
  if (t.status !== undefined) row.status = t.status;
  if (t.resolvedBy !== undefined) row.resolved_by = t.resolvedBy ?? null;
  if (t.resolvedAt !== undefined) row.resolved_at = t.resolvedAt ?? null;
  if (t.createdAt !== undefined) row.created_at = t.createdAt;
  return row;
}

function rowToInvestorTxn(r: any): InvestorTransaction {
  return {
    id: r.id,
    investorId: r.investor_id,
    type: r.type,
    amount: r.amount,
    status: r.status,
    createdAt: r.created_at,
    approvedAt: r.approved_at ?? undefined,
    dueDate: r.due_date ?? undefined,
    waitingMonths: r.waiting_months ?? undefined,
    approvedBy: r.approved_by ?? undefined,
    rejectedBy: r.rejected_by ?? undefined,
    rejectedAt: r.rejected_at ?? undefined,
  };
}

function investorTxnToRow(t: Partial<InvestorTransaction>) {
  const row: any = {};
  if (t.id !== undefined) row.id = t.id;
  if (t.investorId !== undefined) row.investor_id = t.investorId;
  if (t.type !== undefined) row.type = t.type;
  if (t.amount !== undefined) row.amount = t.amount;
  if (t.status !== undefined) row.status = t.status;
  if (t.createdAt !== undefined) row.created_at = t.createdAt;
  if (t.approvedAt !== undefined) row.approved_at = t.approvedAt;
  if (t.dueDate !== undefined) row.due_date = t.dueDate;
  if (t.waitingMonths !== undefined) row.waiting_months = t.waitingMonths;
  if (t.approvedBy !== undefined) row.approved_by = t.approvedBy;
  if (t.rejectedBy !== undefined) row.rejected_by = t.rejectedBy;
  if (t.rejectedAt !== undefined) row.rejected_at = t.rejectedAt;
  return row;
}

function rowToPayslip(r: any): Payslip {
  return {
    id: r.id,
    userId: r.user_id,
    payslipNo: r.payslip_no,
    payPeriodStart: r.pay_period_start,
    payPeriodEnd: r.pay_period_end,
    payDate: r.pay_date,
    paymentMethod: r.payment_method,
    basicSalary: r.basic_salary,
    salesCommission: r.sales_commission,
    performanceBonus: r.performance_bonus,
    allowance: r.allowance,
    garageFee: Number(r.garage_fee ?? 0),
    garageAllowance: Number(r.garage_allowance ?? 0),
    epfEmployee: r.epf_employee,
    socsoEmployee: r.socso_employee,
    eisEmployee: r.eis_employee,
    pcbTax: r.pcb_tax,
    otherDeduction: r.other_deduction,
    epfEmployer: r.epf_employer,
    socsoEmployer: r.socso_employer,
    eisEmployer: r.eis_employer,
    onProbation: r.on_probation,
    createdAt: r.created_at,
    createdBy: r.created_by ?? undefined,
  };
}

function rowToPayrollMonth(r: any): PayrollMonth {
  return { id: r.id, month: r.month, mode: r.mode === 'as_is' ? 'as_is' : 'confirmed', total: Number(r.total ?? 0), people: Array.isArray(r.people) ? r.people : [],
    paymentIds: Array.isArray(r.payment_ids) ? r.payment_ids : [], lockedBy: r.locked_by ?? '', lockedAt: r.locked_at ?? '' };
}
function rowToDirectorFee(r: any): DirectorFee {
  return { id: r.id, month: r.month, userId: r.user_id, usedCar: Number(r.used_car ?? 0), garage: Number(r.garage ?? 0), usedCarAllowance: Number(r.used_car_allowance ?? 0), garageAllowance: Number(r.garage_allowance ?? 0),
    confirmedAt: r.confirmed_at ?? undefined, paymentId: r.payment_id ?? undefined, allowancePaymentId: r.allowance_payment_id ?? undefined };
}
function payrollMonthToRow(m: PayrollMonth) {
  return { id: m.month, month: m.month, mode: m.mode, total: m.total, people: m.people, payment_ids: m.paymentIds, locked_by: m.lockedBy, locked_at: m.lockedAt };
}

function payslipToRow(p: Payslip) {
  return {
    id: p.id,
    user_id: p.userId,
    payslip_no: p.payslipNo,
    pay_period_start: p.payPeriodStart,
    pay_period_end: p.payPeriodEnd,
    pay_date: p.payDate,
    payment_method: p.paymentMethod,
    basic_salary: p.basicSalary,
    sales_commission: p.salesCommission,
    performance_bonus: p.performanceBonus,
    allowance: p.allowance,
    epf_employee: p.epfEmployee,
    socso_employee: p.socsoEmployee,
    eis_employee: p.eisEmployee,
    pcb_tax: p.pcbTax,
    other_deduction: p.otherDeduction,
    epf_employer: p.epfEmployer,
    socso_employer: p.socsoEmployer,
    eis_employer: p.eisEmployer,
    on_probation: p.onProbation,
    created_at: p.createdAt,
    created_by: p.createdBy ?? null,
    // Only sent when set, so payslips still save before the garage column exists.
    ...(p.garageFee ? { garage_fee: p.garageFee } : {}),
    ...(p.garageAllowance ? { garage_allowance: p.garageAllowance } : {}),
  };
}

// Guard: realtime channels are set up only once per session, regardless of how many
// times loadAll is called (e.g. pull-to-refresh creates duplicate channels otherwise).
let realtimeSubscribed = false;
let channelCleanup: Promise<unknown> = Promise.resolve();
let accountDataGeneration = 0;
let dataLoadGeneration = 0;

// Car IDs with an updateCar write in flight (optimistic set() already applied locally,
// DB write not yet confirmed). loadAll's phase 1/2 queries are snapshots that can resolve
// after a local write and are otherwise merged in wholesale by status filter — without this
// guard, a delivered-in-flight car gets dropped or reverted by a stale concurrent fetch.
const pendingCarWrites = new Set<string>();

// Reconciles a freshly-fetched car list with local state: any car with a write in flight
// keeps its local (optimistic) version — and is kept even if the fetch's status filter
// would otherwise have excluded it — since the fetch may be a stale snapshot relative to
// that in-flight write.
function mergePendingCars(fetched: Car[], localCars: Car[]): Car[] {
  if (pendingCarWrites.size === 0) return fetched;
  const fetchedIds = new Set(fetched.map((c) => c.id));
  const merged = fetched
    // A pending id with no local match means it was deleted locally while its DB write
    // was still in flight — drop it rather than letting the stale fetch resurrect it.
    .map((c) => (pendingCarWrites.has(c.id) ? localCars.find((l) => l.id === c.id) ?? null : c))
    .filter((c): c is Car => c !== null);
  for (const c of localCars) {
    if (pendingCarWrites.has(c.id) && !fetchedIds.has(c.id)) merged.push(c);
  }
  return merged;
}

export const useStore = create<StoreState>()(persist((set, get) => ({
  currentUser: null,
  users: [],
  cars: [],
  repairs: [],
  quotations: [],
  instructions: [],
  customers: [],
  testDrives: [],
  personalReminders: [],
  kanbanColumns: [],
  dealers: [],
  workshops: [],
  suppliers: [],
  merchants: [],
  claimCategories: [],
  ledgerAccounts: [],
  journalEntries: [],
  externalSalesmen: [],
  bankers: [],
  shipments: [],
  carMovements: [],
  loanCases: [],
  loanCaseDocuments: [],
  loanCaseActivities: [],
  payments: [],
  bankStatementUploads: [],
  bankTransactions: [],
  investorTransactions: [],
  payslips: [],
  payrollMonths: [],
  payrollMonthsReady: false,
  directorFees: [],
  notifications: [],
  toastQueue: [],
  bankerOpenCaseId: null,
  viewPreference: {},
  loaded: false,
  phase2Loaded: false,
  financeLoaded: false,
  lastFetched: null,

  loadAll: async (force = false) => {
    // One full load at a time: a second call while one runs (e.g. window focus
    // right at startup) shares it. A different account starts its own.
    const owner = `${get().currentUser?.id ?? ''}:${accountDataGeneration}`;
    if (loadAllRunning?.owner === owner) return loadAllRunning.promise;
    let release!: () => void;
    const running = new Promise<void>((done) => { release = done; });
    loadAllRunning = { promise: running, owner };
    try {
    // Investor pages fetch only their private account; never load the staff dataset.
    if (get().currentUser?.role === 'investor') { set({loaded:true,phase2Loaded:true}); return; }
    const { lastFetched, loaded } = get();
    const TTL = 5 * 60 * 1000; // 5 minutes
    if (!force && loaded && lastFetched && (Date.now() - lastFetched) < TTL) return;

    const actorId=get().currentUser?.id;
    if(!actorId)return;
    const accountGeneration=accountDataGeneration,loadGeneration=++dataLoadGeneration;
    const actorCurrent=()=>get().currentUser?.id===actorId&&accountDataGeneration===accountGeneration;
    const loadCurrent=()=>actorCurrent()&&dataLoadGeneration===loadGeneration;
    const setForLoad=(change:Parameters<typeof set>[0])=>{if(loadCurrent())set(change);};
    const setForActor=(change:Parameters<typeof set>[0])=>{if(actorCurrent())set(change);};

    // ── Phase 1: critical tables, filtered to active records only ──
    // Delivered cars and closed loan cases are loaded in phase 2 so this stays
    // fast forever regardless of how much historical data accumulates.
    // Wrapped with the same catch+retry-once pattern as phase 2 below — a rejected
    // query here (network blip right after a refresh, PWA waking from background,
    // etc.) used to throw out of loadAll entirely, skipping the setForLoad() below and
    // leaving customers/loanCases/cars empty for the rest of the session with no
    // retry, which looks like a full data wipe from the user's side.
    let allCars: Car[] = [];
    let allCustomers: Customer[] = [];
    let allUsers: User[] = [];
    const runPhase1 = async (isRetry = false): Promise<boolean> => {
      try {
        const [users, cars, repairs, customers, externalSalesmenResult, bankersResult, loanCasesResult] =
          await runBatched([
            () => fetchAllRows((from, to) => financeFrom('users').select('*').order('id').range(from, to)),
            () => fetchAllRows((from, to) => supabase.from('cars').select('*').neq('status', 'delivered').order('id').range(from, to)),
            () => fetchAllRows((from, to) => supabase.from('repairs').select('*').order('id').range(from, to)),
            () => fetchAllRows((from, to) => supabase.from('customers').select('*').order('id').range(from, to)),
            () => fetchAllRows((from, to) => financeFrom('external_salesmen').select('*').order('id').range(from, to)),
            () => fetchAllRows((from, to) => supabase.from('bankers').select('*').order('id').range(from, to)),
            () => fetchAllRows((from, to) => supabase.from('loan_cases').select('*').not('status', 'in', '(rejected,cancelled,withdrawn)').order('id').range(from, to)),
          ], 4);

        if(!loadCurrent())return false;
        allCars = (cars.data ?? []).map(rowToCar);
        allCustomers = (customers.data ?? []).map(rowToCustomer);
        allUsers = (users.data ?? []).map(rowToUser);

        // Auto-reconcile: clear finalDeal on cars with no matching customer work order
        const confirmedCarIds = new Set(
          allCustomers
            .filter(c => c.cashWorkOrder || c.loanWorkOrder)
            .map(c => c.interestedCarId)
            .filter(Boolean)
        );
        const orphanedCars = allCars.filter(c =>
          c.finalDeal &&
          c.status !== 'delivered' &&
          c.status !== 'deal_pending' &&
          !confirmedCarIds.has(c.id) &&
          !c.outgoingConsignment
        );
        if (orphanedCars.length > 0) {
          await Promise.all(orphanedCars.map(c =>
            supabase.from('cars').update({ final_deal: null }).eq('id', c.id)
          ));
          orphanedCars.forEach(c => {
            const idx = allCars.findIndex(x => x.id === c.id);
            if (idx !== -1) allCars[idx] = { ...allCars[idx], finalDeal: undefined };
          });
        }

        setForLoad((s) => ({
          users:           users.data              ? allUsers                                                            : s.users,
          // Phase 1 only fetches non-delivered cars — merging in just `allCars` would wipe
          // out delivered ones (previously fetched by phase 2, or restored from the local
          // cache) until phase 2 re-adds them a moment later. Preserve existing delivered
          // cars across this update so they don't visibly flash away and reappear.
          cars:            cars.data               ? mergePendingCars([...allCars, ...s.cars.filter(c => c.status === 'delivered')], s.cars) : s.cars,
          repairs:         repairs.data            ? repairs.data.map(rowToRepair)                                       : s.repairs,
          customers:       customers.data          ? allCustomers                                                        : s.customers,
          externalSalesmen:externalSalesmenResult.data ? externalSalesmenResult.data.map(rowToExternalSalesman)          : s.externalSalesmen,
          bankers:         bankersResult.data      ? bankersResult.data.map(rowToBanker)                                 : s.bankers,
          // Same reasoning as cars above — phase 1 only fetches active loan cases, so
          // preserve any already-loaded closed/rejected/cancelled/withdrawn ones here.
          loanCases:       loanCasesResult.data    ? [...loanCasesResult.data.map(rowToLoanCase), ...s.loanCases.filter(lc => ['rejected','cancelled','withdrawn'].includes(lc.status))] : s.loanCases,
          loaded: true,
          lastFetched: Date.now(),
        }));
        return true;
      } catch (err) {
        if(!loadCurrent())return false;
        console.error('loadAll phase 1 failed:', err);
        if (!isRetry) {
          await new Promise((r) => setTimeout(r, 4000));
          return runPhase1(true);
        }
        return false;
      }
    };

    // Fire phase 1 and phase 2 off at the same time — phase 2's queries have no data
    // dependency on phase 1 (only the scheduled-notifications side effect below does,
    // and it awaits phase1Promise itself before running). Previously phase 2 was only
    // started after `await runPhase1()`, so its ~19 queries paid phase 1's round trip
    // as pure added latency, and if phase 1 failed twice, phase 2 never ran at all —
    // leaving payments/ledger/dealers/etc. blank for the rest of the session.
    const phase1Promise = runPhase1();

    // Load notifications in parallel too (non-blocking for the UI)
    const currentUser = get().currentUser;
    if (currentUser) {
      supabase.from('notifications').select('*')
        .eq('user_id', currentUser.id).eq('is_read', false)
        .order('created_at', { ascending: false }).limit(200)
        .then(({ data: notifs }) => {
          if (notifs) setForLoad({ notifications: notifs.map(rowToNotification) });
        });
      // Personal Kanban columns are user-scoped at fetch time (not just filtered
      // client-side) — no reason to ship one salesperson's private board layout to
      // every other logged-in client.
      // Retried once on failure: this fetch overwrites kanbanColumns wholesale (no
      // merge with the persisted cache), so a transient failure must not be treated
      // as "empty" — that's how a salesperson's whole board looked wiped on reload.
      const fetchKanban = (isRetry = false): void => {
        if(!loadCurrent())return;
        supabase.from('kanban_columns').select('*')
          .eq('user_id', currentUser.id).order('sort_order', { ascending: true })
          .then(({ data: cols, error }) => {
            if (cols) setForLoad({ kanbanColumns: cols.map(rowToKanbanColumn) });
            else if (!isRetry) setTimeout(() => fetchKanban(true), 4000);
            else if (error) console.error('kanban_columns fetch failed, keeping cached board:', error.message);
          });
      };
      fetchKanban();
    }

    // ── Phase 2: historical + secondary tables — load in background ──
    // Wrapped so a rejected query (network blip, PWA waking from background, etc.) doesn't
    // silently blackhole delivered cars / quotations / instructions / payments / etc. for the
    // rest of the session — `loaded` is already true from phase 1, so nothing else retries this.
    // financeFrom throws on a server error instead of returning `{ error }`, so each
    // query is settled on its own — one bad finance table must not drop delivered cars.
    const settle = (load: () => Promise<{ data: any[] | null; error: any }>) => () =>
      load().catch((error) => { console.error('loadAll phase 2 query failed:', error); return { data: null, error }; });
    const runPhase2 = (isRetry = false): Promise<void> => runBatched([
      () => fetchAllRows((from, to) => supabase.from('cars').select('*').eq('status', 'delivered').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('loan_cases').select('*').in('status', ['rejected', 'cancelled', 'withdrawn']).order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('quotations').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('instructions').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('test_drives').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('personal_reminders').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('dealers').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('workshops').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('suppliers').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('merchants').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('claim_categories').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => financeFrom('ledger_accounts').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => financeFrom('journal_entries').select('*').order('date', { ascending: false }).order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('loan_case_documents').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('loan_case_activity').select('*').order('id').range(from, to)),
      () => fetchAllRows((from, to) => financeFrom('payments').select('*').order('created_at', { ascending: false }).order('id').range(from, to)),
      () => fetchAllRows((from, to) => financeFrom('investor_transactions').select('*').order('created_at', { ascending: true }).order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('shipments').select('*').order('eta', { ascending: true }).order('id').range(from, to)),
      () => fetchAllRows((from, to) => supabase.from('car_movements').select('*').order('created_at', { ascending: false }).order('id').range(from, to)),
      () => fetchAllRows((from, to) => financeFrom('payslips').select('*').order('created_at', { ascending: false }).order('id').range(from, to)),
      () => fetchAllRows((from, to) => financeFrom('bank_statement_uploads').select('*').order('uploaded_at', { ascending: false }).order('id').range(from, to)),
      () => fetchAllRows((from, to) => financeFrom('bank_transactions').select('*').order('created_at', { ascending: false }).order('id').range(from, to)),
    ].map(settle), 5).then((results) => {
      if (!isRetry && results.some((r) => r.error)) setTimeout(() => { if (loadCurrent()) runPhase2(true).catch(() => {}); }, 4000);
      return results;
    }).then(async ([deliveredCarsResult, closedCasesResult, quotations, instructions, testDrives, reminders, dealers, workshops, suppliers, merchants, claimCategories, ledgerAccounts, journalEntries, loanCaseDocsResult, loanCaseActivitiesResult, paymentsResult, investorTxnsResult, shipmentsResult, carMovementsResult, payslipsResult, bankUploadsResult, bankTxnsResult]) => {
      if(!loadCurrent())return;
      const allQuotations  = (quotations.data ?? []).map(rowToQuotation);
      const allTestDrives  = (testDrives.data ?? []).map(rowToTestDrive);
      const deliveredCars  = (deliveredCarsResult.data ?? []).map(rowToCar);
      const closedCases    = (closedCasesResult.data ?? []).map(rowToLoanCase);

      setForLoad((s) => ({
        // Merge delivered cars into store — deduplicate by id so force-refresh is safe.
        // Guarded by mergePendingCars so a car whose delivery write is still in flight
        // (or just landed) isn't reverted by this fetch's now-stale snapshot.
        cars: deliveredCarsResult.data
          ? mergePendingCars([...s.cars.filter(c => c.status !== 'delivered'), ...deliveredCars], s.cars)
          : s.cars,
        // Merge closed loan cases — deduplicate by id
        loanCases: closedCasesResult.data
          ? [...s.loanCases.filter(lc => !['rejected','cancelled','withdrawn'].includes(lc.status)), ...closedCases]
          : s.loanCases,
        quotations:          quotations.data           ? allQuotations                                                          : s.quotations,
        instructions:        instructions.data         ? instructions.data.map(rowToInstruction)                                : s.instructions,
        testDrives:          testDrives.data           ? allTestDrives                                                          : s.testDrives,
        personalReminders:   reminders.data            ? reminders.data.map(rowToReminder)                                      : s.personalReminders,
        dealers:             dealers.data              ? dealers.data.map(rowToDealer)                                          : s.dealers,
        workshops:           workshops.data            ? workshops.data.map(rowToWorkshop)                                      : s.workshops,
        suppliers:           suppliers.data            ? (suppliers.data as Supplier[])                                         : s.suppliers,
        merchants:           merchants.data            ? (merchants.data as Merchant[])                                         : s.merchants,
        claimCategories:     claimCategories.data       ? (claimCategories.data as ClaimCategory[])                              : s.claimCategories,
        ledgerAccounts:      ledgerAccounts.data        ? mergeBonusRows(ledgerAccounts.data.map(rowToLedgerAccount),s.ledgerAccounts,a=>a.id==='acct-exp-campaign-bonus')                            : s.ledgerAccounts,
        journalEntries:      journalEntries.data        ? mergeBonusRows(journalEntries.data.map(rowToJournalEntry),s.journalEntries,j=>j.sourceType==='campaign_bonus'||j.sourceType==='campaign_bonus_paid')                             : s.journalEntries,
        loanCaseDocuments:   loanCaseDocsResult.data   ? loanCaseDocsResult.data.map(rowToLoanCaseDocument)                     : s.loanCaseDocuments,
        loanCaseActivities:  loanCaseActivitiesResult.data ? loanCaseActivitiesResult.data.map(rowToLoanCaseActivity)           : s.loanCaseActivities,
        payments:            paymentsResult.data       ? mergeBonusRows(paymentsResult.data.map(rowToPayment),s.payments,p=>p.type==='campaign_bonus')                                  : s.payments,
        investorTransactions:investorTxnsResult.data   ? investorTxnsResult.data.map(rowToInvestorTxn)                          : s.investorTransactions,
        shipments:           shipmentsResult.data      ? shipmentsResult.data.map(rowToShipment)                                : s.shipments,
        carMovements:        carMovementsResult.data   ? carMovementsResult.data.map(rowToCarMovement)                           : s.carMovements,
        payslips:            payslipsResult.data       ? payslipsResult.data.map(rowToPayslip)                                    : s.payslips,
        bankStatementUploads:bankUploadsResult.data    ? bankUploadsResult.data.map(rowToBankStatementUpload)                     : s.bankStatementUploads,
        bankTransactions:    bankTxnsResult.data       ? bankTxnsResult.data.map(rowToBankTransaction)                            : s.bankTransactions,
        phase2Loaded: true,
        financeLoaded: s.financeLoaded || (!!paymentsResult.data && !paymentsResult.error && !!journalEntries.data && !journalEntries.error),
      }));

      // ── Scheduled notifications (once per day, after secondary data is ready) ──
      // Needs phase 1's allCustomers/allUsers, so wait for that here — this only
      // delays the notification side effect, not the phase 2 data landing above.
      const phase1Succeeded = await phase1Promise;
      // Each reminder goes only to the person using this device — otherwise every
      // staff phone that opens the app sends the same reminder to the same person.
      const me = get().currentUser;
      if (loadCurrent() && phase1Succeeded && me && scheduledNotifAllowed(me.id)) {
        const today    = new Date().toDateString();
        const tomorrow = new Date(Date.now() + 86400000).toDateString();

        allCustomers
          .filter(c => c.assignedSalesId === me.id && !c.isTrashed && !c.isDead && c.followUpDate && new Date(c.followUpDate).toDateString() === today)
          .forEach(c => sendPush([me.id], '📞 Follow-up reminder', `Call ${c.name} today`, '/customers', c.id));

        const threeDaysAgo = new Date(Date.now() - 3 * 86400000).toISOString();
        get().loanCases
          .filter(lc => lc.salesmanId === me.id && lc.status === 'need_more_info' && lc.updatedAt <= threeDaysAgo && bankHasBankerPortal(lc.bank))
          .forEach(lc => {
            const lastSalesActivity = get().loanCaseActivities
              .filter(a => a.caseId === lc.id && a.userRole !== 'banker')
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
            if (!lastSalesActivity || lastSalesActivity.createdAt <= lc.updatedAt) {
              sendPush([me.id], '⏰ Banker is waiting', `${lc.bank} case needs your reply`, `/loan-cases?case=${lc.id}`, lc.id);
            }
          });

        allTestDrives
          .filter(t => t.salesId === me.id && t.status === 'scheduled' && new Date(t.scheduledAt).toDateString() === tomorrow)
          .forEach(t => {
            const cust = allCustomers.find(c => c.id === t.customerId);
            sendPush([me.id], '🚗 Test drive tomorrow', `${cust?.name ?? 'Customer'} has a test drive scheduled`, '/calendar');
          });

        if (me.role === 'director') allQuotations
          .filter(q => q.status === 'pending' && new Date(q.expiryDate).toDateString() === tomorrow)
          .forEach(q => sendPush([me.id], '⏰ Quotation expiring', `${q.contactName} – ${q.make} ${q.model} expires tomorrow`, '/quotations'));
      }
    }).catch((err) => {
      if(!loadCurrent())return;
      console.error('loadAll phase 2 failed:', err);
      if (!isRetry) setTimeout(() => { runPhase2(true).catch(() => {}); }, 4000);
      else setForLoad({ phase2Loaded: true }); // give up — stop any "still loading" UI from waiting forever
    });
    runPhase2();
    // Saved payroll months guard car changes, so they load with the app. On their
    // own: a missing table or a slow answer never holds up or repeats the rest.
    const loader = get();
    if (loader.currentUser && ['director', 'shareholder'].includes(loader.currentUser.role)) void loader.loadPayrollMonths?.();

    const phase1Ok = await phase1Promise;
    if (!phase1Ok || !loadCurrent()) return;

    await channelCleanup;
    if(!loadCurrent())return;

    // Real-time subscriptions — set up once only; calling loadAll again (e.g. pull-to-refresh)
    // must not create duplicate channels or the server may reset the socket on seeing
    // multiple joins for the same topic, which can wipe all in-memory data.
    if (realtimeSubscribed) return;
    realtimeSubscribed = true;

    // Set up notifications realtime for persisted sessions (login sets it up on first login)
    const persistedUser = get().currentUser;
    if (persistedUser) {
      supabase.channel(`notifs-${persistedUser.id}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${persistedUser.id}` }, (p) => {
          const n = rowToNotification(p.new);
          setForActor((s) => ({ notifications: [n, ...s.notifications], toastQueue: [...s.toastQueue, n] }));
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `user_id=eq.${persistedUser.id}` }, (p) => {
          const updated = rowToNotification(p.new);
          setForActor((s) => ({ notifications: s.notifications.map(n => n.id === updated.id ? updated : n).filter(n => !n.isRead) }));
        })
        .subscribe();
    }

    supabase.channel('realtime-cars')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cars' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            cars: s.cars.some((c) => c.id === (payload.new as any).id)
              ? s.cars.map((c) => c.id === (payload.new as any).id ? rowToCar(payload.new) : c)
              : [...s.cars, rowToCar(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({
            cars: s.cars.map((c) => {
              if (c.id !== (payload.new as any).id) return c;
              const incoming = rowToCar(payload.new);
              // Preserve locally-stored fields if the real-time payload omits the column
              if (!('misc_costs' in (payload.new as any))) {
                incoming.miscCosts = c.miscCosts;
              }
              if (!('outgoing_consignment' in (payload.new as any))) {
                incoming.outgoingConsignment = c.outgoingConsignment;
              }
              if (!('money_received' in (payload.new as any))) {
                incoming.moneyReceived = c.moneyReceived;
              }
              // A car with a confirmed deal must always be deal_pending (or delivered)
              if (incoming.finalDeal != null && incoming.status !== 'delivered') {
                incoming.status = 'deal_pending';
              }
              return incoming;
            }),
          }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ cars: s.cars.filter((c) => c.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-customers')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customers' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            customers: s.customers.some((c) => c.id === (payload.new as any).id)
              ? s.customers
              : [...s.customers, rowToCustomer(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ customers: s.customers.map((c) => c.id === (payload.new as any).id ? rowToCustomer(payload.new) : c) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ customers: s.customers.filter((c) => c.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-repairs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'repairs' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            repairs: s.repairs.some((r) => r.id === (payload.new as any).id)
              ? s.repairs
              : [...s.repairs, rowToRepair(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ repairs: s.repairs.map((r) => r.id === (payload.new as any).id ? rowToRepair(payload.new) : r) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ repairs: s.repairs.filter((r) => r.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    if(import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE!=='1')supabase.channel('realtime-users')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            users: s.users.some((u) => u.id === (payload.new as any).id)
              ? s.users
              : [...s.users, rowToUser(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => {
            const updated = rowToUser(payload.new);
            // Only merge fields that actually exist in the payload (skip undefined so
            // columns not yet in the DB don't wipe optimistic updates).
            const definedFields = Object.fromEntries(
              Object.entries(updated).filter(([, v]) => v !== undefined)
            ) as Partial<User>;
            return {
              users: s.users.map((u) => u.id === updated.id ? { ...u, ...definedFields } : u),
              currentUser: mergeLegacyIdentity(s.currentUser, updated.id, definedFields),
            };
          });
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ users: s.users.filter((u) => u.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-workshops')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'workshops' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          const w = rowToWorkshop(payload.new);
          setForActor((s) => ({
            workshops: s.workshops.some((x) => x.id === w.id) ? s.workshops : [...s.workshops, w],
          }));
        } else if (payload.eventType === 'UPDATE') {
          const w = rowToWorkshop(payload.new);
          setForActor((s) => ({
            workshops: s.workshops.map((x) => x.id === w.id ? w : x),
          }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ workshops: s.workshops.filter((w) => w.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-merchants')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'merchants' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            merchants: s.merchants.some((m) => m.id === (payload.new as any).id)
              ? s.merchants
              : [...s.merchants, payload.new as Merchant],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({
            merchants: s.merchants.map((m) => m.id === (payload.new as any).id ? payload.new as Merchant : m),
          }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ merchants: s.merchants.filter((m) => m.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-quotations')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quotations' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            quotations: s.quotations.some((q) => q.id === (payload.new as any).id)
              ? s.quotations
              : [...s.quotations, rowToQuotation(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ quotations: s.quotations.map((q) => q.id === (payload.new as any).id ? rowToQuotation(payload.new) : q) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ quotations: s.quotations.filter((q) => q.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-instructions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instructions' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            instructions: s.instructions.some((i) => i.id === (payload.new as any).id)
              ? s.instructions
              : [...s.instructions, rowToInstruction(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ instructions: s.instructions.map((i) => i.id === (payload.new as any).id ? rowToInstruction(payload.new) : i) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ instructions: s.instructions.filter((i) => i.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-test-drives')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'test_drives' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            testDrives: s.testDrives.some((t) => t.id === (payload.new as any).id)
              ? s.testDrives
              : [...s.testDrives, rowToTestDrive(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ testDrives: s.testDrives.map((t) => t.id === (payload.new as any).id ? rowToTestDrive(payload.new) : t) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ testDrives: s.testDrives.filter((t) => t.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-personal-reminders')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'personal_reminders' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            personalReminders: s.personalReminders.some((r) => r.id === (payload.new as any).id)
              ? s.personalReminders
              : [...s.personalReminders, rowToReminder(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ personalReminders: s.personalReminders.map((r) => r.id === (payload.new as any).id ? rowToReminder(payload.new) : r) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ personalReminders: s.personalReminders.filter((r) => r.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-dealers')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dealers' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            dealers: s.dealers.some((d) => d.id === (payload.new as any).id)
              ? s.dealers
              : [...s.dealers, rowToDealer(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ dealers: s.dealers.map((d) => d.id === (payload.new as any).id ? rowToDealer(payload.new) : d) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ dealers: s.dealers.filter((d) => d.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-suppliers')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'suppliers' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            suppliers: s.suppliers.some((x) => x.id === (payload.new as any).id)
              ? s.suppliers
              : [...s.suppliers, payload.new as Supplier],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ suppliers: s.suppliers.map((x) => x.id === (payload.new as any).id ? payload.new as Supplier : x) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ suppliers: s.suppliers.filter((x) => x.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-external-salesmen')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'external_salesmen' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            externalSalesmen: s.externalSalesmen.some((x) => x.id === (payload.new as any).id)
              ? s.externalSalesmen
              : [...s.externalSalesmen, rowToExternalSalesman(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ externalSalesmen: s.externalSalesmen.map((x) => x.id === (payload.new as any).id ? rowToExternalSalesman(payload.new) : x) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ externalSalesmen: s.externalSalesmen.filter((x) => x.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-loan-cases')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loan_cases' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            loanCases: s.loanCases.some((c) => c.id === (payload.new as any).id)
              ? s.loanCases
              : [...s.loanCases, rowToLoanCase(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({ loanCases: s.loanCases.map((c) => c.id === (payload.new as any).id ? rowToLoanCase(payload.new) : c) }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ loanCases: s.loanCases.filter((c) => c.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-loan-case-documents')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loan_case_documents' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            loanCaseDocuments: s.loanCaseDocuments.some((d) => d.id === (payload.new as any).id)
              ? s.loanCaseDocuments
              : [...s.loanCaseDocuments, rowToLoanCaseDocument(payload.new)],
          }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({ loanCaseDocuments: s.loanCaseDocuments.filter((d) => d.id !== (payload.old as any)?.id) }));
        }
      })
      .subscribe();

    supabase.channel('realtime-loan-case-activity')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loan_case_activity' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            loanCaseActivities: s.loanCaseActivities.some((a) => a.id === (payload.new as any).id)
              ? s.loanCaseActivities
              : [...s.loanCaseActivities, rowToLoanCaseActivity(payload.new)],
          }));
        }
      })
      .subscribe();

    if(import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE!=='1')supabase.channel('realtime-investor-transactions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'investor_transactions' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setForActor((s) => ({
            investorTransactions: s.investorTransactions.some((t) => t.id === (payload.new as any).id)
              ? s.investorTransactions
              : [...s.investorTransactions, rowToInvestorTxn(payload.new)],
          }));
        } else if (payload.eventType === 'UPDATE') {
          setForActor((s) => ({
            investorTransactions: s.investorTransactions.map((t) => t.id === (payload.new as any).id ? rowToInvestorTxn(payload.new) : t),
          }));
        } else if (payload.eventType === 'DELETE') {
          setForActor((s) => ({
            investorTransactions: s.investorTransactions.filter((t) => t.id !== (payload.old as any)?.id),
          }));
        }
      })
      .subscribe();
    } finally {
      release();
      if (loadAllRunning?.promise === running) loadAllRunning = null;
    }
  },

  login: async (username, password) => {
    const { data } = await supabase
      .from('users')
      .select('*')
      .eq('username', username)
      .single();
    if (data && await verifyPassword(password, data.password)) {
      const user = rowToUser(data);
      set({ currentUser: user });
      // Load unread notifications for this user
      const { data: notifs } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', user.id)
        .eq('is_read', false)
        .order('created_at', { ascending: false })
        .limit(200);
      if (notifs) set({ notifications: notifs.map(rowToNotification) });
      // Realtime: listen for new notifications for this user
      supabase.channel(`notifs-${user.id}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (p) => {
          const n = rowToNotification(p.new);
          set((s) => ({ notifications: [n, ...s.notifications], toastQueue: [...s.toastQueue, n] }));
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (p) => {
          const updated = rowToNotification(p.new);
          set((s) => ({ notifications: s.notifications.map(n => n.id === updated.id ? updated : n).filter(n => !n.isRead) }));
        })
        .subscribe();
      return true;
    }
    return false;
  },

  // Also wipes the cached data (not just the session), since it's now persisted to
  // localStorage for instant reload — a shared device must not show the next person
  // who opens the browser this user's cars/customers/payments before they even log in.
  logout: async (options) => {
    forgetQueries();
    accountDataGeneration++;
    dataLoadGeneration++;
    realtimeSubscribed=false;
    channelCleanup = Promise.allSettled([channelCleanup, supabase.removeAllChannels()]);
    set({
    currentUser: null,
    users: [], cars: [], repairs: [], quotations: [], instructions: [], customers: [],
    testDrives: [], personalReminders: [], dealers: [], workshops: [], suppliers: [],
    merchants: [], claimCategories: [], ledgerAccounts: [], journalEntries: [],
    externalSalesmen: [], bankers: [], shipments: [], carMovements: [], loanCases: [],
    loanCaseDocuments: [], loanCaseActivities: [], payments: [], investorTransactions: [],
    payslips: [], notifications: [], kanbanColumns: [],
    bankStatementUploads: [], bankTransactions: [], payrollMonths: [], payrollMonthsReady: false, directorFees: [],
    loaded: false, phase2Loaded: false, financeLoaded: false, lastFetched: null,
  });
    const revoke = options?.revokeSession !== false && (secureGarageLoginEnabled() || import.meta.env.VITE_GARAGE_BUILDING_STORAGE === 'online')
      ? garageSessionRequest('DELETE') : Promise.resolve();
    await Promise.all([channelCleanup, revoke]);
  },

  // Cars
  addCar: async (car) => {
    set((s) => ({ cars: [...s.cars, car] }));
    pendingCarWrites.add(car.id);
    let error;
    try {
      ({ error } = await supabase.from('cars').insert(carToRow(car)));
    } finally {
      pendingCarWrites.delete(car.id);
    }
    if (error) {
      set((s) => ({ cars: s.cars.filter((c) => c.id !== car.id) }));
      throw new Error(error.message);
    }
    // #20 New car added
    sendPush(dirIds(get().users), '🚘 New car added', `${car.year} ${car.make} ${car.model} added to inventory`, '/inventory', car.id);
  },
  updateCar: async (id, patch) => {
    const car = { ...patch };
    const prev = get().cars.find(c => c.id === id);
    if ((prev?.status === 'delivered' || get().customers.some(c => c.interestedCarId === id && c.delivered)) && ((car.status && car.status !== 'delivered') || ('finalDeal' in car && !car.finalDeal))) throw new Error('This car has been delivered. Its deal cannot be cancelled.');
    // deal_pending cars: ONLY 'delivered' can change the status. Everything else is blocked.
    // Exception: explicitly clearing finalDeal (rejection/cancellation) is always allowed.
    const clearingFinalDeal = 'finalDeal' in car && !car.finalDeal;
    if (!clearingFinalDeal && (prev?.status === 'deal_pending' || prev?.finalDeal != null) && car.status && car.status !== 'delivered') {
      delete (car as any).status;
    }
    // delivered cars: status is permanently locked — nothing can change it
    if (prev?.status === 'delivered' && car.status) {
      delete (car as any).status;
    }
    // Sold straight from Coming Soon: record that day as the Car In date.
    const autoCarIn = carInDateOnLeavingComingSoon(prev, car, new Date().toISOString().slice(0, 10));
    if (autoCarIn) car.carInDate = autoCarIn;
    // Pay saved in a locked payroll month never moves or changes.
    const lockProblem = prev && payrollLockProblem({ locked: get().payrollMonths ?? [], carBefore: prev, carAfter: { ...prev, ...car }, customersBefore: get().customers, customersAfter: get().customers });
    if (lockProblem) throw new Error(lockProblem);
    // A spotter on a delivered car: its bill must follow, so a paid bill locks the spotter
    // and only the Director (who can make bills) changes it.
    const savedPayBills = new Set((get().payrollMonths ?? []).flatMap(m => m.paymentIds ?? []));
    if (prev) {
      if (prev.status === 'delivered' && !get().financeLoaded && (spotChanged(prev, { ...prev, ...car }) || introChanged(prev, { ...prev, ...car }))) throw new Error('The bills are still loading. Try again in a moment.');
      const spotLock = spotterLockProblem(prev, { ...prev, ...car }, get().payments, savedPayBills) ?? introLockProblem(prev, { ...prev, ...car }, get().payments, savedPayBills);
      if (spotLock) throw new Error(spotLock);
      if (prev.status === 'delivered' && get().currentUser?.role !== 'director' && introducerBillPlan({ before: prev, after: { ...prev, ...car }, payments: get().payments, journalEntries: get().journalEntries, users: get().users, agents: get().externalSalesmen, savedBillIds: savedPayBills, actorId: '', today: '' }))
        throw new Error('Ask the Director to change the introducer on a delivered car.');
      if (prev.status === 'delivered' && get().currentUser?.role !== 'director' && spotterBillPlan({ before: prev, after: { ...prev, ...car }, payments: get().payments, journalEntries: get().journalEntries, users: get().users, agents: get().externalSalesmen, savedBillIds: savedPayBills, actorId: '', today: '' }))
        throw new Error('Ask the Director to change the spotter on a delivered car.');
    }
    set((s) => ({ cars: s.cars.map((c) => (c.id === id ? { ...c, ...car } : c)) }));
    pendingCarWrites.add(id);
    let error;
    try {
      ({ error } = await supabase.from('cars').update(carToRow(car)).eq('id', id));
    } finally {
      pendingCarWrites.delete(id);
    }
    if (error) {
      if (prev) set((s) => ({ cars: s.cars.map((c) => (c.id === id ? prev : c)) }));
      console.error('updateCar failed:', error.message);
      if (error.message.includes('SALESPERSON_REQUIRED')) throw new Error('Choose the salesperson for this car first. Every sold car needs one.');
      throw new Error(error.message);
    }
    // An unpaid staff pay bill follows the car's commission, intake bonus or sourcing.
    const me = get().currentUser;
    const saved = get().cars.find(c => c.id === id);
    // Spotter added / changed / removed on a delivered car: its bill and books entry follow.
    if (prev && saved && me?.role === 'director') {
      const deps = {
        addPayment: (p: Payment) => get().addPayment(p),
        updatePayment: (pid: string, p: Partial<Payment>) => get().updatePayment(pid, p),
        deletePayment: (pid: string) => get().deletePayment(pid),
        addJournalEntry: (e: JournalEntry) => get().addJournalEntry(e),
        voidJournalEntry: (jid: string, by: string, why: string) => get().voidJournalEntry(jid, by, why),
        restoreJournalEntry: (jid: string) => get().restoreJournalEntry(jid),
      };
      const today = new Date().toISOString().slice(0, 10);
      const step = spotterBillPlan({ before: prev, after: saved, payments: get().payments, journalEntries: get().journalEntries, users: get().users, agents: get().externalSalesmen, savedBillIds: savedPayBills, actorId: me.id, today });
      if (step) await applySpotterStep(step, me.id, deps);
      // Introducer added / changed / removed on a delivered car: same, on its own bill.
      const intro = introducerBillPlan({ before: prev, after: get().cars.find(c => c.id === id) ?? saved, payments: get().payments, journalEntries: get().journalEntries, users: get().users, agents: get().externalSalesmen, savedBillIds: savedPayBills, actorId: me.id, today });
      if (intro) await applySpotterStep(intro, me.id, deps, 'introducer');
    }
    if (saved && me?.role === 'director') {
      const savedBillIds = new Set((get().payrollMonths ?? []).flatMap(m => m.paymentIds ?? []));
      const fixes = staffPayFixes({ car: saved, customers: get().customers, payments: get().payments, savedBillIds });
      if (fixes.length) await applyStaffPayFixes({ car: saved, fixes, actorId: me.id }, {
        journalEntries: get().journalEntries,
        updatePayment: (pid, p) => get().updatePayment(pid, p),
        voidJournalEntry: (jid, by, why) => get().voidJournalEntry(jid, by, why),
        restoreJournalEntry: (jid) => get().restoreJournalEntry(jid),
        addJournalEntry: (e) => get().addJournalEntry(e),
      });
    }
    const dirs = dirIds(get().users);
    const carName = `${prev?.year ?? ''} ${prev?.make ?? ''} ${prev?.model ?? ''}`.trim();
    // #14 Disbursement received
    if (car.disbursementDate && !prev?.disbursementDate) {
      const ids = [...new Set([...dirs, ...(prev?.assignedSalesperson ? [prev.assignedSalesperson] : [])])];
      sendPush(ids, '💰 Disbursement received', `${carName} – RM ${(car.disbursementAmount ?? 0).toLocaleString()}`, '/inventory', id);
    }
    // #15 New deal submitted
    if (car.finalDeal && !prev?.finalDeal) {
      sendPush(dirs, '📋 New deal submitted', `${carName} – submitted by ${car.finalDeal.submittedBy}`, '/inventory?tab=pending_delivery', id);
    }
    // #15b Deal edited — needs re-approval
    if (car.finalDeal?.approvalStatus === 'pending' && prev?.finalDeal?.approvalStatus !== 'pending') {
      sendPush(dirs, '⚠️ Deal needs approval', `${carName} – ${car.finalDeal.submittedBy} updated the deal`, '/inventory?tab=pending_delivery', id);
    }
    // #16 Deal approved + Puspakom reminder
    if (car.finalDeal?.approvalStatus === 'approved' && prev?.finalDeal?.approvalStatus !== 'approved') {
      const submitter = get().users.find(u => u.name === car.finalDeal?.submittedBy);
      const plate = prev?.carPlate ?? '';
      const recipients = [...new Set([...dirs, ...(submitter ? [submitter.id] : [])])];
      sendPush(recipients, '✅ Deal approved!', `${carName} deal confirmed – book Puspakom for ${plate} now`, '/inventory?tab=pending_delivery', id);
    }
    // #17 Deal rejected
    if (car.finalDeal?.approvalStatus === 'rejected' && prev?.finalDeal?.approvalStatus !== 'rejected') {
      const submitter = get().users.find(u => u.name === car.finalDeal?.submittedBy);
      if (submitter) sendPush([submitter.id], '❌ Deal rejected', `Your deal for ${carName} was rejected`, '/inventory', id);
    }
    // #18 Car ready for delivery
    if (car.status === 'deal_pending' && prev?.status !== 'deal_pending') {
      const ids = [...new Set([...dirs, ...(prev?.assignedSalesperson ? [prev.assignedSalesperson] : [])])];
      sendPush(ids, '🎉 Car ready for delivery', `${carName} is pending delivery`, '/inventory?tab=pending_delivery', id);
    }
    // #19 Car delivered
    if (car.status === 'delivered' && prev?.status !== 'delivered') {
      sendPush(dirs, '🏁 Car delivered', `${carName} has been delivered`, '/inventory', id);
    }
    // #20 Unit sold out from under other open cases — flag + notify each affected
    // salesperson (not directors; they can see case status when they look) so they
    // can convert the customer to a different car before it becomes a problem.
    if ((car.status === 'deal_pending' || car.status === 'delivered') && prev?.status !== 'deal_pending' && prev?.status !== 'delivered') {
      const winningCustomer = get().customers.find(c => c.cashWorkOrder?.carId === id || c.loanWorkOrder?.carId === id);
      const flaggedAt = new Date().toISOString();
      get().loanCases
        .filter(lc => lc.carId === id && !['rejected', 'cancelled', 'withdrawn'].includes(lc.status) && lc.customerId !== winningCustomer?.id)
        .forEach(lc => {
          get().updateLoanCase(lc.id, { carSoldAlert: { soldCarId: id, flaggedAt } });
          const custName = get().customers.find(c => c.id === lc.customerId)?.name ?? 'Customer';
          if (bankHasBankerPortal(lc.bank)) sendPush([lc.salesmanId], '🚗 Unit sold', `${carName} sold — ${custName}'s ${lc.bank} case needs a new car`, '/customers', lc.customerId);
        });
    }
    // #21 Car status changed to Ready
    if (car.status === 'ready' && prev?.status !== 'ready') {
      sendPush(dirs, '✅ Car is ready', `${carName} is ready for sale`, '/inventory', id);
    }
    // #22 Car moved to workshop
    if (car.status === 'in_workshop' && prev?.status !== 'in_workshop') {
      sendPush(dirs, '🔧 Car in workshop', `${carName} moved to workshop`, '/inventory', id);
    }
    // #23 Car photos uploaded
    if (car.photos && prev?.photos && car.photos.length > prev.photos.length) {
      sendPush(dirs, '📸 Photos uploaded', `New photos added for ${carName}`, '/inventory', id);
    }
  },
  deleteCar: async (id) => {
    // Optimistic: remove from UI immediately so the page doesn't go blank
    set((s) => ({ cars: s.cars.filter((c) => c.id !== id) }));
    pendingCarWrites.add(id);
    let error;
    try {
      ({ error } = await supabase.from('cars').delete().eq('id', id));
    } finally {
      pendingCarWrites.delete(id);
    }
    if (error) {
      console.error('deleteCar failed:', error.message);
      // Restore state on failure — only if re-fetch has data
      const { data } = await supabase.from('cars').select('*');
      if (data && data.length > 0) set({ cars: data.map(rowToCar) });
      // Surfaced to the caller (DeleteConfirmModal) instead of failing
      // silently — a swallowed error here used to look like "nothing
      // happened" to whoever clicked Delete, with the car just quietly
      // reappearing after the refetch above.
      throw new Error(
        error.code === '23503'
          ? "This car has linked records, such as investor funding, repairs or payments. Keep the car to preserve those records."
          : error.message
      );
    } else {
      // Clear orphaned notifications so badge count stays accurate
      supabase.from('notifications').update({ is_read: true }).eq('reference_id', id).then(() => {});
      set(s => ({ notifications: s.notifications.filter(n => n.referenceId !== id) }));
    }
  },

  // Repairs
  addRepair: async (repair, opts) => {
    // Admin only logs expenses/bills here — they have no in-house mechanic tracking
    // physical car location, so their entries must never move the car.
    const actorIsAdmin = get().currentUser?.role === 'admin' || !!opts?.record;
    const car = get().cars.find((c) => c.id === repair.carId);
    const protectedStatus = car?.status === 'delivered' || car?.status === 'deal_pending' || car?.finalDeal != null;
    const shouldMoveCar = !actorIsAdmin && repair.location && repair.status !== 'queued';
    const updatedCars = shouldMoveCar
      ? get().cars.map((c) =>
          c.id === repair.carId
            ? { ...c, currentLocation: repair.location, ...(protectedStatus ? {} : { status: 'in_workshop' as Car['status'] }) }
            : c
        )
      : get().cars;
    set((s) => ({ repairs: [...s.repairs, repair], cars: updatedCars }));
    const { error } = await supabase.from('repairs').insert(repairToRow(repair));
    if (error) console.error('addRepair failed:', error.message);
    if (opts?.record) {
      if (error) { set((s) => ({ repairs: s.repairs.filter((r) => r.id !== repair.id) })); throw new Error('Could not save the repair. Nothing was added.'); }
      return;
    }
    if (shouldMoveCar) {
      const dbUpdate: any = { current_location: repair.location };
      if (!protectedStatus) dbUpdate.status = 'in_workshop';
      await supabase.from('cars').update(dbUpdate).eq('id', repair.carId);
    }
    // #25 New repair job assigned to workshop
    const mechs = mechIds(get().users);
    const carName = `${car?.year ?? ''} ${car?.make ?? ''} ${car?.model ?? ''}`.trim();
    sendPush(mechs, '🔧 New repair job', `${repair.typeOfRepair} for ${carName}`, '/inventory', repair.carId);
    // #22 Car moved to workshop (notify directors)
    if (shouldMoveCar && !protectedStatus) {
      sendPush(dirIds(get().users), '🔧 Car in workshop', `${carName} moved to workshop`, '/inventory', repair.carId);
    }
  },
  applySavedInvestorRepair: (actorId,row) => {
    if(get().currentUser?.id!==actorId)return;
    const saved=rowToRepair(row),previous=get().repairs.find(r=>r.id===saved.id);
    if(saved.status==='done'&&previous?.status!=='done')sendPush(dirIds(get().users),'✅ Repair completed',`${saved.typeOfRepair} completed`,'/inventory',saved.carId);
    set(s=>({repairs:s.repairs.map(r=>r.id===saved.id?saved:r),cars:s.currentUser?.role==='admin'?s.cars:s.cars.map(c=>c.id===saved.carId?{...c,currentLocation:'Showroom'}:c)}));
  },
  updateRepair: async (id, repair) => {
    const actorIsAdmin = get().currentUser?.role === 'admin';
    const existing = get().repairs.find((r) => r.id === id);
    const { error: repErr } = await supabase.from('repairs').update(repairToRow(repair)).eq('id', id);
    if (repErr) throw new Error(repErr.message);
    // #24 Repair job completed
    if (repair.status === 'done' && existing?.status !== 'done') {
      const car = get().cars.find(c => c.id === existing?.carId);
      const carName = `${car?.year ?? ''} ${car?.make ?? ''} ${car?.model ?? ''}`.trim();
      sendPush(dirIds(get().users), '✅ Repair completed', `${existing?.typeOfRepair} done for ${carName}`, '/inventory', existing?.carId);
    }
    // Salesman marked the car collected — admin needs to key in the bill.
    if (repair.status === 'awaiting_bill' && existing?.status !== 'awaiting_bill') {
      const car = get().cars.find(c => c.id === existing?.carId);
      const carName = `${car?.year ?? ''} ${car?.make ?? ''} ${car?.model ?? ''}`.trim();
      sendPush(adminIds(get().users), '🧾 Bill needed', `${existing?.typeOfRepair} — ${carName} is back, bill pending entry`, '/admin', existing?.carId);
    }
    set((s) => {
      const updatedRepairs = s.repairs.map((r) => (r.id === id ? { ...r, ...repair } : r));
      let updatedCars = s.cars;
      if (existing && !actorIsAdmin) {
        if (repair.status === 'done' || repair.status === 'awaiting_bill') {
          updatedCars = s.cars.map((c) =>
            c.id === existing.carId ? { ...c, currentLocation: 'Showroom' } : c
          );
        } else if (repair.status === 'pending' && existing.status === 'queued') {
          const location = repair.location ?? existing.location;
          if (location) {
            updatedCars = s.cars.map((c) => {
              if (c.id !== existing.carId) return c;
              const isProtected = c.status === 'delivered' || c.status === 'deal_pending' || c.finalDeal != null;
              return { ...c, currentLocation: location, ...(isProtected ? {} : { status: 'in_workshop' as Car['status'] }) };
            });
          }
        } else if (repair.location) {
          updatedCars = s.cars.map((c) =>
            c.id === existing.carId ? { ...c, currentLocation: repair.location } : c
          );
        }
      }
      return { repairs: updatedRepairs, cars: updatedCars };
    });
  },
  deleteRepair: async (id) => {
    set((s) => ({ repairs: s.repairs.filter((r) => r.id !== id) }));
    await supabase.from('repairs').delete().eq('id', id);
  },

  // Quotations
  addQuotation: async (quotation) => {
    set((s) => ({ quotations: [...s.quotations, quotation] }));
    const { error } = await supabase.from('quotations').insert(quotationToRow(quotation));
    if (error) console.error('addQuotation failed:', error.message);
  },
  updateQuotation: async (id, quotation) => {
    set((s) => ({ quotations: s.quotations.map((q) => (q.id === id ? { ...q, ...quotation } : q)) }));
    await supabase.from('quotations').update(quotationToRow(quotation)).eq('id', id);
  },
  deleteQuotation: async (id) => {
    set((s) => ({ quotations: s.quotations.filter((q) => q.id !== id) }));
    await supabase.from('quotations').delete().eq('id', id);
  },

  // Instructions
  addInstruction: async (instruction) => {
    set((s) => ({ instructions: [...s.instructions, instruction] }));
    const { error } = await supabase.from('instructions').insert(instructionToRow(instruction));
    if (error) console.error('addInstruction failed:', error.message);
    const { users } = get();
    if (instruction.type === 'instruction') {
      // #1 New instruction from director
      const recipients = instrRecipients(instruction, users);
      sendPush(recipients, '📋 New instruction', instruction.title, '/reminders', instruction.id);
    } else {
      // Request submitted → notify directors
      sendPush(dirIds(users), '📩 New request', `${instruction.title} from ${users.find(u => u.id === instruction.fromId)?.name ?? 'staff'}`, '/reminders', instruction.id);
    }
  },
  updateInstruction: async (id, instruction) => {
    const existing = get().instructions.find(i => i.id === id);
    set((s) => ({ instructions: s.instructions.map((i) => (i.id === id ? { ...i, ...instruction } : i)) }));
    await supabase.from('instructions').update(instructionToRow(instruction)).eq('id', id);
    if (!existing) return;
    // #2 Request approved
    if (instruction.status === 'completed' && existing.type === 'request') {
      sendPush([existing.fromId], '✅ Request approved', existing.title, '/reminders', id);
    }
    // #3 Request rejected
    if (instruction.status === 'rejected' && existing.type === 'request') {
      sendPush([existing.fromId], '❌ Request rejected', existing.title, '/reminders', id);
    }
    // #4 Instruction completed by staff
    if (instruction.status === 'completed' && existing.type === 'instruction') {
      sendPush(dirIds(get().users), '✅ Task completed', `${existing.title} marked done`, '/reminders', id);
    }
  },
  deleteInstruction: async (id) => {
    set((s) => ({ instructions: s.instructions.filter((i) => i.id !== id) }));
    await supabase.from('instructions').delete().eq('id', id);
  },

  // Users
  addUser: async (user) => {
    if (secureGarageLoginEnabled()) throw new Error('Use the director invitation flow to create accounts.');
    const stored = { ...user, password: await hashPassword(user.password) };
    set((s) => ({ users: [...s.users, stored] }));
    const { error } = await financeFrom('users').insert(userToRow(stored));
    if (error) {
      set((s) => ({ users: s.users.filter((u) => u.id !== user.id) }));
      throw new Error(error.message);
    }
  },
  updateUser: async (id, user) => {
    const savingActor=get().currentUser?.id;
    if (secureGarageLoginEnabled() && ['role','businessAccess','password','username','authSource'].some(k => k in user)) throw new Error('Manage account permissions in Staff access. Passwords are reset by email.');
    const patch = user.password ? { ...user, password: await hashPassword(user.password) } : user;

    await confirmFinanceWrite(financeFrom('users').update(userToRow(patch)).eq('id', id));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({
      users: s.users.map((u) => (u.id === id ? { ...u, ...patch } : u)),
      currentUser: mergeLegacyIdentity(s.currentUser, id, patch),
    }));
  },
  deleteUser: async (id) => {
    if (secureGarageLoginEnabled()) throw new Error('Disable the account in Staff access instead.');
    set((s) => ({ users: s.users.filter((u) => u.id !== id) }));
    await financeFrom('users').delete().eq('id', id);
  },

  // Customers
  addCustomer: async (customer) => {
    set((s) => ({ customers: [...s.customers, customer] }));
    const { error } = await supabase.from('customers').insert(customerToRow(customer));
    if (error) console.error('addCustomer failed:', error.message);
    // #5 New lead assigned
    if (customer.assignedSalesId) {
      sendPush([customer.assignedSalesId], '👤 New lead assigned', `${customer.name} has been assigned to you`, '/customers', customer.id);
    }
  },
  updateCustomer: async (id, customer) => {
    const prev = get().customers.find(c => c.id === id);
    if (prev?.delivered && ((customer.delivered === false) || ('cashWorkOrder' in customer && !customer.cashWorkOrder && prev.cashWorkOrder) || ('loanWorkOrder' in customer && !customer.loanWorkOrder && prev.loanWorkOrder) || ('interestedCarId' in customer && customer.interestedCarId !== prev.interestedCarId))) throw new Error('This deal has been delivered and cannot be reverted.');
    if (prev) {
      const customersAfter = get().customers.map(c => (c.id === id ? { ...c, ...customer } : c));
      for (const carId of new Set([prev.interestedCarId, customer.interestedCarId].filter(Boolean))) {
        const car = get().cars.find(c => c.id === carId);
        const lockProblem = car && payrollLockProblem({ locked: get().payrollMonths ?? [], carBefore: car, carAfter: car, customersBefore: get().customers, customersAfter });
        if (lockProblem) throw new Error(lockProblem);
      }
    }
    set((s) => ({ customers: s.customers.map((c) => (c.id === id ? { ...c, ...customer } : c)) }));
    const { error } = await supabase.from('customers').update(customerToRow(customer)).eq('id', id);
    if (error) {
      if (prev) set((s) => ({ customers: s.customers.map((c) => (c.id === id ? prev : c)) }));
      console.error('updateCustomer failed:', error.message);
      throw new Error(error.message);
    }
    // When a lead is moved to the bin, cancel any active loan cases
    if (customer.isTrashed && !prev?.isTrashed) {
      const now = new Date().toISOString();
      const activeCases = get().loanCases.filter(
        c => c.customerId === id && !['cancelled', 'withdrawn', 'approved'].includes(c.status)
      );
      if (activeCases.length > 0) {
        // Optimistic state update
        set((s) => ({
          loanCases: s.loanCases.map(c =>
            c.customerId === id && !['cancelled', 'withdrawn', 'approved'].includes(c.status)
              ? { ...c, status: 'cancelled', updatedAt: now }
              : c
          ),
        }));
        // Persist to DB
        const { error: cancelErr } = await supabase.from('loan_cases')
          .update({ status: 'cancelled', updated_at: now })
          .eq('customer_id', id)
          .not('status', 'in', '("cancelled","withdrawn","approved")');
        if (cancelErr) console.error('cancelLoanCases failed:', cancelErr.message);
        // Add a visible activity entry on each case so the banker sees why it was cancelled
        const salesPerson = get().users.find(u => u.id === (prev ?? get().customers.find(c => c.id === id))?.assignedSalesId);
        for (const lc of activeCases) {
          const activityRow = {
            id: crypto.randomUUID(),
            case_id: lc.id,
            user_id: prev?.assignedSalesId ?? '',
            user_name: salesPerson?.name ?? 'Salesman',
            user_role: 'salesperson',
            type: 'status_change',
            content: 'Case cancelled — customer moved to bin',
            old_status: lc.status,
            new_status: 'cancelled',
            created_at: now,
          };
          set((s) => ({
            loanCaseActivities: [...s.loanCaseActivities, {
              id: activityRow.id, caseId: lc.id,
              userId: activityRow.user_id, userName: activityRow.user_name, userRole: 'salesperson',
              type: 'status_change', content: activityRow.content,
              oldStatus: lc.status, newStatus: 'cancelled', createdAt: now,
            }],
          }));
          await supabase.from('loan_case_activity').insert(activityRow);
        }
      }
    }
    if (!prev) return;
    const dirs = dirIds(get().users);
    // #9 Loan submitted by salesman
    if (customer.loanApplications && customer.loanApplications.length > (prev.loanApplications?.length ?? 0)) {
      const latest = customer.loanApplications[customer.loanApplications.length - 1];
      sendPush(dirs, '🏦 Loan submitted', `${prev.name} – ${latest.bank}`, '/customers', id);
    }
    // #10 Loan approved / #11 Loan rejected
    if (customer.loanApplications) {
      const prevApps = prev.loanApplications ?? [];
      customer.loanApplications.forEach((app, i) => {
        const prevApp = prevApps[i];
        if (app.status === 'approved' && prevApp?.status !== 'approved') {
          sendPush([prev.assignedSalesId], '✅ Loan approved!', `${prev.name} – ${app.bank}`, '/customers', id);
        }
        if (app.status === 'rejected' && prevApp?.status !== 'rejected') {
          sendPush([prev.assignedSalesId], '❌ Loan rejected', `${prev.name} – ${app.bank}`, '/customers', id);
        }
      });
    }
    // #12 New loan work order
    if (customer.loanWorkOrder && !prev.loanWorkOrder) {
      sendPush(dirs, '📄 Loan work order', `New loan work order for ${prev.name}`, '/customers', id);
    }
    // #13 New cash work order
    if (customer.cashWorkOrder && !prev.cashWorkOrder) {
      sendPush(dirs, '💵 Cash work order', `New cash work order for ${prev.name}`, '/customers', id);
    }
    // #26 Commission calculated
    if (customer.commission && !prev.commission) {
      sendPush([prev.assignedSalesId], '💰 Commission calculated', `Your commission for ${prev.name} is RM ${customer.commission.toLocaleString()}`, '/customers', id);
    }
  },
  deleteCustomer: async (id) => {
    const now = new Date().toISOString();
    const activeCases = get().loanCases.filter(
      c => c.customerId === id && !['cancelled', 'withdrawn', 'approved'].includes(c.status)
    );
    if (activeCases.length > 0) {
      set((s) => ({
        loanCases: s.loanCases.map(c =>
          c.customerId === id && !['cancelled', 'withdrawn', 'approved'].includes(c.status)
            ? { ...c, status: 'cancelled', updatedAt: now }
            : c
        ),
      }));
      await supabase.from('loan_cases')
        .update({ status: 'cancelled', updated_at: now })
        .eq('customer_id', id)
        .not('status', 'in', '("cancelled","withdrawn","approved")');
    }
    set((s) => ({ customers: s.customers.filter((c) => c.id !== id) }));
    const { error } = await supabase.from('customers').delete().eq('id', id);
    if (error) {
      console.error('deleteCustomer failed:', error.message);
    } else {
      supabase.from('notifications').update({ is_read: true }).eq('reference_id', id).then(() => {});
      set(s => ({ notifications: s.notifications.filter(n => n.referenceId !== id) }));
    }
    // Always re-sync after delete — prevents cases where other leads temporarily vanish
    const { data } = await supabase.from('customers').select('*');
    if (data) set({ customers: data.map(rowToCustomer) });
  },

  // Test Drives
  addTestDrive: async (testDrive) => {
    set((s) => ({ testDrives: [...s.testDrives, testDrive] }));
    const { error } = await supabase.from('test_drives').insert(testDriveToRow(testDrive));
    if (error) console.error('addTestDrive failed:', error.message);
  },
  updateTestDrive: async (id, testDrive) => {
    set((s) => ({ testDrives: s.testDrives.map((t) => (t.id === id ? { ...t, ...testDrive } : t)) }));
    await supabase.from('test_drives').update(testDriveToRow(testDrive)).eq('id', id);
  },
  deleteTestDrive: async (id) => {
    set((s) => ({ testDrives: s.testDrives.filter((t) => t.id !== id) }));
    await supabase.from('test_drives').delete().eq('id', id);
  },

  // Personal Reminders
  addPersonalReminder: async (reminder) => {
    set((s) => ({ personalReminders: [...s.personalReminders, reminder] }));
    const { error } = await supabase.from('personal_reminders').insert(reminderToRow(reminder));
    if (error) console.error('addPersonalReminder failed:', error.message);
  },
  updatePersonalReminder: async (id, reminder) => {
    set((s) => ({ personalReminders: s.personalReminders.map((r) => (r.id === id ? { ...r, ...reminder } : r)) }));
    await supabase.from('personal_reminders').update(reminderToRow(reminder)).eq('id', id);
  },
  deletePersonalReminder: async (id) => {
    set((s) => ({ personalReminders: s.personalReminders.filter((r) => r.id !== id) }));
    await supabase.from('personal_reminders').delete().eq('id', id);
  },

  // These three set local state optimistically first, then write through to Supabase.
  // If the write silently fails (dropped connection, PWA backgrounded mid-request —
  // the same class of issue behind the delete-bug/loadAll fixes above) and nothing
  // rolls the optimistic state back, the user keeps seeing their change locally, but
  // the next loadAll() overwrites kanbanColumns wholesale from the DB (see the
  // kanban_columns fetch above) with whatever never got saved — which is exactly what
  // makes a whole column (and the cards dragged into it) seem to vanish on reload.
  // Retry once, and on continued failure roll back so the UI matches what's actually
  // persisted instead of silently drifting from it.
  addKanbanColumn: async (column) => {
    set((s) => ({ kanbanColumns: [...s.kanbanColumns, column] }));
    let { error } = await supabase.from('kanban_columns').insert(kanbanColumnToRow(column));
    if (error) {
      await new Promise((r) => setTimeout(r, 1500));
      ({ error } = await supabase.from('kanban_columns').insert(kanbanColumnToRow(column)));
    }
    if (error) {
      console.error('addKanbanColumn failed, rolling back:', error.message);
      set((s) => ({ kanbanColumns: s.kanbanColumns.filter((c) => c.id !== column.id) }));
    }
  },
  updateKanbanColumn: async (id, patch) => {
    const previous = get().kanbanColumns.find((c) => c.id === id);
    set((s) => ({ kanbanColumns: s.kanbanColumns.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
    let { error } = await supabase.from('kanban_columns').update(kanbanColumnToRow(patch)).eq('id', id);
    if (error) {
      await new Promise((r) => setTimeout(r, 1500));
      ({ error } = await supabase.from('kanban_columns').update(kanbanColumnToRow(patch)).eq('id', id));
    }
    if (error) {
      console.error('updateKanbanColumn failed, rolling back:', error.message);
      if (previous) set((s) => ({ kanbanColumns: s.kanbanColumns.map((c) => (c.id === id ? previous : c)) }));
    }
  },
  deleteKanbanColumn: async (id) => {
    const previous = get().kanbanColumns.find((c) => c.id === id);
    set((s) => ({ kanbanColumns: s.kanbanColumns.filter((c) => c.id !== id) }));
    let { error } = await supabase.from('kanban_columns').delete().eq('id', id);
    if (error) {
      await new Promise((r) => setTimeout(r, 1500));
      ({ error } = await supabase.from('kanban_columns').delete().eq('id', id));
    }
    if (error) {
      console.error('deleteKanbanColumn failed, rolling back:', error.message);
      if (previous) set((s) => ({ kanbanColumns: [...s.kanbanColumns, previous] }));
    }
  },
  loadKanbanColumnsForUser: async (userId) => {
    const { data: cols, error } = await supabase.from('kanban_columns').select('*')
      .eq('user_id', userId).order('sort_order', { ascending: true });
    if (error) { console.error('loadKanbanColumnsForUser failed:', error.message); return; }
    // Merge: replace this user's rows, leave every other user's rows (own board,
    // any other salesperson already browsed this session) untouched.
    set((s) => ({
      kanbanColumns: [...s.kanbanColumns.filter((c) => c.userId !== userId), ...(cols ?? []).map(rowToKanbanColumn)],
    }));
  },

  markNotificationsReadByRef: async (referenceId) => {
    const userId = get().currentUser?.id;
    if (!userId) return;
    set((s) => ({
      notifications: s.notifications.map(n =>
        n.referenceId === referenceId ? { ...n, isRead: true } : n
      ).filter(n => !n.isRead),
    }));
    await supabase.from('notifications')
      .update({ is_read: true })
      .eq('reference_id', referenceId)
      .eq('user_id', userId)
      .eq('is_read', false);
  },

  drainToastQueue: () => set({ toastQueue: [] }),

  markNotificationReadById: async (id) => {
    const userId = get().currentUser?.id;
    if (!userId) return;
    set((s) => ({ notifications: s.notifications.filter(n => n.id !== id) }));
    await supabase.from('notifications').update({ is_read: true }).eq('id', id).eq('user_id', userId);
  },

  setBankerOpenCaseId: (id) => set({ bankerOpenCaseId: id }),

  setViewPreference: (userId, page, view) =>
    set((s) => ({
      viewPreference: {
        ...s.viewPreference,
        [`${userId}-${page}`]: view,
      },
    })),

  addDealer: async (dealer) => {
    set((s) => ({ dealers: [...s.dealers, dealer] }));
    const { error } = await supabase.from('dealers').insert(dealerToRow(dealer));
    if (error) {
      set((s) => ({ dealers: s.dealers.filter((d) => d.id !== dealer.id) }));
      throw new Error(error.message);
    }
  },
  updateDealer: async (id, updates) => {
    const before = get().dealers.find((d) => d.id === id);
    set((s) => ({ dealers: s.dealers.map((d) => d.id === id ? { ...d, ...updates } : d) }));
    const { error } = await supabase.from('dealers').update(dealerToRow(updates)).eq('id', id);
    if (error) {
      if (before) set((s) => ({ dealers: s.dealers.map((d) => d.id === id ? before : d) }));
      throw new Error(error.message);
    }
  },
  deleteDealer: async (id) => {
    set((s) => ({ dealers: s.dealers.filter((d) => d.id !== id) }));
    await supabase.from('dealers').delete().eq('id', id);
  },

  addWorkshop: async (workshop) => {
    set((s) => ({ workshops: [...s.workshops, workshop] }));
    const { error } = await supabase.from('workshops').insert(workshopToRow(workshop));
    if (error) {
      set((s) => ({ workshops: s.workshops.filter((w) => w.id !== workshop.id) }));
      throw new Error(error.message);
    }
  },
  updateWorkshop: async (id, updates) => {
    set((s) => ({ workshops: s.workshops.map((w) => w.id === id ? { ...w, ...updates } : w) }));
    await supabase.from('workshops').update(workshopToRow(updates)).eq('id', id);
  },
  deleteWorkshop: async (id) => {
    set((s) => ({ workshops: s.workshops.filter((w) => w.id !== id) }));
    await supabase.from('workshops').delete().eq('id', id);
  },

  addSupplier: async (supplier) => {
    set((s) => ({ suppliers: [...s.suppliers, supplier] }));
    const { error } = await supabase.from('suppliers').insert(supplier);
    if (error) {
      set((s) => ({ suppliers: s.suppliers.filter((s2) => s2.id !== supplier.id) }));
      throw new Error(error.message);
    }
  },
  deleteSupplier: async (id) => {
    set((s) => ({ suppliers: s.suppliers.filter((s2) => s2.id !== id) }));
    await supabase.from('suppliers').delete().eq('id', id);
  },

  addMerchant: async (merchant) => {
    set((s) => ({ merchants: [...s.merchants, merchant] }));
    const { error } = await supabase.from('merchants').insert(merchant);
    if (error) { console.error('addMerchant failed:', error.message); set((s) => ({ merchants: s.merchants.filter((m) => m.id !== merchant.id) })); return false; }
    return true;
  },
  // Only the shop of one car cost changes (inside the database, against the list as it is now).
  // Tally money out pays bills / car costs on the server; show what changed at once.
  applyTallyPay: (actor, saved) => {
    if (get().currentUser?.id !== actor) return;
    get().applyCompanyBankPayment(actor, { payments: (saved.payments ?? []) as never, journals: (saved.journals ?? []) as never });
    const cars = saved.cars ?? [];
    if (cars.length) set((s) => ({ cars: s.cars.map((c) => { const x = cars.find((v) => v.id === c.id); return x ? { ...c, miscCosts: parseJsonField<MiscCost[]>(x.misc_costs) ?? [] } : c; }) }));
  },
  setMiscCostShop: async (carId, miscId, shop) => {
    const { data, error } = await supabase.rpc('uc_car_misc_cost_set_merchant', { p_car_id: carId, p_misc_id: miscId, p_merchant: shop });
    if (error) throw new Error(/uc_car_misc_cost_set_merchant/.test(error.message) ? 'Run the SQL for car costs first.' : 'Could not save the shop. Try again.');
    const list = parseJsonField<MiscCost[]>(data) ?? [];
    set((s) => ({ cars: s.cars.map((c) => c.id === carId ? { ...c, miscCosts: list } : c) }));
  },
  updateMerchant: async (id, updates) => {
    set((s) => ({ merchants: s.merchants.map((m) => m.id === id ? { ...m, ...updates } : m) }));
    await supabase.from('merchants').update(updates).eq('id', id);
  },
  deleteMerchant: async (id) => {
    set((s) => ({ merchants: s.merchants.filter((m) => m.id !== id) }));
    await supabase.from('merchants').delete().eq('id', id);
  },

  addClaimCategory: async (category) => {
    set((s) => ({ claimCategories: [...s.claimCategories, category] }));
    const { error } = await supabase.from('claim_categories').insert(category);
    if (error) {
      set((s) => ({ claimCategories: s.claimCategories.filter((c) => c.id !== category.id) }));
      throw new Error(error.message);
    }
  },
  deleteClaimCategory: async (id) => {
    set((s) => ({ claimCategories: s.claimCategories.filter((c) => c.id !== id) }));
    await supabase.from('claim_categories').delete().eq('id', id);
  },

  addLedgerAccount: async (account) => {
    const savingActor=get().currentUser?.id;

    await confirmFinanceWrite(financeFrom('ledger_accounts').insert(ledgerAccountToRow(account)));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ ledgerAccounts: [...s.ledgerAccounts, account] }));

  },
  deleteLedgerAccount: async (id) => {
    const savingActor=get().currentUser?.id;

    await confirmFinanceWrite(financeFrom('ledger_accounts').delete().eq('id', id));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ ledgerAccounts: s.ledgerAccounts.filter((a) => a.id !== id) }));
  },

  addJournalEntry: async (entry) => {
    const savingActor=get().currentUser?.id;

    const confirmed=await confirmFinanceWrite(financeFrom('journal_entries').insert(journalEntryToRow(entry)));
    const saved=import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE==='1'&&confirmed.data?.[0]?rowToJournalEntry(confirmed.data[0]):entry;
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ journalEntries: [saved, ...s.journalEntries.filter(e=>e.id!==saved.id)] }));

  },
  batchAddJournalEntries: async (entries) => {
    const savingActor=get().currentUser?.id;
    if (!entries.length) return;

    await confirmFinanceWrite(financeFrom('journal_entries').insert(entries.map(journalEntryToRow)));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ journalEntries: [...entries, ...s.journalEntries] }));
  },
  // Corrections are voided, never deleted — the entry (and the mistake) stay
  // on record, just marked reversed, with who and why.
  voidJournalEntry: async (id, voidedBy, reason) => {
    const savingActor=get().currentUser?.id;
    const patch = { voided: true, voidedBy, voidedAt: new Date().toISOString(), voidReason: reason };

    await confirmFinanceWrite(financeFrom('journal_entries').update(journalEntryToRow(patch)).eq('id', id));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ journalEntries: s.journalEntries.map((e) => e.id === id ? { ...e, ...patch } : e) }));
  },

  // Undo a cancel made a moment ago when the step after it failed.
  restoreJournalEntry: async (id) => {
    const savingActor=get().currentUser?.id;
    const patch = { voided: false, voidedBy: undefined, voidedAt: undefined, voidReason: undefined };
    await confirmFinanceWrite(financeFrom('journal_entries').update(journalEntryToRow(patch)).eq('id', id));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ journalEntries: s.journalEntries.map((e) => e.id === id ? { ...e, ...patch } : e) }));
  },

  addPayment: async (payment) => {
    const savingActor=get().currentUser?.id;

    await confirmFinanceWrite(financeFrom('payments').insert(paymentToRow(payment)));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ payments: [payment, ...s.payments] }));

    const PAYMENT_TYPE_LABELS: Record<string, string> = {
      salesman_commission: 'Commission', intake_bonus: 'Intake Bonus',
      source_commission: 'Source Comm.', repair: 'Workshop', misc_cost: 'Misc Cost',
      consignment_payout: 'Consignment', panel_charge: 'Panel Charge',
      purchase_settlement: 'Settlement',
    };
    const label = PAYMENT_TYPE_LABELS[payment.type] ?? payment.type;
    const amtStr = `RM ${payment.amount.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    sendPush(
      mgmtIds(get().users),
      `💳 New payment pending`,
      `${payment.recipientName} · ${amtStr} · ${label}`,
      '/finance',
    );
  },
  applyBonusPayrollPosting: (actor, snapshot) => {
    if (get().currentUser?.id !== actor) return;
    const payments=(snapshot.payrollPayments??[]).map(rowToPayment),journal=snapshot.payrollJournal?rowToJournalEntry(snapshot.payrollJournal):null,account=snapshot.payrollAccount?rowToLedgerAccount(snapshot.payrollAccount):null;
    set(s=>({payments:mergeBonusRows(payments,s.payments,p=>p.type==='campaign_bonus'||!payments.some(n=>n.id===p.id)),journalEntries:journal?[journal,...s.journalEntries.filter(j=>j.id!==journal.id)]:s.journalEntries,ledgerAccounts:account?[account,...s.ledgerAccounts.filter(a=>a.id!==account.id)]:s.ledgerAccounts}));
  },
  batchAddPayments: async (newPayments) => {
    const savingActor=get().currentUser?.id;
    if (!newPayments.length) return;

    await confirmFinanceWrite(financeFrom('payments').insert(newPayments.map(paymentToRow)));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ payments: [...newPayments, ...s.payments] }));
  },
  applyCompanyBankPayment: (actor, saved) => {
    if (get().currentUser?.id !== actor) return;
    const rows = saved.payments.map(rowToPayment), journals = saved.journals.map(rowToJournalEntry), correctedRepairs=saved.repairs?.map(rowToRepair);
    set(s => ({ ...(correctedRepairs ? {repairs:[...correctedRepairs,...s.repairs.filter(r=>!correctedRepairs.some(v=>v.id===r.id))]} : {}), payments: [...rows, ...s.payments.filter(p => !rows.some(r => r.id === p.id))], journalEntries: [...journals, ...s.journalEntries.filter(j => !journals.some(r => r.id === j.id))], ...(saved.car ? { cars: [rowToCar(saved.car), ...s.cars.filter(c => c.id !== saved.car?.id)] } : {}) }));
  },
  updatePayment: async (id, updates) => {
    if (get().payments.find(p => p.id === id)?.type === 'campaign_bonus') {
      const actingUser = get().currentUser?.id;
      if (updates.status !== 'transferred' || Object.keys(updates).some(k => !['status','transferredAt','transferredBy','receiptUrl','notes'].includes(k))) throw new Error('Confirmed campaign bonus amounts are fixed.');
      const result = await bonusCampaignRequest<{payment:any;journal:any}>('settle_bonus',{paymentId:id,transferredAt:updates.transferredAt,notes:updates.notes ?? '',...(updates.receiptUrl?{receiptUrl:updates.receiptUrl}:{})});
      if (get().currentUser?.id !== actingUser) return;
      const payment=rowToPayment(result.payment),journal=rowToJournalEntry(result.journal);
      set(s=>({payments:s.payments.map(p=>p.id===id?payment:p),journalEntries:[journal,...s.journalEntries.filter(j=>j.id!==journal.id)]}));
      return;
    }

    const savingActor=get().currentUser?.id;
    const confirmed=await confirmFinanceWrite(financeFrom('payments').update(paymentToRow(updates)).eq('id', id));
    const saved=import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE==='1'&&confirmed.data?.[0]?rowToPayment(confirmed.data[0]):updates;
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ payments: s.payments.map((p) => p.id === id ? { ...p, ...saved } : p) }));
  },
  deletePayment: async (id) => {
    const savingActor=get().currentUser?.id;
    if (get().payments.find(p => p.id === id)?.type === 'campaign_bonus') throw new Error('Use a separate adjustment for confirmed campaign bonuses.');

    await confirmFinanceWrite(financeFrom('payments').delete().eq('id', id));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ payments: s.payments.filter((p) => p.id !== id) }));
  },

  addBankStatementUpload: async (upload) => {
    const savingActor=get().currentUser?.id;

    await confirmFinanceWrite(financeFrom('bank_statement_uploads').insert(bankStatementUploadToRow(upload)));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ bankStatementUploads: [upload, ...s.bankStatementUploads] }));

  },
  updateBankStatementUpload: async (id, updates) => {
    const savingActor=get().currentUser?.id;

    await confirmFinanceWrite(financeFrom('bank_statement_uploads').update(bankStatementUploadToRow(updates)).eq('id', id));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ bankStatementUploads: s.bankStatementUploads.map((u) => u.id === id ? { ...u, ...updates } : u) }));
  },
  addBankTransactions: async (txns) => {
    const savingActor=get().currentUser?.id;
    if (!txns.length) return;

    await confirmFinanceWrite(financeFrom('bank_transactions').insert(txns.map(bankTransactionToRow)));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ bankTransactions: [...txns, ...s.bankTransactions] }));

  },
  updateBankTransaction: async (id, updates) => {
    const savingActor=get().currentUser?.id;

    await confirmFinanceWrite(financeFrom('bank_transactions').update(bankTransactionToRow(updates)).eq('id', id));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ bankTransactions: s.bankTransactions.map((t) => t.id === id ? { ...t, ...updates } : t) }));
  },

  addExternalSalesman: async (s) => {
    set((st) => ({ externalSalesmen: [...st.externalSalesmen, s] }));
    const row = externalSalesmanToRow(s);
    delete row.id; // let Supabase generate the UUID
    let data: any;
    try {
      const res = await financeFrom('external_salesmen').insert(row).select();
      if (res.error) throw new Error(res.error.message);
      data = Array.isArray(res.data) ? res.data[0] : res.data;
      if (!data?.id) throw new Error('Could not save the agent. Reload and try again.');
    } catch (e) {
      set((st) => ({ externalSalesmen: st.externalSalesmen.filter((x) => x.id !== s.id) }));
      throw e instanceof Error ? e : new Error('Could not save the agent');
    }
    // Replace temp optimistic entry with real DB record (gets the proper UUID)
    if (data) {
      const saved = rowToExternalSalesman(data);
      set((st) => ({
        externalSalesmen: st.externalSalesmen.some((x) => x.id === saved.id)
          ? st.externalSalesmen.filter((x) => x.id !== s.id)
          : st.externalSalesmen.map((x) => x.id === s.id ? saved : x),
      }));
      return saved.id;
    }
    throw new Error('Could not save the agent. Reload and try again.');
  },
  updateExternalSalesman: async (id, s) => {
    set((st) => ({ externalSalesmen: st.externalSalesmen.map((x) => x.id === id ? { ...x, ...s } : x) }));
    await financeFrom('external_salesmen').update(externalSalesmanToRow(s)).eq('id', id);
  },
  deleteExternalSalesman: async (id) => {
    set((st) => ({ externalSalesmen: st.externalSalesmen.filter((x) => x.id !== id) }));
    await financeFrom('external_salesmen').delete().eq('id', id);
  },

  addBanker: async (b) => {
    set((st) => ({ bankers: [...st.bankers, b] }));
    const row = bankerToRow(b);
    delete row.id;
    const { data, error } = await supabase.from('bankers').insert(row).select().single();
    if (error) {
      set((st) => ({ bankers: st.bankers.filter((x) => x.id !== b.id) }));
      throw new Error(error.message);
    }
    if (data) set((st) => ({ bankers: st.bankers.map((x) => x.id === b.id ? rowToBanker(data) : x) }));
  },
  updateBanker: async (id, b) => {
    set((st) => ({ bankers: st.bankers.map((x) => x.id === id ? { ...x, ...b } : x) }));
    const { error } = await supabase.from('bankers').update(bankerToRow(b)).eq('id', id);
    if (error) console.error('updateBanker failed:', error.message);
  },
  deleteBanker: async (id) => {
    set((st) => ({ bankers: st.bankers.filter((x) => x.id !== id) }));
    await supabase.from('bankers').delete().eq('id', id);
  },

  // Car Movements
  addCarMovement: async (m) => {
    set((st) => ({ carMovements: [m, ...st.carMovements] }));
    const { data, error } = await supabase.from('car_movements').insert({
      id: m.id,
      car_id: m.carId ?? null,
      car_plate: m.carPlate,
      type: m.type,
      user_id: m.userId,
      user_name: m.userName,
      reason: m.reason ?? null,
      notes: m.notes ?? null,
      destination_type: m.destinationType ?? null,
      destination_name: m.destinationName ?? null,
      created_at: m.createdAt,
    }).select().single();
    if (error) {
      set((st) => ({ carMovements: st.carMovements.filter((x) => x.id !== m.id) }));
      throw new Error(error.message);
    }
    if (data) set((st) => ({ carMovements: st.carMovements.map((x) => x.id === m.id ? rowToCarMovement(data) : x) }));
  },

  // Shipments
  addShipment: async (s) => {
    set((st) => ({ shipments: [...st.shipments, s] }));
    const row = shipmentToRow(s);
    delete row.id;
    const { data, error } = await supabase.from('shipments').insert(row).select().single();
    if (error) {
      set((st) => ({ shipments: st.shipments.filter((x) => x.id !== s.id) }));
      throw new Error(error.message);
    }
    if (data) set((st) => ({ shipments: st.shipments.map((x) => x.id === s.id ? rowToShipment(data) : x) }));
  },
  updateShipment: async (id, s) => {
    set((st) => ({ shipments: st.shipments.map((x) => x.id === id ? { ...x, ...s } : x) }));
    const { error } = await supabase.from('shipments').update(shipmentToRow(s)).eq('id', id);
    if (error) console.error('updateShipment failed:', error.message);
  },
  deleteShipment: async (id) => {
    set((st) => ({ shipments: st.shipments.filter((x) => x.id !== id) }));
    await supabase.from('shipments').delete().eq('id', id);
  },

  // Loan Cases
  addLoanCase: async (loanCase) => {
    set((s) => ({ loanCases: [...s.loanCases, loanCase] }));
    const { error } = await supabase.from('loan_cases').insert({
      id: loanCase.id,
      customer_id: loanCase.customerId,
      car_id: loanCase.carId ?? null,
      salesman_id: loanCase.salesmanId,
      banker_id: loanCase.bankerId,
      banker_name: loanCase.bankerName ?? null,
      bank: loanCase.bank,
      loan_amount: loanCase.loanAmount,
      applicant_interview_text: loanCase.applicantInterviewText ?? null,
      guarantor_interview_text: loanCase.guarantorInterviewText ?? null,
      additional_interview_text: loanCase.additionalInterviewText ?? null,
      status: loanCase.status,
      created_at: loanCase.createdAt,
      updated_at: loanCase.updatedAt,
    });
    if (error) {
      set((s) => ({ loanCases: s.loanCases.filter((c) => c.id !== loanCase.id) }));
      throw new Error(error.message);
    }
    // Notify the banker (support both User.id and Banker.id formats)
    const salesman = get().users.find(u => u.id === loanCase.salesmanId);
    const customer = get().customers.find(c => c.id === loanCase.customerId);
    const bankerUser = get().users.find(u => u.id === loanCase.bankerId)
      ?? (() => {
        const profile = get().bankers.find(b => b.id === loanCase.bankerId);
        return profile?.userId ? get().users.find(u => u.id === profile.userId) : undefined;
      })();
    if (bankerUser && bankHasBankerPortal(loanCase.bank)) {
      sendPush([bankerUser.id], '📋 New case submitted', `${salesman?.name ?? 'Salesman'} – ${customer?.name ?? 'Customer'} · RM ${loanCase.loanAmount.toLocaleString()}`, '/banker-dashboard', loanCase.id);
    }
  },
  updateLoanCase: async (id, updates) => {
    const prev = get().loanCases.find(c => c.id === id);
    const now = new Date().toISOString();
    set((s) => ({ loanCases: s.loanCases.map((c) => c.id === id ? { ...c, ...updates, updatedAt: now } : c) }));
    const dbRow: any = { updated_at: now };
    if (updates.carId !== undefined) dbRow.car_id = updates.carId;
    if (updates.status !== undefined) dbRow.status = updates.status;
    if (updates.applicantInterviewText !== undefined) dbRow.applicant_interview_text = updates.applicantInterviewText;
    if (updates.guarantorInterviewText !== undefined) dbRow.guarantor_interview_text = updates.guarantorInterviewText;
    if (updates.additionalInterviewText !== undefined) dbRow.additional_interview_text = updates.additionalInterviewText;
    if (updates.bankerName !== undefined) dbRow.banker_name = updates.bankerName;
    if (updates.approvedAmount !== undefined) dbRow.approved_amount = updates.approvedAmount;
    if (updates.interestRate !== undefined) dbRow.interest_rate = updates.interestRate;
    if (updates.tenure !== undefined) dbRow.tenure = updates.tenure;
    if (updates.bankProducts !== undefined) dbRow.bank_products = updates.bankProducts;
    // 'in' check (not !== undefined) so passing carChangeFollowUp: undefined to clear the flag is distinguishable from omitting it
    if ('carChangeFollowUp' in updates) dbRow.car_change_follow_up = updates.carChangeFollowUp ?? null;
    if ('carSoldAlert' in updates) dbRow.car_sold_alert = updates.carSoldAlert ?? null;
    const { error } = await supabase.from('loan_cases').update(dbRow).eq('id', id);
    if (error) {
      if (prev) set((s) => ({ loanCases: s.loanCases.map((c) => c.id === id ? prev : c) }));
      throw new Error(error.message);
    }
    // Resolve banker User account from either User.id or Banker.id
    const resolveBankerUser = (bankerId: string) =>
      get().users.find(u => u.id === bankerId) ??
      (() => {
        const profile = get().bankers.find(b => b.id === bankerId);
        return profile?.userId ? get().users.find(u => u.id === profile.userId) : undefined;
      })();

    // Notify banker when guarantor info is added for the first time
    if (updates.guarantorInterviewText && !prev?.guarantorInterviewText && prev && bankHasBankerPortal(prev.bank)) {
      const cust = get().customers.find(c => c.id === prev.customerId);
      const bankerUser = resolveBankerUser(prev.bankerId);
      if (bankerUser) {
        sendPush([bankerUser.id], '👤 Guarantor added', `${prev.bank} · ${cust?.name ?? 'Customer'} – interview notes available`, '/banker-dashboard', id);
      }
    }
    // Notify on status change
    if (updates.status && prev?.status !== updates.status && prev && bankHasBankerPortal(prev.bank)) {
      const cust = get().customers.find(c => c.id === prev.customerId);
      const custName = cust?.name ?? 'Customer';
      // Banker → salesman updates
      const toSalesmanLabels: Record<string, string> = {
        under_review:   'Under Review',
        approved:       'Approved ✅',
        rejected:       'Rejected ❌',
        need_more_info: 'More Info Needed',
      };
      const salesLabel = toSalesmanLabels[updates.status];
      if (salesLabel) {
        sendPush([prev.salesmanId], `📋 Case ${salesLabel}`, `${prev.bank} · ${custName}`, `/loan-cases?case=${id}`, id);
      }
      // Salesman → banker updates
      if (updates.status === 'appeal') {
        const bankerUser = resolveBankerUser(prev.bankerId);
        if (bankerUser) {
          sendPush([bankerUser.id], '🔁 Appeal filed', `${custName} · ${prev.bank} case appealed`, '/banker-dashboard', id);
        }
      }
      if (updates.status === 'withdrawn') {
        const bankerUser = resolveBankerUser(prev.bankerId);
        if (bankerUser) {
          sendPush([bankerUser.id], '↩️ Case withdrawn', `${custName} · ${prev.bank} case withdrawn`, '/banker-dashboard', id);
        }
      }
    }
  },
  addLoanCaseActivity: async (activity) => {
    set((s) => ({ loanCaseActivities: [...s.loanCaseActivities, activity] }));
    await supabase.from('loan_case_activity').insert({
      id: activity.id,
      case_id: activity.caseId,
      user_id: activity.userId,
      user_name: activity.userName,
      user_role: activity.userRole,
      type: activity.type,
      content: activity.content ?? null,
      old_status: activity.oldStatus ?? null,
      new_status: activity.newStatus ?? null,
      created_at: activity.createdAt,
    });
    const resolveBankerUser = (bankerId: string) =>
      get().users.find(u => u.id === bankerId) ??
      (() => {
        const profile = get().bankers.find(b => b.id === bankerId);
        return profile?.userId ? get().users.find(u => u.id === profile.userId) : undefined;
      })();
    // Banker adds remark/instruction → notify salesman
    if ((activity.type === 'remark' || activity.type === 'instruction') && activity.userRole === 'banker') {
      const lc = get().loanCases.find(c => c.id === activity.caseId);
      if (lc && bankHasBankerPortal(lc.bank)) {
        const cust = get().customers.find(c => c.id === lc.customerId);
        const label = activity.type === 'instruction' ? 'Instruction' : 'Remark';
        sendPush([lc.salesmanId], `💬 Banker ${label}`, `${lc.bank} · ${cust?.name ?? 'Customer'}: ${activity.content ?? ''}`.slice(0, 100), `/loan-cases?case=${lc.id}`, lc.id);
      }
    }
    // Salesman adds remark → notify banker
    if (activity.type === 'remark' && activity.userRole !== 'banker') {
      const lc = get().loanCases.find(c => c.id === activity.caseId);
      if (lc && bankHasBankerPortal(lc.bank)) {
        const cust = get().customers.find(c => c.id === lc.customerId);
        const bankerUser = resolveBankerUser(lc.bankerId);
        if (bankerUser) {
          sendPush([bankerUser.id], '💬 Salesman Remark', `${lc.bank} · ${cust?.name ?? 'Customer'}: ${activity.content ?? ''}`.slice(0, 100), '/banker-dashboard', lc.id);
        }
      }
    }
  },
  addLoanCaseDocument: async (doc) => {
    set((s) => ({ loanCaseDocuments: [...s.loanCaseDocuments, doc] }));
    const { error } = await supabase.from('loan_case_documents').insert({
      id: doc.id,
      case_id: doc.caseId,
      type: doc.type,
      file_name: doc.fileName,
      file_path: doc.filePath,
      uploaded_at: doc.uploadedAt,
    });
    if (error) {
      set((s) => ({ loanCaseDocuments: s.loanCaseDocuments.filter((d) => d.id !== doc.id) }));
      throw new Error(error.message);
    }
    // Notify banker that new documents have been uploaded
    const lc = get().loanCases.find(c => c.id === doc.caseId);
    if (lc && bankHasBankerPortal(lc.bank)) {
      const banker = get().users.find(u => u.id === lc.bankerId);
      const cust = get().customers.find(c => c.id === lc.customerId);
      if (banker) {
        sendPush([banker.id], '📎 Document uploaded', `${lc.bank} · ${cust?.name ?? 'Customer'} – ${doc.fileName}`, '/banker-dashboard', lc.id);
      }
    }
  },
  deleteLoanCaseDocument: async (id) => {
    const doc = get().loanCaseDocuments.find(d => d.id === id);
    set((s) => ({ loanCaseDocuments: s.loanCaseDocuments.filter((d) => d.id !== id) }));
    if (doc) await supabase.storage.from('loan-documents').remove([doc.filePath]);
    await supabase.from('loan_case_documents').delete().eq('id', id);
  },

  // Investor Transactions
  addInvestorTransaction: async (txn) => {
    set((s) => ({ investorTransactions: [...s.investorTransactions, txn] }));
    const { error } = await financeFrom('investor_transactions').insert(investorTxnToRow(txn));
    if (error) {
      set((s) => ({ investorTransactions: s.investorTransactions.filter((t) => t.id !== txn.id) }));
      throw new Error(error.message);
    }
    // Notifications
    if (txn.type === 'withdrawal' && txn.status === 'pending') {
      const investor = get().users.find(u => u.id === txn.investorId);
      const amtStr = `RM ${txn.amount.toLocaleString()}`;
      sendPush(dirIds(get().users), '💸 Withdrawal request', `${investor?.name ?? 'Investor'} requests ${amtStr}`, '/investors', txn.id);
    }
    if (txn.type === 'top_up') {
      const amtStr = `RM ${txn.amount.toLocaleString()}`;
      sendPush([txn.investorId], '💰 Capital top-up', `${amtStr} has been added to your account`, '/investor-portal', txn.id);
    }
  },
  updateInvestorTransaction: async (id, updates) => {
    const prev = get().investorTransactions.find(t => t.id === id);
    set((s) => ({ investorTransactions: s.investorTransactions.map((t) => t.id === id ? { ...t, ...updates } : t) }));
    const { error } = await financeFrom('investor_transactions').update(investorTxnToRow(updates)).eq('id', id);
    if (error) {
      if (prev) set((s) => ({ investorTransactions: s.investorTransactions.map((t) => t.id === id ? prev : t) }));
      throw new Error(error.message);
    }
    if (!prev) return;
    // Notify investor on approval / rejection / transfer
    if (updates.status === 'approved' && prev.status !== 'approved') {
      const months = updates.waitingMonths ?? prev.waitingMonths ?? 3;
      sendPush([prev.investorId], '✅ Withdrawal approved', `RM ${prev.amount.toLocaleString()} – ${months} months waiting period`, '/investor-portal', id);
    }
    if (updates.status === 'rejected' && prev.status !== 'rejected') {
      sendPush([prev.investorId], '❌ Withdrawal rejected', `RM ${prev.amount.toLocaleString()} request was rejected`, '/investor-portal', id);
    }
    if (updates.status === 'transferred' && prev.status !== 'transferred') {
      sendPush([prev.investorId], '💸 Withdrawal transferred', `RM ${prev.amount.toLocaleString()} has been transferred`, '/investor-portal', id);
    }
  },

  addPayslip: async (p) => {
    const savingActor=get().currentUser?.id;

    await confirmFinanceWrite(financeFrom('payslips').insert(payslipToRow(p)));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ payslips: [p, ...s.payslips] }));

    sendPush([p.userId], '🧾 Payslip issued', `${p.payslipNo} is ready to view`, '/payroll', p.id);
  },

  // A payslip brought in line with its locked payroll month.
  updatePayslip: async (p) => {
    const savingActor=get().currentUser?.id;
    const { id: _id, ...row } = payslipToRow(p);
    await confirmFinanceWrite(financeFrom('payslips').update(row).eq('id', p.id));
    if(get().currentUser?.id!==savingActor)return;
    set((s) => ({ payslips: s.payslips.map((x) => x.id === p.id ? p : x) }));
    sendPush([p.userId], '🧾 Payslip updated', `${p.payslipNo} has been updated`, '/payroll', p.id);
  },

  loadPayrollMonths: async () => {
    const actor = get().currentUser?.id;
    try {
      const res = await financeFrom('payroll_months').select('*').order('id', { ascending: false }).range(0, 999);
      if (res?.error) throw res.error;
      if (get().currentUser?.id !== actor) return false;
      set({ payrollMonths: (res?.data ?? []).map(rowToPayrollMonth), payrollMonthsReady: true });
      // Director pay rows; missing until its one-time setup is run, then simply empty.
      try {
        const fees = await financeFrom('director_fees').select('*').order('id', { ascending: false }).range(0, 999);
        if (fees?.error) throw fees.error;
        if (get().currentUser?.id === actor) set({ directorFees: (fees?.data ?? []).map(rowToDirectorFee) });
      } catch (err) { console.warn('Director pay not loaded:', err); }
      return true;
    } catch (err) {
      console.error('Loading payroll months failed:', err);
      if (get().currentUser?.id === actor) set({ payrollMonthsReady: false });
      return false;
    }
  },
  lockPayrollMonth: async (m) => {
    const actor = get().currentUser?.id;
    const res = await confirmFinanceWrite(financeFrom('payroll_months').insert(payrollMonthToRow(m)));
    if (get().currentUser?.id !== actor) return;
    const saved = res?.data?.[0] ? rowToPayrollMonth(res.data[0]) : m;
    set((s) => ({ payrollMonths: [saved, ...s.payrollMonths.filter(x => x.month !== saved.month)] }));
  },
  saveDirectorFee: async (month, userId, a) => {
    const actor = get().currentUser?.id;
    const id = `${month}:${userId}`;
    const old = get().directorFees.find(f => f.id === id);
    // Allowances are sent when set (or when clearing an old one).
    const amounts = { used_car: a.usedCar, garage: a.garage,
      ...(a.usedCarAllowance || old?.usedCarAllowance ? { used_car_allowance: a.usedCarAllowance } : {}),
      ...(a.garageAllowance || old?.garageAllowance ? { garage_allowance: a.garageAllowance } : {}) };
    const res = await confirmFinanceWrite(old
      ? financeFrom('director_fees').update(amounts).eq('id', id)
      : financeFrom('director_fees').insert({ id, month, user_id: userId, ...amounts }));
    if (get().currentUser?.id !== actor) return;
    const saved: DirectorFee = res?.data?.[0]?.id === id ? rowToDirectorFee(res.data[0]) : { ...old, id, month, userId, ...a };
    set((s) => ({ directorFees: [saved, ...s.directorFees.filter(f => f.id !== id)] }));
  },
  // links: the pay lines when confirming (null when that part is 0); false = Undo.
  setDirectorFeeConfirmed: async (month, userId, links) => {
    const actor = get().currentUser?.id;
    const id = `${month}:${userId}`;
    const had = !!get().directorFees.find(f => f.id === id)?.allowancePaymentId;
    const body = links === false
      ? { confirmed: false, payment_id: null, ...(had ? { allowance_payment_id: null } : {}) }
      : { confirmed: true, payment_id: links.paymentId, ...(links.allowancePaymentId ? { allowance_payment_id: links.allowancePaymentId } : {}) };
    const res = await confirmFinanceWrite(financeFrom('director_fees').update(body).eq('id', id));
    if (get().currentUser?.id !== actor) return;
    const row = res?.data?.[0]?.id === id ? res.data[0] : null;
    set((s) => ({ directorFees: s.directorFees.map(f => f.id !== id ? f : row ? rowToDirectorFee(row)
      : { ...f, confirmedAt: links === false ? undefined : new Date().toISOString(), paymentId: links === false ? undefined : links.paymentId ?? undefined, allowancePaymentId: links === false ? undefined : links.allowancePaymentId ?? undefined }) }));
  },
  deletePayslip: async (id) => {
    const actor = get().currentUser?.id;
    await confirmFinanceWrite(financeFrom('payslips').delete().eq('id', id));
    if (get().currentUser?.id !== actor) return;
    set((s) => ({ payslips: s.payslips.filter(p => p.id !== id) }));
  },
  unlockPayrollMonth: async (month) => {
    const actor = get().currentUser?.id;
    await confirmFinanceWrite(financeFrom('payroll_months').delete().eq('id', month));
    if (get().currentUser?.id !== actor) return;
    set((s) => ({ payrollMonths: s.payrollMonths.filter(x => x.month !== month) }));
  },

  // Returns false when the cost was not saved, so callers stop before making its bill.
  addMiscCost: async (carId, misc) => {
    const car = get().cars.find((c) => c.id === carId);
    if (!car) return false;
    // The same entry saved twice (a retry, or two screens) is added once.
    if ((car.miscCosts ?? []).some((m) => m.id === misc.id)) return true;
    const setCosts = (fn: (list: MiscCost[]) => MiscCost[]) => set((s) => ({ cars: s.cars.map((c) => c.id === carId ? { ...c, miscCosts: fn(c.miscCosts ?? []) } : c) }));
    setCosts((list) => [...list, misc]);
    const saved = await saveCarCost(carId, { add: misc });
    if (!saved) { setCosts((list) => list.filter((m) => m.id !== misc.id)); return false; }
    setCosts(() => saved);
    return true;
  },

  deleteMiscCost: async (carId, miscId) => {
    const car = get().cars.find((c) => c.id === carId);
    if (!car) return false;
    const removed = (car.miscCosts ?? []).find((m) => m.id === miscId);
    const setCosts = (fn: (list: MiscCost[]) => MiscCost[]) => set((s) => ({ cars: s.cars.map((c) => c.id === carId ? { ...c, miscCosts: fn(c.miscCosts ?? []) } : c) }));
    setCosts((list) => list.filter((m) => m.id !== miscId));
    const saved = await saveCarCost(carId, { remove: miscId });
    if (!saved) { if (removed) setCosts((list) => list.some((m) => m.id === miscId) ? list : [...list, removed]); return false; }
    setCosts(() => saved);
    return true;
  },
}), {
  name: 'autodream-session',
  // Wrapped so a full localStorage quota (large dataset on a device already near its
  // limit) degrades to "no cache, always fetch fresh" instead of crashing the app.
  storage: createJSONStorage(() => ({
    getItem: (name) => {
      const raw=localStorage.getItem(name);
      if(import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE!=='1')return raw;
      const safe=privateFinanceCacheJson(raw);
      try{if(safe===null)localStorage.removeItem(name);else localStorage.setItem(name,safe);}catch{}
      return safe;
    },
    setItem: (name, value) => {
      try {
        localStorage.setItem(name, import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE==='1'?(privateFinanceCacheJson(value)??'{}'):value);
      } catch (e) {
        console.warn('Caching app data locally failed (storage full?) — will reload from network next time.', e);
      }
    },
    removeItem: (name) => localStorage.removeItem(name),
  })),
  // Cache real data too (not just session), so a reload renders instantly from the
  // last-known snapshot instead of blocking on a fresh ~26-query fetch — loadAll()
  // still runs in the background right after and silently patches in fresh data.
  // `lastFetched` is deliberately NOT persisted, so that background refetch always
  // fires on a fresh app boot regardless of the 5-minute TTL below.
  partialize: (state) => ({
    currentUser: state.currentUser,
    viewPreference: state.viewPreference,
    loaded: state.loaded,
    phase2Loaded: state.phase2Loaded,
    users: state.users,
    cars: state.cars,
    repairs: state.repairs,
    quotations: state.quotations,
    instructions: state.instructions,
    customers: state.customers,
    testDrives: state.testDrives,
    personalReminders: state.personalReminders,
    kanbanColumns: state.kanbanColumns,
    dealers: state.dealers,
    workshops: state.workshops,
    suppliers: state.suppliers,
    merchants: state.merchants,
    claimCategories: state.claimCategories,
    ledgerAccounts: state.ledgerAccounts,
    journalEntries: state.journalEntries,
    externalSalesmen: state.externalSalesmen,
    bankers: state.bankers,
    shipments: state.shipments,
    carMovements: state.carMovements,
    loanCases: state.loanCases,
    loanCaseDocuments: state.loanCaseDocuments,
    loanCaseActivities: state.loanCaseActivities,
    payments: state.payments,
    bankStatementUploads: state.bankStatementUploads,
    bankTransactions: state.bankTransactions,
    investorTransactions: state.investorTransactions,
    payslips: state.payslips,
    notifications: state.notifications,
  }),
}));
