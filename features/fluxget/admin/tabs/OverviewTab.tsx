import type { AdminSnapshot } from '../../shared/types/admin.ts';
import {
  FILE_TTL_MS,
  initials,
  inr,
  sizeOf,
  storageRatio,
  usedStorage,
} from '../../shared/utils/format.ts';
import { AdminPane } from '../components/AdminPane.tsx';
import { CountdownBadge } from '../components/CountdownBadge.tsx';
import { StatCard } from '../components/StatCard.tsx';
import { StorageBar } from '../components/StorageBar.tsx';
import { PLANS_ORDER } from '../data/seedData.ts';
import type { CountdownRegistry } from '../hooks/useCountdownTick.ts';

interface OverviewTabProps {
  snapshot: AdminSnapshot;
  cd: CountdownRegistry;
}

export function OverviewTab({ snapshot, cd }: OverviewTabProps) {
  const { users, plans, asOf } = snapshot;
  const paid = users.filter((u) => u.plan !== 'Free' && u.active);
  const mrr = paid.reduce((sum, u) => sum + plans[u.plan].price, 0);
  const totalMb = users.reduce((sum, u) => sum + usedStorage(u), 0);
  const allFiles = users
    .flatMap((u) =>
      u.files.map((f) => ({
        ...f,
        user: u.name,
        expiresAt: f.up + FILE_TTL_MS,
        left: f.up + FILE_TTL_MS - asOf,
      })),
    )
    .sort((a, b) => a.left - b.left);

  const urgentCount = allFiles.filter((f) => f.left < 86_400_000).length;
  const activeCount = users.filter((u) => u.active).length;
  const topUsers = [...users]
    .sort((a, b) => storageRatio(b, plans) - storageRatio(a, plans))
    .slice(0, 4);

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-4 max-sm:gap-2.5 lg:grid-cols-4">
        <StatCard label="Total users" value={users.length} meta={`${activeCount} active`} />
        <StatCard
          label="Paid users"
          value={paid.length}
          meta={`${Math.round((paid.length / users.length) * 100)}% of all users`}
        />
        <StatCard label="Monthly revenue" value={inr(mrr)} meta="From active paid plans" />
        <StatCard
          label="Storage in use"
          value={sizeOf(totalMb)}
          meta={`${urgentCount} files delete within 24 h`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <AdminPane
          title="Deleting soonest"
          subtitle="Every photo is removed 7 days after upload."
          className="lg:col-span-3"
        >
          <ul className="m-0 grid list-none gap-1 p-0">
            {allFiles.slice(0, 6).map((file) => (
              <li key={file.id} className="fx-row flex items-center gap-3 rounded-xl px-2 py-2">
                <span className="fx-av">{initials(file.user)}</span>
                <span className="min-w-0 flex-1">
                  <b className="block truncate font-semibold">{file.name}</b>
                  <small className="fx-f text-xs">
                    {file.user} · {sizeOf(file.mb)}
                  </small>
                </span>
                <CountdownBadge
                  leftMs={file.left}
                  cdRef={cd.registerCd(`ov-${file.id}`, file.expiresAt)}
                />
              </li>
            ))}
          </ul>
        </AdminPane>

        <AdminPane title="Plans" subtitle="Share of users on each plan." className="lg:col-span-2">
          <div className="grid gap-4">
            {PLANS_ORDER.map((planName) => {
              const count = users.filter((u) => u.plan === planName).length;
              return (
                <div key={planName} className="grid gap-1.5">
                  <span className="flex justify-between text-[13px] font-semibold">
                    <span>{planName}</span>
                    <span className="fx-m">{count} users</span>
                  </span>
                  <StorageBar ratioValue={count / users.length} />
                </div>
              );
            })}
          </div>
        </AdminPane>
      </div>

      <AdminPane title="Top storage users" subtitle="Highest usage against plan limit.">
        <div className="grid gap-3 sm:grid-cols-2">
          {topUsers.map((u) => {
            const ratio = storageRatio(u, plans);
            return (
              <div
                key={u.id}
                className="grid gap-2 rounded-2xl p-3.5"
                style={{ background: 'var(--glass2)', boxShadow: 'inset 0 0 0 1px var(--line)' }}
              >
                <span className="flex items-center gap-2.5">
                  <span className="fx-av">{initials(u.name)}</span>
                  <b className="flex-1 truncate font-semibold">{u.name}</b>
                  <span className="fx-f text-xs">{u.plan}</span>
                </span>
                <StorageBar ratioValue={ratio} hot={ratio > 0.85} />
                <span className="fx-f flex justify-between text-xs">
                  <span>
                    {sizeOf(usedStorage(u))} of {sizeOf(plans[u.plan].cap)}
                  </span>
                  <span>{Math.round(ratio * 100)}%</span>
                </span>
              </div>
            );
          })}
        </div>
      </AdminPane>
    </div>
  );
}
