import BonusCampaigns from './pages/BonusCampaigns';
import React, { useEffect, useState, lazy, Suspense } from 'react';
import {
  HashRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
  useNavigate,
  Outlet,
  useParams,
} from 'react-router-dom';
import { useStore } from './store';
import Layout from './components/Layout';
import ToastContainer from './components/Toast';
import Login from './pages/Login';
import AccountRegistration from './pages/AccountRegistration';
import AccountSignInCheck from './pages/AccountSignInCheck';
import StaffAccountAccess from './pages/StaffAccountAccess';
import GarageReferralAccount from './pages/GarageReferralAccount';
import GarageReferralAccounts from './pages/GarageReferralAccounts';
import GarageReferralSettlement from './pages/GarageReferralSettlement';
import GarageSessionGate from './components/GarageSessionGate';
import { secureGarageLoginEnabled } from './lib/garageSession';
import Dashboard from './pages/Dashboard';
const Inventory=lazy(()=>import('./pages/Inventory'));

import CarDetail from './pages/CarDetail';
import Quotations from './pages/Quotations';
import Workshop from './pages/Workshop';
const Finance = lazy(() => import('./pages/Finance'));
import Payroll from './pages/Payroll';
import Team from './pages/Team';
import Reminders from './pages/Reminders';
import History from './pages/History';
import AIAssistant from './pages/AIAssistant';
import Customers from './pages/Customers';
import Commission from './pages/Commission';
import LoanCalculator from './pages/LoanCalculator';
import CarCompare from './pages/CarCompare';
import SalesDashboard from './pages/SalesDashboard';
import Calendar from './pages/Calendar';
import Data from './pages/Data';
import Investors from './pages/Investors';
const InvestorAccountPortal=lazy(()=>import('./pages/InvestorAccountPortal'));
const InvestorFinanceConsole=lazy(()=>import('./pages/InvestorFinanceConsole'));
const DealerAccounts=lazy(()=>import('./pages/DealerAccounts'));
const BankCheck=lazy(()=>import('./pages/BankCheck'));
const PdfTools=lazy(()=>import('./pages/PdfTools'));
const BookingFees=lazy(()=>import('./pages/BookingFees'));
import LoanCases from './pages/LoanCases';
import BankerDashboard from './pages/BankerDashboard';
import AdminDashboard from './pages/AdminDashboard';
import Payments from './pages/Payments';
import Claims from './pages/Claims';
import CarMovement from './pages/CarMovement';
import ChooseBusiness from './pages/ChooseBusiness';
import GarageHome from './pages/GarageHome';
import GarageTeamMembers from './pages/GarageTeamMembers';
import GarageDashboard from './pages/GarageDashboard';
import GarageSalesTools from './pages/GarageSalesTools';
const GarageFollowUps = lazy(() => import('./pages/GarageFollowUps'));
import GarageWorkOrderStart from './pages/GarageWorkOrderStart';
import GarageWorkOrderNewCustomer from './pages/GarageWorkOrderNewCustomer';
import GarageWorkOrderExistingCustomer from './pages/GarageWorkOrderExistingCustomer';
import GarageCustomerProfile from './pages/GarageCustomerProfile';
import GarageAddVehicle from './pages/GarageAddVehicle';
import GarageWorkOrderContinue from './pages/GarageWorkOrderContinue';
import GarageServiceStub from './pages/GarageServiceStub';
import GarageInvoiceDetail from './pages/GarageInvoiceDetail';
import GarageTintPackage from './pages/GarageTintPackage';
import GarageWorkOrderSummary from './pages/GarageWorkOrderSummary';
import GarageWorkOrderPayment from './pages/GarageWorkOrderPayment';
import GarageInstallerJobs from './pages/GarageInstallerJobs';
import GarageInstallerJobDetail from './pages/GarageInstallerJobDetail';
import GarageWorkFlowHub from './pages/GarageWorkFlowHub';
import GarageMyWorkOrders from './pages/GarageMyWorkOrders';
import GarageCalendar from './pages/GarageCalendar';
import GarageTintPricing from './pages/GarageTintPricing';
import GarageWorkOrderTracking from './pages/GarageWorkOrderTracking';
import GarageNoAccess from './pages/GarageNoAccess';
import { roleHome, landingPath, garageHome } from './utils/landingPath';
import { isGarageManager, canUseGarageSales, canUseGarageWorkshop,canUseGarageFinance,canUseGarageHome } from './utils/garageRoles';
const GaragePaymentReview=lazy(()=>import('./pages/GaragePaymentReview'));

