import { useState } from 'react';
import { AlertCircle, CheckCircle2, FolderOpen, HardDrive, Link2, RefreshCw, Unplug } from 'lucide-react';
import type { StudioDriveStatus } from '../../shared/types/studio.ts';

interface DriveConnectionCardProps {
  mode: 'demo' | 'api';
  drive: StudioDriveStatus | null;
  onConnect: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onDisconnect: () => Promise<void>;
  onLoadFolders?: () => Promise<Array<{ id: string; name: string; modifiedTime?: string }>>;
}

export function DriveConnectionCard({
  mode,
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
      setError(err instanceof Error ? err.message : 'Google Drive action failed');
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'demo') {
    return (
      <section className="fg-studio-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-full" style={{ background: 'var(--yellow)', color: 'var(--maroon-d)' }}>
            <HardDrive size={18} aria-hidden="true" />
          </span>
          <div>
            <div className="text-[14px] font-bold" style={{ color: 'var(--maroon)' }}>
              Google Drive Storage (Demo Preview)
            </div>
            <div className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
              Sign in with your photographer account to connect your real Google Drive (<code>FLUXGET/Albums</code>).
            </div>
          </div>
        </div>
      </section>
    );
  }

  const isConnected = drive?.status === 'connected' && drive.mode === 'gdrive';
  const needsReconnect = drive?.status === 'reconnect_required';
  const isNotConfigured = drive?.status === 'not_configured';

  return (
    <section className="fg-studio-card grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full"
            style={{
              background: isConnected ? 'var(--yellow)' : 'var(--blush)',
              color: 'var(--maroon)',
            }}
          >
            {isConnected ? (
              <CheckCircle2 size={18} aria-hidden="true" />
            ) : needsReconnect ? (
              <AlertCircle size={18} aria-hidden="true" />
            ) : (
              <HardDrive size={18} aria-hidden="true" />
            )}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14.5px] font-bold" style={{ color: 'var(--maroon)' }}>
                Google Drive Connection
              </span>
              <span className={`fg-studio-chip !py-0.5 !text-[11px] ${isConnected ? 'live' : ''}`}>
                {isConnected
                  ? 'Connected'
                  : needsReconnect
                    ? 'Reconnect required'
                    : drive?.mode === 'local'
                      ? 'Local fallback'
                      : isNotConfigured
                        ? 'OAuth setup needed'
                        : 'Disconnected'}
              </span>
            </div>
            <div className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
              {isConnected && drive?.email
                ? `Connected as ${drive.email} · Folder: FLUXGET/Albums (${drive.albums_folder_id ? 'ready' : 'initializing'})`
                : needsReconnect
                  ? drive?.error ?? 'Your Google authorization expired or was revoked. Reconnect to resume uploads & streaming.'
                  : isNotConfigured
                    ? 'Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server to enable Google Drive OAuth.'
                    : 'Connect your Google account so all uploaded photos and videos live in your Google Drive under FLUXGET/Albums.'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isConnected && !isNotConfigured && (
            <button
              type="button"
              disabled={busy}
              className="fg-btn pri flex items-center gap-1.5 !px-4 !py-2 !text-[13px]"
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
                className="fg-btn flex items-center gap-1.5 !px-3.5 !py-2 !text-[12.5px]"
                onClick={() => void run(onRefresh)}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Check status
              </button>
              {onLoadFolders && (
                <button
                  type="button"
                  disabled={busy}
                  className="fg-btn flex items-center gap-1.5 !px-3.5 !py-2 !text-[12.5px]"
                  onClick={() =>
                    void run(async () => {
                      if (folders) {
                        setFolders(null);
                      } else {
                        const list = await onLoadFolders();
                        setFolders(list);
                      }
                    })
                  }
                >
                  <FolderOpen size={13} aria-hidden="true" />
                  {folders ? 'Hide folders' : 'Drive folders'}
                </button>
              )}
              {confirmDisconnect ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    className="fg-btn pri !px-3 !py-1.5 !text-[12px]"
                    onClick={() =>
                      void run(async () => {
                        setConfirmDisconnect(false);
                        await onDisconnect();
                      })
                    }
                  >
                    Confirm disconnect
                  </button>
                  <button
                    type="button"
                    className="fg-btn !px-3 !py-1.5 !text-[12px]"
                    onClick={() => setConfirmDisconnect(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  className="fg-btn flex items-center gap-1.5 !px-3 !py-2 !text-[12.5px]"
                  onClick={() => setConfirmDisconnect(true)}
                >
                  <Unplug size={13} aria-hidden="true" />
                  Disconnect
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl px-3 py-2 text-[12.5px] font-medium"
          style={{ background: '#fff1f2', color: '#be123c' }}
        >
          {error}
        </div>
      )}

      {folders && (
        <div
          className="rounded-2xl border p-3 text-[12.5px]"
          style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
        >
          <div className="mb-2 font-semibold" style={{ color: 'var(--maroon)' }}>
            Authorized FLUXGET Drive folders ({folders.length})
          </div>
          {folders.length === 0 ? (
            <div style={{ color: 'var(--muted)' }}>No folders created yet under FLUXGET.</div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {folders.map((f) => (
                <span key={f.id} className="fg-studio-chip bg-white">
                  <FolderOpen size={12} aria-hidden="true" />
                  {f.name}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
