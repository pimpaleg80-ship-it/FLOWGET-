import { Link, NavLink } from 'react-router-dom';

const NAV_ITEMS = [
  { to: '/', label: 'Home', end: true },
  { to: '/features', label: 'Features', end: false },
  { to: '/how-it-works', label: 'How it works', end: false },
  { to: '/pricing', label: 'Pricing', end: false },
  { to: '/about', label: 'About', end: false },
] as const;

export function SiteNav() {
  return (
    <nav className="fg-nav" aria-label="Primary">
      <div className="fg-wrap fg-nav-in flex items-center gap-[18px]">
        <Link to="/" className="fg-logo">
          FLUX<b>GET</b>
        </Link>
        <div className="fg-links ml-auto flex gap-1">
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
        <Link to="/studio" className="fg-btn pri fg-nbtn">
          Open Studio
        </Link>
      </div>
    </nav>
  );
}