const GarageBuildingProjects = lazy(() => import('./pages/GarageBuildingProjects'));
const GarageBuildingProject = lazy(() => import('./pages/GarageBuildingProject'));

// Layout wrapper for regular users — mounts once, stays mounted across navigation
function AuthedLayout() {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.businessAccess === 'garage') return <Navigate to={garageHome(currentUser.role)} replace />;
  if (currentUser.role === 'banker') return <Navigate to="/banker-dashboard" replace />;
  if (currentUser.role === 'investor') return <Navigate to="/investor-portal" replace />;
  return <Layout />;
}

// Garage pages — only for accounts with access to garage
function RequireGarage({ children }: { children: React.ReactNode }) {
  if (secureGarageLoginEnabled()) return <LegacyRequireGarage>{children}</LegacyRequireGarage>;
  return <LegacyRequireGarage>{children}</LegacyRequireGarage>;
}
function LegacyRequireGarage({ children }: { children: React.ReactNode }) {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.businessAccess === 'used_car') return <Navigate to={roleHome(currentUser.role)} replace />;
  return <>{children}</>;
}

// Garage role guards — enforced on the route itself, so typing a URL can't
// get past them (hiding a tab isn't enough). Anyone without the role is
// sent to their own Garage landing page. Rules live in utils/garageRoles.
function RequireGarageRole({ allow, children }: { allow: (role: string) => boolean; children: React.ReactNode }) {
  if (secureGarageLoginEnabled()) return <LegacyRequireGarageRole allow={allow}>{children}</LegacyRequireGarageRole>;
  return <LegacyRequireGarageRole allow={allow}>{children}</LegacyRequireGarageRole>;
}
function LegacyRequireGarageRole({ allow, children }: { allow: (role: string) => boolean; children: React.ReactNode }) {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.businessAccess === 'used_car') return <Navigate to={roleHome(currentUser.role)} replace />;
  if (!allow(currentUser.role)) return <Navigate to={garageHome(currentUser.role)} replace />;
  return <>{children}</>;
}

// Management only — tint pricing, team, work-order tracking.
function RequireGarageManager({ children }: { children: React.ReactNode }) {
  return <RequireGarageRole allow={isGarageManager}>{children}</RequireGarageRole>;
}

// Salesman + management — the sales workflow.
function RequireGarageSales({ children }: { children: React.ReactNode }) {
  return <RequireGarageRole allow={canUseGarageSales}>{children}</RequireGarageRole>;
}

// Installer (workshop roles) + management — the installer workflow.
function RequireGarageInstaller({ children }: { children: React.ReactNode }) {
  return <RequireGarageRole allow={canUseGarageWorkshop}>{children}</RequireGarageRole>;
}

// Choose-business screen — only for accounts with access to both
function RequireBoth({ children }: { children: React.ReactNode }) {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.businessAccess !== 'both') return <Navigate to={landingPath(currentUser)} replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.role !== 'admin') return <Navigate to={roleHome(currentUser.role)} replace />;
  return <>{children}</>;
}

// Layout wrapper for bankers
function BankerLayout() {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.role !== 'banker') return <Navigate to={roleHome(currentUser.role)} replace />;
  return <Layout />;
}

