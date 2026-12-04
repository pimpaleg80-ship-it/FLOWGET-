import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Download, Star, Trash2, X } from 'lucide-react';
import type { StudioMediaItem } from '../../shared/types/studio.ts';
import { sizeOf } from '../../shared/utils/format.ts';

interface MediaLightboxModalProps {
  items: StudioMediaItem[];
  index: number | null;
  downloadsEnabled?: boolean;
  canDelete?: boolean;
  onClose: () => void;
  onChangeIndex: (nextIndex: number) => void;
  onDelete?: (item: StudioMediaItem) => void;
  onSetCover?: (item: StudioMediaItem) => void;
}

function formatDuration(ms: number | null): string {
  if (!ms || ms <= 0) return '';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function MediaLightboxModal({
  items,
  index,
  downloadsEnabled = true,
  canDelete = false,
  onClose,
  onChangeIndex,
  onDelete,
  onSetCover,
}: MediaLightboxModalProps) {
  const item = index !== null && index >= 0 && index < items.length ? items[index] : null;

  useEffect(() => {
    if (!item || index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && index > 0) onChangeIndex(index - 1);
      else if (e.key === 'ArrowRight' && index < items.length - 1) onChangeIndex(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, index, items.length, onClose, onChangeIndex]);

  if (!item || index === null) return null;

  const isVideo = item.media_type === 'video' || item.mime_type.startsWith('video/');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.original_filename}
      className="fixed inset-0 z-[100] flex flex-col bg-black/92 text-white backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <div className="truncate text-[14px] font-semibold text-white">{item.original_filename}</div>
          <div className="text-[12px] text-white/70">
            {sizeOf(item.byte_size / (1024 * 1024))}
            {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
            {isVideo && item.video_duration_ms ? ` · ${formatDuration(item.video_duration_ms)}` : ''}
            {` · ${index + 1} of ${items.length}`}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSetCover && !isVideo && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-white/20"
              onClick={() => onSetCover(item)}
            >
              <Star size={14} aria-hidden="true" />
              Set cover
            </button>
          )}
          {downloadsEnabled && item.download_url && (
            <a
              href={item.download_url}
              download={item.original_filename}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#ffd814] px-3.5 py-1.5 text-[12.5px] font-semibold text-[#4a061b] hover:opacity-90"
            >
              <Download size={14} aria-hidden="true" />
              Original
            </a>
          )}
          {canDelete && onDelete && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/50 bg-rose-600/80 px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-rose-600"
              onClick={() => onDelete(item)}
            >
              <Trash2 size={14} aria-hidden="true" />
              Delete
            </button>
          )}
          <button
            type="button"
            aria-label="Close viewer"
            className="grid h-9 w-9 place-items-center rounded-full border border-white/25 bg-white/10 text-white hover:bg-white/20"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        className="relative flex flex-1 items-center justify-center overflow-hidden p-4"
        onClick={(e) => e.stopPropagation()}
      >
        {index > 0 && (
          <button
            type="button"
            aria-label="Previous item"
            className="absolute left-3 z-10 grid h-11 w-11 place-items-center rounded-full bg-black/50 text-white hover:bg-black/80"
            onClick={() => onChangeIndex(index - 1)}
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
        )}

        {isVideo ? (
          <video
            key={item.id}
            src={item.content_url || item.preview_url}
            controls
            playsInline
            autoPlay
            className="max-h-[82vh] max-w-[92vw] rounded-xl bg-black shadow-2xl"
          />
        ) : (
          <img
            key={item.id}
            src={item.large_preview_url || item.preview_url || item.content_url}
            alt={item.original_filename}
            className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
            onError={(e) => {
              if (e.currentTarget.dataset.retried !== '1' && item.content_url) {
                e.currentTarget.dataset.retried = '1';
                e.currentTarget.src = item.content_url;
              }
            }}
          />
        )}

        {index < items.length - 1 && (
          <button
            type="button"
            aria-label="Next item"
            className="absolute right-3 z-10 grid h-11 w-11 place-items-center rounded-full bg-black/50 text-white hover:bg-black/80"
            onClick={() => onChangeIndex(index + 1)}
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
