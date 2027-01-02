import React, { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import ProfileModal from './ProfileModal';
import {
  LayoutDashboard,
  Car,
  FileText,
  TrendingUp,
  UsersRound,
  ClipboardList,
  Bot,
  History,
  Users,
  Banknote,
  Calculator,
  GitCompare,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ShoppingBag,
  Database,
  Briefcase,
  FolderOpen,
  Wallet,
  Wrench,
  Receipt,
  PiggyBank,
  Landmark,
  Files,
} from 'lucide-react';
import { useStore } from '../store';
import './nav.css';

interface NavItem {
  to: string;
  icon: React.ElementType;
  label: string;
}

const directorItems: NavItem[] = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/inventory', icon: Car, label: 'Inventory' },
];

const directorBottomItems: NavItem[] = [
  { to: '/finance',    icon: TrendingUp,    label: 'Accounting'    },
  { to: '/bank-check', icon: Landmark,      label: 'Bank check'    },
  { to: '/payroll',    icon: PiggyBank,     label: 'Payroll'       },
  { to: '/team',       icon: UsersRound,    label: 'Team'  },
  ...(import.meta.env.VITE_INVESTOR_FINANCE==='1'?[{ to: '/investor-finance', icon: Briefcase, label: 'Investor accounts' },{ to: '/dealer-accounts', icon: Briefcase, label: 'Dealer accounts' }]:[]),
  { to: '/investors',  icon: Briefcase,     label: 'Consignment' },
  { to: '/data',       icon: Database,      label: 'Data'          },
  { to: '/claims',     icon: Receipt,       label: 'Claims'        },
  { to: '/reminders',  icon: ClipboardList, label: 'Instructions'  },
  { to: '/history',    icon: History,       label: 'Delivered'     },
  { to: '/ai-assistant', icon: Bot,         label: 'AI Assistant'  },
];

const investorItems: NavItem[] = [
  { to: '/investor-portal', icon: Briefcase, label: 'My Portfolio' },
];

const salesGroupItems: NavItem[] = [
  { to: '/customers', icon: Users, label: 'Leads & Loan' },
  { to: '/quotations', icon: FileText, label: 'Quotations' },
  { to: '/commission', icon: Banknote, label: 'Commission' },
  { to: '/garage-referrals', icon: Banknote, label: 'Garage referrals' },
  { to: '/loan-calculator', icon: Calculator, label: 'Loan Calculator' },
  { to: '/car-compare', icon: GitCompare, label: 'Car Compare' },
  { to: '/pdf-tools', icon: Files, label: 'PDF tools' },
  { to: '/calendar', icon: CalendarDays, label: 'Calendar' },
];

const salespersonItems: NavItem[] = [
  { to: '/garage-referrals', icon: Banknote, label: 'Garage referrals' },
  { to: '/sales-dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/inventory', icon: Car, label: 'Inventory' },
  { to: '/customers', icon: Users, label: 'Leads & Loan' },
  { to: '/quotations', icon: FileText, label: 'Quotations' },
  { to: '/loan-calculator', icon: Calculator, label: 'Loan Calculator' },
  { to: '/car-compare', icon: GitCompare, label: 'Car Compare' },
  { to: '/pdf-tools', icon: Files, label: 'PDF tools' },
  { to: '/calendar', icon: CalendarDays, label: 'Calendar' },
  { to: '/data', icon: Database, label: 'Bankers' },
  { to: '/history', icon: History, label: 'Delivered' },
  { to: '/claims', icon: Receipt, label: 'Claims' },
  { to: '/reminders', icon: ClipboardList, label: 'Instructions' },
  { to: '/ai-assistant', icon: Bot, label: 'AI Assistant' },
];

const mechanicItems: NavItem[] = [
  { to: '/inventory', icon: Car, label: 'Inventory' },
  { to: '/history', icon: History, label: 'Delivered' },
  { to: '/claims', icon: Receipt, label: 'Claims' },
  { to: '/pdf-tools', icon: Files, label: 'PDF tools' },
  { to: '/reminders', icon: ClipboardList, label: 'Instructions' },
  { to: '/ai-assistant', icon: Bot, label: 'AI Assistant' },
];

const bankerItems: NavItem[] = [
  { to: '/banker-dashboard', icon: FolderOpen, label: 'Cases' },
];

