import React from 'react';
import { Camera } from 'lucide-react';

export interface EmptyStateProps {
  title?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title = 'No photographs in this selection yet',
  description = 'Your photographer is still curating moments for this chapter. Check back shortly or switch to All photographs.',
  actionLabel,
  onAction,
}) => {
  return (
    <section className="fg-state-panel" role="status">
      <Camera size={28} style={{ color: 'var(--fg-accent)', opacity: 0.8 }} />
      <h2 className="fg-state-panel__title">{title}</h2>
      <p className="fg-state-panel__desc">{description}</p>
      {actionLabel && onAction && (
        <button type="button" className="fg-btn fg-btn--primary" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </section>
  );
};
