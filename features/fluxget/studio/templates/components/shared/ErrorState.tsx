import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

export interface ErrorStateProps {
  message?: string;
  onRetry?: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  message = 'We could not load this gallery right now. Please check your connection and try again.',
  onRetry,
}) => {
  return (
    <section className="fg-state-panel" role="alert">
      <AlertCircle size={28} style={{ color: '#DC2626' }} />
      <h2 className="fg-state-panel__title">Unable to load photographs</h2>
      <p className="fg-state-panel__desc">{message}</p>
      {onRetry && (
        <button type="button" className="fg-btn fg-btn--primary" onClick={onRetry}>
          <RefreshCw size={13} />
          <span>Try Again</span>
        </button>
      )}
    </section>
  );
};
