import type { FaqItem } from '../../shared/types/site.ts';

interface FaqSectionProps {
  items: readonly FaqItem[];
  className?: string;
}

export function FaqSection({ items, className = '' }: FaqSectionProps) {
  return (
    <div className={`fg-faq ${className}`.trim()}>
      {items.map((faq) => (
        <details key={faq.question}>
          <summary>{faq.question}</summary>
          <p>{faq.answer}</p>
        </details>
      ))}
    </div>
  );
}
