import { useState } from 'react';
import { Gift as GiftIcon } from 'lucide-react';
import type { AdminSnapshot } from '../../shared/types/admin.ts';
import { initials, storageRatio } from '../../shared/utils/format.ts';
import { AdminPane } from '../components/AdminPane.tsx';
import { GIFT_SERVICES } from '../data/seedData.ts';

interface GiftsTabProps {
  snapshot: AdminSnapshot;
  onSendGift: (userName: string, gift: string, months: number) => Promise<void>;
}

export function GiftsTab({ snapshot, onSendGift }: GiftsTabProps) {
  const { users, plans, gifts } = snapshot;
  const [selectedUserId, setSelectedUserId] = useState('');
  const [service, setService] = useState(GIFT_SERVICES[0]);
  const [months, setMonths] = useState(1);

  const ranked = users
    .map((u) => {
      const ratio = storageRatio(u, plans);
      const base = u.plan === 'Ultra' ? 60 : u.plan === 'Pro' ? 40 : 0;
      return {
        user: u,
        ratio,
        score: base + Math.round(ratio * 50),
        why: u.plan !== 'Free' ? `${u.plan} subscriber` : 'Heavy free user',
      };
    })
    .filter((r) => r.user.active && (r.user.plan !== 'Free' || r.ratio > 0.7))
    .sort((a, b) => b.score - a.score);

  const selectedUser = users.find((u) => u.id === selectedUserId);

  const handleGift = async () => {
    if (!selectedUser) return;
    await onSendGift(selectedUser.name, service, months);
    setSelectedUserId('');
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <AdminPane
        title="Who deserves a gift"
        subtitle="Paying users and free users above 70% storage, best first."
      >
        <ul className="m-0 grid list-none gap-1 p-0">
          {ranked.map((r, i) => {
            const isSel = selectedUserId === r.user.id;
            return (
              <li
                key={r.user.id}
                className="fx-row flex items-center gap-3 rounded-xl px-2 py-2.5"
              >
                <span className="fx-av">{initials(r.user.name)}</span>
                <span className="min-w-0 flex-1 leading-tight">
                  <b className="block truncate font-semibold">{r.user.name}</b>
                  <small className="fx-f text-xs">
                    {r.why} · {Math.round(r.ratio * 100)}% storage{i === 0 ? ' · top user' : ''}
                  </small>
                </span>
                <button
                  type="button"
                  className={`fx-btn fx-sm ${isSel ? 'fx-ink' : ''}`}
                  onClick={() => setSelectedUserId(r.user.id)}
                >
                  <GiftIcon size={13} aria-hidden="true" />
                  {isSel ? 'Selected' : 'Gift'}
                </button>
              </li>
            );
          })}
        </ul>
      </AdminPane>

      <div className="grid content-start gap-4">
        <AdminPane
          title="Send a gift"
          subtitle={selectedUser ? `For ${selectedUser.name}` : 'Choose a user from the list.'}
        >
          <div className="grid gap-3.5">
            <label className="grid gap-1.5">
              <span className="fx-m text-[12.5px] font-semibold">Subscription</span>
              <select
                className="fx-in"
                value={service}
                onChange={(e) => setService(e.target.value)}
              >
                {GIFT_SERVICES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1.5">
              <span className="fx-m text-[12.5px] font-semibold">Duration</span>
              <select
                className="fx-in"
                value={months}
                onChange={(e) => setMonths(Number(e.target.value))}
              >
                {[1, 3, 6, 12].map((m) => (
                  <option key={m} value={m}>
                    {m} {m === 1 ? 'month' : 'months'}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              className="fx-btn fx-ink"
              disabled={!selectedUser}
              onClick={() => void handleGift()}
            >
              <GiftIcon size={15} aria-hidden="true" />
              Send gift
            </button>
          </div>
        </AdminPane>

        <AdminPane title="Gift history">
          {gifts.length ? (
            <ul className="m-0 grid list-none gap-2.5 p-0">
              {gifts.map((g, idx) => (
                <li key={`${g.user}-${idx}`} className="text-[13.5px]">
                  <b className="font-semibold">{g.user}</b>{' '}
                  <span className="fx-m">
                    got {g.months} {g.months === 1 ? 'month' : 'months'} of {g.gift}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fx-m py-4 text-center">No gifts sent yet.</p>
          )}
        </AdminPane>
      </div>
    </div>
  );
}
