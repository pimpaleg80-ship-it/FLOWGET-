import { useState } from 'react';
import { FolderOpen, HardDrive, Link2, RefreshCw, Unplug } from 'lucide-react';
import type { StudioDriveStatus } from '../../shared/types/studio.ts';
import { toFriendlyErrorMessage } from '../../shared/utils/errorMessage.ts';

interface DriveConnectionCardProps {
  drive: StudioDriveStatus | null;
  onConnect: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onDisconnect: () => Promise<void>;
  onLoadFolders?: () => Promise<Array<{ id: string; name: string; modifiedTime?: string }>>;
}

export function DriveConnectionCard({
  drive,
  onConnect,
  onRefresh,
  onDisconnect,
  onLoadFolders,
}: DriveConnectionCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [folders, setFolders] = useState<Array<{ id: string; name: string; modifiedTime?: string }> | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(toFriendlyErrorMessage(err, 'Could not complete Google Drive action. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const isConnected = drive?.status === 'connected' && drive.mode === 'gdrive';
  const needsReconnect = drive?.status === 'reconnect_required';
  const isNotConfigured = drive?.status === 'not_configured';

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 rounded-xl px-4 py-3.5" style={{ background: 'var(--bg-2)' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white"
            style={{ color: isConnected ? 'var(--success)' : 'var(--maroon)' }}
          >
            <HardDrive size={17} aria-hidden="true" />
          </span>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
                Google Drive
              </span>
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium" style={{ color: isConnected ? 'var(--success)' : 'var(--muted)' }}>
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: isConnected ? 'var(--success)' : needsReconnect ? '#b45309' : 'var(--muted)' }}
                  aria-hidden="true"
                />
                {isConnected
                  ? 'Connected'
                  : needsReconnect
                    ? 'Reconnect required'
                    : drive?.mode === 'local'
                      ? 'Standard storage'
                      : isNotConfigured
                        ? 'Setup unavailable'
                        : 'Disconnected'}
              </span>
            </div>
            <div className="truncate text-[12.5px]" style={{ color: 'var(--muted)' }}>
              {isConnected && drive?.email
                ? `${drive.email} · FLUXGET/Albums${drive.albums_folder_id ? '' : ' (initializing)'}`
                : needsReconnect
                  ? toFriendlyErrorMessage(drive?.error, 'Your Google Drive connection needs attention. Reconnect to resume uploads.')
                  : isNotConfigured
                    ? 'Cloud storage connection is currently unavailable.'
                    : 'Connect your Google account to organize event albums under FLUXGET/Albums.'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!isConnected && !isNotConfigured && (
            <button
              type="button"
              disabled={busy}
              className="fg-btn pri !px-3.5 !py-1.5 !text-[13px]"
              onClick={() => void run(onConnect)}
            >
              <Link2 size={14} aria-hidden="true" />
              {needsReconnect ? 'Reconnect Google Drive' : 'Connect Google Drive'}
            </button>
          )}
          {isConnected && (
            <>
              <button
                type="button"
                disabled={busy}
                className="fg-btn !bg-transparent !px-3 !py-1.5 !text-[12.5px] hover:!bg-white"
                style={{ color: 'var(--muted)' }}
                onClick={() => void run(onRefresh)}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Check status
              </button>
              {onLoadFolders && (
                <button
                  type="button"
                  disabled={busy}
                  className="fg-btn !bg-white !px-3 !py-1.5 !text-[12.5px]"
                  onClick={() =>
                    void run(async () => {
                      if (folders) {
                        setFolders(null);
                        return;
                      }
                      const list = await onLoadFolders();
                      setFolders(list);
                    })
                  }
                >
                  <FolderOpen size={13} aria-hidden="true" />
                  {folders ? 'Hide folders' : 'Drive folders'}
                </button>
              )}
              {!confirmDisconnect ? (
                <button
                  type="button"
                  disabled={busy}
                  className="fg-btn !bg-transparent !px-2.5 !py-1.5 !text-[12.5px] text-rose-700 hover:!bg-rose-50"
                  onClick={() => setConfirmDisconnect(true)}
                >
                  <Unplug size={13} aria-hidden="true" />
                  Disconnect
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    className="fg-btn !bg-rose-700 !px-3 !py-1.5 !text-[12px] !text-white hover:!bg-rose-800"
                    onClick={() =>
                      void run(async () => {
                        await onDisconnect();
                        setConfirmDisconnect(false);
                        setFolders(null);
                      })
                    }
                  >
                    Confirm disconnect
                  </button>
                  <button
                    type="button"
                    className="fg-btn !bg-white !px-2.5 !py-1.5 !text-[12px]"
                    onClick={() => setConfirmDisconnect(false)}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="text-[12.5px] font-medium text-rose-700" role="alert">
          {error}
        </div>
      )}

      {folders && (
        <div className="border-t pt-3" style={{ borderColor: 'var(--line)' }}>
          <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
            FLUXGET/Albums Folders ({folders.length})
          </div>
          {folders.length ? (
            <div className="flex flex-wrap gap-1.5">
              {folders.map((f) => (
                <span
                  key={f.id}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-[12px] font-medium"
                  style={{ color: 'var(--text)' }}
                >
                  <FolderOpen size={12} style={{ color: 'var(--maroon)' }} aria-hidden="true" />
                  {f.name}
                </span>
              ))}
            </div>
          ) : (
            <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
              No subfolders created yet. Creating an album automatically initializes its Drive folder.
            </div>
          )}
        </div>
      )}
    </section>
  );
}