const adminItems: NavItem[] = [
  { to: '/admin-dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/inventory',       icon: Car,             label: 'Inventory' },
  { to: '/workshop',        icon: Wrench,          label: 'Workshop'  },
  { to: '/data',            icon: Database,        label: 'Register Merchant' },
  { to: '/payments',        icon: Wallet,          label: 'Payments'  },
  { to: '/claims',          icon: Receipt,         label: 'Claims'    },
  { to: '/pdf-tools', icon: Files, label: 'PDF tools' },
  { to: '/history',         icon: History,         label: 'Delivered' },
  { to: '/reminders',       icon: ClipboardList,   label: 'Instructions' },
  { to: '/ai-assistant',    icon: Bot,             label: 'AI Assistant' },
];

const SALES_ROUTES = salesGroupItems.map(i => i.to);

function SidebarLabel({ children, collapsed }: { children: React.ReactNode; collapsed?: boolean }) {
  if (collapsed) return null;
  return <p className="sb-label">{children}</p>;
}

function NavItemLink({ item, indent = false, collapsed = false, badge = 0 }: { item: NavItem; indent?: boolean; collapsed?: boolean; badge?: number }) {
  return (
    <NavLink
      to={item.to}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) => `sb-link${collapsed ? ' is-collapsed' : indent ? ' is-indent' : ''}${isActive ? ' is-active' : ''}`}
    >
      <span className="relative shrink-0 inline-flex">
        <item.icon size={indent && !collapsed ? 16 : 18} className="sb-icon" />
        {badge > 0 && collapsed && <span className="sb-badge is-dot">{badge > 99 ? '99+' : badge}</span>}
      </span>
      {!collapsed && <span className="truncate">{item.label}</span>}
      {badge > 0 && !collapsed && <span className="sb-badge">{badge > 99 ? '99+' : badge}</span>}
    </NavLink>
  );
}

export default function Sidebar() {
  const currentUser = useStore((s) => s.currentUser);
  const notifications = useStore((s) => s.notifications);
  const location = useLocation();
  const isDirector = currentUser?.role === 'director';
  const isShareHolder = currentUser?.role === 'shareholder';
  const isAdmin = currentUser?.role === 'admin';
  const isSalesperson = currentUser?.role === 'salesperson';
  const isInvestor = currentUser?.role === 'investor';
  const isBanker = currentUser?.role === 'banker';

  const isSalesRouteActive = SALES_ROUTES.some(r => location.pathname === r);
  const [salesOpen, setSalesOpen] = useState(isSalesRouteActive);
  const [collapsed, setCollapsed] = useState(false);

  // Badge count per nav path — count distinct entities (referenceId), not raw notifications
  const badgeByPath = React.useMemo(() => {
    const map: Record<string, Set<string>> = {};
    notifications.filter(n => !n.isRead).forEach(n => {
      const key = n.url.split('?')[0];
      if (!map[key]) map[key] = new Set();
      map[key].add(n.referenceId ?? n.id);
    });
    return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v.size]));
  }, [notifications]);

  const showSalesItems = !collapsed && (salesOpen || isSalesRouteActive);

  const asideClass = `sb hidden md:flex flex-col min-h-screen transition-all duration-300 ${collapsed ? 'w-16' : 'w-64'}`;

  const salesAccordionButton = collapsed ? (
    <button
      type="button"
      onClick={() => setCollapsed(false)}
      title="Sales"
      className={`sb-link is-collapsed${isSalesRouteActive ? ' is-active' : ''}`}
    >
      <ShoppingBag size={18} className="sb-icon" />
    </button>
  ) : (
    <button
      type="button"
      onClick={() => setSalesOpen(v => !v)}
      aria-expanded={showSalesItems}
      className={`sb-link${isSalesRouteActive ? ' is-current' : ''}`}
    >
      <ShoppingBag size={18} className="sb-icon" />
      <span>Sales</span>
      {showSalesItems ? <ChevronDown size={14} className="sb-chev" /> : <ChevronRight size={14} className="sb-chev" />}
    </button>
  );

  if (isAdmin) {
    return (
      <aside className={asideClass}>
        <SidebarLogo collapsed={collapsed} onToggle={() => setCollapsed(v => !v)} />
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto overflow-x-hidden">
          {adminItems.map(item => <NavItemLink key={item.to} item={item} collapsed={collapsed} badge={badgeByPath[item.to] ?? 0} />)}
        </nav>
        <SidebarFooter collapsed={collapsed} />
      </aside>
    );
  }

  if (isDirector || isShareHolder) {
    return (
      <aside className={asideClass}>
        <SidebarLogo collapsed={collapsed} onToggle={() => setCollapsed(v => !v)} />
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto overflow-x-hidden">
          <SidebarLabel collapsed={collapsed}>Overview</SidebarLabel>
          {directorItems.map(item => <NavItemLink key={item.to} item={item} collapsed={collapsed} badge={badgeByPath[item.to] ?? 0} />)}

          <SidebarLabel collapsed={collapsed}>Sales</SidebarLabel>
          <div>
            {salesAccordionButton}
            {showSalesItems && (
              <div className="sb-sub">
                {salesGroupItems.map(item => <NavItemLink key={item.to} item={item} indent collapsed={collapsed} badge={badgeByPath[item.to] ?? 0} />)}
              </div>
            )}
          </div>

          <SidebarLabel collapsed={collapsed}>Management</SidebarLabel>
          {directorBottomItems.map(item => <NavItemLink key={item.to} item={item} collapsed={collapsed} badge={badgeByPath[item.to] ?? 0} />)}
        </nav>
        <SidebarFooter collapsed={collapsed} />
      </aside>
    );
  }

  if (isInvestor) {
    return (
      <aside className={asideClass}>
        <SidebarLogo collapsed={collapsed} onToggle={() => setCollapsed(v => !v)} />
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto overflow-x-hidden">
          {investorItems.map(item => <NavItemLink key={item.to} item={item} collapsed={collapsed} />)}
        </nav>
        <SidebarFooter collapsed={collapsed} />
      </aside>
    );
  }

  if (isBanker) {
    return (
      <aside className={asideClass}>
        <SidebarLogo collapsed={collapsed} onToggle={() => setCollapsed(v => !v)} />
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto overflow-x-hidden">
          {bankerItems.map(item => <NavItemLink key={item.to} item={item} collapsed={collapsed} badge={badgeByPath[item.to] ?? 0} />)}
        </nav>
        <SidebarFooter collapsed={collapsed} />
      </aside>
    );
  }

  const flatItems = isSalesperson ? salespersonItems : mechanicItems;

  return (
    <aside className={asideClass}>
      <SidebarLogo collapsed={collapsed} onToggle={() => setCollapsed(v => !v)} />
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto overflow-x-hidden">
        {flatItems.map(item => <NavItemLink key={item.to} item={item} collapsed={collapsed} badge={badgeByPath[item.to] ?? 0} />)}
      </nav>
      <SidebarFooter collapsed={collapsed} />
    </aside>
  );
}

