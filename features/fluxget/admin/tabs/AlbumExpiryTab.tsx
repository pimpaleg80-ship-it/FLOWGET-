import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  FolderCheck,
  History,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  saasAdminApi,
  type AlbumExpiryItem,
  type CleanupHistoryItem,
} from '../services/saasAdminApi.ts';
import { toFriendlyErrorMessage } from '../../shared/utils/errorMessage.ts';

type SubTab = 'active' | 'expiring_soon' | 'expired' | 'history';

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

function statusTone(status: string): string {
  switch (status) {
    case 'active':
      return 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30';
    case 'expiring_soon':
      return 'bg-amber-500/15 text-amber-700 border-amber-500/30';
    case 'expired':
      return 'bg-rose-500/15 text-rose-700 border-rose-500/30';
    case 'cleanup_in_progress':
      return 'bg-sky-500/15 text-sky-700 border-sky-500/30';
    case 'cleanup_completed':
    case 'completed':
      return 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30';
    case 'cleanup_failed':
    case 'failed':
      return 'bg-red-500/15 text-red-700 border-red-500/30';
    default:
      return 'bg-neutral-500/10 text-neutral-600 border-neutral-400/30';
  }
}

export function AlbumExpiryTab({ onToast }: { onToast: (msg: string) => void }) {
  const [subTab, setSubTab] = useState<SubTab>('expired');
  const [overview, setOverview] = useState({
    total_active: 0,
    expiring_soon: 0,
    expired_albums: 0,
    awaiting_cleanup: 0,
    cleaned_completed: 0,
    cleanup_failed: 0,
  });

  const [albums, setAlbums] = useState<AlbumExpiryItem[]>([]);
  const [history, setHistory] = useState<CleanupHistoryItem[]>([]);
  const [photographers, setPhotographers] = useState<Array<{ id: string; display_name: string; email: string }>>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [planFilter, setPlanFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [photographerFilter, setPhotographerFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState('expiry_asc');

  const [confirmTarget, setConfirmTarget] = useState<{
    item: AlbumExpiryItem;
    overrideActive: boolean;
  } | null>(null);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);

  const fetchSnapshot = useCallback(async () => {
    const ovPromise = saasAdminApi.getAlbumExpiryOverview();
    if (subTab === 'history') {
      const [ov, hist] = await Promise.all([
        ovPromise,
        saasAdminApi.getAlbumExpiryHistory({
          q,
          status: statusFilter,
          plan: planFilter,
          page,
          limit: 15,
        }),
      ]);
      return { kind: 'history' as const, ov, hist };
    }
    const [ov, alb] = await Promise.all([
      ovPromise,
      saasAdminApi.getAlbumExpiryAlbums({
        tab: subTab,
        plan: planFilter,
        status: statusFilter,
        photographer_id: photographerFilter,
        date_from: dateFrom,
        date_to: dateTo,
        q,
        sort,
        page,
        limit: 15,
      }),
    ]);
    return { kind: 'albums' as const, ov, alb };
  }, [subTab, planFilter, statusFilter, photographerFilter, dateFrom, dateTo, q, sort, page]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const snap = await fetchSnapshot();
      setOverview(snap.ov);
      if (snap.kind === 'history') {
        setHistory(snap.hist.items);
        setTotal(snap.hist.total);
        setTotalPages(snap.hist.total_pages);
      } else {
        setAlbums(snap.alb.items);
        setPhotographers(snap.alb.photographers);
        setTotal(snap.alb.total);
        setTotalPages(snap.alb.total_pages);
      }
    } catch (err) {
      setError(toFriendlyErrorMessage(err, 'Could not load album expiry data.'));
    } finally {
      setLoading(false);
    }
  }, [fetchSnapshot]);

  useEffect(() => {
    let active = true;
    fetchSnapshot()
      .then((snap) => {
        if (!active) return;
        setError(null);
        setOverview(snap.ov);
        if (snap.kind === 'history') {
          setHistory(snap.hist.items);
          setTotal(snap.hist.total);
          setTotalPages(snap.hist.total_pages);
        } else {
          setAlbums(snap.alb.items);
          setPhotographers(snap.alb.photographers);
          setTotal(snap.alb.total);
          setTotalPages(snap.alb.total_pages);
        }
      })
      .catch((err) => {
        if (active) setError(toFriendlyErrorMessage(err, 'Could not load album expiry data.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSnapshot]);

  const openConfirmDelete = (item: AlbumExpiryItem, overrideActive = false) => {
    setConfirmTarget({ item, overrideActive });
    setConfirmChecked(false);
    setOverrideReason('');
  };

  const submitManualDelete = async () => {
    if (!confirmTarget || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const res = await saasAdminApi.deleteAlbumFromFluxget(confirmTarget.item.id, {
        confirm: true,
        override_active: confirmTarget.overrideActive || undefined,
        override_reason: confirmTarget.overrideActive ? overrideReason.trim() : undefined,
        retry_job_id: confirmTarget.item.failed_job_id ?? undefined,
      });
      onToast(
        res.already_deleted
          ? 'Album was already removed from FluxGet. Google Drive files remain safe.'
          : `Removed "${confirmTarget.item.name}" from FluxGet gallery. All Google Drive files remain safe.`,
      );
      setConfirmTarget(null);
      await loadData();
    } catch (err) {
      onToast(toFriendlyErrorMessage(err, 'Unable to remove album right now. Please try again.'));
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleRetry = async (albumId: string, jobId?: string) => {
    setDeleteBusy(true);
    try {
      await saasAdminApi.retryAlbumCleanup(albumId, jobId);
      onToast('Album cleanup completed. Google Drive files remain untouched.');
      await loadData();
    } catch (err) {
      onToast(toFriendlyErrorMessage(err, 'Retry failed. Please try again.'));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="grid gap-5">
      <div className="fx-pane flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-start gap-3">
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
            style={{ background: 'var(--pill)', color: 'var(--onpill)' }}
          >
            <CalendarClock size={18} aria-hidden="true" />
          </span>
          <div>
            <h1 className="m-0 text-[18px] font-bold">Album Expiry &amp; Cleanup</h1>
            <p className="fx-m m-0 mt-0.5 text-[12.5px]">
              Retention rules: Mini (7 days), Standard (15 days), Premium (30 days). Deleting an expired album removes FluxGet gallery data only and never touches Google Drive.
            </p>
          </div>
        </div>
        <button type="button" onClick={() => void loadData()} className="fx-btn fx-sm inline-flex items-center gap-1.5">
          <RefreshCw size={13} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {/* Summary Statistics */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {[
          { label: 'Active Albums', value: overview.total_active, tone: '' },
          { label: 'Expiring ≤ 3 Days', value: overview.expiring_soon, tone: 'text-amber-700' },
          { label: 'Expired Albums', value: overview.expired_albums, tone: 'text-rose-700' },
          { label: 'Awaiting Cleanup', value: overview.awaiting_cleanup, tone: 'text-rose-700' },
          { label: 'Cleaned Albums', value: overview.cleaned_completed, tone: 'text-emerald-700' },
          { label: 'Failed Cleanups', value: overview.cleanup_failed, tone: 'text-red-700' },
        ].map((card) => (
          <div key={card.label} className="fx-pane p-4">
            <div className="fx-m text-[11.5px] font-semibold uppercase tracking-wide">{card.label}</div>
            <div className={`mt-1 text-[24px] font-bold ${card.tone}`}>{card.value}</div>
          </div>
        ))}
      </div>

      {/* Section Tabs + Filters */}
      <div className="fx-pane grid gap-3.5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--line)' }}>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['active', 'Active Albums'],
                ['expiring_soon', 'Expiring Soon'],
                ['expired', 'Expired Albums'],
                ['history', 'Cleanup History'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setSubTab(key);
                  setStatusFilter('all');
                  setPage(1);
                }}
                className={`rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors ${subTab === key ? '' : 'fx-m hover:bg-[var(--well)]'}`}
                style={subTab === key ? { background: 'var(--pill)', color: 'var(--onpill)' } : undefined}
              >
                {label}
              </button>
            ))}
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-[11.5px] font-semibold text-emerald-700">
            <FolderCheck size={13} aria-hidden="true" />
            Google Drive files always protected
          </span>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search size={14} className="fx-m pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Search album name or photographer…"
              className="fx-in w-full !pl-8"
            />
          </div>

          <select
            aria-label="Filter by plan"
            value={planFilter}
            onChange={(e) => {
              setPlanFilter(e.target.value);
              setPage(1);
            }}
            className="fx-in !w-auto"
          >
            <option value="all">All Plans</option>
            <option value="mini">Mini (7 days)</option>
            <option value="standard">Standard (15 days)</option>
            <option value="premium">Premium (30 days)</option>
            <option value="trial">Free Trial</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="fx-in !w-auto"
          >
            {subTab === 'history' ? (
              <>
                <option value="all">All Outcomes</option>
                <option value="completed">Cleanup Completed</option>
                <option value="failed">Cleanup Failed</option>
              </>
            ) : (
              <>
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="expiring_soon">Expiring Soon</option>
                <option value="expired">Expired</option>
                <option value="cleanup_in_progress">Cleanup in Progress</option>
                <option value="cleanup_failed">Cleanup Failed</option>
              </>
            )}
          </select>

          {subTab !== 'history' && (
            <>
              <select
                aria-label="Filter by photographer"
                value={photographerFilter}
                onChange={(e) => {
                  setPhotographerFilter(e.target.value);
                  setPage(1);
                }}
                className="fx-in !w-auto max-w-[200px]"
              >
                <option value="all">All Photographers</option>
                {photographers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.display_name} ({p.email})
                  </option>
                ))}
              </select>

              <input
                type="date"
                aria-label="Expiry from date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="fx-in !w-auto"
              />
              <input
                type="date"
                aria-label="Expiry to date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                className="fx-in !w-auto"
              />

              <select
                aria-label="Sort albums"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value);
                  setPage(1);
                }}
                className="fx-in !w-auto"
              >
                <option value="expiry_asc">Expiry: Soonest / Most Overdue</option>
                <option value="expiry_desc">Expiry: Latest</option>
                <option value="created_desc">Newest Created</option>
                <option value="created_asc">Oldest Created</option>
                <option value="photos_desc">Most Photos</option>
                <option value="name_asc">Album Name (A–Z)</option>
              </select>
            </>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-medium text-rose-700">
            {error}
          </div>
        )}

        {/* Table / Cards */}
        {loading ? (
          <div className="fx-m py-10 text-center text-[13px]">Loading album expiry records…</div>
        ) : subTab === 'history' ? (
          history.length === 0 ? (
            <div className="fx-m py-10 text-center text-[13px]">No cleanup history entries match these filters.</div>
          ) : (
            <div className="grid gap-2.5">
              {history.map((h) => (
                <div
                  key={h.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 text-[12.5px]"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <History size={14} aria-hidden="true" />
                      <strong className="text-[13.5px]">{h.album_name}</strong>
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusTone(h.status)}`}>
                        {h.status_label}
                      </span>
                      <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                        Google Drive Protected
                      </span>
                    </div>
                    <div className="fx-m flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
                      <span>Photographer: {h.photographer_name} {h.photographer_email ? `(${h.photographer_email})` : ''}</span>
                      <span>Plan: {h.plan_name} ({h.retention_days}d)</span>
                      <span>Expiry: {fmtDate(h.expiry_at)}</span>
                      <span>Cleaned: {fmtDate(h.cleanup_date)}</span>
                      <span>Admin: {h.admin_email ?? 'System'}</span>
                      <span>Gallery items removed: {h.total_records_removed}</span>
                    </div>
                    {h.override_reason && (
                      <div className="text-[11.5px] text-amber-700">Override reason: {h.override_reason}</div>
                    )}
                    {h.last_error && (
                      <div className="text-[11.5px] text-rose-700">Error: {h.last_error}</div>
                    )}
                  </div>
                  {h.can_retry && (
                    <button
                      type="button"
                      disabled={deleteBusy}
                      onClick={() => void handleRetry(h.event_id, h.id)}
                      className="fx-btn fx-sm inline-flex items-center gap-1.5"
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      Retry Cleanup
                    </button>
                  )}
                </div>
              ))}
            </div>
          )
        ) : albums.length === 0 ? (
          <div className="fx-m py-10 text-center text-[13px]">No albums in this view match your filters.</div>
        ) : (
          <div className="grid gap-2.5">
            {albums.map((album) => {
              const canStandardDelete = album.is_expired || album.expiry_status === 'cleanup_failed';
              return (
                <div
                  key={album.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 text-[12.5px] ${album.is_expired ? 'border-rose-300/60 bg-rose-500/[0.03]' : ''}`}
                  style={!album.is_expired ? { borderColor: 'var(--line)' } : undefined}
                >
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-[14px]">{album.name}</strong>
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusTone(album.expiry_status)}`}>
                        {album.expiry_status_label}
                      </span>
                      <span className="fx-m text-[11.5px] font-medium">
                        {album.is_expired
                          ? `${album.days_overdue} day${album.days_overdue === 1 ? '' : 's'} overdue`
                          : `${album.days_remaining} day${album.days_remaining === 1 ? '' : 's'} remaining`}
                      </span>
                    </div>
                    <div className="fx-m flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
                      <span>Photographer: {album.photographer_name} ({album.photographer_email})</span>
                      <span>Plan: {album.plan_name} ({album.retention_days} days)</span>
                      <span>Created: {fmtDate(album.created_at)}</span>
                      <span>Expires: {fmtDate(album.expiry_at)}</span>
                      <span>Photos: {album.photo_count}</span>
                    </div>
                    {album.last_cleanup_error && (
                      <div className="text-[11.5px] text-rose-700">Previous cleanup issue: {album.last_cleanup_error}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {album.expiry_status === 'cleanup_failed' ? (
                      <button
                        type="button"
                        disabled={deleteBusy}
                        onClick={() => void handleRetry(album.id, album.failed_job_id ?? undefined)}
                        className="fx-btn fx-sm inline-flex items-center gap-1.5 text-rose-700"
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        Retry Cleanup
                      </button>
                    ) : canStandardDelete ? (
                      <button
                        type="button"
                        disabled={deleteBusy}
                        onClick={() => openConfirmDelete(album, false)}
                        className="fx-btn fx-sm inline-flex items-center gap-1.5 border-rose-300 text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        Delete from FluxGet
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-emerald-700">
                          <CheckCircle2 size={13} aria-hidden="true" />
                          Active (Protected)
                        </span>
                        <button
                          type="button"
                          onClick={() => openConfirmDelete(album, true)}
                          className="fx-btn fx-sm fx-m inline-flex items-center gap-1 text-[11px]"
                          title="Authorized administrator override for active album cleanup"
                        >
                          <ShieldAlert size={12} aria-hidden="true" />
                          Override Delete…
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[12px]">
          <span className="fx-m">
            Page {page} of {totalPages} · {total} record{total === 1 ? '' : 's'}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="fx-btn fx-sm disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="fx-btn fx-sm disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Dialog */}
      {confirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="album-expiry-delete-title"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
        >
          <div
            className="fx-pane grid w-full max-w-md gap-4 rounded-2xl p-6 shadow-2xl"
            style={{ background: 'var(--bg, #ffffff)' }}
          >
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-700">
                <AlertTriangle size={20} aria-hidden="true" />
              </span>
              <div>
                <h2 id="album-expiry-delete-title" className="m-0 text-[17px] font-bold">
                  Delete Album from FluxGet?
                </h2>
                <p className="fx-m m-0 mt-1 text-[13px] leading-relaxed">
                  This action will permanently remove this album and its photos from the FluxGet gallery. The photographer&apos;s original photos and files in Google Drive will remain safe and untouched.
                </p>
              </div>
            </div>

            <div className="grid gap-1.5 rounded-xl border p-3.5 text-[12.5px]" style={{ borderColor: 'var(--line)' }}>
              <div className="flex justify-between gap-2">
                <span className="fx-m">Album name</span>
                <strong className="text-right">{confirmTarget.item.name}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="fx-m">Photographer</span>
                <span className="text-right">{confirmTarget.item.photographer_name}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="fx-m">Plan</span>
                <span>{confirmTarget.item.plan_name} ({confirmTarget.item.retention_days} days)</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="fx-m">Expiry date</span>
                <span>{fmtDate(confirmTarget.item.expiry_at)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="fx-m">Photo count</span>
                <strong>{confirmTarget.item.photo_count}</strong>
              </div>
            </div>

            {confirmTarget.overrideActive && (
              <label className="grid gap-1 text-[12.5px]">
                <span className="font-semibold text-amber-700">
                  Active Album Override Reason (required)
                </span>
                <input
                  type="text"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Enter reason (at least 8 characters)…"
                  className="fx-in"
                />
              </label>
            )}

            <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px]">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I confirm removing this gallery from FluxGet while leaving all Google Drive files untouched.
              </span>
            </label>

            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setConfirmTarget(null)}
                className="fx-btn"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  deleteBusy ||
                  !confirmChecked ||
                  (confirmTarget.overrideActive && overrideReason.trim().length < 8)
                }
                onClick={() => void submitManualDelete()}
                className="fx-btn bg-rose-700 font-semibold text-white hover:bg-rose-800 disabled:opacity-40"
              >
                {deleteBusy ? 'Removing…' : 'Delete Album from FluxGet'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
