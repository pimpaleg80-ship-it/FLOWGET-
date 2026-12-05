import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Archive, CheckCircle2, MapPin, RotateCcw, Trash2 } from 'lucide-react';
import type {
  CreateEventInput,
  MediaQueryOptions,
  StudioDriveStatus,
  StudioEvent,
  StudioMediaItem,
  UpdateEventInput,
  UploadProgressItem,
} from '../../shared/types/studio.ts';
import { sizeOf } from '../../shared/utils/format.ts';
import { AlbumSettingsPanel } from '../components/AlbumSettingsPanel.tsx';
import { DriveConnectionCard } from '../components/DriveConnectionCard.tsx';
import { EventPhotoGrid } from '../components/EventPhotoGrid.tsx';
import { EventQrCard } from '../components/EventQrCard.tsx';
import { EventSidebar } from '../components/EventSidebar.tsx';
import { EventUploadDropzone } from '../components/EventUploadDropzone.tsx';
import { MediaLightboxModal } from '../components/MediaLightboxModal.tsx';
import { StudioHeader } from '../components/StudioHeader.tsx';
import { useStudioAuth } from '../hooks/useStudioAuth.ts';
import * as billingService from '../services/billingService.ts';
import type { EventMemberDto, StudioEntitlement } from '../services/billingService.ts';
import * as studioService from '../services/studioService.ts';
import '../studio.css';

