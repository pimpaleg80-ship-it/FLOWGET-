import { comparisonRows } from '../../data/pricing.ts';
import { Reveal } from './usePricingMotion.tsx';

export function ComparePlans() {
  return (
    <section className="mx-auto max-w-6xl px-5 pb-12 sm:px-6 md:pb-16">
      <Reveal>
        <h2 className="text-center text-3xl font-black tracking-tight text-brand md:text-4xl">Compare plans</h2>
      </Reveal>
      <p className="mt-3 text-center text-xs text-slate-400 md:hidden">Swipe sideways to compare →</p>
      <Reveal delay={90}>
        <div className="mt-4 overflow-x-auto rounded-3xl border-2 border-brand-line bg-white shadow-card md:mt-10">
          <table className="fg-cmp w-full min-w-[600px] text-left text-sm">
            <thead>
              <tr className="bg-brand-tint text-brand">
                <th scope="col" className="p-5 font-bold">Feature</th>
                <th scope="col" className="p-5 text-center font-extrabold">Mini</th>
                <th scope="col" className="bg-brand p-5 text-center font-extrabold text-white">Standard</th>
                <th scope="col" className="p-5 text-center font-extrabold">Premium</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-line text-brand-deep/85">
              {comparisonRows.map((row) => (
                <tr key={row.feature}>
                  <th scope="row" className="p-5 text-left font-medium text-slate-700">{row.feature}</th>
                  <td className={`p-5 text-center ${row.mini === '—' ? 'text-slate-300' : row.mini.includes('days') ? 'font-semibold text-brand' : row.mini === '✓' ? 'text-brand' : ''}`}>
                    {row.mini}
                  </td>
                  <td className={`bg-brand-tint/60 p-5 text-center ${row.standard === '—' ? 'text-slate-300' : row.standard.includes('days') ? 'font-semibold text-brand' : row.standard === '✓' ? 'text-brand' : ''}`}>
                    {row.standard}
                  </td>
                  <td className={`p-5 text-center ${row.premium === '—' ? 'text-slate-300' : row.premium.includes('days') ? 'font-semibold text-brand' : row.premium === '✓' ? 'text-brand' : ''}`}>
                    {row.premium}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Reveal>
    </section>
  );
}
