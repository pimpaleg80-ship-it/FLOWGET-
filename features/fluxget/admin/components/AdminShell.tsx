import type { ComponentType } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Banknote,
  BookOpen,
  CalendarClock,
  CreditCard,
  FileSpreadsheet,
  FileText,
  HardDrive,
  IndianRupee,
  LayoutGrid,
  LogOut,
  Moon,
  Percent,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sun,
  TrendingUp,
  Users,
} from 'lucide-react';
import { AdminGuard } from './AdminGuard.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { ToastBanner } from './ToastBanner.tsx';
import { useAdminAuth } from '../hooks/useAdminAuth.ts';
import { useAdminState } from '../hooks/useAdminState.ts';
import { SaasAdminPanels } from '../tabs/SaasAdminPanels.tsx';
import type { AdminSectionId } from '../services/saasAdminApi.ts';
import '../admin.css';

const SAAS_NAV: ReadonlyArray<{ id: AdminSectionId; path: string; label: string; Icon: ComponentType<{ size?: number }> }> = [
  { id: 'overview', path: '/admin', label: 'Overview', Icon: LayoutGrid },
  { id: 'revenue', path: '/admin/revenue', label: 'Revenue', Icon: TrendingUp },
  { id: 'payments', path: '/admin/payments', label: 'Payments', Icon: IndianRupee },
  { id: 'payment-reconciliation', path: '/admin/payment-reconciliation', label: 'Reconciliation', Icon: FileSpreadsheet },
  { id: 'subscriptions', path: '/admin/subscriptions', label: 'Subscriptions', Icon: CreditCard },
  { id: 'plans', path: '/admin/plans', label: 'Plans', Icon: Banknote },
  { id: 'customers', path: '/admin/customers', label: 'Customers', Icon: Users },
  { id: 'album-expiry', path: '/admin/album-expiry', label: 'Album Expiry & Cleanup', Icon: CalendarClock },
  { id: 'storage', path: '/admin/storage', label: 'Storage', Icon: HardDrive },
  { id: 'coupons', path: '/admin/coupons', label: 'Coupons', Icon: Percent },
  { id: 'invoices', path: '/admin/invoices', label: 'Invoices', Icon: FileText },
  { id: 'refunds', path: '/admin/refunds', label: 'Refunds', Icon: RotateCcw },
  { id: 'payment-settings', path: '/admin/payment-settings', label: 'UPI Settings', Icon: Settings },
  { id: 'audit-logs', path: '/admin/audit-logs', label: 'Audit Logs', Icon: BookOpen },
];

function resolveSectionFromPath(pathname: string): AdminSectionId {
  const clean = pathname.replace(/\/+$/, '');
  const matched = SAAS_NAV.find((n) => n.path === clean);
  return matched?.id ?? 'overview';
}

export function AdminShell() {
  const auth = useAdminAuth();
  const state = useAdminState();
  const location = useLocation();
  const navigate = useNavigate();

  const activeSection = resolveSectionFromPath(location.pathname);

  return (
    <div className="fg-admin" data-theme={state.dark ? 'dark' : 'light'}>
      <AdminGuard auth={auth}>
        <div className="mx-auto flex max-w-[88rem] flex-col gap-5 px-4 pb-16 pt-5 sm:px-6">
          <header className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-2.5">
              <span
                className="grid h-10 w-10 place-items-center rounded-[13px]"
                style={{ background: 'var(--pill)', color: 'var(--onpill)' }}
              >
                <ShieldCheck size={20} aria-hidden="true" />
              </span>
              <b className="text-[17px] font-bold tracking-[-0.02em]">FluxGet Admin</b>
            </span>

            <nav
              aria-label="Sections"
              className="order-3 w-full overflow-x-auto rounded-2xl lg:ml-2"
              style={{ background: 'var(--glass)', boxShadow: 'inset 0 0 0 1px var(--line)' }}
            >
              <div className="flex w-max gap-0.5 p-1">
                {SAAS_NAV.map(({ id, path, label, Icon }) => {
                  const active = activeSection === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => navigate(path)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${active ? '' : 'fx-m hover:bg-[var(--well)]'}`}
                      style={active ? { background: 'var(--pill)', color: 'var(--onpill)' } : undefined}
                    >
                      <Icon size={14} aria-hidden="true" />
                      {label}
                    </button>
                  );
                })}
              </div>
            </nav>

            <div className="ml-auto flex gap-2">
              <button
                type="button"
                className="fx-btn"
                aria-label="Toggle theme"
                onClick={state.toggleTheme}
              >
                {state.dark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
              </button>
              <button type="button" className="fx-btn" aria-label="Sign out" onClick={auth.logout}>
                <LogOut size={15} aria-hidden="true" />
              </button>
            </div>
          </header>

          <div key={activeSection} className="fx-rise">
            <SaasAdminPanels section={activeSection} onToast={state.showToast} />
          </div>
        </div>

        <ConfirmDialog state={state.confirmState} onClose={() => state.setConfirmState(null)} />
        <ToastBanner message={state.toastMsg} />
      </AdminGuard>
    </div>
  );
}
