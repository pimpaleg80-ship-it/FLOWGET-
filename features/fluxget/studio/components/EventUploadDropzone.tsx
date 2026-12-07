import { useRef, useState, type DragEvent } from 'react';
import { Film, FolderUp, Image as ImageIcon, MessageCircle, RotateCcw, Upload, X } from 'lucide-react';
import type { UploadProgressItem } from '../../shared/types/studio.ts';
import { sizeOf } from '../../shared/utils/format.ts';

interface EventUploadDropzoneProps {
  eventId: string;
  queue: UploadProgressItem[];
  trialInfo?: { used: number; limit: number; whatsappUrl: string } | null;
  onUploadFiles: (eventId: string, files: File[]) => void;
  onCancelUpload: (id: string) => void;
  onRetryUpload: (item: UploadProgressItem) => void;
  onClearFinished: () => void;
}

const ACCEPTED_TYPES = 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif,video/mp4,video/quicktime,video/webm';

export function EventUploadDropzone({
  eventId,
  queue,
  trialInfo = null,
  onUploadFiles,
  onCancelUpload,
  onRetryUpload,
  onClearFinished,
}: EventUploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const trialLimitReached = Boolean(trialInfo && trialInfo.used >= trialInfo.limit);

  const albumQueue = queue.filter((q) => q.albumId === eventId);
  const totalBytes = albumQueue.reduce((s, q) => s + q.totalBytes, 0);
  const uploadedBytes = albumQueue.reduce((s, q) => s + (q.status === 'done' ? q.totalBytes : q.uploadedBytes), 0);
  const overallPct = totalBytes > 0 ? Math.min(100, Math.round((uploadedBytes / totalBytes) * 100)) : 0;
  const activeCount = albumQueue.filter((q) => q.status === 'uploading' || q.status === 'queued').length;

  const handleFiles = (list: FileList | null) => {
    if (!list?.length) return;
    onUploadFiles(eventId, Array.from(list));
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  return (
    <section className="grid gap-3.5 border-t pt-6" style={{ borderColor: 'var(--line)' }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="!m-0 text-[20px] font-semibold" style={{ color: 'var(--text)' }}>
            Upload Photos &amp; Videos
          </h3>
          <p className="mt-0.5 mb-0 text-[13.5px]" style={{ color: 'var(--muted)' }}>
            Destination: <code>FLUXGET/Albums/…</code> · Automatic SHA-256 duplicate protection
          </p>
        </div>
        <span className="text-[12px]" style={{ color: 'var(--muted)' }}>
          {trialInfo
            ? `Trial: ${trialInfo.used}/${trialInfo.limit} images used`
            : 'Images up to 100 MB · Videos up to 500 MB'}
        </span>
      </div>

      {trialLimitReached && trialInfo ? (
        <div
          className="flex flex-col items-start justify-between gap-4 rounded-2xl border p-5 sm:flex-row sm:items-center"
          style={{ borderColor: '#EEE6E9', background: '#FAF8F8' }}
        >
          <div>
            <div className="text-[14.5px] font-semibold" style={{ color: '#241B1E' }}>
              Trial upload limit reached ({trialInfo.used}/{trialInfo.limit} images)
            </div>
            <p className="mt-1 mb-0 text-[13px]" style={{ color: '#82777C' }}>
              Contact us on WhatsApp to complete manual payment and receive your studio email &amp; password.
            </p>
          </div>
          <a
            href={trialInfo.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="fg-btn pri inline-flex min-h-[42px] shrink-0 items-center gap-2 !px-5 !py-2 !text-[13.5px]"
          >
            <MessageCircle size={15} aria-hidden="true" />
            Contact on WhatsApp
          </a>
        </div>
      ) : (
        <div
          className={`fg-dropzone flex flex-col items-center justify-between gap-4 px-5 py-6 text-center sm:flex-row sm:text-left ${dragging ? 'active' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <div className="flex flex-col items-center gap-3 sm:flex-row">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white" style={{ color: 'var(--maroon)' }}>
              <FolderUp size={20} aria-hidden="true" />
            </span>
            <div>
              <div className="text-[14.5px] font-semibold" style={{ color: 'var(--text)' }}>
                Drop photos or videos here to upload
              </div>
              <div className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
                JPEG, PNG, WebP, HEIC, MP4, MOV, WebM
              </div>
            </div>
          </div>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPTED_TYPES}
            className="sr-only"
            aria-label="Choose photos or videos to upload"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="fg-btn pri min-h-[42px] shrink-0 !px-4 !py-2 !text-[13.5px]"
            onClick={() => inputRef.current?.click()}
          >
            <Upload size={14} aria-hidden="true" />
            Browse files
          </button>
        </div>
      )}

      {albumQueue.length > 0 && (
        <div className="grid gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="font-semibold" style={{ color: 'var(--maroon)' }}>
              {activeCount > 0
                ? `Uploading ${activeCount} file${activeCount > 1 ? 's' : ''} (${overallPct}% overall)`
                : `Upload batch complete (${albumQueue.length} files)`}
            </span>
            {activeCount === 0 && (
              <button type="button" className="fg-btn !px-2.5 !py-1 !text-[11px]" onClick={onClearFinished}>
                Clear log
              </button>
            )}
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--line)' }}>
            <div
              className="h-full transition-all duration-200"
              style={{ width: `${overallPct}%`, background: 'var(--maroon)' }}
            />
          </div>

          <ul className="m-0 grid max-h-48 list-none gap-2 overflow-y-auto p-0">
            {albumQueue.map((item) => {
              const isVid = item.mimeType.startsWith('video/');
              return (
                <li
                  key={item.id}
                  className="grid gap-1 rounded-xl border p-2.5 text-[12px]"
                  style={{ borderColor: 'var(--line)', background: '#ffffff' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-semibold">
                      {isVid ? <Film size={13} aria-hidden="true" /> : <ImageIcon size={13} aria-hidden="true" />}
                      <span className="truncate">{item.filename}</span>
                      <span className="shrink-0 font-normal" style={{ color: 'var(--muted)' }}>
                        ({sizeOf(item.totalBytes / (1024 * 1024))})
                      </span>
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        style={{
                          color:
                            item.status === 'error'
                              ? '#be123c'
                              : item.status === 'cancelled'
                                ? '#6f4a56'
                                : 'var(--maroon)',
                        }}
                      >
                        {item.status === 'duplicate'
                          ? 'Duplicate skipped'
                          : item.status === 'cancelled'
                            ? 'Cancelled'
                            : item.status === 'error'
                              ? item.error ?? 'Failed'
                              : item.status === 'done'
                                ? 'In Drive'
                                : `${item.progress}%`}
                      </span>
                      {(item.status === 'uploading' || item.status === 'queued') && (
                        <button
                          type="button"
                          aria-label={`Cancel ${item.filename}`}
                          className="fg-btn !h-6 !w-6 !p-0"
                          onClick={() => onCancelUpload(item.id)}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      )}
                      {(item.status === 'error' || item.status === 'cancelled') && item.file && (
                        <button
                          type="button"
                          aria-label={`Retry ${item.filename}`}
                          className="fg-btn !h-6 !w-6 !p-0"
                          onClick={() => onRetryUpload(item)}
                        >
                          <RotateCcw size={11} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--line)' }}>
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${item.progress}%`,
                        background: item.status === 'error' ? '#e11d48' : 'var(--maroon)',
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
