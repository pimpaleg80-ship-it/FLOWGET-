import type { AdminSnapshot, PlanName } from '../../shared/types/admin.ts';
import { filterLiveUsers } from '../../shared/utils/format.ts';
import { createSeedSnapshot } from '../data/seedData.ts';

let store: AdminSnapshot = createSeedSnapshot();

function cloneSnapshot(snap: AdminSnapshot): AdminSnapshot {
  return {
    asOf: Date.now(),
    users: snap.users.map((u) => ({ ...u, files: u.files.map((f) => ({ ...f })) })),
    plans: {
      Free: { ...snap.plans.Free },
      Pro: { ...snap.plans.Pro },
      Ultra: { ...snap.plans.Ultra },
    },
    txns: snap.txns.map((t) => ({ ...t })),
    notes: snap.notes.map((n) => ({ ...n })),
    gifts: snap.gifts.map((g) => ({ ...g })),
  };
}

export async function fetchAdminSnapshot(): Promise<AdminSnapshot> {
  store = { ...store, users: filterLiveUsers(store.users, Date.now()) };
  return cloneSnapshot(store);
}

export async function updateUserPlan(userId: string, plan: PlanName): Promise<AdminSnapshot> {
  store = {
    ...store,
    users: store.users.map((u) => (u.id === userId ? { ...u, plan } : u)),
  };
  return cloneSnapshot(store);
}

export async function toggleUserActive(userId: string): Promise<{ snapshot: AdminSnapshot; active: boolean; name: string }> {
  let active = false;
  let name = '';
  store = {
    ...store,
    users: store.users.map((u) => {
      if (u.id !== userId) return u;
      active = !u.active;
      name = u.name;
      return { ...u, active };
    }),
  };
  return { snapshot: cloneSnapshot(store), active, name };
}

export async function deleteUserFile(userId: string, fileId: string): Promise<AdminSnapshot> {
  store = {
    ...store,
    users: store.users.map((u) =>
      u.id === userId ? { ...u, files: u.files.filter((f) => f.id !== fileId) } : u,
    ),
  };
  return cloneSnapshot(store);
}

export async function deleteAllUserFiles(userId: string): Promise<AdminSnapshot> {
  store = {
    ...store,
    users: store.users.map((u) => (u.id === userId ? { ...u, files: [] } : u)),
  };
  return cloneSnapshot(store);
}

export async function updatePlanConfig(
  plan: PlanName,
  field: 'price' | 'cap',
  value: number,
): Promise<AdminSnapshot> {
  const safeVal = Math.max(field === 'cap' ? 50 : 0, value || (field === 'cap' ? 50 : 0));
  store = {
    ...store,
    plans: {
      ...store.plans,
      [plan]: { ...store.plans[plan], [field]: safeVal },
    },
  };
  return cloneSnapshot(store);
}

export async function refundTransaction(
  txnId: string,
): Promise<{ snapshot: AdminSnapshot; amount: number; user: string }> {
  let amount = 0;
  let user = '';
  store = {
    ...store,
    txns: store.txns.map((t) => {
      if (t.id !== txnId) return t;
      amount = t.amount;
      user = t.user;
      return { ...t, refunded: true };
    }),
  };
  return { snapshot: cloneSnapshot(store), amount, user };
}

export async function sendAdminNotification(input: {
  title: string;
  to: string;
}): Promise<AdminSnapshot> {
  store = {
    ...store,
    notes: [{ title: input.title, to: input.to, at: Date.now() }, ...store.notes],
  };
  return cloneSnapshot(store);
}

export async function sendAdminGift(input: {
  userName: string;
  gift: string;
  months: number;
}): Promise<AdminSnapshot> {
  const label = `Gift: ${input.months} month${input.months > 1 ? 's' : ''} of ${input.gift}`;
  store = {
    ...store,
    gifts: [{ user: input.userName, gift: input.gift, months: input.months }, ...store.gifts],
    notes: [{ title: label, to: input.userName, at: Date.now() }, ...store.notes],
  };
  return cloneSnapshot(store);
}
