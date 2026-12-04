import { useState } from 'react';
import { Send } from 'lucide-react';
import type { AdminSnapshot } from '../../shared/types/admin.ts';
import { AdminPane } from '../components/AdminPane.tsx';

interface NotifyTabProps {
  snapshot: AdminSnapshot;
  onSendNote: (title: string, toLabel: string, recipientCount: number) => Promise<void>;
}

export function NotifyTab({ snapshot, onSendNote }: NotifyTabProps) {
  const { users, notes } = snapshot;
  const [audience, setAudience] = useState<'all' | 'some'>('all');
  const [pickedIds, setPickedIds] = useState<Set<string>>(() => new Set());
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');

  const recipientCount = audience === 'all' ? users.length : pickedIds.size;
  const canSend = Boolean(title.trim() && message.trim() && recipientCount > 0);

  const toggleUser = (id: string) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSend = async () => {
    if (!canSend) return;
    const toLabel =
      audience === 'all'
        ? `All users (${users.length})`
        : users
            .filter((u) => pickedIds.has(u.id))
            .map((u) => u.name)
            .join(', ');
    await onSendNote(title.trim(), toLabel, recipientCount);
    setTitle('');
    setMessage('');
    setPickedIds(new Set());
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <AdminPane title="Send a notification" subtitle="Appears in the user's FluxGet app.">
        <div className="grid gap-3.5">
          <div
            className="fx-well inline-grid w-fit auto-cols-fr grid-flow-col rounded-full p-[3px]"
            role="group"
            aria-label="Audience"
          >
            {(
              [
                ['all', 'All users'],
                ['some', 'Selected users'],
              ] as const
            ).map(([id, label]) => {
              const active = audience === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAudience(id)}
                  className={`h-8 rounded-full px-4 text-[12.5px] font-semibold ${active ? '' : 'fx-m'}`}
                  style={
                    active
                      ? { background: 'var(--glass2)', boxShadow: '0 2px 8px rgba(0,0,0,.12)' }
                      : undefined
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>

          {audience === 'some' && (
            <fieldset
              className="grid max-h-[190px] gap-0.5 overflow-y-auto rounded-2xl border-0 p-1.5"
              style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}
            >
              <legend className="sr-only">Recipients</legend>
              {users.map((u) => (
                <label
                  key={u.id}
                  className="fx-row flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-1.5"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    style={{ accentColor: 'var(--pill)' }}
                    checked={pickedIds.has(u.id)}
                    onChange={() => toggleUser(u.id)}
                  />
                  <span className="flex-1 font-semibold">{u.name}</span>
                  <span className="fx-f text-xs">{u.plan}</span>
                </label>
              ))}
            </fieldset>
          )}

          <label className="grid gap-1.5">
            <span className="fx-m text-[12.5px] font-semibold">Title</span>
            <input
              className="fx-in"
              maxLength={60}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Your photos delete soon"
            />
          </label>

          <label className="grid gap-1.5">
            <span className="fx-m text-[12.5px] font-semibold">Message</span>
            <textarea
              className="fx-in min-h-[100px]"
              maxLength={240}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Download anything you want to keep. Photos are removed 7 days after upload."
            />
          </label>

          <div className="flex items-center justify-between gap-3">
            <span className="fx-f text-[12.5px]">
              {recipientCount
                ? `${recipientCount} ${recipientCount === 1 ? 'recipient' : 'recipients'}`
                : 'Pick at least one user'}
            </span>
            <button
              type="button"
              className="fx-btn fx-ink"
              disabled={!canSend}
              onClick={() => void handleSend()}
            >
              <Send size={15} aria-hidden="true" />
              Send notification
            </button>
          </div>
        </div>
      </AdminPane>

      <AdminPane title="Sent" subtitle={notes.length ? `${notes.length} sent this session` : ''}>
        {notes.length ? (
          <ul className="m-0 grid list-none gap-3 p-0">
            {notes.map((n, idx) => (
              <li
                key={`${n.at}-${idx}`}
                className="grid gap-0.5 border-b border-[var(--line)] pb-3 last:border-b-0"
              >
                <b className="font-semibold">{n.title}</b>
                <small className="fx-f text-xs">
                  To {n.to} ·{' '}
                  {new Date(n.at).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="fx-m py-8 text-center">
            Nothing sent yet. Write a message to reach your users.
          </p>
        )}
      </AdminPane>
    </div>
  );
}
