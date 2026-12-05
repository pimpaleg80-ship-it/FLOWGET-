import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Camera, FolderKanban, LogOut } from 'lucide-react';
import type { StudioDriveStatus, StudioSession } from '../../shared/types/studio.ts';

interface StudioHeaderProps {
  session: StudioSession;
  drive: StudioDriveStatus | null;
  onSignOut: () => void;
}

export function StudioHeader({ session, drive, onSignOut }: StudioHeaderProps) {
  const { pathname } = useLocation();
  const isCameras = pathname.startsWith('/studio/cameras');
  const driveConnected = drive?.mode === 'gdrive' && drive.status === 'connected';
  const driveLabel =
    drive?.mode === 'gdrive'
      ? driveConnected
        ? `Drive · ${drive.email ?? 'connected'}`
        : `Drive · ${drive.status.replace('_', ' ')}`
      : `Storage · ${drive?.status ?? 'ready'}`;

  return (
    <header className="fg-nav">
      <div className="fg-wrap flex min-h-[60px] flex-wrap items-center gap-3 py-2">
        <Link to="/" className="fg-logo">
          FLUX<b>GET</b>
        </Link>

        <span className="text-[13px] font-medium" style={{ color: 'var(--muted)' }}>
          / Studio
        </span>

        {drive && (
          <span className="hidden items-center gap-1.5 text-[12.5px] font-medium sm:inline-flex" style={{ color: 'var(--muted)' }}>
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: driveConnected ? 'var(--success)' : '#b45309' }}
              aria-hidden="true"
            />
            {driveLabel}
          </span>
        )}

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <span className="hidden max-w-[180px] truncate text-[12.5px] md:inline" style={{ color: 'var(--muted)' }}>
            {session.email}
          </span>
          <Link
            to="/studio"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors hover:bg-[var(--surface)]"
            style={{
              background: !isCameras ? 'var(--surface)' : 'transparent',
              color: !isCameras ? 'var(--maroon)' : 'var(--text)',
            }}
          >
            <FolderKanban size={14} aria-hidden="true" />
            <span className="hidden sm:inline">Albums</span>
          </Link>
          <Link
            to="/studio/cameras"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors hover:bg-[var(--surface)]"
            style={{
              background: isCameras ? 'var(--surface)' : 'transparent',
              color: isCameras ? 'var(--maroon)' : 'var(--text)',
            }}
          >
            <Camera size={14} aria-hidden="true" />
            <span className="hidden sm:inline">Camera Setup</span>
          </Link>
          <Link
            to="/"
            className="hidden items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors hover:bg-[var(--surface)] sm:inline-flex"
            style={{ color: 'var(--muted)' }}
          >
            <ArrowLeft size={13} aria-hidden="true" />
            Website
          </Link>
          <button
            type="button"
            className="!border-0 !bg-transparent !px-2.5 !py-1.5 !text-[13px] !font-medium hover:!bg-[var(--surface)]"
            style={{ color: 'var(--maroon)' }}
            onClick={onSignOut}
          >
            <LogOut size={13} aria-hidden="true" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
