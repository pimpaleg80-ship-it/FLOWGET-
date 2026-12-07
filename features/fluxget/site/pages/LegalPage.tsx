import { Link } from 'react-router-dom';
import {
  PRIVACY_BLOCKS,
  PRIVACY_TITLE,
  TERMS_BLOCKS,
  TERMS_TITLE,
} from '../data/legalData.ts';
import type { LegalBlock } from '../../shared/types/site.ts';

interface LegalPageProps {
  title: string;
  blocks: readonly LegalBlock[];
  otherLink: { to: string; label: string };
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function LegalDocument({ title, blocks, otherLink }: LegalPageProps) {
  const headings = blocks
    .filter((b): b is Extract<LegalBlock, { type: 'heading' }> => b.type === 'heading')
    .map((b) => ({ text: b.text, id: slugify(b.text) }));

  return (
    <main className="fg-page scroll-smooth bg-[#FFF9FB]">
      <div className="fg-wrap py-8 md:py-12">
        <div className="mx-auto grid max-w-7xl gap-8 lg:grid-cols-[270px_minmax(0,1fr)] lg:items-start">
          <aside className="rounded-2xl border border-brand-line bg-white p-5 shadow-card lg:sticky lg:top-24">
            <div className="mb-3 border-b border-brand-line pb-3">
              <span className="block text-[11px] font-extrabold uppercase tracking-wider text-brand">
                Contents
              </span>
              <Link
                to={otherLink.to}
                className="mt-1.5 inline-block text-xs font-bold text-brand underline underline-offset-2 hover:text-brand-dark"
              >
                Switch to {otherLink.label} &rarr;
              </Link>
            </div>
            <nav aria-label={`${title} sections`}>
              <ul className="space-y-1.5 text-[13px]">
                {headings.map((h) => (
                  <li key={h.id}>
                    <a
                      href={`#${h.id}`}
                      className="block rounded-lg px-2.5 py-1.5 text-brand-deep/85 transition hover:bg-brand-tint hover:text-brand"
                    >
                      {h.text}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>

          <section className="fg-legal !m-0 !max-w-none rounded-3xl border border-brand-line bg-white !p-6 shadow-card sm:!p-10 md:!p-12">
            <h1>{title}</h1>
            {blocks.map((block, idx) => {
              if (block.type === 'heading') {
                return (
                  <h2 key={`${block.text}-${idx}`} id={slugify(block.text)} className="scroll-mt-24">
                    {block.text}
                  </h2>
                );
              }
              if (block.type === 'list') {
                return (
                  <ul key={`list-${idx}`}>
                    {block.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                );
              }
              return (
                <p key={`p-${idx}`}>
                  {block.boldPrefix ? (
                    <>
                      <b>{block.boldPrefix}</b> {block.text}
                    </>
                  ) : (
                    block.text
                  )}
                </p>
              );
            })}
          </section>
        </div>
      </div>
    </main>
  );
}

export function PrivacyPage() {
  return (
    <LegalDocument
      title={PRIVACY_TITLE}
      blocks={PRIVACY_BLOCKS}
      otherLink={{ to: '/terms', label: 'Terms & Conditions' }}
    />
  );
}

export function TermsPage() {
  return (
    <LegalDocument
      title={TERMS_TITLE}
      blocks={TERMS_BLOCKS}
      otherLink={{ to: '/privacy', label: 'Privacy Policy' }}
    />
  );
}
