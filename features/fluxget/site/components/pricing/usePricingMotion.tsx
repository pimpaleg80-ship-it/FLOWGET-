import { useEffect, useRef, useState, type ReactNode } from 'react';

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useInView<T extends HTMLElement>(threshold = 0.15) {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState<boolean>(
    () => prefersReducedMotion() || typeof IntersectionObserver === 'undefined',
  );

  useEffect(() => {
    if (inView) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { threshold, rootMargin: '0px 0px -6% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [inView, threshold]);

  return { ref, inView };
}

export function useCountUp(target: number, active: boolean, durationMs = 1100): number {
  const [value, setValue] = useState<number>(target);
  const animatedRef = useRef(false);

  useEffect(() => {
    if (!active || animatedRef.current || prefersReducedMotion()) return;
    animatedRef.current = true;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min((now - start) / durationMs, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(Math.round(target * eased));
      if (p < 1) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, target, durationMs]);

  return value;
}

interface RevealProps {
  children: ReactNode;
  delay?: number;
  className?: string;
}

export function Reveal({ children, delay = 0, className = '' }: RevealProps) {
  const { ref, inView } = useInView<HTMLDivElement>();
  const [settled, setSettled] = useState<boolean>(() => prefersReducedMotion());

  useEffect(() => {
    if (!inView || settled) return;
    const t = window.setTimeout(() => setSettled(true), delay + 900);
    return () => window.clearTimeout(t);
  }, [inView, settled, delay]);

  const revealCls = settled
    ? ''
    : `transition-[opacity,transform] duration-700 ease-[cubic-bezier(.2,.7,.2,1)] ${
        inView ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-7 scale-[0.98]'
      }`;

  return (
    <div
      ref={ref}
      style={!settled && delay > 0 ? { transitionDelay: `${delay}ms` } : undefined}
      className={`${revealCls} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
