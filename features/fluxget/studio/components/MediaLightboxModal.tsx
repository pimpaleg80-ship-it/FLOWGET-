import { useEffect, useRef, useState, type TouchEvent } from 'react';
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
  const touchStartX = useRef<number | null>(null);
  const [imgLoadedId, setImgLoadedId] = useState<string | null>(null);

  // Prevent background scrolling while full-screen viewer is open.
  useEffect(() => {
    if (!item) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [item]);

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

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 1) {
      touchStartX.current = e.touches[0].clientX;
    }
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (dx > 48 && index > 0) onChangeIndex(index - 1);
    else if (dx < -48 && index < items.length - 1) onChangeIndex(index + 1);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.original_filename}
      className="fixed inset-0 z-[100] flex flex-col bg-black/95 text-white backdrop-blur-sm"
      style={{
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      }}
      onClick={onClose}
    >
      <div
        className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6"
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

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {onSetCover && !isVideo && (
            <button
              type="button"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-white/20"
              onClick={() => onSetCover(item)}
            >
              <Star size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Set cover</span>
            </button>
          )}
          {downloadsEnabled && item.download_url && (
            <a
              href={item.download_url}
              download={item.original_filename}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#790d32] px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[#570a25]"
            >
              <Download size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Original</span>
            </a>
          )}
          {canDelete && onDelete && (
            <button
              type="button"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-rose-400/50 bg-rose-600/80 px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-rose-600"
              onClick={() => onDelete(item)}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Delete</span>
            </button>
          )}
          <button
            type="button"
            aria-label="Close viewer"
            className="grid h-11 w-11 place-items-center rounded-full border border-white/25 bg-white/10 text-white hover:bg-white/20"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 sm:p-6"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {index > 0 && (
          <button
            type="button"
            aria-label="Previous item"
            className="absolute left-3 z-10 hidden h-11 w-11 place-items-center rounded-full bg-black/60 text-white hover:bg-black/85 sm:grid"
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
            className="max-h-full max-w-full rounded-xl bg-black shadow-2xl"
          />
        ) : (
          <div className="relative flex h-full w-full items-center justify-center">
            {imgLoadedId !== item.id && (
              <div className="h-48 w-64 animate-pulse rounded-xl bg-white/10" aria-hidden="true" />
            )}
            <img
              key={item.id}
              src={item.large_preview_url || item.preview_url || item.content_url}
              alt={item.original_filename}
              style={{ touchAction: 'pinch-zoom' }}
              onLoad={() => setImgLoadedId(item.id)}
              className={`max-h-full max-w-full rounded-xl object-contain shadow-2xl ${
                imgLoadedId === item.id ? 'opacity-100' : 'absolute opacity-0'
              }`}
              onError={(e) => {
                if (e.currentTarget.dataset.retried !== '1' && item.content_url) {
                  e.currentTarget.dataset.retried = '1';
                  e.currentTarget.src = item.content_url;
                } else {
                  setImgLoadedId(item.id);
                }
              }}
            />
          </div>
        )}

        {index < items.length - 1 && (
          <button
            type="button"
            aria-label="Next item"
            className="absolute right-3 z-10 hidden h-11 w-11 place-items-center rounded-full bg-black/60 text-white hover:bg-black/85 sm:grid"
            onClick={() => onChangeIndex(index + 1)}
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* One-handed mobile navigation bar */}
      <div
        className="flex items-center justify-between border-t border-white/10 px-4 py-2.5 sm:hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          disabled={index === 0}
          aria-label="Previous photo"
          onClick={() => index > 0 && onChangeIndex(index - 1)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-white/10 px-4 text-[13px] font-semibold text-white disabled:opacity-35"
        >
          <ChevronLeft size={16} aria-hidden="true" />
          Prev
        </button>
        <span className="text-[12px] text-white/70">Swipe to browse</span>
        <button
          type="button"
          disabled={index >= items.length - 1}
          aria-label="Next photo"
          onClick={() => index < items.length - 1 && onChangeIndex(index + 1)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-white/10 px-4 text-[13px] font-semibold text-white disabled:opacity-35"
        >
          Next
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
