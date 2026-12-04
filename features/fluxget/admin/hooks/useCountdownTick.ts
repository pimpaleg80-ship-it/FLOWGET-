import { useCallback, useEffect, useRef } from 'react';
import { countdown, FILE_TTL_MS } from '../../shared/utils/format.ts';

interface TrackedNode {
  el: HTMLElement;
  expiresAt: number;
}

export interface CountdownRegistry {
  registerCd: (key: string, expiresAt: number) => (el: HTMLElement | null) => void;
  registerBar: (key: string, expiresAt: number) => (el: HTMLElement | null) => void;
}

export function useCountdownTick(onExpire: () => void): CountdownRegistry {
  const cdMapRef = useRef<Map<string, TrackedNode>>(new Map());
  const barMapRef = useRef<Map<string, TrackedNode>>(new Map());
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      let expired = false;

      cdMapRef.current.forEach((entry, key) => {
        if (!entry.el.isConnected) {
          cdMapRef.current.delete(key);
          return;
        }
        const left = entry.expiresAt - now;
        if (left <= 0) {
          expired = true;
          return;
        }
        entry.el.textContent = countdown(left);
      });

      if (expired) {
        onExpireRef.current();
        return;
      }

      barMapRef.current.forEach((entry, key) => {
        if (!entry.el.isConnected) {
          barMapRef.current.delete(key);
          return;
        }
        const pct = Math.min(100, Math.max(0, (1 - (entry.expiresAt - now) / FILE_TTL_MS) * 100));
        entry.el.style.width = `${pct}%`;
      });
    }, 1000);

    return () => window.clearInterval(id);
  }, []);

  const registerCd = useCallback(
    (key: string, expiresAt: number) => (el: HTMLElement | null) => {
      if (el) {
        cdMapRef.current.set(key, { el, expiresAt });
      } else {
        cdMapRef.current.delete(key);
      }
    },
    [],
  );

  const registerBar = useCallback(
    (key: string, expiresAt: number) => (el: HTMLElement | null) => {
      if (el) {
        barMapRef.current.set(key, { el, expiresAt });
      } else {
        barMapRef.current.delete(key);
      }
    },
    [],
  );

  return { registerCd, registerBar };
}
