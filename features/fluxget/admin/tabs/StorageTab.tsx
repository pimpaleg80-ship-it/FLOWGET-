import { useState } from 'react';
import { Clock, Trash2 } from 'lucide-react';
import type { AdminSnapshot } from '../../shared/types/admin.ts';
import {
  FILE_TTL_MS,
  initials,
  sizeOf,
  storageRatio,
  usedStorage,
} from '../../shared/utils/format.ts';
import { AdminPane } from '../components/AdminPane.tsx';
import { CountdownBadge } from '../components/CountdownBadge.tsx';
import { StorageBar } from '../components/StorageBar.tsx';
import type { CountdownRegistry } from '../hooks/useCountdownTick.ts';

interface StorageTabProps {
  snapshot: AdminSnapshot;
  cd: CountdownRegistry;
  onRequestDeleteFile: (userId: string, fileId: string, fileName: string) => void;
  onRequestDeleteAll: (userId: string, userName: string, count: number) => void;
}

export function StorageTab({
  snapshot,
  cd,
  onRequestDeleteFile,
  onRequestDeleteAll,
}: StorageTabProps) {
  const { users, plans, asOf } = snapshot;
  const [selectedId, setSelectedId] = useState('u1');

  const selected = users.find((u) => u.id === selectedId) ?? users[0];
  const sortedUsers = [...users].sort((a, b) => usedStorage(b) - usedStorage(a));
  const sortedFiles = selected ? [...selected.files].sort((a, b) => a.up - b.up) : [];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <AdminPane title="Storage by user" subtitle="Pick a user to see their files.">
        <ul className="m-0 grid list-none gap-1 p-0">
          {sortedUsers.map((u) => {
            const isSel = selected?.id === u.id;
            const ratio = storageRatio(u, plans);
            return (
              <li key={u.id}>
                <button
                  type="button"
                  aria-pressed={isSel}
                  onClick={() => setSelectedId(u.id)}
                  className={`grid w-full gap-1.5 rounded-2xl p-3 text-left transition-colors ${isSel ? '' : 'fx-row'}`}
                  style={
                    isSel
                      ? { background: 'var(--glass2)', boxShadow: 'inset 0 0 0 1.5px var(--text)' }
                      : undefined
                  }
                >
                  <span className="flex items-center gap-2.5">
                    <span className="fx-av">{initials(u.name)}</span>
                    <b className="flex-1 truncate font-semibold">{u.name}</b>
                    <span className="fx-f text-xs">{Math.round(ratio * 100)}%</span>
                  </span>
                  <StorageBar ratioValue={ratio} hot={ratio > 0.85} />
                  <small className="fx-f text-xs">
                    {sizeOf(usedStorage(u))} of {sizeOf(plans[u.plan].cap)}
                  </small>
                </button>
              </li>
            );
          })}
        </ul>
      </AdminPane>

      {selected && (
        <AdminPane
          title={`${selected.name}'s files`}
          subtitle={`${selected.files.length} files · ${sizeOf(usedStorage(selected))} used · ${selected.plan} plan`}
          action={
            <button
              type="button"
              className="fx-btn fx-sm"
              disabled={!selected.files.length}
              onClick={() => onRequestDeleteAll(selected.id, selected.name, selected.files.length)}
            >
              <Trash2 size={13} aria-hidden="true" />
              Delete all
            </button>
          }
        >
          {sortedFiles.length ? (
            <ul className="m-0 grid list-none gap-1 p-0">
              {sortedFiles.map((file) => {
                const exp = file.up + FILE_TTL_MS;
                const left = exp - asOf;
                const ageDays = Math.floor((asOf - file.up) / 86_400_000);
                const ageHours = Math.floor(((asOf - file.up) % 86_400_000) / 3_600_000);
                return (
                  <li key={file.id} className="fx-row grid gap-1.5 rounded-xl px-2 py-2.5">
                    <span className="flex items-center gap-3">
                      <span className="min-w-0 flex-1">
                        <b className="block truncate font-semibold">{file.name}</b>
                        <small className="fx-f text-xs">
                          {sizeOf(file.mb)} · uploaded {ageDays}d {ageHours}h ago
                        </small>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} aria-hidden="true" />
                        <CountdownBadge leftMs={left} cdRef={cd.registerCd(`st-${file.id}`, exp)} />
                      </span>
                      <button
                        type="button"
                        aria-label={`Delete ${file.name}`}
                        className="fx-m grid h-8 w-8 place-items-center rounded-full hover:bg-[var(--well)]"
                        onClick={() => onRequestDeleteFile(selected.id, file.id, file.name)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </span>
                    <StorageBar
                      ratioValue={1 - left / FILE_TTL_MS}
                      hot={left < 86_400_000}
                      barRef={cd.registerBar(`st-${file.id}`, exp)}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="fx-m py-10 text-center">
              No files stored. New uploads appear here with a 7-day countdown.
            </p>
          )}
        </AdminPane>
      )}
    </div>
  );
}