export function StudioPage() {
  const auth = useStudioAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [drive, setDrive] = useState<StudioDriveStatus | null>(null);
  const [events, setEvents] = useState<StudioEvent[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mediaItems, setMediaItems] = useState<StudioMediaItem[]>([]);
  const [mediaTotal, setMediaTotal] = useState(0);
  const [mediaHasMore, setMediaHasMore] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaQuery, setMediaQuery] = useState<MediaQueryOptions>({ page: 1, limit: 40, type: 'all', sort: 'newest', q: '' });
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [queue, setQueue] = useState<UploadProgressItem[]>([]);
  const [notice, setNotice] = useState<string | null>(() => {
    const d = searchParams.get('drive');
    const e = searchParams.get('drive_error');
    if (d === 'connected') return 'Google Drive connected! Your FLUXGET/Albums workspace is ready.';
    if (e) return `Google Drive connection did not complete (${e.replace(/_/g, ' ')}).`;
    return null;
  });
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteDriveFiles, setDeleteDriveFiles] = useState(false);
  const [entitlement, setEntitlement] = useState<StudioEntitlement | null>(null);
  const [members, setMembers] = useState<EventMemberDto[]>([]);
  const [memberEmail, setMemberEmail] = useState('');
  const [cleanupJobs, setCleanupJobs] = useState<studioService.CleanupJobSummary[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const timerRef = useRef<number | null>(null);
  const abortMapRef = useRef<Map<string, AbortController>>(new Map());

  useEffect(() => {
    document.documentElement.style.backgroundColor = '#ffffff';
  }, []);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setNotice(null), 3200);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  useEffect(() => {
    if (searchParams.get('drive') || searchParams.get('drive_error')) {
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadWorkspace = useCallback(
    async (verifyRemoteDrive = false) => {
      if (!auth.session) return;
      const [d, list, ent, cJobs] = await Promise.all([
        studioService.fetchDriveStatus(auth.session, verifyRemoteDrive),
        studioService.listStudioEvents(auth.session),
        billingService.fetchEntitlement(auth.session),
        studioService.fetchCleanupJobs(auth.session),
      ]);
      setDrive(d);
      setEvents(list);
      setEntitlement(ent);
      setCleanupJobs(cJobs);
      setNowMs(Date.now());
      setSelectedId((prev) => (prev && list.some((e) => e.id === prev) ? prev : (list[0]?.id ?? null)));
    },
    [auth.session],
  );

  useEffect(() => {
    if (!auth.session) return;
    let active = true;
    Promise.all([
      studioService.fetchDriveStatus(auth.session, false),
      studioService.listStudioEvents(auth.session),
      studioService.fetchCleanupJobs(auth.session),
    ])
      .then(([d, list, cJobs]) => {
        if (!active) return;
        setDrive(d);
        setEvents(list);
        setCleanupJobs(cJobs);
        setSelectedId((prev) => (prev && list.some((e) => e.id === prev) ? prev : (list[0]?.id ?? null)));
      })
      .catch((err) => {
        if (active) flash(err instanceof Error ? err.message : 'Failed to load Studio');
      });
    return () => {
      active = false;
    };
  }, [auth.session, flash]);

  const fetchMediaPage = useCallback(
    async (albumId: string, query: MediaQueryOptions, append = false) => {
      if (!auth.session) return;
      setMediaLoading(true);
      setMediaError(null);
      try {
        const res = await studioService.listEventMedia(auth.session, albumId, query);
        setMediaItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setMediaTotal(res.total);
        setMediaHasMore(res.has_more);
      } catch (err) {
        setMediaError(err instanceof Error ? err.message : 'Failed to load Drive media');
      } finally {
        setMediaLoading(false);
      }
    },
    [auth.session],
  );

  useEffect(() => {
    if (!auth.session || !selectedId) return;
    let active = true;
    const append = (mediaQuery.page ?? 1) > 1;
    studioService
      .listEventMedia(auth.session, selectedId, mediaQuery)
      .then((res) => {
        if (!active) return;
        setMediaItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setMediaTotal(res.total);
        setMediaHasMore(res.has_more);
        setMediaError(null);
      })
      .catch((err) => {
        if (active) setMediaError(err instanceof Error ? err.message : 'Failed to load Drive media');
      })
      .finally(() => {
        if (active) setMediaLoading(false);
      });
    return () => {
      active = false;
    };
  }, [auth.session, selectedId, mediaQuery]);

  if (!auth.session) {
    return (
      <div className="fg-studio grid min-h-screen place-items-center px-4">
        <div
          className="fg-studio-card grid max-w-md gap-4 !rounded-[28px] p-8 text-center"
          style={{ boxShadow: '0 24px 60px -30px rgba(74, 6, 27, 0.2)' }}
        >
          <div className="fg-logo mx-auto">
            FLUX<b>GET</b>
          </div>
          <h1 className="!m-0 !text-[28px]">Open your Studio</h1>
          <p className="m-0 text-[15px]" style={{ color: 'var(--muted)' }}>
            Sign in to connect Google Drive, manage your events, and share QR galleries with guests.
          </p>
          <div className="grid gap-2.5 pt-2">
            <Link to="/login" className="fg-btn pri text-center !py-3">
              Sign in with email
            </Link>
            <Link to="/" className="pt-1 text-[13px] font-medium underline underline-offset-4" style={{ color: 'var(--muted)' }}>
              Back to website
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const activeSession = auth.session;
  const activeEvent = events.find((e) => e.id === selectedId) ?? null;

  const runUploadItem = async (itemId: string, albumId: string, file: File) => {
    const controller = new AbortController();
    abortMapRef.current.set(itemId, controller);
    try {
      const result = await studioService.uploadStudioMedia(
        activeSession,
        albumId,
        file,
        (uploadedBytes, totalBytes) => {
          const progress = totalBytes > 0 ? Math.min(100, Math.round((uploadedBytes / totalBytes) * 100)) : 100;
          setQueue((q) =>
            q.map((item) =>
              item.id === itemId ? { ...item, uploadedBytes, progress, status: 'uploading' } : item,
            ),
          );
        },
        controller.signal,
      );
      const nextStatus: UploadProgressItem['status'] = result === 'duplicate' ? 'duplicate' : 'done';
      setQueue((q) =>
        q.map((item) =>
          item.id === itemId ? { ...item, uploadedBytes: item.totalBytes, progress: 100, status: nextStatus } : item,
        ),
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setQueue((q) => q.map((item) => (item.id === itemId ? { ...item, status: 'cancelled' } : item)));
      } else {
        const msg = err instanceof Error ? err.message : 'Upload failed';
        setQueue((q) => q.map((item) => (item.id === itemId ? { ...item, status: 'error', error: msg } : item)));
      }
    } finally {
      abortMapRef.current.delete(itemId);
    }
  };

  const handleUploadFiles = (albumId: string, files: File[]) => {
    const batch = files.map((file) => ({
      file,
      item: {
        id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        albumId,
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        totalBytes: file.size,
        uploadedBytes: 0,
        progress: 5,
        status: 'uploading' as const,
        file,
      },
    }));
    setQueue((q) => [...batch.map((b) => b.item), ...q].slice(0, 30));

    void (async () => {
      for (const { item, file } of batch) {
        await runUploadItem(item.id, albumId, file);
      }
      await Promise.all([
        fetchMediaPage(albumId, { ...mediaQuery, page: 1 }, false),
        loadWorkspace(false),
      ]);
    })();
  };

  const handleCancelUpload = (itemId: string) => {
    abortMapRef.current.get(itemId)?.abort();
  };

  const handleRetryUpload = (item: UploadProgressItem) => {
    if (!item.file) return;
    setQueue((q) =>
      q.map((entry) =>
        entry.id === item.id ? { ...entry, status: 'uploading', progress: 5, error: undefined } : entry,
      ),
    );
    void runUploadItem(item.id, item.albumId, item.file).then(async () => {
      await Promise.all([
        fetchMediaPage(item.albumId, { ...mediaQuery, page: 1 }, false),
        loadWorkspace(false),
      ]);
    });
  };

  const handleCreate = async (input: CreateEventInput) => {
    const created = await studioService.createStudioEvent(activeSession, input);
    await loadWorkspace(false);
    setSelectedId(created.id);
    flash(`Created "${created.name}"`);
  };

  const handleUpdateAlbum = async (patch: UpdateEventInput) => {
    if (!activeEvent) return;
    await studioService.updateStudioEvent(activeSession, activeEvent.id, patch);
    await loadWorkspace(false);
    flash('Album updated');
  };

  const handleDeleteBatch = async (fileIds: string[], label: string) => {
    if (!activeEvent) return;
    await studioService.deleteStudioMediaBatch(activeSession, activeEvent.id, fileIds);
    setLightboxIndex(null);
    await Promise.all([
      fetchMediaPage(activeEvent.id, { ...mediaQuery, page: 1 }, false),
      loadWorkspace(false),
    ]);
    flash(`Deleted ${label}`);
  };

  const isLive = activeEvent ? activeEvent.status === 'published' || activeEvent.status === 'active' : false;
  const stepsDone = activeEvent
    ? [
        { label: `1. Media (${activeEvent.photo_count})`, done: activeEvent.photo_count > 0 },
        { label: '2. QR pass', done: Boolean(activeEvent.qr_url) },
        { label: '3. Active for guests', done: isLive },
      ]
    : [];

  return (
    <div className="fg-studio min-h-screen">
      <StudioHeader
        session={activeSession}
        drive={drive}
        onSignOut={() => {
          auth.signOut();
          navigate('/login');
        }}
      />

      <main className="fg-wrap grid gap-6 py-7">
        {notice && (
          <div
            role="status"
            className="rounded-xl px-4 py-2.5 text-[13.5px] font-semibold text-white"
            style={{ background: 'var(--maroon)' }}
          >
            {notice}
          </div>
        )}

        <DriveConnectionCard
          drive={drive}
          onConnect={async () => {
            const url = await studioService.startGoogleDriveConnect(activeSession);
            window.location.assign(url);
          }}
          onRefresh={async () => {
            await loadWorkspace(true);
            flash('Google Drive status verified');
          }}
          onDisconnect={async () => {
            await studioService.disconnectGoogleDrive(activeSession);
            await loadWorkspace(false);
            flash('Google Drive disconnected');
          }}
          onLoadFolders={
            drive?.mode === 'gdrive' && drive.status === 'connected'
              ? () => studioService.listDriveFolders(activeSession, drive.albums_folder_id ?? undefined)
              : undefined
          }
        />

        <section
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-[13px]"
          style={{ background: 'var(--bg-2)' }}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
              style={{
                background: entitlement?.subscription ? 'var(--success-bg)' : 'var(--surface)',
                color: entitlement?.subscription ? 'var(--success)' : 'var(--text)',
              }}
            >
              {entitlement?.subscription
                ? `${entitlement.plan?.name ?? 'Plan'} · ${entitlement.subscription.status}`
                : 'No Active Plan'}
            </span>
            {entitlement && (
              <span style={{ color: 'var(--muted)' }}>
                Events: <strong style={{ color: 'var(--text)' }}>{entitlement.usage.events_total}</strong>
                {entitlement.plan ? ` / ${entitlement.plan.event_limit}` : ''} · Media:{' '}
                <strong style={{ color: 'var(--text)' }}>{entitlement.usage.media_count}</strong>
                {entitlement.subscription?.current_period_end && (
                  <> · Ends {entitlement.subscription.current_period_end.slice(0, 10)}</>
                )}
              </span>
            )}
            {entitlement?.block_reason && (
              <span className="font-semibold text-rose-700">{entitlement.block_reason}</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {!entitlement?.subscription && (
              <button
                type="button"
                className="fg-btn !bg-white !px-3.5 !py-1.5 !text-[12.5px]"
                onClick={() =>
                  void billingService
                    .startFreeTrial(activeSession)
                    .then((next) => {
                      setEntitlement(next);
                      flash('14-day Free Trial started (1 event included)');
                    })
                    .catch((err) => flash(err instanceof Error ? err.message : 'Trial start failed'))
                }
              >
                Start Free Trial
              </button>
            )}
            <Link to="/checkout" className="fg-btn pri !px-4 !py-1.5 !text-[12.5px]">
              Upgrade / Renew via UPI
            </Link>
          </div>
        </section>

        <div className="grid items-start gap-7 lg:grid-cols-[290px_minmax(0,1fr)]">
          <EventSidebar
            events={events}
            selectedId={selectedId}
            onSelect={(id) => {
              if (id !== selectedId) {
                setMediaItems([]);
                setMediaLoading(true);
              }
              setSelectedId(id);
              setConfirmDeleteId(null);
              setDeleteDriveFiles(false);
              setMediaQuery((q) => ({ ...q, page: 1 }));
            }}
            onCreate={handleCreate}
          />

          {activeEvent ? (
            <div className="grid gap-6">
              <section className="grid gap-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="!m-0 !text-[28px] !font-bold sm:!text-[32px]" style={{ color: 'var(--text)' }}>
                        {activeEvent.name}
                      </h1>
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold capitalize"
                        style={{
                          background: isLive ? 'var(--success-bg)' : 'var(--surface)',
                          color: isLive ? 'var(--success)' : 'var(--muted)',
                        }}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ background: isLive ? 'var(--success)' : 'var(--muted)' }}
                          aria-hidden="true"
                        />
                        {activeEvent.status === 'published' ? 'active' : activeEvent.status}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[13px]" style={{ color: 'var(--muted)' }}>
                      <span className="capitalize">{activeEvent.event_type}</span>
                      <span>· {activeEvent.event_date}</span>
                      <span>
                        · {activeEvent.image_count} photos, {activeEvent.video_count} videos (
                        {sizeOf(activeEvent.total_bytes / (1024 * 1024))})
                      </span>
                      {activeEvent.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin size={13} aria-hidden="true" />
                          {activeEvent.location}
                        </span>
                      )}
                    </div>
                    {activeEvent.description && (
                      <p className="mt-1.5 mb-0 text-[13px]" style={{ color: 'var(--muted)' }}>
                        {activeEvent.description}
                      </p>
                    )}
                    {activeEvent.event_expiry_at && (
                      <p className="mt-1.5 mb-0 text-[12.5px] font-medium" style={{ color: 'var(--maroon)' }}>
                        {(() => {
                          const expMs = Date.parse(activeEvent.event_expiry_at);
                          const remMs = Math.max(0, expMs - nowMs);
                          const remDays = Math.floor(remMs / 86_400_000);
                          const remHours = Math.floor((remMs % 86_400_000) / 3_600_000);
                          const dateStr = new Date(expMs).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          });
                          const driveText =
                            activeEvent.drive_retention_action === 'trash'
                              ? 'Managed photos will be moved to Google Drive Trash.'
                              : 'Photos will remain in your Google Drive.';
                          return `Your event data will be removed on ${dateStr} (${remDays}d ${remHours}h remaining). ${driveText}`;
                        })()}
                      </p>
                    )}
                    {cleanupJobs.some((j) => j.status === 'reconnect_required' || j.status === 'drive_cleanup_pending' || j.status === 'retry_scheduled') && (
                      <p className="mt-1.5 mb-0 text-[12px] font-semibold text-amber-800">
                        {cleanupJobs.some((j) => j.status === 'reconnect_required')
                          ? 'Expired event cleanup: reconnect Google Drive to finish moving trashed event photos.'
                          : 'Expired event Google Drive cleanup is pending.'}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <AlbumSettingsPanel album={activeEvent} onSave={handleUpdateAlbum} />
                    {!isLive && activeEvent.status !== 'archived' && (
                      <button
                        type="button"
                        className="fg-btn pri flex items-center gap-1.5 !px-4 !py-2 !text-[13px]"
                        onClick={() =>
                          void studioService.publishStudioEvent(activeSession, activeEvent.id).then(async () => {
                            await loadWorkspace(false);
                            flash('Album is now active for guests');
                          })
                        }
                      >
                        <CheckCircle2 size={14} aria-hidden="true" />
                        Publish album
                      </button>
                    )}
                    {activeEvent.status === 'archived' ? (
                      <button
                        type="button"
                        className="fg-btn flex items-center gap-1.5 !px-3.5 !py-2 !text-[13px]"
                        onClick={() =>
                          void studioService.restoreStudioEvent(activeSession, activeEvent.id).then(async () => {
                            await loadWorkspace(false);
                            flash('Album restored');
                          })
                        }
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                        Restore
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="fg-btn flex items-center gap-1.5 !px-3.5 !py-2 !text-[13px]"
                        onClick={() =>
                          void studioService.archiveStudioEvent(activeSession, activeEvent.id).then(async () => {
                            await loadWorkspace(false);
                            flash('Album archived');
                          })
                        }
                      >
                        <Archive size={14} aria-hidden="true" />
                        Archive
                      </button>
                    )}
                    {!entitlement?.subscription?.is_trial && !entitlement?.plan?.is_trial ? (
                      <button
                        type="button"
                        className="fg-btn flex items-center gap-1.5 !px-3.5 !py-2 !text-[13px]"
                        onClick={() => setConfirmDeleteId(activeEvent.id)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        Delete
                      </button>
                    ) : (
                      <Link to="/checkout" className="fg-btn !px-3.5 !py-2 !text-[12.5px]">
                        Upgrade to add/delete
                      </Link>
                    )}
                  </div>
                </div>

                {confirmDeleteId === activeEvent.id && (
                  <div
                    className="grid gap-3 rounded-2xl border p-4"
                    style={{ borderColor: '#fda4af', background: '#fff1f2' }}
                  >
                    <div className="text-[13.5px] font-bold text-rose-900">
                      Confirm deleting &ldquo;{activeEvent.name}&rdquo;?
                    </div>
                    <label className="flex items-center gap-2 text-[12.5px] text-rose-900">
                      <input
                        type="checkbox"
                        checked={deleteDriveFiles}
                        onChange={(e) => setDeleteDriveFiles(e.target.checked)}
                      />
                      Also delete original photo &amp; video files inside Google Drive (unchecked keeps your Drive files untouched)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="fg-btn pri flex items-center gap-1.5 !px-4 !py-2 !text-[13px]"
                        onClick={() =>
                          void studioService
                            .deleteStudioEvent(activeSession, activeEvent.id, deleteDriveFiles)
                            .then(async () => {
                              setConfirmDeleteId(null);
                              setDeleteDriveFiles(false);
                              await loadWorkspace(false);
                              flash('Album deleted');
                            })
                        }
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        Confirm permanent delete
                      </button>
                      <button
                        type="button"
                        className="fg-btn !px-3.5 !py-2 !text-[13px]"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setDeleteDriveFiles(false);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className="flex flex-wrap items-center gap-4 border-t pt-3.5 text-[13px]"
                  style={{ borderColor: 'var(--line)' }}
                >
                  {stepsDone.map((s, idx) => (
                    <span
                      key={s.label}
                      className="inline-flex items-center gap-1.5 font-medium"
                      style={{ color: s.done ? 'var(--success)' : 'var(--muted)' }}
                    >
                      <span
                        className="grid h-5 w-5 place-items-center rounded-full text-[11px] font-bold"
                        style={{
                          background: s.done ? 'var(--success-bg)' : 'var(--surface)',
                          color: s.done ? 'var(--success)' : 'var(--muted)',
                        }}
                      >
                        {s.done ? '✓' : idx + 1}
                      </span>
                      {s.label}
                    </span>
                  ))}
                  {activeEvent.drive_folder_id && (
                    <span className="ml-auto text-[12px]" style={{ color: 'var(--muted)' }}>
                      Drive folder linked
                    </span>
                  )}
                </div>
              </section>

              <div className="grid gap-5 xl:grid-cols-2">
                <EventUploadDropzone
                  eventId={activeEvent.id}
                  queue={queue}
                  onUploadFiles={handleUploadFiles}
                  onCancelUpload={handleCancelUpload}
                  onRetryUpload={handleRetryUpload}
                  onClearFinished={() =>
                    setQueue((q) => q.filter((item) => item.status === 'uploading' || item.status === 'queued'))
                  }
                />
                <EventQrCard
                  event={activeEvent}
                  onGenerateQr={async (opts) => {
                    await studioService.generateEventQr(activeSession, activeEvent.id, opts);
                    await loadWorkspace(false);
                    flash(opts.regenerate ? 'Generated fresh QR share pass' : 'QR share pass ready');
                  }}
                  onRevokeQr={async () => {
                    await studioService.revokeEventQr(activeSession, activeEvent.id);
                    await loadWorkspace(false);
                    flash('QR link revoked — guests can no longer access it');
                  }}
                  onToggleFaceSearch={async (enabled) => {
                    await studioService.toggleEventFaceSearch(activeSession, activeEvent.id, enabled);
                    await loadWorkspace(false);
                    flash(enabled ? 'Guest selfie finder enabled' : 'Guest selfie finder turned off');
                  }}
                  onToggleDownloads={async (enabled) => {
                    await handleUpdateAlbum({ downloads_enabled: enabled });
                  }}
                />
              </div>

              <EventPhotoGrid
                items={mediaItems}
                total={mediaTotal}
                hasMore={mediaHasMore}
                loading={mediaLoading}
                error={mediaError}
                coverFileId={activeEvent.cover_file_id}
                query={mediaQuery}
                onChangeQuery={(patch) => setMediaQuery((prev) => ({ ...prev, ...patch }))}
                onLoadMore={() => setMediaQuery((prev) => ({ ...prev, page: (prev.page ?? 1) + 1 }))}
                onRetryLoad={() => void fetchMediaPage(activeEvent.id, mediaQuery, false)}
                onOpenItem={(idx) => setLightboxIndex(idx)}
                onDeleteBatch={handleDeleteBatch}
                onDownloadSelected={async (ids) => {
                  try {
                    await studioService.downloadStudioZip(activeSession, activeEvent.id, activeEvent.name, ids);
                  } catch (err) {
                    flash(err instanceof Error ? err.message : 'ZIP download failed');
                  }
                }}
                onSetCover={async (fileId) => {
                  await handleUpdateAlbum({ cover_file_id: fileId });
                }}
              />

                <section className="fg-studio-card grid gap-3 p-5 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>Co-Photographers (Event Access)</strong>
                    <button
                      type="button"
                      className="fg-btn !px-3 !py-1 !text-[12px]"
                      onClick={() =>
                        void billingService
                          .fetchEventMembers(activeSession, activeEvent.id)
                          .then(setMembers)
                      }
                    >
                      Load team ({members.length})
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="email"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      placeholder="Add co-photographer email"
                      className="flex-1 rounded-xl border px-3 py-1.5 text-[13px]"
                      style={{ borderColor: 'var(--line)' }}
                    />
                    <button
                      type="button"
                      className="fg-btn pri !px-3.5 !py-1.5 !text-[12.5px]"
                      onClick={() =>
                        void billingService
                          .addEventMember(activeSession, activeEvent.id, memberEmail)
                          .then(async () => {
                            setMemberEmail('');
                            setMembers(await billingService.fetchEventMembers(activeSession, activeEvent.id));
                            flash('Co-photographer added');
                          })
                          .catch((err) => flash(err instanceof Error ? err.message : 'Failed to add member'))
                      }
                    >
                      Add
                    </button>
                  </div>
                  {members.length > 0 && (
                    <div className="grid gap-1.5">
                      {members.map((m) => (
                        <div key={m.id} className="flex items-center justify-between rounded-xl border px-3 py-1.5" style={{ borderColor: 'var(--line)' }}>
                          <span>{m.display_name} ({m.email})</span>
                          <button
                            type="button"
                            className="text-[12px] underline"
                            onClick={() =>
                              void billingService
                                .removeEventMember(activeSession, activeEvent.id, m.photographer_id)
                                .then(async () => {
                                  setMembers(await billingService.fetchEventMembers(activeSession, activeEvent.id));
                                  flash('Co-photographer removed');
                                })
                            }
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
            </div>
          ) : (
            <div className="fg-studio-card p-10 text-center" style={{ color: 'var(--muted)' }}>
              Create an album on the left to initialize its Google Drive folders and upload media.
            </div>
          )}
        </div>
      </main>

      <MediaLightboxModal
        items={mediaItems}
        index={lightboxIndex}
        downloadsEnabled
        canDelete
        onClose={() => setLightboxIndex(null)}
        onChangeIndex={(next) => setLightboxIndex(next)}
        onDelete={(item) => void handleDeleteBatch([item.id], item.original_filename)}
        onSetCover={(item) => void handleUpdateAlbum({ cover_file_id: item.id })}
      />
    </div>
  );
}
