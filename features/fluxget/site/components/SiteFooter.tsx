import { Link } from 'react-router-dom';

const FOOTER_LINKS = [
  { to: '/', label: 'Home' },
  { to: '/features', label: 'Features' },
  { to: '/how-it-works', label: 'How it works' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/about', label: 'About' },
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '/terms', label: 'Terms and Conditions' },
] as const;

const BRAND_LETTERS = ['F', 'L', 'U', 'X', 'G', 'E', 'T'] as const;

export function SiteFooter() {
  return (
    <footer className="fg-footer">
      <div className="fg-wrap flex flex-wrap items-center justify-between gap-[14px]">
        <div className="fg-logo">
          FLUX<b>GET</b>
        </div>
        <div className="flex flex-wrap gap-[18px]">
          {FOOTER_LINKS.map((item) => (
            <Link key={item.to} to={item.to}>
              {item.label}
            </Link>
          ))}
        </div>
        <div>© 2026 FLUXGET. Scan. Get. Done.</div>
      </div>
      <div className="fg-bigname" role="img" aria-label="FLUXGET">
        {BRAND_LETTERS.map((letter, idx) => (
          <span key={`${letter}-${idx}`} aria-hidden="true">
            {letter}
          </span>
        ))}
      </div>
      <div className="fg-wrap">
        <p className="fg-footer-credit">
          <span className="fg-footer-credit-muted">Engineered with</span>{' '}
          <span className="fg-footer-heart" role="img" aria-label="love">
            ❤️
          </span>{' '}
          <span className="fg-footer-credit-muted">by</span>{' '}
          <strong className="fg-footer-credit-names">Harshad &amp; Gaurex</strong>
        </p>
      </div>
    </footer>
  );
}
