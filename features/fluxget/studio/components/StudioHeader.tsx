import { Link } from 'react-router-dom';
import { ArrowLeft, HardDrive, LogOut } from 'lucide-react';
import type { StudioDriveStatus, StudioSession } from '../../shared/types/studio.ts';

interface StudioHeaderProps {
  session: StudioSession;
  drive: StudioDriveStatus | null;
  onSignOut: () => void;
}

export function StudioHeader({ session, drive, onSignOut }: StudioHeaderProps) {
  const driveLabel =
    session.mode === 'demo'
      ? 'Demo Storage'
      : drive?.mode === 'gdrive'
        ? drive.status === 'connected'
          ? `Drive: ${drive.email ?? 'connected'}`
          : `Drive: ${drive.status.replace('_', ' ')}`
        : `Local Storage: ${drive?.status ?? 'ready'}`;

  return (
    <header className="fg-nav">
      <div className="fg-wrap flex min-h-[64px] flex-wrap items-center gap-3 py-2">
        <Link to="/" className="fg-logo">
          FLUX<b>GET</b>
        </Link>
        <span className="fg-studio-chip live">
          {session.mode === 'demo' ? 'Demo Studio' : 'Studio'}
        </span>
        <span
          className={`fg-studio-chip hidden sm:inline-flex ${
            drive?.mode === 'gdrive' && drive.status === 'connected' ? 'live' : ''
          }`}
        >
          <HardDrive size={13} aria-hidden="true" />
          {driveLabel}
        </span>

        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-[13px] md:inline" style={{ color: 'var(--muted)' }}>
            {session.email}
          </span>
          <Link to="/" className="fg-btn !hidden items-center gap-1.5 !px-3.5 !py-2 sm:!inline-flex">
            <ArrowLeft size={14} aria-hidden="true" />
            Website
          </Link>
          <button
            type="button"
            className="fg-btn flex items-center gap-1.5 !px-3.5 !py-2"
            onClick={onSignOut}
          >
            <LogOut size={14} aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
