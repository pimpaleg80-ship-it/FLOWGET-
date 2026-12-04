import { EVENT_TIMELINE } from '../data/siteData.ts';
import { useListMotionRef, useSingleMotionRef } from '../hooks/useSiteMotion.tsx';
import type { SimpleCardItem } from '../../shared/types/site.ts';

function TimelineStep({ item }: { item: SimpleCardItem }) {
  const stepRef = useListMotionRef<HTMLDivElement>('reveals');
  return (
    <div ref={stepRef} className="fg-reveal">
      <h3>{item.title}</h3>
      <p>{item.description}</p>
    </div>
  );
}

export function TimelineSection() {
  const tlRef = useSingleMotionRef<HTMLDivElement>('timeline');
  const fillRef = useSingleMotionRef<HTMLElement>('timelineFill');

  return (
    <section>
      <h2>Your event, from setup to sharing</h2>
      <div ref={tlRef} className="fg-timeline">
        <i ref={fillRef} className="fg-tl-fill" />
        {EVENT_TIMELINE.map((item) => (
          <TimelineStep key={item.title} item={item} />
        ))}
      </div>
    </section>
  );
}
