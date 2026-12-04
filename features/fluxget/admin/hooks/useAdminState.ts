import { useCallback, useEffect, useRef, useState } from 'react';
import type { AdminSnapshot, AdminTabId, PlanName } from '../../shared/types/admin.ts';
import { inr } from '../../shared/utils/format.ts';
import * as adminService from '../services/adminService.ts';

export interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

export function useAdminState() {
  const [dark, setDark] = useState(false);
  const [tab, setTab] = useState<AdminTabId>('overview');
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [animKey, setAnimKey] = useState(0);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2600);
  }, []);

  const refresh = useCallback(async () => {
    const next = await adminService.fetchAdminSnapshot();
    setSnapshot(next);
  }, []);

  useEffect(() => {
    let active = true;
    adminService.fetchAdminSnapshot().then((next) => {
      if (active) setSnapshot(next);
    });
    return () => {
      active = false;
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const selectTab = useCallback((nextTab: AdminTabId) => {
    setTab(nextTab);
    setAnimKey((k) => k + 1);
  }, []);

  const toggleTheme = useCallback(() => {
    setDark((d) => !d);
  }, []);

  const changeUserPlan = useCallback(
    async (userId: string, userName: string, plan: PlanName) => {
      const next = await adminService.updateUserPlan(userId, plan);
      setSnapshot(next);
      showToast(`${userName} moved to ${plan}`);
    },
    [showToast],
  );

  const toggleSuspend = useCallback(
    async (userId: string) => {
      const res = await adminService.toggleUserActive(userId);
      setSnapshot(res.snapshot);
      showToast(res.active ? `${res.name} reactivated` : `${res.name} suspended`);
    },
    [showToast],
  );

  const requestDeleteFile = useCallback(
    (userId: string, fileId: string, fileName: string) => {
      setConfirmState({
        title: `Delete ${fileName}?`,
        description: 'This file will be permanently removed from user storage.',
        confirmLabel: 'Delete file',
        onConfirm: async () => {
          const next = await adminService.deleteUserFile(userId, fileId);
          setSnapshot(next);
          showToast('File deleted');
        },
      });
    },
    [showToast],
  );

  const requestDeleteAllFiles = useCallback(
    (userId: string, userName: string, count: number) => {
      setConfirmState({
        title: `Delete all ${count} files for ${userName}?`,
        description: 'Every stored file for this user will be removed immediately.',
        confirmLabel: 'Delete all',
        onConfirm: async () => {
          const next = await adminService.deleteAllUserFiles(userId);
          setSnapshot(next);
          showToast('All files deleted');
        },
      });
    },
    [showToast],
  );

  const changePlanConfig = useCallback(
    async (plan: PlanName, field: 'price' | 'cap', value: number) => {
      const next = await adminService.updatePlanConfig(plan, field, value);
      setSnapshot(next);
    },
    [],
  );

  const requestRefund = useCallback(
    (txnId: string, userName: string, amount: number) => {
      setConfirmState({
        title: `Refund ${inr(amount)} to ${userName}?`,
        description: 'This marks the payment as refunded and cannot be undone.',
        confirmLabel: 'Confirm refund',
        onConfirm: async () => {
          const res = await adminService.refundTransaction(txnId);
          setSnapshot(res.snapshot);
          showToast(`Refunded ${inr(res.amount)} to ${res.user}`);
        },
      });
    },
    [showToast],
  );

  const sendNote = useCallback(
    async (title: string, toLabel: string, recipientCount: number) => {
      const next = await adminService.sendAdminNotification({ title, to: toLabel });
      setSnapshot(next);
      showToast(`Sent to ${recipientCount} ${recipientCount === 1 ? 'user' : 'users'}`);
    },
    [showToast],
  );

  const sendGift = useCallback(
    async (userName: string, gift: string, months: number) => {
      const next = await adminService.sendAdminGift({ userName, gift, months });
      setSnapshot(next);
      showToast(`${gift} gifted to ${userName}`);
    },
    [showToast],
  );

  return {
    dark,
    tab,
    snapshot,
    toastMsg,
    showToast,
    confirmState,
    animKey,
    setConfirmState,
    refresh,
    selectTab,
    toggleTheme,
    changeUserPlan,
    toggleSuspend,
    requestDeleteFile,
    requestDeleteAllFiles,
    changePlanConfig,
    requestRefund,
    sendNote,
    sendGift,
  };
}
