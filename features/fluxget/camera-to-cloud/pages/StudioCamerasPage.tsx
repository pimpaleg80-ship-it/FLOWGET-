import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'framer-motion';
import { Link, Navigate, useLocation } from 'react-router-dom';
import {
  ChevronDown,
  ExternalLink,
  HelpCircle,
  Image as ImageIcon,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import type { StudioEvent, StudioMediaItem } from '../../shared/types/studio.ts';
import { StudioHeader } from '../../studio/components/StudioHeader.tsx';
import { useStudioAuth } from '../../studio/hooks/useStudioAuth.ts';
import { listEventPhotos, listStudioEvents } from '../../studio/services/studioService.ts';
import '../../studio/studio.css';
import { CameraSetupFlow } from '../components/CameraSetupFlow.tsx';
import { getCameraById, type CameraModelSpec } from '../data/cameraRegistry.ts';
import { c2cService, type C2cCameraProfile, type C2cOverview, type LocalBridgeStatus } from '../services/c2cService.ts';

function friendlyTransferStatus(status: string): { label: string; color: string; bg: string } {
  if (status === 'receiving' || status === 'received') {
    return { label: 'Receiving', color: '#92400e', bg: '#fef3c7' };
  }
  if (status === 'processing' || status === 'uploading') {
    return { label: 'Uploading', color: '#075985', bg: '#e0f2fe' };
  }
  if (status === 'completed' || status === 'duplicate') {
    return { label: 'Delivered', color: '#1f7a4c', bg: '#ecf7f1' };
  }
  return { label: 'Failed', color: '#9f1239', bg: '#ffe4e6' };
}

function formatTimeAgo(iso: string | null): string {
  if (!iso) return 'No activity yet';
  const diffMin = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return diffHr < 24 ? `${diffHr}h ago` : iso.slice(0, 10);
}

const TROUBLESHOOTING_ITEMS = [
  {
    id: 'bridge',
    title: 'Bridge not running',
    body: 'Start FLUXGET Camera Bridge on your computer ("cd apps/camera-bridge && npm start") and keep it open while shooting.',
  },
  {
    id: 'camera',
    title: 'Camera not detected',
    body: 'Make sure your camera and computer are on the same private Wi-Fi, hotspot, or Ethernet network, with Passive Mode enabled on the camera.',
  },
  {
    id: 'pairing',
    title: 'Pairing unsuccessful',
    body: 'Generate a fresh pairing code in Step 03. Pairing codes expire after 10 minutes for security.',
  },
  {
    id: 'transfer',
    title: 'Transfer failed or internet interrupted',
    body: 'Photos stay safely queued on your computer until FLUXGET confirms cloud delivery. Click Retry once your connection returns.',
  },
] as const;

export function StudioCamerasPage() {
  const shouldReduceMotion = useReducedMotion();
  const { session, signOut } = useStudioAuth();
  const location = useLocation();
  const requestedModelId = new URLSearchParams(location.search).get('model');
  const requestedModel = requestedModelId ? (getCameraById(requestedModelId) ?? null) : null;

  const [events, setEvents] = useState<StudioEvent[]>([]);
  const [overview, setOverview] = useState<C2cOverview | null>(null);
  const [localBridge, setLocalBridge] = useState<LocalBridgeStatus | null>(null);
  const [recentPhotos, setRecentPhotos] = useState<StudioMediaItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [inSetup, setInSetup] = useState<boolean>(() => Boolean(requestedModel));
  const [setupInitialized, setSetupInitialized] = useState<boolean>(() => Boolean(requestedModel));
  const [setupGuideOpen, setSetupGuideOpen] = useState(false);
  const [openTroubleId, setOpenTroubleId] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [testNotice, setTestNotice] = useState<string | null>(null);
  const [reassigning, setReassigning] = useState<{ cam: C2cCameraProfile; nextEventId: string } | null>(null);
  const [renaming, setRenaming] = useState<{ cam: C2cCameraProfile; name: string } | null>(null);
  const [rotatedSecret, setRotatedSecret] = useState<{ cameraName: string; password: string } | null>(null);

  const loadAll = useCallback(async () => {
    if (!session) return;
    const [evList, c2cData, bridgeStatus] = await Promise.all([
      listStudioEvents(session).catch(() => []),
      c2cService.getOverview(session).catch(() => null),
      c2cService.getLocalBridgeStatus(),
    ]);
    setEvents(evList);
    if (c2cData) setOverview(c2cData);
    setLocalBridge(bridgeStatus);

    const activeCams = (c2cData?.cameras ?? []).filter((c) => c.status !== 'disconnected');
    if (!setupInitialized) {
      setInSetup(activeCams.length === 0);
      setSetupInitialized(true);
    }
    const primaryCam = activeCams[0] ?? c2cData?.cameras[0];
    if (primaryCam?.event_id) {
      const photos = await listEventPhotos(session, primaryCam.event_id).catch(() => []);
      setRecentPhotos(photos.slice(0, 6));
    } else {
      setRecentPhotos([]);
    }
    setLoading(false);
  }, [session, setupInitialized]);

  useEffect(() => {
    if (!session) return;
    const initial = window.setTimeout(() => void loadAll(), 0);
    const timer = window.setInterval(() => void loadAll(), 3000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [loadAll, session]);

  useEffect(() => {
    if (!setupGuideOpen && !reassigning && !renaming) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSetupGuideOpen(false);
        setReassigning(null);
        setRenaming(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setupGuideOpen, reassigning, renaming]);

  const cameras = useMemo(
    () => (overview?.cameras ?? []).filter((c) => c.status !== 'disconnected'),
    [overview],
  );
  const disconnectedCameras = useMemo(
    () => (overview?.cameras ?? []).filter((c) => c.status === 'disconnected'),
    [overview],
  );
  const transfers = useMemo(() => overview?.transfers ?? [], [overview]);
  const primaryCamera = cameras[0] ?? null;
  const primaryEvent = events.find((e) => e.id === primaryCamera?.event_id) ?? null;

  const photoThumbById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of recentPhotos) {
      map.set(p.id, p.thumbnail_url || p.preview_url);
    }
    return map;
  }, [recentPhotos]);

  if (!session) {
    const nextUrl = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${nextUrl}`} replace />;
  }

  const deliveredCount = transfers.filter((t) => t.status === 'completed' || t.status === 'duplicate').length;

  const headerStatus = !localBridge
    ? { label: 'Bridge not running', color: '#82777c' }
    : !localBridge.paired
      ? { label: 'Bridge ready to pair', color: '#b45309' }
      : primaryCamera?.status === 'connected'
        ? { label: 'Camera connected', color: '#1f7a4c' }
        : { label: 'Waiting for camera', color: '#1f7a4c' };

  const notify = (msg: string) => {
    setBanner(msg);
    window.setTimeout(() => setBanner(null), 3200);
  };

  const showOnboarding = !loading && (inSetup || !primaryCamera);

  return (
    <MotionConfig reducedMotion="user">
      <div className="fg-studio min-h-screen">
        <StudioHeader session={session} drive={null} onSignOut={signOut} />

        <main className="fg-wrap grid gap-7 py-8">
          {/* Compact Bezel-less Page Header */}
          <header className="flex flex-wrap items-end justify-between gap-4 border-b pb-5" style={{ borderColor: 'var(--line)' }}>
            <div>
              <div className="mb-1.5 flex items-center gap-2 text-[12.5px]" style={{ color: 'var(--muted)' }}>
                <Link to="/studio" className="hover:underline">Studio</Link>
                <span>/</span>
                <span style={{ color: 'var(--text)' }}>Camera Setup</span>
              </div>
              <h1 className="!m-0 !text-[30px] !font-bold sm:!text-[34px]" style={{ color: 'var(--text)' }}>
                Camera Setup
              </h1>
              <p className="mt-1 mb-0 text-[15px]" style={{ color: 'var(--muted)' }}>
                Connect your camera and send photographs directly to your FLUXGET event gallery.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 text-[13px] font-medium" style={{ color: 'var(--text)' }}>
                <span className="h-2 w-2 rounded-full" style={{ background: headerStatus.color }} aria-hidden="true" />
                {headerStatus.label}
              </span>
              <button
                type="button"
                onClick={() => setSetupGuideOpen(true)}
                className="fg-btn !bg-transparent !px-3 !py-1.5 !text-[13px] hover:!bg-[var(--surface)]"
                style={{ color: 'var(--muted)' }}
              >
                <HelpCircle size={14} aria-hidden="true" />
                Setup Guide
              </button>
              {primaryCamera && !inSetup && (
                <button
                  type="button"
                  onClick={() => setInSetup(true)}
                  className="fg-btn pri !px-4 !py-2 !text-[13.5px]"
                >
                  <Plus size={14} aria-hidden="true" />
                  Connect Another Camera
                </button>
              )}
            </div>
          </header>

          {banner && (
            <div role="status" className="rounded-xl px-4 py-2.5 text-[13.5px] font-semibold text-white" style={{ background: 'var(--maroon)' }}>
              {banner}
            </div>
          )}

          {rotatedSecret && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-[13px]" style={{ background: 'var(--bg-2)' }}>
              <span>
                New FTP password for <strong>{rotatedSecret.cameraName}</strong>:{' '}
                <code className="rounded bg-white px-2 py-0.5 font-mono font-bold">{rotatedSecret.password}</code>
              </span>
              <button type="button" onClick={() => setRotatedSecret(null)} className="fg-btn !bg-white !px-3 !py-1 !text-[12px]">
                Dismiss
              </button>
            </div>
          )}

          {/* Intentional Two-Column Desktop / Sequential Single-Column Mobile Workspace */}
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.45fr)_340px]">
            {/* Left / Main Area */}
            <div className="grid gap-7">
              {loading ? (
                <div className="py-12 text-[14px]" style={{ color: 'var(--muted)' }}>
                  Checking camera connection…
                </div>
              ) : showOnboarding ? (
                <div className="grid gap-4">
                  {primaryCamera && inSetup && (
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>
                        Camera Setup
                      </span>
                      <button type="button" onClick={() => setInSetup(false)} className="fg-btn !px-3 !py-1.5 !text-[12.5px]">
                        Back to Workspace
                      </button>
                    </div>
                  )}
                  <CameraSetupFlow
                    session={session}
                    events={events}
                    localBridge={localBridge}
                    transfers={transfers}
                    initialModel={requestedModel as CameraModelSpec | null}
                    onRefresh={loadAll}
                    onComplete={() => setInSetup(false)}
                  />
                </div>
              ) : (
                primaryCamera && (
                  <>
                    {/* Connected Camera Workspace */}
                    <section className="grid gap-5 rounded-2xl p-6" style={{ background: 'var(--bg-2)' }}>
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{
                                background: !localBridge?.paired
                                  ? '#b45309'
                                  : primaryCamera.status === 'paused'
                                    ? 'var(--muted)'
                                    : 'var(--success)',
                              }}
                              aria-hidden="true"
                            />
                            <h2 className="!m-0 text-[22px] font-bold" style={{ color: 'var(--text)' }}>
                              {primaryCamera.display_name}
                            </h2>
                          </div>
                          <p className="mt-1 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                            {!localBridge?.paired
                              ? 'Start and pair FLUXGET Camera Bridge to receive photographs.'
                              : `Photos will be delivered to ${primaryCamera.event_name}.`}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setReassigning({ cam: primaryCamera, nextEventId: primaryCamera.event_id })}
                            className="fg-btn !bg-white !px-3.5 !py-2 !text-[13px]"
                          >
                            Change Event
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void c2cService.testLocalConnection().then((res) => {
                                setTestNotice(res.message);
                                return loadAll();
                              })
                            }
                            className="fg-btn !bg-white !px-3.5 !py-2 !text-[13px]"
                          >
                            Test Transfer
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void c2cService.updateCamera(session, primaryCamera.id, { status: 'disconnected' }).then(() => {
                                notify('Camera disconnected.');
                                return loadAll();
                              })
                            }
                            className="fg-btn !bg-transparent !px-3 !py-2 !text-[13px] text-rose-700 hover:!bg-rose-50"
                          >
                            Disconnect
                          </button>
                        </div>
                      </div>

                      {testNotice && (
                        <div className="rounded-xl bg-white px-3.5 py-2.5 text-[13px]" style={{ color: 'var(--text)' }}>
                          {testNotice}
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-4" style={{ borderColor: 'var(--line)' }}>
                        <div>
                          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>Status</div>
                          <div className="mt-0.5 text-[14px] font-semibold capitalize">
                            {primaryCamera.status === 'connected' ? 'Connected' : primaryCamera.status}
                          </div>
                        </div>
                        <div>
                          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>Connection</div>
                          <div className="mt-0.5 text-[14px] font-semibold">Local LAN FTP</div>
                        </div>
                        <div>
                          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>Last Activity</div>
                          <div className="mt-0.5 text-[14px] font-semibold">
                            {formatTimeAgo(primaryCamera.last_transfer_at ?? primaryCamera.last_connected_at)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>Delivered</div>
                          <div className="mt-0.5 text-[14px] font-semibold">{deliveredCount} photos</div>
                        </div>
                      </div>
                    </section>

                    {/* Recent Transfers & Live Gallery Preview */}
                    <section className="grid gap-4 border-t pt-6" style={{ borderColor: 'var(--line)' }}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="!m-0 text-[18px] font-semibold" style={{ color: 'var(--text)' }}>
                          Recent Transfers
                        </h3>
                        {primaryEvent?.qr_url ? (
                          <a href={primaryEvent.qr_url} target="_blank" rel="noreferrer" className="fg-btn !px-3.5 !py-1.5 !text-[12.5px]">
                            Open Event Gallery <ExternalLink size={13} aria-hidden="true" />
                          </a>
                        ) : (
                          <Link to="/studio" className="fg-btn !px-3.5 !py-1.5 !text-[12.5px]">
                            View in Albums
                          </Link>
                        )}
                      </div>

                      {recentPhotos.length > 0 && (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                          {recentPhotos.map((photo) => (
                            <div key={photo.id} className="aspect-[4/3] overflow-hidden rounded-xl" style={{ background: 'var(--bg-2)' }}>
                              <img src={photo.preview_url || photo.thumbnail_url} alt={photo.original_filename} loading="lazy" className="h-full w-full object-cover" />
                            </div>
                          ))}
                        </div>
                      )}

                      {transfers.length > 0 ? (
                        <div className="divide-y border-t border-b" style={{ borderColor: 'var(--line)' }}>
                          {transfers.slice(0, 10).map((job) => {
                            const ui = friendlyTransferStatus(job.status);
                            const thumb = job.photo_asset_id ? photoThumbById.get(job.photo_asset_id) : undefined;
                            return (
                              <div key={job.id} className="flex items-center justify-between gap-3 py-2.5">
                                <div className="flex min-w-0 items-center gap-3">
                                  <div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg" style={{ background: 'var(--surface)' }}>
                                    {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" /> : <ImageIcon size={15} style={{ color: 'var(--maroon)' }} />}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="truncate text-[13.5px] font-medium">{job.original_filename}</div>
                                    {job.status === 'failed' && (
                                      <div className="text-[12px] text-rose-700">This photo couldn&apos;t be uploaded. Try again.</div>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span
                                    className="rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold"
                                    style={{ background: ui.bg, color: ui.color }}
                                  >
                                    {ui.label}
                                  </span>
                                  {job.status === 'failed' && localBridge && (
                                    <button
                                      type="button"
                                      onClick={() => void c2cService.controlLocalQueue('retry', job.client_transfer_id).then(() => loadAll())}
                                      className="fg-btn !px-2.5 !py-1 !text-[12px]"
                                    >
                                      <RefreshCw size={11} aria-hidden="true" /> Retry
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="m-0 py-4 text-[14px]" style={{ color: 'var(--muted)' }}>
                          Waiting for photographs. Take a shot on your camera to verify live delivery.
                        </p>
                      )}
                    </section>

                    {cameras.length > 1 && (
                      <section className="grid gap-3 border-t pt-6" style={{ borderColor: 'var(--line)' }}>
                        <h3 className="!m-0 text-[16px] font-semibold">All Connected Cameras ({cameras.length})</h3>
                        <div className="divide-y border-t border-b" style={{ borderColor: 'var(--line)' }}>
                          {cameras.map((cam) => (
                            <div key={cam.id} className="relative flex items-center justify-between gap-3 py-3">
                              <div className="min-w-0">
                                <div className="truncate text-[14px] font-semibold">{cam.display_name}</div>
                                <div className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
                                  {cam.event_name} · {cam.status} · {formatTimeAgo(cam.last_transfer_at)}
                                </div>
                              </div>
                              <div className="relative">
                                <button type="button" aria-label={`Actions for ${cam.display_name}`} onClick={() => setOpenMenuId((c) => (c === cam.id ? null : cam.id))} className="fg-btn !p-2">
                                  <MoreHorizontal size={15} />
                                </button>
                                {openMenuId === cam.id && (
                                  <div className="absolute right-0 z-20 mt-1 grid w-44 gap-1 rounded-xl border bg-white p-1.5 shadow-lg" style={{ borderColor: 'var(--line)' }}>
                                    <button type="button" onClick={() => { setOpenMenuId(null); setReassigning({ cam, nextEventId: cam.event_id }); }} className="rounded-lg px-3 py-2 text-left text-[12.5px] font-medium hover:bg-[var(--surface)]">Change Event</button>
                                    <button type="button" onClick={() => { setOpenMenuId(null); setRenaming({ cam, name: cam.display_name }); }} className="rounded-lg px-3 py-2 text-left text-[12.5px] font-medium hover:bg-[var(--surface)]">Rename</button>
                                    <button type="button" onClick={() => { setOpenMenuId(null); void c2cService.updateCamera(session, cam.id, { status: 'disconnected' }).then(() => loadAll()); }} className="rounded-lg px-3 py-2 text-left text-[12.5px] font-medium text-rose-700 hover:bg-rose-50">Disconnect</button>
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                )
              )}
            </div>

            {/* Right / Supporting Column — Calm Context & Progressive Disclosure */}
            <aside className="grid gap-6 lg:border-l lg:pl-7" style={{ borderColor: 'var(--line)' }}>
              {primaryEvent && (
                <div className="grid gap-1.5">
                  <div className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                    Destination Event
                  </div>
                  <div className="text-[16px] font-bold" style={{ color: 'var(--text)' }}>
                    {primaryEvent.name}
                  </div>
                  <div className="text-[13px]" style={{ color: 'var(--muted)' }}>
                    {primaryEvent.event_date} · {primaryEvent.photo_count} photos
                  </div>
                </div>
              )}

              {disconnectedCameras.length > 0 && !inSetup && (
                <div className="grid gap-2 border-t pt-5" style={{ borderColor: 'var(--line)' }}>
                  <div className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                    Reconnect Camera
                  </div>
                  {disconnectedCameras.map((cam) => (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() =>
                        void c2cService.updateCamera(session, cam.id, { status: 'waiting' }).then(() => {
                          notify(`Reconnected ${cam.display_name}`);
                          return loadAll();
                        })
                      }
                      className="fg-btn w-full !justify-between !px-3.5 !py-2 !text-[13px]"
                    >
                      <span className="truncate">{cam.display_name}</span>
                      <span style={{ color: 'var(--maroon)' }}>Reconnect</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Contextual Troubleshooting (Progressive Disclosure) */}
              <div className="grid gap-2 border-t pt-5" style={{ borderColor: 'var(--line)' }}>
                <div className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
                  Having trouble?
                </div>
                <div className="divide-y" style={{ borderColor: 'var(--line)' }}>
                  {TROUBLESHOOTING_ITEMS.map((item) => {
                    const open = openTroubleId === item.id;
                    return (
                      <div key={item.id} className="py-2">
                        <button
                          type="button"
                          onClick={() => setOpenTroubleId(open ? null : item.id)}
                          className="flex w-full items-center justify-between !border-0 !bg-transparent !px-0 !py-1 text-left text-[13px] font-medium"
                          style={{ color: open ? 'var(--maroon)' : 'var(--text)' }}
                        >
                          <span>{item.title}</span>
                          <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                        </button>
                        <AnimatePresence>
                          {open && (
                            <motion.p
                              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                              transition={{ duration: 0.18 }}
                              className="mt-1 mb-1 overflow-hidden text-[12.5px] leading-relaxed"
                              style={{ color: 'var(--muted)' }}
                            >
                              {item.body}
                            </motion.p>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Collapsible Advanced Settings */}
              {primaryCamera && (
                <div className="border-t pt-4" style={{ borderColor: 'var(--line)' }}>
                  <button
                    type="button"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className="flex w-full items-center justify-between !border-0 !bg-transparent !px-0 !py-1.5 text-left text-[13px] font-semibold"
                    style={{ color: 'var(--muted)' }}
                  >
                    <span>Advanced Settings</span>
                    <ChevronDown size={14} className={`transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
                  </button>
                  {showAdvanced && (
                    <div className="mt-2.5 grid gap-3 rounded-xl p-3.5 text-[12.5px]" style={{ background: 'var(--bg-2)' }}>
                      <div>
                        <div className="text-[11px]" style={{ color: 'var(--muted)' }}>LAN / Port / Passive</div>
                        <div className="font-mono font-semibold">
                          {localBridge?.lanIp ?? '—'} : {primaryCamera.ftp_port} ({primaryCamera.passive_port_range})
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px]" style={{ color: 'var(--muted)' }}>FTP Username</div>
                        <div className="font-mono font-semibold">{primaryCamera.ftp_username}</div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {localBridge && (
                          <button
                            type="button"
                            onClick={() => void c2cService.controlLocalQueue(localBridge.queue.paused ? 'resume' : 'pause').then(() => loadAll())}
                            className="fg-btn !bg-white !px-2.5 !py-1.5 !text-[12px]"
                          >
                            {localBridge.queue.paused ? <Play size={11} /> : <Pause size={11} />}
                            {localBridge.queue.paused ? 'Resume' : 'Pause'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void c2cService.rotateCameraCredentials(session, primaryCamera.id).then((r) => {
                              setRotatedSecret({ cameraName: primaryCamera.display_name, password: r.ftp_password });
                            })
                          }
                          className="fg-btn !bg-white !px-2.5 !py-1.5 !text-[12px]"
                        >
                          Rotate Password
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void c2cService.deleteCamera(session, primaryCamera.id).then(() => {
                              notify('Camera profile removed.');
                              return loadAll();
                            })
                          }
                          className="fg-btn !bg-transparent !px-2.5 !py-1.5 !text-[12px] text-rose-700 hover:!bg-rose-50"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </aside>
          </div>
        </main>

        {/* Setup Guide Modal */}
        {setupGuideOpen && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Camera Setup Guide">
            <div className="fg-studio-card grid w-full max-w-md gap-4 bg-white p-6">
              <div className="flex items-center justify-between">
                <h3 className="!m-0 text-[18px] font-bold">Camera Setup Guide</h3>
                <button type="button" onClick={() => setSetupGuideOpen(false)} className="fg-btn !p-2" aria-label="Close guide">
                  <X size={15} />
                </button>
              </div>
              <ol className="m-0 grid gap-2 pl-5 text-[13.5px]">
                <li>Select your Canon, Sony, Nikon, or Fujifilm camera body.</li>
                <li>Start FLUXGET Camera Bridge on your computer on the same Wi-Fi or LAN.</li>
                <li>Pair your bridge, select your destination event, and test a shot.</li>
              </ol>
            </div>
          </div>
        )}

        {reassigning && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true">
            <div className="fg-studio-card grid w-full max-w-md gap-3.5 bg-white p-6">
              <h3 className="!m-0 text-base font-bold">Change Destination Event</h3>
              <select
                className="fg-studio-input"
                value={reassigning.nextEventId}
                onChange={(e) => setReassigning({ ...reassigning, nextEventId: e.target.value })}
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>{ev.name}</option>
                ))}
              </select>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setReassigning(null)} className="fg-btn">Cancel</button>
                <button
                  type="button"
                  onClick={() =>
                    void c2cService
                      .updateCamera(session, reassigning.cam.id, { event_id: reassigning.nextEventId })
                      .then(() => {
                        setReassigning(null);
                        notify('Destination event updated.');
                        return loadAll();
                      })
                  }
                  className="fg-btn pri"
                >
                  Save Event
                </button>
              </div>
            </div>
          </div>
        )}

        {renaming && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true">
            <div className="fg-studio-card grid w-full max-w-md gap-3.5 bg-white p-6">
              <h3 className="!m-0 text-base font-bold">Rename Camera</h3>
              <input
                className="fg-studio-input"
                value={renaming.name}
                onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRenaming(null)} className="fg-btn">Cancel</button>
                <button
                  type="button"
                  disabled={!renaming.name.trim()}
                  onClick={() =>
                    void c2cService
                      .updateCamera(session, renaming.cam.id, { display_name: renaming.name.trim() })
                      .then(() => {
                        setRenaming(null);
                        notify('Camera renamed.');
                        return loadAll();
                      })
                  }
                  className="fg-btn pri"
                >
                  Save Name
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
