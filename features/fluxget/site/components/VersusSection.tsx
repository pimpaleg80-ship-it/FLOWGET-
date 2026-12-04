import { VERSUS_COLUMNS } from '../data/siteData.ts';
import { useListMotionRef } from '../hooks/useSiteMotion.tsx';
import type { VersusColumn } from '../../shared/types/site.ts';

function VersusCard({ column }: { column: VersusColumn }) {
  const cardRef = useListMotionRef<HTMLDivElement>('reveals');
  return (
    <div ref={cardRef} className={column.highlight ? 'fg-reveal good' : 'fg-reveal'}>
      <h3>{column.heading}</h3>
      <ul>
        {column.bullets.map((bullet) => (
          <li key={bullet}>{bullet}</li>
        ))}
      </ul>
    </div>
  );
}

export function VersusSection() {
  return (
    <section>
      <h2>Sending photos, before and after</h2>
      <div className="fg-versus">
        {VERSUS_COLUMNS.map((col) => (
          <VersusCard key={col.heading} column={col} />
        ))}
      </div>
    </section>
  );
}
