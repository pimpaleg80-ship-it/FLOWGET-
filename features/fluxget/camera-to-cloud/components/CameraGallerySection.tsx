import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Search, ShieldAlert, Wifi, X } from 'lucide-react';
import { C2C_COPY } from '../data/c2cContent.ts';
import {
  CAMERA_REGISTRY,
  type CameraBrand,
  type CameraModelSpec,
} from '../data/cameraRegistry.ts';

interface CameraGallerySectionProps {
  onConnectModel: (model: CameraModelSpec) => void;
}

type BrandFilter = 'All' | CameraBrand;
const BRAND_TABS: BrandFilter[] = ['All', 'Canon', 'Sony', 'Nikon', 'Fujifilm'];

function cameraModelImageSrc(modelId: string): string {
  return `/assets/camera-to-cloud/models/${modelId}.webp`;
}

export function CameraGallerySection({ onConnectModel }: CameraGallerySectionProps) {
  const shouldReduceMotion = useReducedMotion();
  const [activeBrand, setActiveBrand] = useState<BrandFilter>('All');
  const [search, setSearch] = useState('');
  const [selectedModel, setSelectedModel] = useState<CameraModelSpec | null>(null);

  useEffect(() => {
    if (!selectedModel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedModel(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedModel]);

  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return CAMERA_REGISTRY;
    return CAMERA_REGISTRY.filter((m) => `${m.brand} ${m.modelName}`.toLowerCase().includes(q));
  }, [search]);

  const counts = useMemo(() => {
    const map: Record<BrandFilter, number> = {
      All: searchMatches.length,
      Canon: 0,
      Sony: 0,
      Nikon: 0,
      Fujifilm: 0,
    };
    for (const m of searchMatches) map[m.brand]++;
    return map;
  }, [searchMatches]);

  const visibleModels = useMemo(() => {
    if (activeBrand === 'All') return searchMatches;
    return searchMatches.filter((m) => m.brand === activeBrand);
  }, [activeBrand, searchMatches]);

  return (
    <section className="grid gap-6">
      <div className="grid gap-2">
        <h2 className="!m-0 text-2xl font-extrabold tracking-tight sm:text-3xl" style={{ color: 'var(--maroon)' }}>
          {C2C_COPY.gallery.heading}
        </h2>
        <p className="m-0 max-w-2xl text-[14.5px]" style={{ color: 'var(--muted)' }}>
          {C2C_COPY.gallery.description}
        </p>
      </div>

      {/* Filter Bar + Search */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Filter cameras by brand">
          {BRAND_TABS.map((b) => {
            const active = activeBrand === b;
            const label = b === 'All' ? `All Cameras (${counts.All})` : `${b} (${counts[b]})`;
            return (
              <button
                key={b}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveBrand(b)}
                className={`fg-btn shrink-0 !px-3.5 !py-2 !text-[13px] ${active ? 'pri' : ''}`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search size={15} className="pointer-events-none absolute top-3.5 left-3.5 text-[var(--muted)]" aria-hidden="true" />
          <input
            type="search"
            className="w-full rounded-xl border bg-white py-2.5 pr-9 pl-10 text-[13.5px]"
            style={{ borderColor: 'var(--line)' }}
            placeholder={C2C_COPY.gallery.searchPlaceholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search your camera model"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute top-2.5 right-2.5 rounded-full p-1 text-[var(--muted)] hover:bg-[var(--blush)]"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* 22-Model Responsive Grid */}
      {visibleModels.length === 0 ? (
        <div className="grid place-items-center gap-2 rounded-3xl border bg-white p-10 text-center" style={{ borderColor: 'var(--line)' }}>
          <p className="m-0 text-[14px] font-semibold">No matching camera models for &ldquo;{search}&rdquo;.</p>
          <button type="button" onClick={() => { setSearch(''); setActiveBrand('All'); }} className="fg-btn !px-4 !py-2 !text-[13px]">
            Show All 22 Cameras
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 min-[420px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {visibleModels.map((cam) => {
            const isFuji = cam.brand === 'Fujifilm';
            return (
              <motion.article
                key={cam.id}
                whileHover={shouldReduceMotion ? undefined : { y: -3 }}
                transition={{ duration: 0.18 }}
                className="group flex flex-col justify-between gap-3.5 rounded-2xl border bg-white p-4 shadow-xs transition-shadow hover:shadow-md"
                style={{ borderColor: 'var(--line)' }}
              >
                <div className="grid gap-3">
                  <div
                    className="grid aspect-[16/10] place-items-center overflow-hidden rounded-xl border p-2.5"
                    style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
                  >
                    <img
                      src={cameraModelImageSrc(cam.id)}
                      alt={`${cam.brand} ${cam.modelName}`}
                      loading="lazy"
                      className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-105 motion-reduce:transition-none"
                    />
                  </div>

                  <div>
                    <div className="text-[11px] font-bold tracking-wider uppercase" style={{ color: 'var(--muted)' }}>
                      {cam.brand}
                    </div>
                    <h3 className="mt-0.5 mb-0 text-[15.5px] font-extrabold" style={{ color: 'var(--maroon)' }}>
                      {cam.modelName}
                    </h3>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                        isFuji
                          ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : 'border-[var(--line)] bg-[var(--blush)] text-[var(--maroon)]'
                      }`}
                    >
                      {isFuji ? 'Requires FT-XH' : 'FTP Ready'}
                    </span>
                  </div>

                  {isFuji && (
                    <p className="m-0 flex items-start gap-1.5 text-[11.5px] font-semibold text-amber-900">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                      <span>FT-XH File Transmitter Grip required</span>
                    </p>
                  )}
                  {!isFuji && cam.firmwareRequirement && (
                    <p className="m-0 text-[11.5px] font-semibold text-amber-900">{cam.firmwareRequirement}</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedModel(cam)}
                  className="fg-btn w-full !py-2 !text-[13px]"
                >
                  View Details
                </button>
              </motion.article>
            );
          })}
        </div>
      )}

      {/* Camera Details Drawer (Desktop) / Bottom Sheet (Mobile) */}
      <AnimatePresence>
        {selectedModel && (
          <motion.div
            key="camera-detail-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label={`${selectedModel.brand} ${selectedModel.modelName} compatibility details`}
            onClick={() => setSelectedModel(null)}
          >
            <motion.div
              key="camera-detail-panel"
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 24 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="fixed inset-x-0 bottom-0 grid max-h-[88vh] gap-4 overflow-y-auto rounded-t-3xl bg-white p-6 shadow-2xl sm:inset-y-0 sm:right-0 sm:left-auto sm:w-[440px] sm:max-h-none sm:rounded-t-none sm:rounded-l-3xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b pb-3" style={{ borderColor: 'var(--line)' }}>
                <div>
                  <div className="text-[11.5px] font-bold tracking-wider uppercase" style={{ color: 'var(--muted)' }}>
                    {selectedModel.brand}
                  </div>
                  <h3 className="mt-0.5 mb-0 text-xl font-extrabold" style={{ color: 'var(--maroon)' }}>
                    {selectedModel.brand} {selectedModel.modelName}
                  </h3>
                </div>
                <button type="button" onClick={() => setSelectedModel(null)} className="fg-btn !p-2" aria-label="Close details">
                  <X size={16} />
                </button>
              </div>

              <div className="grid gap-4 text-[13px]">
                <div
                  className="grid h-36 place-items-center overflow-hidden rounded-2xl border p-3"
                  style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
                >
                  <img
                    src={cameraModelImageSrc(selectedModel.id)}
                    alt={`${selectedModel.brand} ${selectedModel.modelName}`}
                    className="h-full w-full object-contain"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold" style={{ borderColor: 'var(--line)', background: 'var(--blush)', color: 'var(--maroon)' }}>
                    <CheckCircle2 size={12} aria-hidden="true" />
                    {selectedModel.brand === 'Fujifilm' ? 'Requires FT-XH Grip' : 'FTP Compatible'}
                  </span>
                  <span className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold" style={{ borderColor: 'var(--line)' }}>
                    Formats: {selectedModel.supportedFormats.join(', ')}
                  </span>
                </div>

                <div>
                  <div className="mb-1 flex items-center gap-1.5 text-[12px] font-bold uppercase" style={{ color: 'var(--muted)' }}>
                    <Wifi size={13} aria-hidden="true" /> Supported Connections
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedModel.connectionMethods.map((method) => (
                      <span key={method} className="rounded-xl border px-2.5 py-1 text-[12px] font-semibold" style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}>
                        {method}
                      </span>
                    ))}
                  </div>
                </div>

                {selectedModel.requiredAccessories.length > 0 && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-amber-950">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle size={14} aria-hidden="true" /> Required Accessories
                    </div>
                    <p className="mt-1 mb-0 text-[12.5px]">{selectedModel.requiredAccessories.join(', ')}</p>
                  </div>
                )}

                {selectedModel.firmwareRequirement && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-amber-950">
                    <div className="font-bold">Firmware Requirement</div>
                    <p className="mt-1 mb-0 text-[12.5px]">{selectedModel.firmwareRequirement}</p>
                  </div>
                )}

                <div>
                  <div className="mb-1.5 text-[12px] font-bold uppercase" style={{ color: 'var(--muted)' }}>
                    Camera FTP Setup Instructions
                  </div>
                  <ol className="m-0 grid gap-2 pl-5 text-[12.5px]">
                    {selectedModel.setupSteps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                </div>

                {selectedModel.knownLimitations.filter((l) => !/physical/i.test(l)).length > 0 && (
                  <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}>
                    <div className="flex items-center gap-1.5 text-[12px] font-bold uppercase" style={{ color: 'var(--maroon)' }}>
                      <ShieldAlert size={13} aria-hidden="true" /> Notes
                    </div>
                    <ul className="mt-1.5 mb-0 list-disc pl-4 text-[12px]" style={{ color: 'var(--muted)' }}>
                      {selectedModel.knownLimitations
                        .filter((l) => !/physical/i.test(l))
                        .map((lim) => (
                          <li key={lim}>{lim}</li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="sticky bottom-0 border-t bg-white pt-3" style={{ borderColor: 'var(--line)' }}>
                <button
                  type="button"
                  onClick={() => {
                    const chosen = selectedModel;
                    setSelectedModel(null);
                    onConnectModel(chosen);
                  }}
                  className="fg-btn pri w-full !py-3 !text-[14px]"
                >
                  Connect Your Camera
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
