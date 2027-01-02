import { useState, useEffect, useRef, useCallback } from 'react';
import type { AppNotification } from '../types';
import { createPortal } from 'react-dom';
import {
  LogOut, Bell, MoreHorizontal, X, ArrowLeftRight,
  LayoutDashboard, Car, Users, CalendarDays, Files,
  FileText, Calculator, GitCompare,
  ClipboardList, Bot, TrendingUp, UsersRound,
  History, Banknote, Briefcase, Search,
  Loader2, RefreshCw, Database, FolderOpen, Settings, Wallet, Receipt, Landmark,
} from 'lucide-react';
import { NavLink, useNavigate, useLocation, useNavigationType, Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import ProfileModal from './ProfileModal';
import CommandPalette from './CommandPalette';
import QuickActions from './QuickActions';
import { useStore } from '../store';
import './nav.css';
import { usePullToRefresh } from '../hooks/usePullToRefresh';
import { usePushNotifications } from '../hooks/usePushNotifications';

const SALESPERSON_PRIMARY = [
  { to: '/sales-dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/inventory',       icon: Car,             label: 'Inventory'  },
  { to: '/customers',       icon: Users,           label: 'Leads'      },
  { to: '/calendar',        icon: CalendarDays,    label: 'Calendar'   },
];
const SALESPERSON_MORE = [
  { to: '/loan-cases',      icon: FolderOpen,    label: 'Loan Cases'      },
  { to: '/quotations',      icon: FileText,      label: 'Quotations'      },
  { to: '/loan-calculator', icon: Calculator,    label: 'Loan Calculator' },
  { to: '/car-compare',     icon: GitCompare,    label: 'Car Compare'     },
  { to: '/pdf-tools', icon: Files, label: 'PDF tools' },
  { to: '/data',            icon: Database,      label: 'Bankers'         },
  { to: '/history',         icon: History,       label: 'Delivered'       },
  { to: '/claims',          icon: Receipt,       label: 'Claims'          },
  { to: '/reminders',       icon: ClipboardList, label: 'Instructions'    },
  { to: '/ai-assistant',    icon: Bot,           label: 'AI Assistant'    },
];

const BANKER_PRIMARY = [
  { to: '/banker-dashboard', icon: FolderOpen, label: 'Cases' },
];

const DIRECTOR_PRIMARY = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/inventory', icon: Car,             label: 'Inventory' },
  { to: '/customers', icon: Users,           label: 'Leads'     },
  { to: '/calendar',  icon: CalendarDays,    label: 'Calendar'  },
];
const DIRECTOR_MORE = [
  { to: '/finance',         icon: TrendingUp,    label: 'Accounting'   },
  { to: '/bank-check',      icon: Landmark,      label: 'Bank check'   },
  { to: '/team',            icon: UsersRound,    label: 'Team' },
  ...(import.meta.env.VITE_INVESTOR_FINANCE==='1'?[{ to: '/investor-finance', icon: Briefcase, label: 'Investor accounts' },{ to: '/dealer-accounts', icon: Briefcase, label: 'Dealer accounts' }]:[]),
  { to: '/investors',       icon: Briefcase,     label: 'Consignment' },
  { to: '/quotations',      icon: FileText,      label: 'Quotations'   },
  { to: '/pdf-tools', icon: Files, label: 'PDF tools' },
  { to: '/commission',      icon: Banknote,      label: 'Commission'   },
  { to: '/data',            icon: Database,      label: 'Data'         },
  { to: '/claims',          icon: Receipt,       label: 'Claims'       },
  { to: '/reminders',       icon: ClipboardList, label: 'Instructions' },
  { to: '/history',         icon: History,       label: 'Delivered'    },
  { to: '/ai-assistant',    icon: Bot,           label: 'AI Assistant' },
];

const INVESTOR_PRIMARY = [
  { to: '/investor-portal', icon: Briefcase, label: 'Portfolio' },
];

const MECHANIC_PRIMARY = [
  { to: '/inventory',    icon: Car,           label: 'Inventory'    },
  { to: '/history',      icon: History,       label: 'Delivered'    },
  { to: '/claims',       icon: Receipt,       label: 'Claims'       },
  { to: '/reminders',    icon: ClipboardList, label: 'Instructions' },
  { to: '/pdf-tools',    icon: Files,         label: 'PDF'          },
  { to: '/ai-assistant', icon: Bot,           label: 'AI'           },
];

