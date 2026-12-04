import { useMarqueeMotionRef } from '../hooks/useSiteMotion.tsx';

export function MarqueeBand() {
  const forwardRef = useMarqueeMotionRef<HTMLDivElement>(1);
  const reverseRef = useMarqueeMotionRef<HTMLDivElement>(-1);

  return (
    <div className="fg-mq" aria-hidden="true">
      <div ref={forwardRef} className="fg-mqr">
        SCAN • GET • SHARE • FLUXGET • SCAN • GET • SHARE • FLUXGET • SCAN • GET • SHARE • FLUXGET •
      </div>
      <div ref={reverseRef} className="fg-mqr out">
        PHOTOS • VIDEOS • QR • DRIVE • PHOTOS • VIDEOS • QR • DRIVE • PHOTOS • VIDEOS • QR • DRIVE •
      </div>
    </div>
  );
}
