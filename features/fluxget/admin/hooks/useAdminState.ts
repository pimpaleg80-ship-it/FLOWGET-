import { useCallback, useEffect, useRef, useState } from 'react';

export interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

/**
 * Lightweight UI state for AdminShell (theme, toast banner, confirmation modal).
 * Live data is fetched directly from authenticated backend APIs inside each admin panel.
 */
export function useAdminState() {
  const [dark, setDark] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setDark((d) => !d);
  }, []);

  return {
    dark,
    toastMsg,
    confirmState,
    setConfirmState,
    showToast,
    toggleTheme,
  };
}
