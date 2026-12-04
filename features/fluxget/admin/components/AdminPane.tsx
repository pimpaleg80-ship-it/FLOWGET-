import type { ReactNode } from 'react';

interface AdminPaneProps {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function AdminPane({ title, subtitle, action, className = '', children }: AdminPaneProps) {
  return (
    <section className={`fx-pane p-5 max-sm:p-4 ${className}`.trim()}>
      {title && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold">{title}</h2>
            {subtitle && <p className="fx-f mt-0.5 text-[12.5px]">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}
