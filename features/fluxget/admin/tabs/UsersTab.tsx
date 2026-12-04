import { useState } from 'react';
import { Ban, Check, Search } from 'lucide-react';
import type { AdminSnapshot, PlanName } from '../../shared/types/admin.ts';
import {
  countdown,
  initials,
  sizeOf,
  soonestExpiry,
  storageRatio,
  usedStorage,
} from '../../shared/utils/format.ts';
import { AdminPane } from '../components/AdminPane.tsx';
import { StorageBar } from '../components/StorageBar.tsx';
import { PLANS_ORDER } from '../data/seedData.ts';
import type { CountdownRegistry } from '../hooks/useCountdownTick.ts';

interface UsersTabProps {
  snapshot: AdminSnapshot;
  cd: CountdownRegistry;
  onChangePlan: (userId: string, userName: string, plan: PlanName) => void;
  onToggleSuspend: (userId: string) => void;
}

const TH =
  'whitespace-nowrap border-b border-[var(--line)] px-3.5 py-2.5 text-left text-xs font-semibold fx-m';
const TD = 'whitespace-nowrap px-3.5 py-2.5';

export function UsersTab({ snapshot, cd, onChangePlan, onToggleSuspend }: UsersTabProps) {
  const [query, setQuery] = useState('');
  const [planFilter, setPlanFilter] = useState<'All' | PlanName>('All');
  const { users, plans, asOf } = snapshot;

  const shown = users.filter(
    (u) =>
      (planFilter === 'All' || u.plan === planFilter) &&
      `${u.name} ${u.email}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <AdminPane
      title="User management"
      subtitle="Change plans, suspend accounts and see storage at a glance."
    >
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <label className="relative min-w-[200px] flex-1 sm:max-w-[320px]">
          <span className="sr-only">Search users</span>
          <Search
            size={16}
            aria-hidden="true"
            className="fx-f pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
          />
          <input
            className="fx-in"
            style={{ borderRadius: '999px', paddingLeft: '40px' }}
            placeholder="Name or email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {(['All', ...PLANS_ORDER] as const).map((p) => {
          const active = planFilter === p;
          return (
            <button
              key={p}
              type="button"
              aria-pressed={active}
              onClick={() => setPlanFilter(p)}
              className={`h-9 rounded-full px-3.5 text-[12.5px] font-semibold ${active ? '' : 'fx-m'}`}
              style={
                active
                  ? { background: 'var(--pill)', color: 'var(--onpill)' }
                  : { background: 'var(--glass2)', boxShadow: 'inset 0 0 0 1px var(--line)' }
              }
            >
              {p}
            </button>
          );
        })}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr>
              <th className={TH}>User</th>
              <th className={TH}>Plan</th>
              <th className={TH} style={{ minWidth: '170px' }}>
                Storage
              </th>
              <th className={TH}>Next deletion</th>
              <th className={TH}>Status</th>
              <th className={TH}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((u) => {
              const soon = soonestExpiry(u, asOf);
              const ratio = storageRatio(u, plans);
              return (
                <tr key={u.id} className="fx-row border-b border-[var(--line)] last:border-b-0">
                  <td className={TD}>
                    <span className="flex items-center gap-2.5">
                      <span className="fx-av">{initials(u.name)}</span>
                      <span className="leading-tight">
                        <b className="block font-semibold">{u.name}</b>
                        <small className="fx-f text-xs">{u.email}</small>
                      </span>
                    </span>
                  </td>
                  <td className={TD}>
                    <select
                      className="fx-in h-9 w-[104px] text-[13px]"
                      aria-label={`Plan for ${u.name}`}
                      value={u.plan}
                      onChange={(e) => onChangePlan(u.id, u.name, e.target.value as PlanName)}
                    >
                      {PLANS_ORDER.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={TD}>
                    <span className="grid gap-1.5">
                      <StorageBar ratioValue={ratio} hot={ratio > 0.85} />
                      <small className="fx-f text-xs">
                        {sizeOf(usedStorage(u))} / {sizeOf(plans[u.plan].cap)} · {u.files.length} files
                      </small>
                    </span>
                  </td>
                  <td className={`${TD} fx-m`}>
                    {soon === null ? (
                      'No files'
                    ) : (
                      <span ref={cd.registerCd(`usr-${u.id}`, asOf + soon)}>{countdown(soon)}</span>
                    )}
                  </td>
                  <td className={TD}>
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ background: u.active ? 'var(--up)' : 'var(--down)' }}
                      />
                      {u.active ? 'Active' : 'Suspended'}
                    </span>
                  </td>
                  <td className={`${TD} text-right`}>
                    <button
                      type="button"
                      className="fx-btn fx-sm"
                      onClick={() => onToggleSuspend(u.id)}
                    >
                      {u.active ? (
                        <>
                          <Ban size={13} aria-hidden="true" /> Suspend
                        </>
                      ) : (
                        <>
                          <Check size={13} aria-hidden="true" /> Reactivate
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!shown.length && (
          <p className="fx-m py-10 text-center">No users match. Clear the search or pick another plan.</p>
        )}
      </div>
    </AdminPane>
  );
}
