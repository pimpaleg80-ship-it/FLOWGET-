import type { CSSProperties, ReactNode } from 'react';
import { useListMotionRef } from '../hooks/useSiteMotion.tsx';

interface ZoomBandProps {
  children: ReactNode;
  style?: CSSProperties;
}

export function ZoomBand({ children, style }: ZoomBandProps) {
  const zoomRef = useListMotionRef<HTMLDivElement>('zooms');

  return (
    <div ref={zoomRef} className="fg-band" style={style}>
      {children}
    </div>
  );
}
