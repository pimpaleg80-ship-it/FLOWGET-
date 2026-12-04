interface StorageBarProps {
  ratioValue: number;
  hot?: boolean;
  barRef?: (el: HTMLElement | null) => void;
}

export function StorageBar({ ratioValue, hot = false, barRef }: StorageBarProps) {
  const pct = Math.min(100, Math.max(0, ratioValue * 100));
  return (
    <span
      className="fx-well block h-2 w-full overflow-hidden rounded-full"
      role="img"
      aria-label={`${Math.round(pct)}% used`}
    >
      <span
        ref={barRef}
        className="block h-full rounded-full"
        style={{
          width: `${pct}%`,
          background: hot ? 'var(--down)' : 'var(--text)',
        }}
      />
    </span>
  );
}
