import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { SiteMotionProvider, useSingleMotionRef } from '../hooks/useSiteMotion.tsx';
import { SiteFooter } from './SiteFooter.tsx';
import { SiteNav } from './SiteNav.tsx';
import '../site.css';

function SiteChrome() {
  const barRef = useSingleMotionRef<HTMLDivElement>('bar');

  useEffect(() => {
    document.documentElement.style.backgroundColor = '#ffffff';
  }, []);

  return (
    <div className="fg-site">
      <div ref={barRef} className="fg-bar" />
      <SiteNav />
      <Outlet />
      <SiteFooter />
    </div>
  );
}

export function SiteLayout() {
  return (
    <SiteMotionProvider>
      <SiteChrome />
    </SiteMotionProvider>
  );
}
