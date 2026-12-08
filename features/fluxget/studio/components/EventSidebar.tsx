import { useState, type FormEvent } from 'react';
import { Calendar, EyeOff, Globe, KeyRound, Lock, Plus, Search, X } from 'lucide-react';
import type { AccessMode, CreateEventInput, StudioEvent } from '../../shared/types/studio.ts';
import { sizeOf } from '../../shared/utils/format.ts';

interface EventSidebarProps {
  events: StudioEvent[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: (input: CreateEventInput) => Promise<void>;
}

const MODE_ICON = {
  public: Globe,
  pin: Lock,
  otp: KeyRound,
  private: EyeOff,
} as const;

export function EventSidebar({ events, selectedId, onSelect, onCreate }: EventSidebarProps) {
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [eventType, setEventType] = useState('wedding');
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [accessMode, setAccessMode] = useState<AccessMode>('public');
  const [downloadsEnabled, setDownloadsEnabled] = useState(true);
  const [eventEndsAt, setEventEndsAt] = useState('');
  const [retentionAction, setRetentionAction] = useState<'keep' | 'trash'>('keep');
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [driveFolderInput, setDriveFolderInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const q = query.trim().toLowerCase();
  const visibleEvents = q
    ? events.filter((e) => e.name.toLowerCase().includes(q) || e.location.toLowerCase().includes(q))
    : events;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const folderMatch =
        /\/folders\/([a-zA-Z0-9_-]+)/.exec(driveFolderInput.trim()) ??
        /[?&]id=([a-zA-Z0-9_-]+)/.exec(driveFolderInput.trim());
      const resolvedFolderId = folderMatch ? folderMatch[1] : driveFolderInput.trim() || undefined;

      if (retentionAction === 'trash' && !confirmTrash) {
        setError('Please confirm Google Drive Trash deletion before creating the album.');
        setBusy(false);
        return;
      }

      await onCreate({
        name: name.trim(),
        event_type: eventType,
        event_date: eventDate,
        location: location.trim() || undefined,
        description: description.trim() || undefined,
        access_mode: accessMode,
        downloads_enabled: downloadsEnabled,
        event_ends_at: eventEndsAt ? new Date(eventEndsAt).toISOString() : undefined,
        drive_retention_action: retentionAction,
        existing_drive_folder_id: resolvedFolderId,
      });
      setName('');
      setLocation('');
      setDescription('');
      setEventEndsAt('');
      setRetentionAction('keep');
      setConfirmTrash(false);
      setDriveFolderInput('');
      setCreating(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create album');
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="flex min-w-0 flex-col gap-3.5 lg:border-r lg:pr-5" style={{ borderColor: 'var(--line)' }}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="!m-0 text-[16px] font-bold" style={{ color: 'var(--text)' }}>
            Albums
          </h2>
          <span className="text-[12.5px] font-medium" style={{ color: 'var(--muted)' }}>
            {events.length}
          </span>
        </div>
        <button
          type="button"
          className="fg-btn pri !px-3 !py-1.5 !text-[12.5px]"
          onClick={() => {
            setError(null);
            setCreating((v) => !v);
          }}
        >
          {creating ? <X size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
          {creating ? 'Close' : 'New album'}
        </button>
      </div>

      {creating && (
        <form
          className="grid gap-2.5 rounded-xl p-3.5"
          style={{ background: 'var(--bg-2)' }}
          onSubmit={(e) => void handleSubmit(e)}
        >
          <label className="grid gap-1 text-[12px] font-semibold">
            Album title
            <input
              required
              className="fg-studio-input !min-h-[38px] !py-1.5"
              placeholder="Wedding_Rahul_2026"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-[12px] font-semibold">
              Category
              <select
                className="fg-studio-input !min-h-[38px] !py-1.5"
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
              >
                <option value="wedding">Wedding</option>
                <option value="birthday">Birthday</option>
                <option value="corporate">Corporate</option>
                <option value="college">College fest</option>
                <option value="concert">Concert</option>
              </select>
            </label>
            <label className="grid gap-1 text-[12px] font-semibold">
              Visibility
              <select
                className="fg-studio-input !min-h-[38px] !py-1.5"
                value={accessMode}
                onChange={(e) => setAccessMode(e.target.value as AccessMode)}
              >
                <option value="public">Public QR</option>
                <option value="pin">QR + PIN</option>
                <option value="otp">QR + OTP</option>
                <option value="private">Private</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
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
              Venue / city
              <input
                className="fg-studio-input !min-h-[38px] !py-1.5"
                placeholder="Optional"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </label>
          </div>
          <label className="grid gap-1 text-[12px] font-semibold">
            Description (optional)
            <input
              className="fg-studio-input !min-h-[36px] !py-1"
              placeholder="Highlights for guests"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-[12px] font-semibold">
            Existing Drive folder URL or ID (optional)
            <input
              className="fg-studio-input !min-h-[36px] !py-1 text-[12px]"
              placeholder="Leave blank to auto-create FLUXGET folder"
              value={driveFolderInput}
              onChange={(e) => setDriveFolderInput(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-[12px] font-semibold">
            <input
              type="checkbox"
              checked={downloadsEnabled}
              onChange={(e) => setDownloadsEnabled(e.target.checked)}
            />
            Allow guest original downloads
          </label>
          <label className="grid gap-1 text-[12px] font-semibold">
            Event end date &amp; time (5-day retention starts after this)
            <input
              type="datetime-local"
              className="fg-studio-input !min-h-[36px] !py-1 text-[12px]"
              value={eventEndsAt}
              onChange={(e) => setEventEndsAt(e.target.value)}
            />
          </label>
          <div className="grid gap-1.5 rounded-xl border bg-white p-2.5 text-[11.5px]" style={{ borderColor: 'var(--line)' }}>
            <div className="font-bold" style={{ color: 'var(--maroon)' }}>
              What should happen to your photos after 5 days?
            </div>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="create-retention"
                checked={retentionAction === 'keep'}
                onChange={() => {
                  setRetentionAction('keep');
                  setConfirmTrash(false);
                }}
              />
              <span>
                <strong>Keep photos in Google Drive</strong> (Default) — Event records are removed after 5 days; Drive files stay untouched.
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="create-retention"
                checked={retentionAction === 'trash'}
                onChange={() => setRetentionAction('trash')}
              />
              <span>
                <strong>Also move photos to Google Drive Trash</strong> — Managed photos are moved to Trash after 5 days.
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
                  I understand FLUXGET will move this event&apos;s managed photos to Google Drive Trash after the 5-day retention period.
                </span>
              </label>
            )}
          </div>
          {error && (
            <div className="text-[12px] font-semibold text-rose-700" role="alert">
              {error}
            </div>
          )}
          <button type="submit" disabled={busy} className="fg-btn pri w-full !py-2">
            {busy ? 'Creating Drive folder…' : 'Create album'}
          </button>
        </form>
      )}

      {events.length > 2 && (
        <div className="relative">
          <Search
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--muted)' }}
          />
          <input
            aria-label="Filter albums"
            className="fg-studio-input !min-h-[36px] !pl-8 !py-1 text-[13px]"
            placeholder="Find an album…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {/* Mobile horizontal album strip */}
      {visibleEvents.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1 lg:hidden" role="listbox" aria-label="Select album">
          {visibleEvents.map((ev) => {
            const active = ev.id === selectedId;
            return (
              <button
                key={`mob-${ev.id}`}
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(ev.id)}
                className="shrink-0 !rounded-xl !px-3.5 !py-2 text-left transition-colors"
                style={{
                  background: active ? 'rgba(121, 13, 50, 0.08)' : 'var(--bg-2)',
                  color: active ? 'var(--maroon)' : 'var(--text)',
                }}
              >
                <div className="text-[13px] font-semibold">{ev.name}</div>
                <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  {ev.event_date} · {ev.image_count + ev.video_count} items
                </div>
              </button>
            );
          })}
        </div>
      )}

      <ul className="m-0 hidden list-none gap-1 p-0 lg:grid">
        {visibleEvents.map((ev) => {
          const active = ev.id === selectedId;
          const Icon = MODE_ICON[ev.access_mode] ?? Globe;
          const isLive = ev.status === 'published' || ev.status === 'active';
          return (
            <li key={ev.id}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(ev.id)}
                className="relative !grid w-full !items-stretch !justify-stretch gap-1 !rounded-xl !border-0 !px-3.5 !py-2.5 text-left transition-colors"
                style={{
                  background: active ? 'rgba(121, 13, 50, 0.06)' : 'transparent',
                }}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full"
                    style={{ background: 'var(--maroon)' }}
                  />
                )}
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`truncate text-[14px] ${active ? 'font-bold' : 'font-semibold'}`}
                    style={{ color: active ? 'var(--maroon)' : 'var(--text)' }}
                  >
                    {ev.name}
                  </span>
                  <span
                    className="shrink-0 text-[11px] font-medium capitalize"
                    style={{ color: isLive ? 'var(--success)' : 'var(--muted)' }}
                  >
                    {ev.status === 'published' ? 'active' : ev.status}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[12px]" style={{ color: 'var(--muted)' }}>
                  <span className="inline-flex items-center gap-1">
                    <Calendar size={11} aria-hidden="true" />
                    {ev.event_date}
                  </span>
                  <span className="capitalize">{ev.event_type}</span>
                  <span className="inline-flex items-center gap-1">
                    <Icon size={11} aria-hidden="true" />
                    {ev.access_mode}
                  </span>
                  <span className="ml-auto font-medium">
                    {ev.image_count}P · {ev.video_count}V · {sizeOf((ev.total_bytes || 0) / (1024 * 1024))}
                  </span>
                </div>
              </button>
            </li>
          );
        })}
        {!visibleEvents.length && (
          <li className="py-6 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
            {events.length ? 'No matching albums.' : 'Create your first album to initialize its Google Drive folders.'}
          </li>
        )}
      </ul>
    </aside>
  );
}