const ADMIN_PRIMARY = [
  { to: '/admin-dashboard', icon: Settings, label: 'Dashboard' },
  { to: '/inventory',       icon: Car,      label: 'Inventory' },
  { to: '/payments',        icon: Wallet,   label: 'Payments'  },
  { to: '/claims',          icon: Receipt,  label: 'Claims'    },
  { to: '/history',         icon: History,  label: 'Delivered' },
  { to: '/pdf-tools',       icon: Files,    label: 'PDF'       },
];

export default function Layout() {
  const logout = useStore((s) => s.logout);
  const currentUser = useStore((s) => s.currentUser);
  const instructions = useStore((s) => s.instructions);
  const notifications = useStore((s) => s.notifications);
  const markNotificationsReadByRef = useStore((s) => s.markNotificationsReadByRef);
  const markNotificationReadById = useStore((s) => s.markNotificationReadById);
  const setBankerOpenCaseId = useStore((s) => s.setBankerOpenCaseId);
  const toastQueue = useStore((s) => s.toastQueue);
  const drainToastQueue = useStore((s) => s.drainToastQueue);
  const navigate = useNavigate();
  const location = useLocation();
  // Pages where a list view and its own inline detail view are really the
  // same screen (Delivered's card -> car detail -> "Back to Delivered") —
  // keying the page-in animation by the full pathname was remounting the
  // whole page on that round trip, silently wiping its search/tab/filter
  // state. These share one animation key with their list route instead.
  const STABLE_KEY_PREFIXES = ['/history'];
  const pageKey = STABLE_KEY_PREFIXES.find(p => location.pathname === p || location.pathname.startsWith(`${p}/`)) ?? location.pathname;
  const [showMore, setShowMore] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showCmd, setShowCmd] = useState(false);
  const [showNotifPanel, setShowNotifPanel] = useState(false);
  const notifBellRef = useRef<HTMLButtonElement>(null);
  const [notifPanelTop, setNotifPanelTop] = useState(64);
  const [toasts, setToasts] = useState<AppNotification[]>([]);
  const isDirectorOrAdmin = currentUser?.role === 'director' || currentUser?.role === 'shareholder' || currentUser?.role === 'admin';

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        e.preventDefault();
        setShowCmd(v => !v);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // A tapped push notification while the app is already open: the service
  // worker focuses this window and sends the page to show.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; url?: string } | null;
      if (data?.type === 'notification-click' && typeof data.url === 'string' && data.url.startsWith('/')) {
        navigate(data.url);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);

  // Show toast alerts for real-time notification arrivals
  useEffect(() => {
    if (!toastQueue.length) return;
    const incoming = [...toastQueue];
    drainToastQueue();
    setToasts(prev => [...prev, ...incoming]);
    const timers = incoming.map(n =>
      window.setTimeout(() => setToasts(p => p.filter(t => t.id !== n.id)), 6000)
    );
    return () => timers.forEach(clearTimeout);
  }, [toastQueue]);


  const pendingCount = instructions.filter((i) => {
    if (currentUser?.role === 'director') return i.type === 'request' && i.status === 'pending';
    if (i.type === 'instruction' && i.status === 'pending') {
      if (i.toType === 'all') return true;
      if (i.toType === 'department') {
        if (i.toDepartment === 'salesman') return currentUser?.role === 'salesperson';
        if (i.toDepartment === 'mechanic') return currentUser?.role === 'mechanic';
      }
      if (i.toType === 'individual') return i.toIds?.includes(currentUser?.id ?? '');
    }
    return false;
  }).length;

  const handleLogout = async () => { try { await logout(); navigate('/login'); } catch { window.alert('Could not sign out. Check your connection and try again.'); } };

  const { status: pushStatus, requestPermission } = usePushNotifications();
  const loadAll = useStore((s) => s.loadAll);
  const phase2Loaded = useStore((s) => s.phase2Loaded);
  const mainRef = useRef<HTMLElement>(null);
  const handleRefresh = useCallback(() => loadAll(true), [loadAll]);
  const { pullDistance, isRefreshing } = usePullToRefresh(mainRef, handleRefresh);

  // Scroll memory: each page (and its tab or month) remembers how far down you
  // were. After a refresh or Back/Forward it goes back there once the page has
  // loaded enough; touching or scrolling first cancels it.
  const navType = useNavigationType();
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const key = `scroll:${location.pathname}${location.search}`;
    let want = navType === 'POP' ? Number(sessionStorage.getItem(key) || 0) : 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const restore = () => {
      if (!want) return;
      if (el.scrollHeight - el.clientHeight >= want || Date.now() - started > 10000) { el.scrollTop = want; want = 0; return; }
      timer = setTimeout(restore, 200);
    };
    restore();
    const save = () => { if (!want) sessionStorage.setItem(key, String(Math.round(el.scrollTop))); };
    const cancel = () => { want = 0; if (timer) clearTimeout(timer); };
    el.addEventListener('scroll', save, { passive: true });
    el.addEventListener('wheel', cancel, { passive: true });
    el.addEventListener('touchstart', cancel, { passive: true });
    return () => { cancel(); el.removeEventListener('scroll', save); el.removeEventListener('wheel', cancel); el.removeEventListener('touchstart', cancel); };
  }, [location.pathname, location.search, navType]);

  const isDirector = currentUser?.role === 'director';
  const isShareHolder = currentUser?.role === 'shareholder';
  const isSalesperson = currentUser?.role === 'salesperson';
  const isInvestor = currentUser?.role === 'investor';
  const isBanker = currentUser?.role === 'banker';
  const isAdmin = currentUser?.role === 'admin';
  const unreadNotifs = notifications.filter(n => !n.isRead);
  const primaryNav = (isDirector || isShareHolder) ? DIRECTOR_PRIMARY : isSalesperson ? SALESPERSON_PRIMARY : isInvestor ? INVESTOR_PRIMARY : isBanker ? BANKER_PRIMARY : isAdmin ? ADMIN_PRIMARY : MECHANIC_PRIMARY;
  const moreNav = (isDirector || isShareHolder) ? DIRECTOR_MORE : isSalesperson ? SALESPERSON_MORE : [];

  return (
    <div className="flex min-h-screen bg-obsidian-950">
      <Sidebar />
      <div className="flex-1 flex flex-col h-screen overflow-hidden">

        {/* ── Topbar ─────────────────────────────────────────── */}
        <header className="safe-area-top nav-top
          flex items-center justify-between px-4 md:px-6 shrink-0
          sticky top-0 z-20"
          style={{ minHeight: 'calc(3.5rem + env(safe-area-inset-top, 0px))' }}
        >

          {/* Left: logo (mobile) + name */}
          <button
            className="flex items-center gap-2.5 md:cursor-default text-left"
            onClick={() => setShowProfile(true)}
          >
            {/* Logo + Avatar — mobile only */}
            <div className="md:hidden flex items-center gap-2 shrink-0">
              <img src="/logo.png?v=3" alt="AutoDream" className="h-8 w-auto" />
              {currentUser?.avatar ? (
                <img src={currentUser.avatar} alt={currentUser.name} className="h-8 w-8 rounded-full object-cover border border-white/15" />
              ) : (
                <div className="h-8 w-8 rounded-full flex items-center justify-center text-[#16120A] font-semibold text-sm uppercase" style={{ background: 'linear-gradient(180deg,#F7D24A 0%,#D9A10C 100%)' }}>
                  {currentUser?.name?.charAt(0) ?? '?'}
                </div>
              )}
            </div>
            <div>
              <h2 className="text-[#F5F5F4] font-medium text-[15px] md:text-base leading-none">
                {currentUser?.name ?? 'AutoDream'}
              </h2>
              <p className="nav-top-role md:hidden">
                {currentUser?.position || currentUser?.role}
              </p>
              <p className="nav-top-role hidden md:block">
                {currentUser?.role}
              </p>
            </div>
          </button>

          {/* Syncing indicator — payments/ledger/dealers/etc. are still loading in
              the background, so blank fields elsewhere on the page reflect this, not a bug */}
          {!phase2Loaded && (
            <div className="hidden md:flex items-center gap-1.5 text-[11px] text-gray-500 ml-3">
              <Loader2 size={11} className="animate-spin" />
              <span>Syncing…</span>
            </div>
          )}

          {/* Right: actions */}
          <div className="flex items-center gap-1">
            {/* Search / Command Palette trigger */}
            <button
              type="button"
              onClick={() => setShowCmd(true)}
              className="nav-top-search hidden md:inline-flex mr-1"
            >
              <Search size={14} />
              <span>Search</span>
              <kbd>⌘K</kbd>
            </button>
            <button
              type="button"
              onClick={() => setShowCmd(true)}
              aria-label="Search"
              className="nav-top-btn md:hidden"
            >
              <Search size={18} />
            </button>
            {isBanker ? (
              <button
                ref={notifBellRef}
                onClick={() => {
                  if (!showNotifPanel && notifBellRef.current) {
                    const rect = notifBellRef.current.getBoundingClientRect();
                    setNotifPanelTop(rect.bottom + 8);
                  }
                  setShowNotifPanel(v => !v);
                }}
                aria-label="Notifications"
                className="nav-top-btn"
              >
                <Bell size={18} />
                {unreadNotifs.length > 0 && <span className="nav-count">{unreadNotifs.length}</span>}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/reminders')}
                aria-label="Instructions"
                className="nav-top-btn"
              >
                <Bell size={18} />
                {pendingCount > 0 && <span className="nav-count">{pendingCount}</span>}
              </button>
            )}
            {currentUser?.businessAccess === 'both' && (
              <button
                type="button"
                onClick={() => navigate('/choose-business')}
                className="nav-top-btn"
              >
                <ArrowLeftRight size={16} />
                <span className="hidden sm:inline">Switch</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Logout"
              className="nav-top-btn"
            >
              <LogOut size={16} />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        {/* ── Enable notifications banner ─────────────────────── */}
        {pushStatus !== 'granted' && pushStatus !== 'unavailable' && (
          <div className="md:hidden flex items-center justify-between gap-3 px-4 py-2.5 bg-[#EAB820]/[0.08] border-b border-white/[0.07]">
            <p className="text-[13px] text-[#EAB820]">Turn on notifications</p>
            <button
              type="button"
              onClick={requestPermission}
              className="shrink-0 text-[13px] font-semibold px-4 min-h-[34px] rounded-full text-[#16120A]"
              style={{ background: 'linear-gradient(180deg,#F7D24A 0%,#D9A10C 100%)' }}
            >
              Enable
            </button>
          </div>
        )}

        {/* ── Pull-to-refresh indicator (mobile only) ─────────── */}
        <div
          className="md:hidden flex justify-center items-end overflow-hidden transition-all duration-200 ease-out"
          style={{ height: isRefreshing ? 48 : pullDistance > 0 ? pullDistance : 0 }}
        >
          <div className="mb-2 w-8 h-8 rounded-full bg-obsidian-800 border border-gold-500/30
            flex items-center justify-center shadow-gold-sm">
            {isRefreshing ? (
              <Loader2 size={15} className="text-gold-400 animate-spin" />
            ) : (
              <RefreshCw
                size={15}
                className="text-gold-400 transition-transform duration-100"
                style={{ transform: `rotate(${Math.min((pullDistance / 75) * 180, 180)}deg)` }}
              />
            )}
          </div>
        </div>

        {/* ── Main content ────────────────────────────────────── */}
        <main
          ref={mainRef}
          key={pageKey}
          className="flex-1 min-h-0 p-4 md:p-6 overflow-auto md:pb-6 animate-page-in"
          style={{
            paddingBottom: 'calc(6rem + env(safe-area-inset-bottom))',
            overscrollBehaviorY: 'none',
          }}
        ><Outlet /></main>
      </div>

      {/* ── Quick actions sidebar (xl+, director/admin) ──────── */}
      {isDirectorOrAdmin && (
        <QuickActions onSearch={() => setShowCmd(true)} />
      )}

      {/* ── Mobile Bottom Nav ───────────────────────────────────── */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 nav-tabbar
        flex items-center justify-around px-1"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 8px)', paddingTop: '0.25rem' }}
      >
        {primaryNav.map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `nav-tab${isActive ? ' is-active' : ''}`}
          >
            <item.icon size={21} />
            <span>{item.label}</span>
          </NavLink>
        ))}
        {moreNav.length > 0 && (
          <button
            type="button"
            onClick={() => setShowMore(true)}
            aria-expanded={showMore}
            className={`nav-tab${showMore ? ' is-active' : ''}`}
          >
            <MoreHorizontal size={21} />
            <span>More</span>
          </button>
        )}
      </nav>

      {/* ── More Sheet (mobile) ──────────────────────────────────── */}
      <div
        className={`md:hidden fixed inset-0 bg-black/80 backdrop-blur-sm z-40 transition-opacity duration-300 ${showMore ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
        onClick={() => setShowMore(false)}
      />
      <div
        className={`md:hidden fixed bottom-0 left-0 right-0 z-50 nav-sheet rounded-t-[28px]
          transition-transform duration-300 ease-out
          ${showMore ? 'translate-y-0' : 'translate-y-full'}`}
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 24px)' }}
      >
        {/* Drag handle */}
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full bg-white/15" />
        </div>

        <div className="flex items-center justify-between px-5 pt-1 pb-2">
          <p className="nav-sheet-title">More</p>
          <button
            type="button"
            onClick={() => setShowMore(false)}
            aria-label="Close"
            className="nav-sheet-close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5 px-4 pt-2 pb-4">
          {moreNav.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setShowMore(false)}
              className={({ isActive }) => `nav-tile${isActive ? ' is-active' : ''}`}
            >
              <item.icon size={22} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </div>
      </div>
      <ProfileModal isOpen={showProfile} onClose={() => setShowProfile(false)} />
      <CommandPalette isOpen={showCmd} onClose={() => setShowCmd(false)} />

      {/* Toast alerts for new real-time notifications */}
      {toasts.length > 0 && createPortal(
        <div className="fixed bottom-24 md:bottom-6 right-4 flex flex-col gap-2 z-[600] pointer-events-none">
          {toasts.map(t => (
            <div
              key={t.id}
              className="pointer-events-auto flex w-80 bg-obsidian-800 border border-obsidian-400/30 rounded-2xl shadow-card-xl overflow-hidden animate-toast-in"
            >
              <div className="w-1 shrink-0 bg-gold-400" />
              <div className="flex-1 relative min-w-0">
                <button
                  className="w-full text-left px-4 py-3 pr-8 hover:bg-obsidian-700/50 active:bg-obsidian-600 transition-colors"
                  onClick={() => {
                    if (isBanker && t.referenceId) {
                      markNotificationsReadByRef(t.referenceId);
                      setBankerOpenCaseId(t.referenceId);
                    } else {
                      markNotificationReadById(t.id);
                      if (t.url && t.url !== '/') navigate(t.url);
                    }
                    setToasts(p => p.filter(toast => toast.id !== t.id));
                  }}
                >
                  <p className="text-[10px] font-bold text-gold-400 uppercase tracking-wider mb-0.5">New Notification</p>
                  <p className="text-sm font-semibold text-white leading-snug">{t.title}</p>
                  {t.body && <p className="text-xs text-gray-400 mt-1 line-clamp-2">{t.body}</p>}
                </button>
                <button
                  onClick={() => setToasts(p => p.filter(toast => toast.id !== t.id))}
                  className="absolute top-2.5 right-2.5 p-1 rounded-lg text-gray-500 hover:text-gray-300 hover:bg-obsidian-600 transition-colors"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>,
        document.body
      )}

      {/* Banker notification panel */}
      {isBanker && showNotifPanel && createPortal(
        <>
          {/* Backdrop — click anywhere outside panel to close */}
          <div className="fixed inset-0 z-[498]" onClick={() => setShowNotifPanel(false)} />

          {/* Panel */}
          <div
            className="fixed w-80 max-h-96 overflow-y-auto bg-obsidian-800 border border-obsidian-400/30 rounded-2xl shadow-2xl z-[499]"
            style={{ top: notifPanelTop, right: 16 }}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-obsidian-400/20 sticky top-0 bg-obsidian-800">
              <h3 className="text-sm font-semibold text-white">Notifications</h3>
              {unreadNotifs.length > 0 && (
                <button
                  onClick={async () => {
                    await Promise.all(unreadNotifs.map(n =>
                      n.referenceId ? markNotificationsReadByRef(n.referenceId) : markNotificationReadById(n.id)
                    ));
                    setShowNotifPanel(false);
                  }}
                  className="text-xs text-gold-400 hover:text-gold-300 transition-colors cursor-pointer"
                >
                  Mark all read
                </button>
              )}
            </div>
            {unreadNotifs.length === 0 ? (
              <div className="px-4 py-8 text-center text-gray-500 text-sm">All caught up</div>
            ) : (
              <div className="divide-y divide-obsidian-400/10">
                {unreadNotifs.map(n => (
                  <button
                    key={n.id}
                    onClick={() => {
                      if (n.referenceId) {
                        markNotificationsReadByRef(n.referenceId);
                        setBankerOpenCaseId(n.referenceId);
                      } else {
                        markNotificationReadById(n.id);
                      }
                      setShowNotifPanel(false);
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-obsidian-700/50 active:bg-obsidian-600 transition-colors cursor-pointer"
                  >
                    <p className="text-sm text-white font-medium leading-snug">{n.title}</p>
                    {n.body && <p className="text-xs text-gray-400 mt-0.5 line-clamp-2">{n.body}</p>}
                    <p className="text-[10px] text-gray-600 mt-1.5">
                      {new Date(n.createdAt).toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>,
        document.body
      )}
    </div>
  );
}