// Layout wrapper for investors
function InvestorLayout() {
  const currentUser = useStore((s) => s.currentUser);
  const logout=useStore(s=>s.logout),navigate=useNavigate();
  const [leaving,setLeaving]=useState(false),[error,setError]=useState('');
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.role !== 'investor') return <Navigate to="/inventory" replace />;
  return <div className="min-h-screen bg-obsidian-900 text-white">
    <header className="border-b border-white/10 px-5 py-4 flex items-center justify-between"><span className="font-display text-gold-400">AutoDream</span><button disabled={leaving} className="text-sm text-gray-400" onClick={async()=>{setLeaving(true);setError('');try{await logout();navigate('/login',{replace:true});}catch{setError('Could not sign out. Try again.');setLeaving(false);}}}>{leaving?'Signing out...':'Sign out'}</button></header>
    {error&&<p role="alert" className="px-5 py-3 text-red-300">{error}</p>}
    <main className="p-4 sm:p-6"><Outlet key={currentUser.id}/></main>
  </div>;
}

// Role guards — wrap page elements only, not Layout
function RequireDirector({ children }: { children: React.ReactNode }) {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.role !== 'director' && currentUser.role !== 'shareholder') return <Navigate to={roleHome(currentUser.role)} replace />;
  return <>{children}</>;
}

// Director only: the server reads investor and dealer accounts for the Director, not shareholders.
function InvestorPreview() {
  const currentUser = useStore((s) => s.currentUser);
  const { potId } = useParams();
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.role !== 'director' || !potId) return <Navigate to={roleHome(currentUser.role)} replace />;
  return <Suspense fallback={<p className="p-8 text-white/60">Loading preview...</p>}><InvestorAccountPortal key={potId} preview={{ potId }} /></Suspense>;
}


function RequireSalesOrDirector({ children }: { children: React.ReactNode }) {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (!['director', 'salesperson', 'shareholder'].includes(currentUser.role)) return <Navigate to={roleHome(currentUser.role)} replace />;
  return <>{children}</>;
}

// Data page — sales/director as above, plus admin (scoped to the Workshops tab only, see Data.tsx)
function RequireDataAccess({ children }: { children: React.ReactNode }) {
  const currentUser = useStore((s) => s.currentUser);
  if (!currentUser) return <Navigate to="/login" replace />;
  if (!['director', 'salesperson', 'shareholder', 'admin'].includes(currentUser.role)) return <Navigate to={roleHome(currentUser.role)} replace />;
  return <>{children}</>;
}

function InvestorRouteBoundary({children}:{children:React.ReactNode}){
 const user=useStore(s=>s.currentUser);const {pathname}=useLocation();
 if(user?.role==='investor'&&pathname!=='/investor-portal'&&pathname!=='/login'&&!pathname.startsWith('/account/'))return <Navigate to="/investor-portal" replace/>;
 return <>{children}</>;
}

function StartupDataGate({ready,children}:{ready:boolean;children:React.ReactNode}){
 const {pathname}=useLocation();
 const publicEntry=pathname==='/login'||pathname==='/garage/login'||/^\/account\/(register|verify|reset|forgot|resend|check)$/.test(pathname)||/^\/referral-account\/(register|verify|login|resend|forgot|reset|home)$/.test(pathname);
 const fastEntry=pathname==='/investor-portal'||pathname==='/choose-business'||((pathname==='/garage'||pathname.startsWith('/garage/'))&&pathname!=='/garage/team'&&!pathname.startsWith('/garage/team/'));
 if(!ready&&!publicEntry&&!fastEntry)return <div className="min-h-screen bg-black text-white/60 flex items-center justify-center">Loading...</div>;
 return <>{children}</>;
}

