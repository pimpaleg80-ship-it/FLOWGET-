import { Fragment } from 'react';
import { WORD_FILL_TEXT } from '../data/siteData.ts';
import { useSingleMotionRef } from '../hooks/useSiteMotion.tsx';

const WORDS = WORD_FILL_TEXT.split(' ');

export function WordFillBand() {
  const fillWrapRef = useSingleMotionRef<HTMLDivElement>('fillWrap');
  const wordsBoxRef = useSingleMotionRef<HTMLParagraphElement>('wordsBox');

  return (
    <div ref={fillWrapRef} className="fg-fillwrap">
      <div className="fg-fillin">
        <p ref={wordsBoxRef} className="fg-fill">
          {WORDS.map((word, idx) => (
            <Fragment key={`${word}-${idx}`}>
              <span>{word}</span>
              {idx < WORDS.length - 1 ? ' ' : ''}
            </Fragment>
          ))}
        </p>
      </div>
    </div>
  );
}
