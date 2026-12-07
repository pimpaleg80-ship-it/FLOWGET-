import {
  ComparePlans,
  DriveSection,
  GalleryAccess,
  PricingCta,
  PricingFaq,
  PricingHero,
  PricingPlans,
} from '../components/pricing/index.ts';

export function PricingPage() {
  return (
    <main className="overflow-x-hidden bg-[#FFF9FB] font-sans text-brand-deep antialiased">
      <PricingHero />
      <PricingPlans />
      <DriveSection />
      <GalleryAccess />
      <ComparePlans />
      <PricingFaq />
      <PricingCta />
    </main>
  );
}
