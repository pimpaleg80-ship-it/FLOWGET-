import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';

const NAV_ITEMS = [
  { to: '/', label: 'Home', end: true },
  { to: '/features', label: 'Features', end: false },
  { to: '/camera-to-cloud', label: 'Camera-to-Cloud', end: false },
  { to: '/how-it-works', label: 'How it works', end: false },
  { to: '/pricing', label: 'Pricing', end: false },
  { to: '/about', label: 'About', end: false },
] as const;

export function SiteNav() {
  const [openAtPath, setOpenAtPath] = useState<string | null>(null);
  const { pathname } = useLocation();
  const menuOpen = openAtPath === pathname;

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenAtPath(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <nav className="fg-nav" aria-label="Primary">
      <div className="fg-wrap fg-nav-in flex items-center gap-3 sm:gap-[18px]">
        <Link to="/" className="fg-logo">
          FLUX<b>GET</b>
        </Link>

        <div className="fg-links ml-auto hidden gap-1 md:flex">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => (isActive ? 'on' : '')}
            >
              {item.label}
            </NavLink>
          ))}
        </div>

        <Link to="/studio" className="fg-btn pri fg-nbtn ml-auto md:ml-0">
          Open Studio
        </Link>

        <button
          type="button"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-transparent bg-transparent text-[var(--maroon)] hover:bg-[var(--blush)] md:hidden"
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={menuOpen}
          onClick={() => setOpenAtPath((prev) => (prev === pathname ? null : pathname))}
        >
          {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
        </button>
      </div>

      {menuOpen && (
        <div
          className="border-t bg-white px-5 py-4 md:hidden"
          style={{ borderColor: 'var(--line)' }}
        >
          <div className="grid gap-1">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={`mob-${item.to}`}
                to={item.to}
                end={item.end}
                onClick={() => setOpenAtPath(null)}
                className={({ isActive }) =>
                  `flex min-h-[44px] items-center rounded-xl px-3.5 text-[15px] font-semibold transition-colors ${
                    isActive ? 'bg-[var(--blush)] text-[var(--maroon)]' : 'text-[var(--text)] hover:bg-[var(--blush)]'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
            <Link
              to="/studio"
              onClick={() => setOpenAtPath(null)}
              className="mt-2 flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--maroon)] px-4 text-[15px] font-semibold text-white transition-colors hover:bg-[var(--maroon-d)]"
            >
              Open Studio
            </Link>
          </div>
        </div>
      )}
    </nav>
  );
}
