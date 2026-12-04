import { QR_PLACES } from '../data/siteData.ts';
import { QrMatrix } from './QrMatrix.tsx';

export function QrPlacesSection() {
  return (
    <section>
      <h2>Where your QR can live</h2>
      <p className="fg-lead">
        One album, one code. Print it or send it wherever your guests will look.
      </p>
      <div className="mt-[44px] grid gap-[28px]">
        {QR_PLACES.map((item) => (
          <article key={item.variantClass} className={`fg-place ${item.variantClass}`}>
            <div>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
            </div>
            <div className="fg-mock">
              <b>{item.mockHeading}</b>
              <span className="fg-qrc" aria-hidden="true">
                <QrMatrix />
              </span>
              <small>{item.mockCaption}</small>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
