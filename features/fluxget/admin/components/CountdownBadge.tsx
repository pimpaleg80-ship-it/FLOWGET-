import { countdown } from '../../shared/utils/format.ts';

interface CountdownBadgeProps {
  leftMs: number;
  cdRef?: (el: HTMLElement | null) => void;
}

export function CountdownBadge({ leftMs, cdRef }: CountdownBadgeProps) {
  const urgent = leftMs < 86_400_000;
  return (
    <span
      ref={cdRef}
      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${urgent ? '' : 'fx-well'}`}
      style={urgent ? { background: 'var(--warnbg)', color: 'var(--warn)' } : undefined}
    >
      {countdown(leftMs)}
    </span>
  );
}
