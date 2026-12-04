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
}

function LegalDocument({ title, blocks }: LegalPageProps) {
  return (
    <main className="fg-page">
      <div className="fg-wrap">
        <section className="fg-legal">
          <h1>{title}</h1>
          {blocks.map((block, idx) => {
            if (block.type === 'heading') {
              return <h2 key={`${block.text}-${idx}`}>{block.text}</h2>;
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
    </main>
  );
}

export function PrivacyPage() {
  return <LegalDocument title={PRIVACY_TITLE} blocks={PRIVACY_BLOCKS} />;
}

export function TermsPage() {
  return <LegalDocument title={TERMS_TITLE} blocks={TERMS_BLOCKS} />;
}
