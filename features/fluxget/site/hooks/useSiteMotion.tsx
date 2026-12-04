import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { useLocation } from 'react-router-dom';
import { CUBE_SLIDES } from '../data/siteData.ts';

type SingleSlot =
  | 'bar'
  | 'stage'
  | 'pin'
  | 'cube'
  | 'pinTitle'
  | 'pinLead'
  | 'dotsBox'
  | 'fillWrap'
  | 'wordsBox'
  | 'hs'
  | 'hsTrack'
  | 'timeline'
  | 'timelineFill';

type ListSlot = 'hpCards' | 'zooms' | 'steps' | 'reveals';

interface MotionRegistry {
  singles: Partial<Record<SingleSlot, HTMLElement>>;
  lists: Record<ListSlot, Set<HTMLElement>>;
  marquees: Map<HTMLElement, number>;
  parallax: Map<HTMLElement, number>;
}

interface SiteMotionApi {
  bindSingle: (slot: SingleSlot, el: HTMLElement | null) => () => void;
  bindList: (slot: ListSlot, el: HTMLElement | null) => () => void;
  bindMarquee: (dir: number, el: HTMLElement | null) => () => void;
  bindParallax: (speed: number, el: HTMLElement | null) => () => void;
}

const SiteMotionContext = createContext<SiteMotionApi | null>(null);
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export function SiteMotionProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const regRef = useRef<MotionRegistry>({
    singles: {},
    lists: { hpCards: new Set(), zooms: new Set(), steps: new Set(), reveals: new Set() },
    marquees: new Map(),
    parallax: new Map(),
  });
  const ioRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const reg = regRef.current;

    if (reduced || !('IntersectionObserver' in window)) {
      reg.lists.reveals.forEach((el) => el.classList.add('in'));
    } else {
      ioRef.current = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('in');
              ioRef.current?.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.15 },
      );
      reg.lists.reveals.forEach((el) => {
        if (!el.classList.contains('in')) ioRef.current?.observe(el);
      });
    }

    let mx = 0;
    let my = 0;
    let rafId = 0;
    let lastPinIdx = -1;

    const runFrame = () => {
      rafId = 0;
      const y = window.scrollY;
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      const docH = Math.max(1, document.documentElement.scrollHeight - vh);
      const {
        bar,
        stage,
        pin,
        cube,
        pinTitle,
        pinLead,
        dotsBox,
        fillWrap,
        wordsBox,
        hs,
        hsTrack,
        timeline,
        timelineFill,
      } = reg.singles;

      if (bar) bar.style.width = `${(y / docH) * 100}%`;

      if (reduced) {
        if (wordsBox) {
          Array.from(wordsBox.children).forEach((word) => word.classList.add('on'));
        }
        if (timelineFill) {
          const wide = vw >= 1100;
          timelineFill.style.height = wide ? '6px' : '100%';
          timelineFill.style.width = wide ? '100%' : '6px';
        }
        return;
      }

      if (stage) {
        stage.style.setProperty('--ry', `${-20 + y * 0.22 + mx * 26}deg`);
        stage.style.setProperty('--rx', `${8 - y * 0.04 - my * 18}deg`);
        stage.style.setProperty('--sp', `${1 + Math.min(y / 450, 1.3)}`);
      }

      if (pin && cube) {
        const pr = pin.getBoundingClientRect();
        const pp = clamp01(-pr.top / Math.max(1, pr.height - vh));
        cube.style.transform = `rotateX(${-20 + pp * 50}deg) rotateY(${pp * 400}deg)`;
        const k = Math.min(2, Math.floor(pp * 3));
        if (k !== lastPinIdx) {
          lastPinIdx = k;
          const slide = CUBE_SLIDES[k];
          if (pinTitle && slide) pinTitle.textContent = slide.title;
          if (pinLead && slide) pinLead.textContent = slide.lead;
          if (dotsBox) {
            Array.from(dotsBox.children).forEach((dot, idx) => dot.classList.toggle('on', idx === k));
          }
        }
      }

      reg.parallax.forEach((speed, el) => {
        el.style.transform = `translateY(${y * speed}px)`;
      });
      reg.lists.zooms.forEach((el) => {
        const r = el.getBoundingClientRect();
        const v = clamp01((vh - r.top) / (vh * 0.75));
        el.style.transform = `scale(${0.78 + 0.22 * v})`;
        el.style.opacity = `${0.25 + 0.75 * v}`;
        el.style.borderRadius = `${84 - 56 * v}px`;
      });
      reg.marquees.forEach((dir, el) => {
        el.style.transform = `translateX(${dir > 0 ? -y * 0.3 : y * 0.3 - 1500}px)`;
      });

      if (fillWrap && wordsBox) {
        const fr = fillWrap.getBoundingClientRect();
        const fp = clamp01(-fr.top / Math.max(1, fr.height - vh));
        const wordEls = Array.from(wordsBox.children);
        const activeCount = Math.round(fp * 1.15 * wordEls.length);
        wordEls.forEach((word, i) => word.classList.toggle('on', i < activeCount));
      }

      if (hs && hsTrack) {
        const hr = hs.getBoundingClientRect();
        const hp = clamp01(-hr.top / Math.max(1, hr.height - vh));
        const maxShift = Math.max(0, hsTrack.scrollWidth - vw);
        hsTrack.style.transform = `translateX(${-hp * maxShift}px)`;
        reg.lists.hpCards.forEach((card) => {
          const b = card.getBoundingClientRect();
          const cc = (b.left + b.width / 2 - vw / 2) / vw;
          card.style.transform = `rotateY(${cc * -32}deg) scale(${1 - Math.min(Math.abs(cc), 1) * 0.14})`;
        });
      }

      if (timeline && timelineFill) {
        const tl = timeline.getBoundingClientRect();
        const wide = vw >= 1100;
        const pct = `${clamp01(wide ? (vh * 0.9 - tl.top) / (vh * 0.5) : (vh * 0.65 - tl.top) / Math.max(1, tl.height)) * 100}%`;
        timelineFill.style.height = wide ? '6px' : pct;
        timelineFill.style.width = wide ? pct : '6px';
      }

      reg.lists.steps.forEach((step) => {
        const r = step.getBoundingClientRect();
        const p = (r.top + r.height / 2 - vh / 2) / vh;
        const a = Math.min(Math.abs(p), 1);
        step.style.transform = `rotateX(${p * 28}deg) translateZ(${-a * 140}px) scale(${1 - a * 0.06})`;
        step.style.opacity = `${1 - a * 0.55}`;
      });
    };

    const scheduleFrame = () => {
      if (!rafId) rafId = window.requestAnimationFrame(runFrame);
    };
    const onMouseMove = (e: MouseEvent) => {
      mx = e.clientX / window.innerWidth - 0.5;
      my = e.clientY / window.innerHeight - 0.5;
      scheduleFrame();
    };

    window.scrollTo({ top: 0, behavior: 'auto' });
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('scroll', scheduleFrame, { passive: true });
    window.addEventListener('resize', scheduleFrame, { passive: true });
    const settleId = window.setTimeout(scheduleFrame, 30);
    scheduleFrame();

    return () => {
      window.clearTimeout(settleId);
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('scroll', scheduleFrame);
      window.removeEventListener('resize', scheduleFrame);
      ioRef.current?.disconnect();
      ioRef.current = null;
    };
  }, [pathname]);

  const bindSingle = useCallback((slot: SingleSlot, el: HTMLElement | null) => {
    if (!el) return () => {};
    regRef.current.singles[slot] = el;
    return () => {
      if (regRef.current.singles[slot] === el) delete regRef.current.singles[slot];
    };
  }, []);

  const bindList = useCallback((slot: ListSlot, el: HTMLElement | null) => {
    if (!el) return () => {};
    const set = regRef.current.lists[slot];
    set.add(el);
    if (slot === 'reveals' && !el.classList.contains('in')) ioRef.current?.observe(el);
    return () => {
      set.delete(el);
      if (slot === 'reveals') ioRef.current?.unobserve(el);
    };
  }, []);

  const bindMarquee = useCallback((dir: number, el: HTMLElement | null) => {
    if (!el) return () => {};
    regRef.current.marquees.set(el, dir);
    return () => {
      regRef.current.marquees.delete(el);
    };
  }, []);

  const bindParallax = useCallback((speed: number, el: HTMLElement | null) => {
    if (!el) return () => {};
    regRef.current.parallax.set(el, speed);
    return () => {
      regRef.current.parallax.delete(el);
    };
  }, []);

  const api = useMemo<SiteMotionApi>(
    () => ({ bindSingle, bindList, bindMarquee, bindParallax }),
    [bindSingle, bindList, bindMarquee, bindParallax],
  );

  return <SiteMotionContext.Provider value={api}>{children}</SiteMotionContext.Provider>;
}

