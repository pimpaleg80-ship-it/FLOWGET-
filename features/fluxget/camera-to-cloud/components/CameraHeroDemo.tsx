import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, RotateCcw, Wifi } from 'lucide-react';
import { C2C_ASSETS, C2C_COPY } from '../data/c2cContent.ts';

interface CameraHeroDemoProps {
  onSeeHowItWorks: () => void;
}

type HeroPhase = 'ready' | 'capture' | 'upload' | 'delivered';

const STORY_STEPS: Array<{ id: HeroPhase; label: string }> = [
  { id: 'ready', label: 'Camera' },
  { id: 'capture', label: 'Capture' },
  { id: 'upload', label: 'Upload' },
  { id: 'delivered', label: 'Delivered' },
];

export function CameraHeroDemo({ onSeeHowItWorks }: CameraHeroDemoProps) {
  const shouldReduceMotion = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const [phase, setPhase] = useState<HeroPhase>('ready');
  const [uploadPct, setUploadPct] = useState(0);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const timersRef = useRef<number[]>([]);
  const pctTimerRef = useRef<number | null>(null);
  const runCycleRef = useRef<(sampleIdx: number, startPhase?: HeroPhase) => void>(() => {});

  const clearAllTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    if (pctTimerRef.current !== null) {
      window.clearInterval(pctTimerRef.current);
      pctTimerRef.current = null;
    }
  }, []);

  const runCycle = useCallback(
    (sampleIdx: number, startPhase: HeroPhase = 'ready') => {
      clearAllTimers();
      setActiveIndex(sampleIdx);
      setPhase(startPhase);
      setUploadPct(startPhase === 'delivered' ? 100 : 0);

      if (shouldReduceMotion) {
        setPhase('delivered');
        setUploadPct(100);
        return;
      }

      const tCapture = startPhase === 'ready' ? 1200 : 0;
      const tUpload = tCapture + 900;
      const tDelivered = tUpload + 2200;
      const tNext = tDelivered + 3600;

      if (tCapture > 0) {
        timersRef.current.push(window.setTimeout(() => setPhase('capture'), tCapture));
      }

      timersRef.current.push(
        window.setTimeout(() => {
          setPhase('upload');
          setUploadPct(8);
          const started = Date.now();
          pctTimerRef.current = window.setInterval(() => {
            const progress = Math.min(100, Math.round(((Date.now() - started) / 2050) * 100));
            setUploadPct(progress);
            if (progress >= 100 && pctTimerRef.current !== null) {
              window.clearInterval(pctTimerRef.current);
              pctTimerRef.current = null;
            }
          }, 50);
        }, tUpload),
      );

      timersRef.current.push(
        window.setTimeout(() => {
          if (pctTimerRef.current !== null) {
            window.clearInterval(pctTimerRef.current);
            pctTimerRef.current = null;
          }
          setUploadPct(100);
          setPhase('delivered');
        }, tDelivered),
      );

      timersRef.current.push(
        window.setTimeout(() => {
          const next = (sampleIdx + 1) % C2C_ASSETS.samples.length;
          runCycleRef.current(next, 'ready');
        }, tNext),
      );
    },
    [clearAllTimers, shouldReduceMotion],
  );

  useEffect(() => {
    runCycleRef.current = runCycle;
  }, [runCycle]);

  useEffect(() => {
    const start = window.setTimeout(() => runCycle(0, 'ready'), 0);
    return () => {
      window.clearTimeout(start);
      clearAllTimers();
    };
  }, [clearAllTimers, runCycle]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (shouldReduceMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setParallax({ x: Math.round(nx * 10), y: Math.round(ny * 8) });
  };

  const activeSample = C2C_ASSETS.samples[activeIndex] ?? C2C_ASSETS.samples[0];
  const activeStepIdx = STORY_STEPS.findIndex((s) => s.id === phase);

  return (
    <section
      className="grid min-w-0 grid-cols-1 items-center gap-8 py-2 lg:grid-cols-[0.92fr_1.18fr] lg:gap-12 [&>*]:min-w-0"
      aria-label="Camera-to-Cloud product overview"
    >
      {/* Left Column — Editorial Product Messaging */}
      <div className="grid min-w-0 justify-items-start gap-6">
        <span
          className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11.5px] font-semibold"
          style={{ borderColor: 'var(--line)', background: 'var(--blush)', color: 'var(--maroon)' }}
        >
          Coming Soon
        </span>

        <h1
          className="!m-0 text-[42px] leading-[1.03] font-extrabold tracking-[-0.03em] sm:text-[58px] lg:text-[68px]"
          style={{ color: 'var(--maroon)' }}
        >
          {C2C_COPY.hero.heading}
          <br />
          <span style={{ color: 'var(--maroon-d)' }}>{C2C_COPY.hero.headingAccent}</span>
        </h1>

        <p className="m-0 max-w-[44ch] text-[16px] leading-relaxed sm:text-[18px]" style={{ color: 'var(--muted)' }}>
          {C2C_COPY.hero.supporting}
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={onSeeHowItWorks}
            className="fg-btn flex items-center gap-2 !px-5 !py-3 !text-[14px]"
          >
            See how it works
          </button>
          <button
            type="button"
            onClick={() => runCycle(0, 'ready')}
            className="fg-btn flex items-center gap-1.5 !px-4 !py-3 !text-[14px]"
          >
            <RotateCcw size={13} aria-hidden="true" />
            Replay Preview
          </button>
          <span
            className="inline-flex items-center gap-2 rounded-full border px-5 py-3 text-[14px] font-bold"
            style={{ borderColor: 'var(--line)', background: 'var(--blush)', color: 'var(--maroon)' }}
          >
            Direct Camera Connect · Coming Soon
          </span>
        </div>

        {/* Story Phase Strip */}
        <div
          className="flex flex-wrap items-center gap-2 pt-2 text-[11.5px] font-bold tracking-wide uppercase"
          aria-live="polite"
        >
          {STORY_STEPS.map((st, idx) => {
            const reached = idx <= activeStepIdx;
            const current = idx === activeStepIdx;
            return (
              <div key={st.id} className="flex items-center gap-2">
                <span
                  className="rounded-full px-2.5 py-0.5 transition-colors duration-200"
                  style={{
                    background: current ? 'var(--maroon)' : reached ? 'var(--blush)' : 'transparent',
                    color: current ? '#ffffff' : reached ? 'var(--maroon)' : 'var(--muted)',
                  }}
                >
                  {st.label}
                </span>
                {idx < STORY_STEPS.length - 1 && (
                  <span style={{ color: 'var(--line)' }} aria-hidden="true">
                    →
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Column — Cinematic Camera-to-Cloud Product Scene */}
      <div
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setParallax({ x: 0, y: 0 })}
        className="relative grid min-w-0 grid-cols-1 gap-5 overflow-hidden rounded-[28px] border p-4 sm:p-7 [&>*]:min-w-0"
        style={{
          borderColor: 'var(--line)',
          background: 'radial-gradient(circle at 24% 38%, #ffffff 0%, var(--blush) 72%)',
        }}
      >
        {/* Top Bar inside Stage: Camera Connected indicator + Interactive Demo tag */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="inline-flex items-center gap-2 rounded-full border bg-white px-3 py-1 text-[11.5px] font-bold shadow-2xs"
            style={{ borderColor: 'var(--line)', color: 'var(--maroon)' }}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            <Wifi size={12} aria-hidden="true" />
            <span>Live Preview · Camera</span>
          </div>

          <div className="text-[11.5px] font-semibold" style={{ color: 'var(--muted)' }}>
            {phase === 'ready' && 'Ready for capture'}
            {phase === 'capture' && 'Shutter triggered'}
            {phase === 'upload' && `Uploading · ${uploadPct}%`}
            {phase === 'delivered' && 'Photo delivered'}
          </div>
        </div>

        {/* Camera + Transfer Rail + Event Gallery */}
        <div className="grid min-w-0 grid-cols-1 items-center gap-5 md:grid-cols-[1.05fr_1fr] [&>*]:min-w-0">
          {/* Camera Focus Stage */}
          <div className="relative grid min-h-[220px] place-items-center py-2 sm:min-h-[260px]">
            <motion.div
              animate={
                shouldReduceMotion
                  ? undefined
                  : {
                      x: parallax.x,
                      y: [parallax.y, parallax.y - 6, parallax.y],
                      rotate: phase === 'capture' ? -1.4 : [-0.4, 0.5, -0.4],
                      scale: phase === 'capture' ? 1.02 : 1,
                    }
              }
              transition={
                shouldReduceMotion
                  ? undefined
                  : {
                      y: { duration: 5.5, repeat: Infinity, ease: 'easeInOut' },
                      rotate: { duration: 6.2, repeat: Infinity, ease: 'easeInOut' },
                      x: { type: 'spring', stiffness: 120, damping: 18 },
                      scale: { duration: 0.25 },
                    }
              }
              className="relative"
            >
              <img
                src={C2C_ASSETS.cameraHero}
                alt="Professional mirrorless camera connected to FLUXGET"
                loading="eager"
                className="mx-auto h-48 w-auto object-contain drop-shadow-2xl sm:h-60"
              />

              {/* Subtle Lens Reflection Sweep */}
              {!shouldReduceMotion && (
                <motion.span
                  aria-hidden="true"
                  animate={{ opacity: [0.15, 0.45, 0.15], x: [-6, 8, -6] }}
                  transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
                  className="pointer-events-none absolute top-[46%] left-[58%] h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/40 blur-md"
                />
              )}

              {/* Shutter Flash */}
              <AnimatePresence>
                {phase === 'capture' && !shouldReduceMotion && (
                  <motion.span
                    key="hero-shutter-flash"
                    aria-hidden="true"
                    initial={{ opacity: 0, scale: 0.5 }}
                    animate={{ opacity: [0, 0.95, 0], scale: [0.5, 1.35, 1.7] }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.45, ease: 'easeOut' }}
                    className="pointer-events-none absolute top-[46%] left-[58%] h-20 w-20 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white blur-lg"
                  />
                )}
              </AnimatePresence>

              {/* Emerging / Traveling Captured Photo */}
              <AnimatePresence>
                {(phase === 'capture' || phase === 'upload') && !shouldReduceMotion && (
                  <motion.div
                    key={`travel-${activeSample.id}`}
                    initial={{ opacity: 0, scale: 0.55, x: 10, y: 12, rotate: -6 }}
                    animate={
                      phase === 'capture'
                        ? { opacity: 1, scale: 0.92, x: 34, y: -12, rotate: -3 }
                        : { opacity: [1, 1, 0], scale: [0.92, 0.85, 0.65], x: [34, 110, 175], y: [-12, -24, 0], rotate: [-3, 2, 0] }
                    }
                    exit={{ opacity: 0 }}
                    transition={{ duration: phase === 'capture' ? 0.5 : 1.85, ease: [0.22, 1, 0.36, 1] }}
                    className="pointer-events-none absolute top-1/2 right-2 z-10 -translate-y-1/2 overflow-hidden rounded-xl border-2 border-white bg-white shadow-xl"
                  >
                    <img src={activeSample.src} alt="" className="h-14 w-20 object-cover" />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </div>

          {/* Right: Realistic Event Photo Gallery Window */}
          <div
            className="grid gap-3 rounded-2xl border bg-white p-4 shadow-md"
            style={{ borderColor: 'var(--line)' }}
          >
            <div className="flex items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: 'var(--line)' }}>
              <div>
                <div className="text-[12.5px] font-extrabold" style={{ color: 'var(--maroon)' }}>
                  Wedding Reception · Live
                </div>
                <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  {activeSample.filename} · {activeSample.caption}
                </div>
              </div>

              <motion.span
                key={phase === 'delivered' ? 'delivered' : 'syncing'}
                initial={{ opacity: 0.6, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  phase === 'delivered' ? 'bg-emerald-50 text-emerald-700' : 'bg-[var(--blush)] text-[var(--maroon)]'
                }`}
              >
                <Check size={11} aria-hidden="true" />
                {phase === 'delivered' ? 'Photo delivered' : phase === 'upload' ? `${uploadPct}%` : 'Standby'}
              </motion.span>
            </div>

            {/* Featured Newly Delivered Photo */}
            <div className="relative aspect-[16/10] overflow-hidden rounded-xl border bg-[var(--blush)]" style={{ borderColor: 'var(--line)' }}>
              <AnimatePresence mode="wait">
                <motion.img
                  key={activeSample.id}
                  src={activeSample.src}
                  alt={activeSample.alt}
                  loading="lazy"
                  initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0.35, scale: 1.04 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={shouldReduceMotion ? { opacity: 1 } : { opacity: 0.4 }}
                  transition={{ duration: 0.4, ease: 'easeOut' }}
                  className="h-full w-full object-cover"
                />
              </AnimatePresence>
            </div>

            {/* Existing Gallery Thumbnails Strip */}
            <div className="grid grid-cols-3 gap-2">
              {C2C_ASSETS.samples.map((sample, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => runCycle(idx, 'capture')}
                    aria-label={`Preview ${sample.caption}`}
                    className={`relative aspect-[4/3] overflow-hidden rounded-lg border transition-opacity ${
                      isActive ? 'ring-2 ring-[var(--maroon)]' : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ borderColor: 'var(--line)' }}
                  >
                    <img src={sample.src} alt={sample.alt} loading="lazy" className="h-full w-full object-cover" />
                  </button>
                );
              })}
            </div>

            {/* Upload Progress Rail (0% -> 100%) */}
            <div className="grid gap-1.5 pt-0.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--blush)]">
                <motion.div
                  className="h-full rounded-full"
                  style={{ background: phase === 'delivered' ? '#059669' : 'var(--maroon)' }}
                  animate={{ width: `${phase === 'delivered' ? 100 : phase === 'upload' ? uploadPct : phase === 'capture' ? 8 : 0}%` }}
                  transition={{ duration: 0.15, ease: 'linear' }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>{phase === 'upload' ? 'Uploading to event gallery...' : phase === 'delivered' ? 'Saved to Google Drive & QR Gallery' : 'Waiting for next shot'}</span>
                <span className="font-mono font-bold tabular-nums">{phase === 'delivered' ? '100%' : `${uploadPct}%`}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
