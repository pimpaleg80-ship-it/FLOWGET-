import type { ComponentType } from 'react';
import {
  AlertTriangle,
  Bell,
  CreditCard,
  Gift,
  HardDrive,
  LayoutGrid,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import type { AdminTabId } from '../../shared/types/admin.ts';
import { AdminGuard } from './AdminGuard.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { ToastBanner } from './ToastBanner.tsx';
import { ADMIN_TABS } from '../data/seedData.ts';
import { useAdminAuth } from '../hooks/useAdminAuth.ts';
import { useAdminState } from '../hooks/useAdminState.ts';
import { useCountdownTick } from '../hooks/useCountdownTick.ts';
import { BillingTab } from '../tabs/BillingTab.tsx';
import { GiftsTab } from '../tabs/GiftsTab.tsx';
import { NotifyTab } from '../tabs/NotifyTab.tsx';
import { OverviewTab } from '../tabs/OverviewTab.tsx';
import { StorageTab } from '../tabs/StorageTab.tsx';
import { UsersTab } from '../tabs/UsersTab.tsx';
import '../admin.css';

const TAB_ICONS: Record<AdminTabId, ComponentType<{ size?: number }>> = {
  overview: LayoutGrid,
  users: Users,
  storage: HardDrive,
  billing: CreditCard,
  notify: Bell,
  gifts: Gift,
};

export function AdminShell() {
  const auth = useAdminAuth();
  const state = useAdminState();
  const cd = useCountdownTick(() => void state.refresh());

  return (
    <div className="fg-admin" data-theme={state.dark ? 'dark' : 'light'}>
      <AdminGuard auth={auth}>
        <div className="mx-auto flex max-w-[84rem] flex-col gap-5 px-4 pb-16 pt-5 sm:px-6">
          {auth.status === 'demo_bypass' && (
            <div
              className="fx-pane flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12.5px]"
              style={{ background: 'var(--warnbg)', color: 'var(--warn)' }}
              role="alert"
            >
              <span className="inline-flex items-center gap-2 font-semibold">
                <AlertTriangle size={15} aria-hidden="true" />
                Guard placeholder active (demo preview only — not secured by server session).
              </span>
              <button type="button" className="fx-btn fx-sm" onClick={auth.logout}>
                Sign in with admin account
              </button>
            </div>
          )}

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
              className="order-3 w-full overflow-x-auto rounded-full lg:order-none lg:ml-4 lg:w-auto"
              style={{ background: 'var(--glass)', boxShadow: 'inset 0 0 0 1px var(--line)' }}
            >
              <div className="flex w-max gap-0.5 p-1">
                {ADMIN_TABS.map(({ id, label }) => {
                  const Icon = TAB_ICONS[id];
                  const active = state.tab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => state.selectTab(id)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-[13.5px] font-semibold transition-colors ${active ? '' : 'fx-m hover:bg-[var(--well)]'}`}
                      style={
                        active ? { background: 'var(--pill)', color: 'var(--onpill)' } : undefined
                      }
                    >
                      <Icon size={15} aria-hidden="true" />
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
              {auth.status === 'authenticated' && (
                <button type="button" className="fx-btn" aria-label="Sign out" onClick={auth.logout}>
                  <LogOut size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          </header>

          {state.snapshot && (
            <div key={state.animKey} className="fx-rise">
              {state.tab === 'overview' && <OverviewTab snapshot={state.snapshot} cd={cd} />}
              {state.tab === 'users' && (
                <UsersTab
                  snapshot={state.snapshot}
                  cd={cd}
                  onChangePlan={(id, name, plan) => void state.changeUserPlan(id, name, plan)}
                  onToggleSuspend={(id) => void state.toggleSuspend(id)}
                />
              )}
              {state.tab === 'storage' && (
                <StorageTab
                  snapshot={state.snapshot}
                  cd={cd}
                  onRequestDeleteFile={state.requestDeleteFile}
                  onRequestDeleteAll={state.requestDeleteAllFiles}
                />
              )}
              {state.tab === 'billing' && (
                <BillingTab
                  snapshot={state.snapshot}
                  onChangePlanConfig={(plan, field, val) =>
                    void state.changePlanConfig(plan, field, val)
                  }
                  onRequestRefund={state.requestRefund}
                />
              )}
              {state.tab === 'notify' && (
                <NotifyTab snapshot={state.snapshot} onSendNote={state.sendNote} />
              )}
              {state.tab === 'gifts' && (
                <GiftsTab snapshot={state.snapshot} onSendGift={state.sendGift} />
              )}
            </div>
          )}
        </div>

        <ConfirmDialog state={state.confirmState} onClose={() => state.setConfirmState(null)} />
        <ToastBanner message={state.toastMsg} />
      </AdminGuard>
    </div>
  );
}
