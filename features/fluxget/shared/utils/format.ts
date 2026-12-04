import type { PlanMap, User } from '../types/admin.ts';

export const FILE_TTL_MS = 7 * 86_400_000;

export function inr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function sizeOf(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`;
}

export function initials(name: string): string {
  return name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
}

export function countdown(ms: number): string {
  if (ms <= 0) return 'deleting…';
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m ${s}s left`;
}

export function usedStorage(user: User): number {
  return user.files.reduce((sum, file) => sum + file.mb, 0);
}

export function storageRatio(user: User, plans: PlanMap): number {
  return usedStorage(user) / plans[user.plan].cap;
}

export function soonestExpiry(user: User, now: number): number | null {
  if (!user.files.length) return null;
  return Math.min(...user.files.map((file) => file.up + FILE_TTL_MS)) - now;
}

export function filterLiveUsers(users: User[], now: number): User[] {
  return users.map((user) => ({
    ...user,
    files: user.files.filter((file) => file.up + FILE_TTL_MS > now),
  }));
}
