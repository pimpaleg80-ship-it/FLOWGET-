export type PlanName = 'Free' | 'Pro' | 'Ultra';

export type AdminTabId = 'overview' | 'users' | 'storage' | 'billing' | 'notify' | 'gifts';

export interface StoredFile {
  id: string;
  name: string;
  mb: number;
  up: number;
}

export interface User {
  id: string;
  name: string;
  plan: PlanName;
  active: boolean;
  email: string;
  files: StoredFile[];
}

export interface Plan {
  price: number;
  cap: number;
}

export type PlanMap = Record<PlanName, Plan>;

export interface Transaction {
  id: string;
  user: string;
  plan: Exclude<PlanName, 'Free'>;
  amount: number;
  date: string;
  refunded: boolean;
}

export interface Notification {
  title: string;
  to: string;
  at: number;
}

export interface Gift {
  user: string;
  gift: string;
  months: number;
}

export interface AdminSnapshot {
  asOf: number;
  users: User[];
  plans: PlanMap;
  txns: Transaction[];
  notes: Notification[];
  gifts: Gift[];
}