export default function App() {
  const currentUser = useStore((s) => s.currentUser);
  const loadAll = useStore((s) => s.loadAll);
  const storeLoaded = useStore((s) => s.loaded);
  const [hydrated, setHydrated] = useState(() => useStore.persist.hasHydrated());
  const [fetchDone, setFetchDone] = useState(false);

  useEffect(() => {
    if (!hydrated) {
      const unsub = useStore.persist.onFinishHydration(() => setHydrated(true));
      return unsub;
    }
  }, []);

  // Re-runs on every login/logout/user-switch (currentUser.id changing), not
  // just once on the very first page load — otherwise fetchDone stays true
  // forever after the first successful load, so the ready-gate below stops
  // actually gating anything: logging out wipes the store's data arrays
  // (see logout()) but nothing re-triggers loadAll(), so the app renders
  // immediately with empty data until a manual browser refresh remounts
  // App from scratch and this effect fires again for real.
  useEffect(() => {
    let active=true;
    // Public partner pages authenticate independently and never load the staff directory.
    if(/^#\/referral-account\//.test(window.location.hash)){setFetchDone(true);return;}
    if(!currentUser||currentUser.role==='investor'){setFetchDone(true);return;}
    setFetchDone(false);
    loadAll().catch(()=>undefined).finally(() => {if(active)setFetchDone(true);});
    return()=>{active=false;};
  }, [currentUser?.id,currentUser?.role,currentUser?.businessAccess]);

  useEffect(()=>{
    if(import.meta.env.VITE_USED_CAR_PRIVATE_FINANCE!=='1'||!currentUser||currentUser.role==='investor'||currentUser.businessAccess==='garage')return;
    const refresh=()=>{const last=useStore.getState().lastFetched;if(last&&Date.now()-last<30_000)return;if(document.visibilityState==='visible'&&!window.location.hash.startsWith('#/garage'))void loadAll(true).catch(()=>undefined);};
    window.addEventListener('focus',refresh);
    return()=>window.removeEventListener('focus',refresh);
  },[currentUser?.id]);

  const ready = hydrated && (storeLoaded || fetchDone);

  return (
    <HashRouter>
      <ToastContainer />
      <GarageSessionGate><InvestorRouteBoundary><StartupDataGate ready={ready}><Routes>
        {/* Car Movement — login-required but standalone (no Layout) */}
        <Route path="/movement" element={<CarMovement />} />

        {/* Public */}
        <Route path="/referral-account/:mode" element={<GarageReferralAccount />} />
        <Route path="/garage/referral-accounts" element={<RequireGarageRole allow={role=>['director','garage_head'].includes(role)}><GarageReferralAccounts /></RequireGarageRole>} />
        <Route path="/garage/referral-settlement" element={<RequireGarageRole allow={role=>['director','shareholder','garage_head','garage_salesman'].includes(role)}><GarageReferralSettlement /></RequireGarageRole>} />
        <Route path="/account/check" element={<AccountSignInCheck />} />
        <Route path="/account/:mode" element={<AccountRegistration />} />
        <Route path="/staff-access" element={<StaffAccountAccess />} />
        <Route path="/garage/login" element={<Navigate to="/login" replace />} />
        <Route
          path="/login"
          element={secureGarageLoginEnabled() ? <Login /> : currentUser ? <Navigate to={landingPath(currentUser)} replace /> : <Login />}
        />
        <Route
          path="/"
          element={<Navigate to={currentUser ? landingPath(currentUser) : '/login'} replace />}
        />
        <Route path="/choose-business" element={<RequireBoth><ChooseBusiness /></RequireBoth>} />
        <Route path="/garage" element={<RequireGarage><GarageHome /></RequireGarage>} />
        <Route path="/garage/payments" element={<RequireGarageRole allow={canUseGarageFinance}><Suspense fallback={<p className="p-10 text-white/60">Loading payment verification…</p>}><GaragePaymentReview/></Suspense></RequireGarageRole>}/>
        <Route path="/garage/no-access" element={<RequireGarage><GarageNoAccess /></RequireGarage>} />
        <Route path="/garage/enquiries" element={<RequireGarageSales><Suspense fallback={<div className="p-10 text-white/60">Loading follow-ups...</div>}><GarageFollowUps /></Suspense></RequireGarageSales>} />
        <Route path="/garage/dashboard" element={<RequireGarageRole allow={canUseGarageHome}><GarageDashboard /></RequireGarageRole>} />
        <Route path="/garage/sales-tools" element={<RequireGarageSales><GarageSalesTools /></RequireGarageSales>} />
        <Route path="/garage/building" element={<RequireGarageSales><Suspense fallback={<div className="p-10 text-white/60">Loading building tint…</div>}><GarageBuildingProjects /></Suspense></RequireGarageSales>} />
        <Route path="/garage/building/new" element={<RequireGarageSales><Suspense fallback={<div className="p-10 text-white/60">Loading building tint…</div>}><GarageBuildingProject /></Suspense></RequireGarageSales>} />
        <Route path="/garage/building/:projectId" element={<RequireGarageSales><Suspense fallback={<div className="p-10 text-white/60">Loading building tint…</div>}><GarageBuildingProject /></Suspense></RequireGarageSales>} />
        <Route path="/garage/my-work-orders" element={<RequireGarageSales><GarageMyWorkOrders /></RequireGarageSales>} />
        <Route path="/garage/calendar" element={<RequireGarageSales><GarageCalendar /></RequireGarageSales>} />
        <Route path="/garage/work-order/new" element={<RequireGarageSales><GarageWorkOrderStart /></RequireGarageSales>} />
        <Route path="/garage/work-order/new-customer" element={<RequireGarageSales><GarageWorkOrderNewCustomer /></RequireGarageSales>} />
        <Route path="/garage/work-order/existing-customer" element={<RequireGarageSales><GarageWorkOrderExistingCustomer /></RequireGarageSales>} />
        <Route path="/garage/work-order/customer/:id" element={<RequireGarageSales><GarageCustomerProfile /></RequireGarageSales>} />
        <Route path="/garage/work-order/customer/:id/add-car" element={<RequireGarageSales><GarageAddVehicle /></RequireGarageSales>} />
        <Route path="/garage/work-order/customer/:id/vehicle/:vehicleId" element={<RequireGarageSales><GarageWorkOrderContinue /></RequireGarageSales>} />
        <Route path="/garage/work-order/customer/:id/vehicle/:vehicleId/service/tinted" element={<RequireGarageSales><GarageTintPackage /></RequireGarageSales>} />
        <Route path="/garage/work-order/customer/:id/vehicle/:vehicleId/service/tinted/summary" element={<RequireGarageSales><GarageWorkOrderSummary /></RequireGarageSales>} />
        <Route path="/garage/work-order/customer/:id/vehicle/:vehicleId/service/tinted/payment" element={<RequireGarageSales><GarageWorkOrderPayment /></RequireGarageSales>} />
        <Route path="/garage/work-order/customer/:id/vehicle/:vehicleId/service/:service" element={<RequireGarageSales><GarageServiceStub /></RequireGarageSales>} />
        <Route path="/garage/invoice/:invoiceId" element={<RequireGarageSales><GarageInvoiceDetail /></RequireGarageSales>} />
        <Route path="/garage/installer" element={<RequireGarageInstaller><GarageWorkFlowHub /></RequireGarageInstaller>} />
        <Route path="/garage/installer/job/:jobId" element={<RequireGarageInstaller><GarageInstallerJobDetail /></RequireGarageInstaller>} />
        <Route path="/garage/installer/:service" element={<RequireGarageInstaller><GarageInstallerJobs /></RequireGarageInstaller>} />
        <Route path="/garage/tint-pricing" element={<RequireGarageManager><GarageTintPricing /></RequireGarageManager>} />
        <Route path="/garage/team" element={<RequireGarageManager><GarageTeamMembers /></RequireGarageManager>} />
        <Route path="/garage/work-order-tracking" element={<RequireGarageManager><GarageWorkOrderTracking /></RequireGarageManager>} />
        <Route path="/garage/work-order-tracking/:service" element={<RequireGarageManager><GarageWorkOrderTracking /></RequireGarageManager>} />

        {/* Regular users — Layout mounts once, stays alive across all these routes */}
        <Route element={<AuthedLayout />}>
          <Route path="/inventory" element={<Suspense fallback={<p className="p-8 text-white/60">Loading stock...</p>}><Inventory /></Suspense>} />
          <Route path="/inventory/:id" element={<CarDetail />} />
          <Route path="/workshop" element={<Workshop />} />
          <Route path="/reminders" element={<Reminders />} />
          <Route path="/ai-assistant" element={<AIAssistant />} />
          <Route path="/payments" element={<Payments />} />
          <Route path="/claims" element={<Claims />} />
          <Route path="/pdf-tools" element={<Suspense fallback={<p className="p-8 text-white/60">Loading…</p>}><PdfTools /></Suspense>} />
          <Route path="/booking-fees" element={<RequireDirector><Suspense fallback={<p className="p-8 text-white/60">Loading…</p>}><BookingFees /></Suspense></RequireDirector>} />
          <Route path="/quotations" element={<RequireSalesOrDirector><Quotations /></RequireSalesOrDirector>} />
          <Route path="/customers" element={<RequireSalesOrDirector><Customers /></RequireSalesOrDirector>} />
          <Route path="/commission" element={<RequireSalesOrDirector><Commission /></RequireSalesOrDirector>} />
          <Route path="/garage-referrals" element={<RequireSalesOrDirector><GarageReferralSettlement /></RequireSalesOrDirector>} />
          <Route path="/loan-calculator" element={<RequireSalesOrDirector><LoanCalculator /></RequireSalesOrDirector>} />
          <Route path="/car-compare" element={<RequireSalesOrDirector><CarCompare /></RequireSalesOrDirector>} />
          <Route path="/calendar" element={<RequireSalesOrDirector><Calendar /></RequireSalesOrDirector>} />
          <Route path="/sales-dashboard" element={<RequireSalesOrDirector><SalesDashboard /></RequireSalesOrDirector>} />
          <Route path="/loan-cases" element={<RequireSalesOrDirector><LoanCases /></RequireSalesOrDirector>} />
          <Route path="/finance" element={<RequireDirector><Suspense fallback={<p className="p-8 text-white/60">Loading Accounting…</p>}><Finance /></Suspense></RequireDirector>} />
          <Route path="/payroll" element={<RequireDirector><Payroll /></RequireDirector>} />
          <Route path="/bank-statement" element={<Navigate to="/finance?tab=statement" replace />} />
          <Route path="/bank-check" element={<RequireDirector><Suspense fallback={<p className="p-8 text-white/60">Loading bank check…</p>}><BankCheck /></Suspense></RequireDirector>} />
          <Route path="/payroll/bonus-campaigns" element={<RequireDirector><BonusCampaigns /></RequireDirector>} />
          <Route path="/team" element={<RequireDirector><Team /></RequireDirector>} />
          <Route path="/data" element={<RequireDataAccess><Data /></RequireDataAccess>} />
          <Route path="/investor-finance" element={<RequireDataAccess><Suspense fallback={<p className="p-8 text-white/60">Loading investor accounts...</p>}><InvestorFinanceConsole /></Suspense></RequireDataAccess>} />
          <Route path="/investor-preview/:potId" element={<InvestorPreview />} />
          <Route path="/investors" element={<RequireDirector><Investors /></RequireDirector>} />
          {import.meta.env.VITE_INVESTOR_FINANCE==='1'&&<Route path="/dealer-accounts" element={<RequireDirector><Suspense fallback={<p className="p-8 text-white/60">Loading dealer accounts...</p>}><DealerAccounts /></Suspense></RequireDirector>} />}
          <Route path="/dashboard" element={<RequireDirector><Dashboard /></RequireDirector>} />
          <Route path="/history/:id?" element={<History />} />
          <Route path="/admin-dashboard" element={<RequireAdmin><AdminDashboard /></RequireAdmin>} />
        </Route>

        {/* Banker — own Layout instance */}
        <Route element={<BankerLayout />}>
          <Route path="/banker-dashboard" element={<BankerDashboard />} />
        </Route>

        {/* Investor — own Layout instance */}
        <Route element={<InvestorLayout />}>
          <Route path="/investor-portal" element={<Suspense fallback={<p className="p-8 text-white/60">Loading your account...</p>}><InvestorAccountPortal /></Suspense>} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes></StartupDataGate></InvestorRouteBoundary></GarageSessionGate>
    </HashRouter>
  );
}