function useMotionApi(): SiteMotionApi {
  const ctx = useContext(SiteMotionContext);
  if (!ctx) throw new Error('Motion hooks must be used inside SiteMotionProvider');
  return ctx;
}

export function useSingleMotionRef<T extends HTMLElement>(slot: SingleSlot): RefObject<T | null> {
  const api = useMotionApi();
  const ref = useRef<T | null>(null);
  useEffect(() => api.bindSingle(slot, ref.current), [api, slot]);
  return ref;
}

export function useListMotionRef<T extends HTMLElement>(slot: ListSlot, enabled = true): RefObject<T | null> {
  const api = useMotionApi();
  const ref = useRef<T | null>(null);
  useEffect(() => (enabled ? api.bindList(slot, ref.current) : undefined), [api, slot, enabled]);
  return ref;
}

export function useMarqueeMotionRef<T extends HTMLElement>(dir: number): RefObject<T | null> {
  const api = useMotionApi();
  const ref = useRef<T | null>(null);
  useEffect(() => api.bindMarquee(dir, ref.current), [api, dir]);
  return ref;
}

export function useParallaxMotionRef<T extends HTMLElement>(speed: number): RefObject<T | null> {
  const api = useMotionApi();
  const ref = useRef<T | null>(null);
  useEffect(() => api.bindParallax(speed, ref.current), [api, speed]);
  return ref;
}
