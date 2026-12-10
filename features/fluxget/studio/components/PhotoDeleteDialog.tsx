import { useEffect, useState } from 'react';
import { AlertTriangle, FolderMinus, Trash2, X } from 'lucide-react';

export type PhotoDeleteMode = 'remove_from_album' | 'delete_permanently';

interface PhotoDeleteDialogProps {
  open: boolean;
  label: string;
  count: number;
  subjectType?: 'photo' | 'album';
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (mode: PhotoDeleteMode) => Promise<void> | void;
}

export function PhotoDeleteDialog({
  open,
  label,
  count,
  subjectType = 'photo',
  busy,
  error,
  onClose,
  onConfirm,
}: PhotoDeleteDialogProps) {
  const [confirmPermanent, setConfirmPermanent] = useState(false);

  const handleClose = () => {
    setConfirmPermanent(false);
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setConfirmPermanent(false);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const isAlbum = subjectType === 'album';
  const subject = isAlbum ? label : count > 1 ? `${count} photos` : label;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-delete-dialog-title"
      onClick={() => {
        if (!busy) handleClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border bg-white p-6 shadow-xl"
        style={{ borderColor: '#EEE6E9', color: '#241B1E' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="photo-delete-dialog-title" className="m-0 text-[18px] font-bold tracking-[-0.02em]">
              {confirmPermanent
                ? 'Confirm permanent deletion (Google Drive)'
                : isAlbum
                  ? 'Delete album'
                  : 'Delete photo'}
            </h2>
            <p className="mt-1 mb-0 text-[13px]" style={{ color: '#82777C' }}>
              {subject}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label="Close dialog"
            onClick={handleClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-0 bg-transparent text-[#82777C] hover:bg-[#FAF8F8] disabled:opacity-50"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border px-3.5 py-2.5 text-[13px] font-medium"
            style={{ borderColor: '#fecdd3', background: '#fff1f2', color: '#9f1239' }}
          >
            {error}
          </div>
        )}

        {!confirmPermanent ? (
          <div className="mt-5 grid gap-3">
            <div
              className="rounded-xl border p-4"
              style={{ borderColor: '#EEE6E9', background: '#FAF8F8' }}
            >
              <div className="flex items-start gap-3">
                <FolderMinus size={18} className="mt-0.5 shrink-0" style={{ color: '#790D32' }} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-semibold">
                    {isAlbum ? 'Delete from album gallery (Keep in Google Drive)' : 'Remove from this album (Keep in Google Drive)'}
                  </div>
                  <p className="mt-1 mb-0 text-[12.5px] leading-relaxed" style={{ color: '#82777C' }}>
                    {isAlbum
                      ? 'Remove this album and disable its guest link in FluxGet. Your original photos and folders in Google Drive remain untouched.'
                      : 'Remove this photo from the current album gallery. Your files in Google Drive remain untouched.'}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onConfirm('remove_from_album')}
                    className="mt-3 inline-flex min-h-[38px] items-center justify-center rounded-lg border bg-white px-4 py-1.5 text-[13px] font-semibold transition-colors hover:bg-[#F6F1F2] disabled:opacity-50"
                    style={{ borderColor: '#EEE6E9', color: '#241B1E' }}
                  >
                    {busy ? 'Removing…' : isAlbum ? 'Delete from album gallery' : 'Remove from this album'}
                  </button>
                </div>
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{ borderColor: '#fecdd3', background: '#fff8f9' }}
            >
              <div className="flex items-start gap-3">
                <Trash2 size={18} className="mt-0.5 shrink-0 text-rose-700" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-semibold text-rose-900">
                    Delete permanently (Google Drive)
                  </div>
                  <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-rose-800/80">
                    {isAlbum
                      ? 'Delete this album and permanently delete its original photos and folders inside Google Drive. This cannot be undone.'
                      : 'Delete the original photo from Google Drive and remove it from all albums. This cannot be undone.'}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmPermanent(true)}
                    className="mt-3 inline-flex min-h-[38px] items-center justify-center rounded-lg bg-rose-700 px-4 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-rose-800 disabled:opacity-50"
                  >
                    Delete permanently (Google Drive)
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-5 grid gap-4">
            <div
              className="flex items-start gap-3 rounded-xl border p-4"
              style={{ borderColor: '#fecdd3', background: '#fff1f2' }}
            >
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-rose-700" aria-hidden="true" />
              <p className="m-0 text-[13px] leading-relaxed text-rose-900">
                {isAlbum
                  ? 'Delete this album and all original photos inside Google Drive permanently? This cannot be undone.'
                  : 'Delete the original photo from Google Drive and remove it from all albums. This cannot be undone.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmPermanent(false)}
                className="inline-flex min-h-[40px] items-center justify-center rounded-lg border bg-white px-4 py-2 text-[13px] font-semibold hover:bg-[#FAF8F8] disabled:opacity-50"
                style={{ borderColor: '#EEE6E9', color: '#241B1E' }}
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onConfirm('delete_permanently')}
                className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-rose-700 px-4 py-2 text-[13px] font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                {busy ? 'Deleting…' : 'Yes, delete permanently (Google Drive)'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
