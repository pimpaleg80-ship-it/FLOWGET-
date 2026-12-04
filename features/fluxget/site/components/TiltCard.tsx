import type { MouseEvent, ReactNode } from 'react';
import { useListMotionRef } from '../hooks/useSiteMotion.tsx';

interface TiltCardProps {
  children: ReactNode;
  className?: string;
  reveal?: boolean;
  startIn?: boolean;
}

export function TiltCard({ children, className = '', reveal = true, startIn = false }: TiltCardProps) {
  const cardRef = useListMotionRef<HTMLDivElement>('reveals', reveal);

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = cardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(800px) rotateY(${x * 12}deg) rotateX(${-y * 12}deg) translateZ(8px)`;
  };

  const handleLeave = () => {
    if (cardRef.current) cardRef.current.style.transform = '';
  };

  const classes = [
    'fg-card',
    reveal ? 'fg-reveal' : '',
    startIn ? 'in' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={cardRef} className={classes} onMouseMove={handleMove} onMouseLeave={handleLeave}>
      {children}
    </div>
  );
}
