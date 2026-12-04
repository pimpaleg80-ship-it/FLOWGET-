import type { AdminSnapshot, AdminTabId, PlanName, Transaction, User } from '../../shared/types/admin.ts';

export const PLANS_ORDER: readonly PlanName[] = ['Free', 'Pro', 'Ultra'];

export const GIFT_SERVICES: readonly string[] = [
  'Netflix',
  'Spotify Premium',
  'Amazon Prime',
  'YouTube Premium',
  'Disney+ Hotstar',
];

export const ADMIN_TABS: ReadonlyArray<{ id: AdminTabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'storage', label: 'Storage' },
  { id: 'billing', label: 'Plans & payments' },
  { id: 'notify', label: 'Notify' },
  { id: 'gifts', label: 'Gifts' },
];

const RAW_USERS: ReadonlyArray<readonly [string, PlanName, readonly number[]]> = [
  ['Aarav Mehta', 'Ultra', [2, 10, 30, 40, 55, 60, 70, 80, 90, 100, 120, 150, 160, 167.98]],
  ['Diya Kapoor', 'Pro', [5, 20, 24, 33, 48, 64, 72, 96, 140]],
  ['Rohan Patil', 'Free', [3, 26, 50, 100, 130]],
  ['Sneha Iyer', 'Pro', [12, 36, 60, 110, 130, 158]],
  ['Kabir Singh', 'Free', [1, 20, 70, 90]],
  ['Isha Nair', 'Ultra', [8, 12, 16, 44, 90, 100, 118, 160]],
  ['Vihaan Shah', 'Free', [150]],
  ['Meera Joshi', 'Pro', [18, 42, 66, 88, 150]],
  ['Arjun Rao', 'Free', [6, 30, 90, 120, 140, 160]],
  ['Tanvi Desai', 'Free', [28]],
];

const RAW_TXNS: ReadonlyArray<readonly [string, string, Exclude<PlanName, 'Free'>, number, string]> = [
  ['t1', 'Aarav Mehta', 'Ultra', 499, 'Dec 01'],
  ['t2', 'Diya Kapoor', 'Pro', 199, 'Dec 01'],
  ['t3', 'Sneha Iyer', 'Pro', 199, 'Nov 28'],
  ['t4', 'Isha Nair', 'Ultra', 499, 'Nov 26'],
  ['t5', 'Meera Joshi', 'Pro', 199, 'Nov 24'],
];

export function createSeedSnapshot(now = Date.now()): AdminSnapshot {
  let fileCounter = 0;
  const users: User[] = RAW_USERS.map(([name, plan, hrs], i) => ({
    id: `u${i + 1}`,
    name,
    plan,
    active: i !== 6,
    email: `${name.split(' ')[0].toLowerCase()}@mail.com`,
    files: hrs.map((h) => {
      fileCounter += 1;
      return {
        id: `f${fileCounter}`,
        name: `IMG_${1000 + fileCounter * 7}.jpg`,
        mb: 12 + ((fileCounter * 29) % 70),
        up: now - h * 3_600_000,
      };
    }),
  }));

  const txns: Transaction[] = RAW_TXNS.map(([id, user, plan, amount, date]) => ({
    id,
    user,
    plan,
    amount,
    date,
    refunded: false,
  }));

  return {
    asOf: now,
    users,
    plans: {
      Free: { price: 0, cap: 250 },
      Pro: { price: 199, cap: 2048 },
      Ultra: { price: 499, cap: 10240 },
    },
    txns,
    notes: [],
    gifts: [],
  };
}
