import React from 'react';

export interface LoadingStateProps {
  label?: string;
  count?: number;
}

export const LoadingState: React.FC<LoadingStateProps> = ({
  label = 'Curating high-resolution photographs…',
  count = 6,
}) => {
  return (
    <section aria-busy="true" aria-label={label}>
      <div style={{ padding: '28px 28px 0', fontSize: 12, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--fg-muted)' }}>
        {label}
      </div>
      <div className="fg-skeleton-grid">
        {Array.from({ length: count }).map((_, idx) => (
          <div key={idx} className="fg-skeleton-box" />
        ))}
      </div>
    </section>
  );
};