function SidebarLogo({ collapsed, onToggle }: { collapsed?: boolean; onToggle?: () => void }) {
  return (
    <div className={`sb-logo${collapsed ? ' is-collapsed' : ''}`}>
      <div className={`flex items-center gap-3 min-w-0 flex-1 ${collapsed ? 'justify-center' : ''}`}>
        <div className="sb-logo-img"><img src="/logo.png?v=3" alt="Logo" /></div>
        {!collapsed && <span className="sb-name">AutoDream</span>}
      </div>
      {onToggle && (
        <button
          type="button"
          onClick={onToggle}
          className="sb-toggle"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <ChevronRight size={14} className={`transition-transform duration-200 ${collapsed ? '' : 'rotate-180'}`} />
        </button>
      )}
    </div>
  );
}

function SidebarFooter({ collapsed }: { collapsed?: boolean }) {
  const currentUser = useStore((s) => s.currentUser);
  const [profileOpen, setProfileOpen] = useState(false);

  return (
    <>
      <div className="sb-foot">
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          title={collapsed ? (currentUser?.name ?? 'Profile') : undefined}
          aria-label={collapsed ? (currentUser?.name ?? 'Profile') : undefined}
          className={`sb-me${collapsed ? ' is-collapsed' : ''}`}
        >
          <span className="sb-avatar">
            {currentUser?.avatar ? <img src={currentUser.avatar} alt="" /> : (currentUser?.name?.charAt(0) ?? '?')}
          </span>
          {!collapsed && (
            <span className="flex-1 min-w-0">
              <span className="sb-me-name block">{currentUser?.name}</span>
              <span className="sb-me-role block">{currentUser?.position || currentUser?.role}</span>
            </span>
          )}
        </button>
      </div>

      <ProfileModal isOpen={profileOpen} onClose={() => setProfileOpen(false)} />
    </>
  );
}
