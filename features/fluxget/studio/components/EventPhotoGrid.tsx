import { useState } from 'react';
import {
  Check,
  CheckSquare,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Play,
  Search,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { MediaQueryOptions, StudioMediaItem } from '../../shared/types/studio.ts';
import { sizeOf } from '../../shared/utils/format.ts';

interface EventPhotoGridProps {
  items: StudioMediaItem[];
  total: number;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  coverFileId?: string | null;
  query: MediaQueryOptions;
  onChangeQuery: (next: Partial<MediaQueryOptions>) => void;
  onLoadMore: () => void;
  onRetryLoad: () => void;
  onOpenItem: (index: number) => void;
  onDeleteBatch: (fileIds: string[], label: string) => Promise<void>;
  onDownloadSelected: (fileIds: string[]) => Promise<void>;
  onSetCover?: (fileId: string) => Promise<void>;
}

function formatDuration(ms: number | null): string {
  if (!ms || ms <= 0) return 'Video';
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

export function EventPhotoGrid({
  items,
  total,
  hasMore,
  loading,
  error,
  coverFileId,
  query,
  onChangeQuery,
  onLoadMore,
  onRetryLoad,
  onOpenItem,
  onDeleteBatch,
  onDownloadSelected,
  onSetCover,
}: EventPhotoGridProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmSingleId, setConfirmSingleId] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const visibleIds = new Set(items.map((i) => i.id));
  const activeSelected = Array.from(selectedIds).filter((id) => visibleIds.has(id));
  const allSelected = items.length > 0 && activeSelected.length === items.length;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  };

  return (
    <section className="fg-studio-card grid gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="!m-0 text-[17px] font-bold">
            Drive Media Gallery ({total})
          </h3>
          {items.length > 0 && (
            <button
              type="button"
              className="fg-btn flex items-center gap-1.5 !px-3 !py-1.5 !text-[12px]"
              onClick={toggleSelectAll}
            >
              {allSelected ? <CheckSquare size={13} aria-hidden="true" /> : <Square size={13} aria-hidden="true" />}
              {allSelected ? 'Deselect all' : 'Select all'}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-44 sm:w-52">
            <Search
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
            <input
              aria-label="Search media filenames"
              className="fg-studio-input !min-h-[36px] !pl-8 !py-1 text-[13px]"
              placeholder="Search filename…"
              value={query.q ?? ''}
              onChange={(e) => onChangeQuery({ q: e.target.value, page: 1 })}
            />
          </div>

          <select
            aria-label="Filter media type"
            className="fg-studio-input !w-auto !min-h-[36px] !py-1 text-[12.5px]"
            value={query.type ?? 'all'}
            onChange={(e) => onChangeQuery({ type: e.target.value as 'all' | 'image' | 'video', page: 1 })}
          >
            <option value="all">All media</option>
            <option value="image">Photos only</option>
            <option value="video">Videos only</option>
          </select>

          <select
            aria-label="Sort media"
            className="fg-studio-input !w-auto !min-h-[36px] !py-1 text-[12.5px]"
            value={query.sort ?? 'newest'}
            onChange={(e) => onChangeQuery({ sort: e.target.value as 'newest' | 'oldest' | 'filename', page: 1 })}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="filename">Filename A–Z</option>
          </select>
        </div>
      </div>

      {activeSelected.length > 0 && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-[13px]"
          style={{ borderColor: 'var(--maroon)', background: 'var(--blush)' }}
        >
          <span className="font-semibold" style={{ color: 'var(--maroon)' }}>
            {activeSelected.length} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction}
              className="fg-btn flex items-center gap-1.5 !px-3.5 !py-1.5 !text-[12.5px]"
              onClick={() => {
                setBusyAction(true);
                void onDownloadSelected(activeSelected).finally(() => setBusyAction(false));
              }}
            >
              <Download size={13} aria-hidden="true" />
              Download ZIP
            </button>
            {confirmBulkDelete ? (
              <>
                <button
                  type="button"
                  disabled={busyAction}
                  className="fg-btn pri flex items-center gap-1.5 !px-3.5 !py-1.5 !text-[12.5px]"
                  onClick={() => {
                    setBusyAction(true);
                    void onDeleteBatch(activeSelected, `${activeSelected.length} files`)
                      .then(() => {
                        setSelectedIds(new Set());
                        setConfirmBulkDelete(false);
                      })
                      .finally(() => setBusyAction(false));
                  }}
                >
                  Confirm delete ({activeSelected.length})
                </button>
                <button
                  type="button"
                  className="fg-btn !px-3 !py-1.5 !text-[12.5px]"
                  onClick={() => setConfirmBulkDelete(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="fg-btn flex items-center gap-1.5 !px-3.5 !py-1.5 !text-[12.5px]"
                onClick={() => setConfirmBulkDelete(true)}
              >
                <Trash2 size={13} aria-hidden="true" />
                Delete selected
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-[13px]"
          style={{ borderColor: '#fecdd3', background: '#fff1f2', color: '#be123c' }}
        >
          <span>{error}</span>
          <button type="button" className="fg-btn !px-3 !py-1 !text-[12px]" onClick={onRetryLoad}>
            Retry
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="aspect-[4/3] animate-pulse rounded-2xl border"
              style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
            />
          ))}
        </div>
      ) : items.length > 0 ? (
        <>
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4">
            {items.map((item, idx) => {
              const isSelected = selectedIds.has(item.id);
              const pendingDelete = confirmSingleId === item.id;
              const isVideo = item.media_type === 'video' || item.mime_type.startsWith('video/');
              const isCover = coverFileId === item.id;
              const thumbSrc = item.thumbnail_url || item.preview_url;

              return (
                <article
                  key={item.id}
                  className="group relative overflow-hidden rounded-2xl border bg-white"
                  style={{
                    borderColor: isSelected ? 'var(--maroon)' : 'var(--line)',
                    borderWidth: isSelected ? '2px' : '1.5px',
                  }}
                >
                  <div
                    className="relative aspect-[4/3] w-full cursor-pointer overflow-hidden"
                    style={{ background: 'var(--blush)' }}
                    onClick={() => onOpenItem(idx)}
                  >
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={item.original_filename}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        loading="lazy"
                        onError={(e) => {
                          if (e.currentTarget.dataset.retried !== '1' && item.content_url && !isVideo) {
                            e.currentTarget.dataset.retried = '1';
                            e.currentTarget.src = item.content_url;
                          }
                        }}
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center" style={{ color: 'var(--muted)' }}>
                        {isVideo ? <Film size={24} aria-hidden="true" /> : <ImageIcon size={24} aria-hidden="true" />}
                      </div>
                    )}

                    {isVideo && (
                      <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        <Play size={10} fill="currentColor" aria-hidden="true" />
                        {formatDuration(item.video_duration_ms)}
                      </span>
                    )}
                    {isCover && (
                      <span
                        className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold"
                        style={{ background: 'var(--yellow)', color: 'var(--maroon-d)' }}
                      >
                        <Star size={10} fill="currentColor" aria-hidden="true" />
                        Cover
                      </span>
                    )}

                    <button
                      type="button"
                      aria-label={isSelected ? `Deselect ${item.original_filename}` : `Select ${item.original_filename}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(item.id);
                      }}
                      className="absolute left-2 top-2 !grid h-7 w-7 place-items-center !rounded-full !border !p-0 shadow-sm"
                      style={{
                        background: isSelected ? 'var(--maroon)' : 'rgba(255,255,255,0.9)',
                        borderColor: isSelected ? 'var(--maroon)' : 'var(--line)',
                        color: isSelected ? '#ffffff' : 'var(--maroon)',
                      }}
                    >
                      {isSelected ? <Check size={13} aria-hidden="true" /> : <Square size={12} aria-hidden="true" />}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 p-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-semibold" style={{ color: 'var(--text)' }}>
                        {item.original_filename}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                        {sizeOf(item.byte_size / (1024 * 1024))}
                        {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
                      </div>
                    </div>

                    {pendingDelete ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Confirm delete ${item.original_filename}`}
                          onClick={() => {
                            setConfirmSingleId(null);
                            void onDeleteBatch([item.id], item.original_filename);
                          }}
                          className="fg-btn pri !grid h-7 w-7 place-items-center !p-0"
                        >
                          <Check size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label="Cancel delete"
                          onClick={() => setConfirmSingleId(null)}
                          className="fg-btn !grid h-7 w-7 place-items-center !p-0"
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex shrink-0 items-center gap-0.5">
                        {onSetCover && !isVideo && !isCover && (
                          <button
                            type="button"
                            title="Set as album cover"
                            aria-label={`Set ${item.original_filename} as album cover`}
                            onClick={() => void onSetCover(item.id)}
                            className="!grid h-7 w-7 place-items-center !rounded-full !border-0 !bg-transparent !p-0 hover:!bg-[var(--blush)]"
                          >
                            <Star size={13} aria-hidden="true" />
                          </button>
                        )}
                        <a
                          href={item.download_url}
                          download={item.original_filename}
                          title="Download original"
                          aria-label={`Download ${item.original_filename}`}
                          className="!grid h-7 w-7 place-items-center rounded-full hover:bg-[var(--blush)]"
                          style={{ color: 'var(--maroon)' }}
                        >
                          <ExternalLink size={13} aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          aria-label={`Delete ${item.original_filename}`}
                          onClick={() => setConfirmSingleId(item.id)}
                          className="!grid h-7 w-7 place-items-center !rounded-full !border-0 !bg-transparent !p-0 hover:!bg-[var(--blush)]"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loading}
                className="fg-btn !px-6 !py-2 !text-[13px]"
                onClick={onLoadMore}
              >
                {loading ? 'Loading…' : `Load more media (${items.length} of ${total})`}
              </button>
            </div>
          )}
        </>
      ) : (
        <p className="py-10 text-center text-[13.5px]" style={{ color: 'var(--muted)' }}>
          {query.q || (query.type && query.type !== 'all')
            ? 'No media matches the current filter.'
            : 'No photos or videos in this album yet. Upload above to see real Drive media here.'}
        </p>
      )}
    </section>
  );
}
