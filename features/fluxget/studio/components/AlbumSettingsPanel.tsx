import { useState, type FormEvent } from 'react';
import { Check, Settings2, X } from 'lucide-react';
import type { AccessMode, EventStatus, StudioEvent, UpdateEventInput } from '../../shared/types/studio.ts';

interface AlbumSettingsPanelProps {
  album: StudioEvent;
  onSave: (patch: UpdateEventInput) => Promise<void>;
}

export function AlbumSettingsPanel({ album, onSave }: AlbumSettingsPanelProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(album.name);
  const [description, setDescription] = useState(album.description);
  const [location, setLocation] = useState(album.location);
  const [eventDate, setEventDate] = useState(album.event_date);
  const [accessMode, setAccessMode] = useState<AccessMode>(album.access_mode);
  const [downloadsEnabled, setDownloadsEnabled] = useState(album.downloads_enabled);
  const [uploadEnabled, setUploadEnabled] = useState(Boolean(album.upload_enabled));
  const [eventEndsAt, setEventEndsAt] = useState(album.event_ends_at ? album.event_ends_at.slice(0, 16) : '');
  const [retentionAction, setRetentionAction] = useState<'keep' | 'trash'>(album.drive_retention_action ?? 'keep');
  const [confirmTrash, setConfirmTrash] = useState(album.drive_retention_action === 'trash');
  const [status, setStatus] = useState<EventStatus>(album.status);
  const [expiresDate, setExpiresDate] = useState(album.expires_at ? album.expires_at.slice(0, 10) : '');
  const [busy, setBusy] = useState(false);

  const openEditor = () => {
    setName(album.name);
    setDescription(album.description);
    setLocation(album.location);
    setEventDate(album.event_date);
    setAccessMode(album.access_mode);
    setDownloadsEnabled(album.downloads_enabled);
    setUploadEnabled(Boolean(album.upload_enabled));
    setEventEndsAt(album.event_ends_at ? new Date(album.event_ends_at).toISOString().slice(0, 16) : '');
    setRetentionAction(album.drive_retention_action ?? 'keep');
    setConfirmTrash(album.drive_retention_action === 'trash');
    setStatus(album.status);
    setExpiresDate(album.expires_at ? album.expires_at.slice(0, 10) : '');
    setOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (retentionAction === 'trash' && !confirmTrash) return;
    setBusy(true);
    try {
      await onSave({
        name: name.trim(),
        description: description.trim() || null,
        location: location.trim() || null,
        event_date: eventDate,
        access_mode: accessMode,
        downloads_enabled: downloadsEnabled,
        upload_enabled: uploadEnabled,
        event_ends_at: eventEndsAt ? new Date(eventEndsAt).toISOString() : null,
        drive_retention_action: retentionAction,
        status,
        expires_at: expiresDate ? new Date(`${expiresDate}T23:59:59.000Z`).toISOString() : null,
      });
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        className="fg-btn flex items-center gap-1.5 !px-3.5 !py-2 !text-[13px]"
        onClick={openEditor}
      >
        <Settings2 size={14} aria-hidden="true" />
        Edit album
      </button>
    );
  }

  return (
    <form
      className="grid gap-3 rounded-2xl border p-4"
      style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
      onSubmit={(e) => void handleSubmit(e)}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-[14px] font-bold" style={{ color: 'var(--maroon)' }}>
          Album settings
        </div>
        <button
          type="button"
          className="fg-btn !h-7 !w-7 !p-0"
          aria-label="Close settings"
          onClick={() => setOpen(false)}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="grid gap-1 text-[12px] font-semibold">
          Album title
          <input
            required
            className="fg-studio-input !min-h-[38px] !py-1.5"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="grid gap-1 text-[12px] font-semibold">
          Venue / location
          <input
            className="fg-studio-input !min-h-[38px] !py-1.5"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </label>
        <label className="grid gap-1 text-[12px] font-semibold">
          Event date
          <input
            type="date"
            required
            className="fg-studio-input !min-h-[38px] !py-1.5"
            value={eventDate}
            onChange={(e) => setEventDate(e.target.value)}
          />
        </label>
        <label className="grid gap-1 text-[12px] font-semibold">
          Visibility &amp; access
          <select
            className="fg-studio-input !min-h-[38px] !py-1.5"
            value={accessMode}
            onChange={(e) => setAccessMode(e.target.value as AccessMode)}
          >
            <option value="public">Public QR</option>
            <option value="pin">QR + PIN</option>
            <option value="otp">QR + OTP</option>
            <option value="private">Private (owner only)</option>
          </select>
        </label>
        <label className="grid gap-1 text-[12px] font-semibold">
          Album status
          <select
            className="fg-studio-input !min-h-[38px] !py-1.5"
            value={status}
            onChange={(e) => setStatus(e.target.value as EventStatus)}
          >
            <option value="draft">Draft</option>
            <option value="published">Active / Published</option>
            <option value="archived">Archived</option>
            <option value="expired">Expired</option>
          </select>
        </label>
        <label className="grid gap-1 text-[12px] font-semibold">
          Expiration date (optional)
          <input
            type="date"
            className="fg-studio-input !min-h-[38px] !py-1.5"
            value={expiresDate}
            onChange={(e) => setExpiresDate(e.target.value)}
          />
        </label>
      </div>

      <label className="grid gap-1 text-[12px] font-semibold">
        Description
        <textarea
          rows={2}
          className="fg-studio-input !min-h-[60px] !py-2"
          placeholder="Notes shown on the guest gallery header…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>

      <label className="flex items-center gap-2 text-[13px] font-semibold">
        <input
          type="checkbox"
          checked={downloadsEnabled}
          onChange={(e) => setDownloadsEnabled(e.target.checked)}
        />
        Allow guests to download original photos &amp; videos
      </label>

      <label className="flex items-center gap-2 text-[13px] font-semibold">
        <input
          type="checkbox"
          checked={uploadEnabled}
          onChange={(e) => setUploadEnabled(e.target.checked)}
        />
        Allow QR visitors to upload photos &amp; videos to this album
      </label>

      <div className="grid gap-2 rounded-xl border bg-white p-3 text-[12.5px]" style={{ borderColor: 'var(--line)' }}>
        <label className="grid gap-1 font-semibold">
          Event end date &amp; time (5-day retention begins after this)
          <input
            type="datetime-local"
            className="fg-studio-input !min-h-[36px] !py-1"
            value={eventEndsAt}
            onChange={(e) => setEventEndsAt(e.target.value)}
          />
        </label>
        <div className="font-bold" style={{ color: 'var(--maroon)' }}>
          What should happen to your photos after 5 days?
        </div>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name={`edit-retention-${album.id}`}
            disabled={Boolean(album.cleanup_status && album.cleanup_status !== 'none')}
            checked={retentionAction === 'keep'}
            onChange={() => {
              setRetentionAction('keep');
              setConfirmTrash(false);
            }}
          />
          <span>
            <strong>Keep photos in Google Drive</strong> (Default) — Your FLUXGET event and database records are removed after 5 days; originals and processed versions stay safely in Drive.
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name={`edit-retention-${album.id}`}
            disabled={Boolean(album.cleanup_status && album.cleanup_status !== 'none')}
            checked={retentionAction === 'trash'}
            onChange={() => setRetentionAction('trash')}
          />
          <span>
            <strong>Also delete photos from Google Drive</strong> — Move this event&apos;s managed photos to Google Drive Trash after 5 days.
          </span>
        </label>
        {retentionAction === 'trash' && (
          <label className="flex items-start gap-2 rounded-lg bg-rose-50 p-2 text-rose-900">
            <input
              type="checkbox"
              checked={confirmTrash}
              onChange={(e) => setConfirmTrash(e.target.checked)}
            />
            <span>
              After the 5-day retention period, FLUXGET will move this event&apos;s managed photos and image versions to your Google Drive Trash. You may restore them from Trash during Google&apos;s available recovery period.
            </span>
          </label>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="fg-btn pri flex items-center gap-1.5 !px-4 !py-2 !text-[13px]">
          <Check size={14} aria-hidden="true" />
          {busy ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" className="fg-btn !px-3.5 !py-2 !text-[13px]" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
