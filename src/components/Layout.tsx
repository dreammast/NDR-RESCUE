import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Building2,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  Settings,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/auth';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/shipments', label: 'NDR Shipments', icon: Package },
  { to: '/conversations', label: 'Conversations', icon: MessageSquare },
  { to: '/monitoring', label: 'Live Monitoring', icon: Activity },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/brands', label: 'Brand Configuration', icon: Building2 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Overview',
  '/shipments': 'NDR Shipments',
  '/conversations': 'Conversations',
  '/monitoring': 'Live Monitoring',
  '/analytics': 'Analytics',
  '/brands': 'Brand Configuration',
  '/settings': 'Settings',
};

export function AppLayout({ children, headerAction }: { children: ReactNode; headerAction?: ReactNode }) {
  const { user, tmsConnected, logout } = useAuth();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const pageTitle =
    location.pathname.startsWith('/shipments/') ? 'Shipment Detail' :
    location.pathname.startsWith('/conversations/') ? 'Conversation Detail' :
    ROUTE_TITLES[location.pathname] || 'Dellivery NDR Rescue';

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-60">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <div>
          <div className="font-display text-sm font-bold tracking-tight text-slate-900">DELLIVERY</div>
          <div className="text-[11px] text-slate-500 font-medium">NDR Rescue Platform</div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 text-slate-500 hover:text-slate-900"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto" aria-label="Main navigation">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`
            }
          >
            <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-slate-200 p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between text-slate-600">
          <span>TMS Connection</span>
          <span className={`font-medium ${tmsConnected ? 'text-emerald-700' : 'text-amber-700'}`}>
            {tmsConnected ? 'Connected' : 'Not Connected'}
          </span>
        </div>

        <div className="pt-2 border-t border-slate-100">
          <div className="font-medium text-slate-900 truncate">{user?.name || 'Employee'}</div>
          <div className="text-slate-500 capitalize">{(user?.role || 'agent').replace('_', ' ')}</div>
        </div>

        <button
          type="button"
          onClick={() => logout()}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block sticky top-0 h-screen shrink-0">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
          <div className="relative z-50 h-full">{sidebarContent}</div>
        </div>
      ) : null}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 lg:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-base font-semibold text-slate-900 truncate">{pageTitle}</h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {headerAction}
            <div className="hidden sm:block text-right leading-tight">
              <div className="text-xs font-medium text-slate-900 whitespace-nowrap">{user?.name}</div>
              <div className="text-[11px] text-slate-500 whitespace-nowrap capitalize">{(user?.role || '').replace('_', ' ')}</div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
