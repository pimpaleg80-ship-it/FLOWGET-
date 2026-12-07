export interface Plan {
  id: 'mini' | 'standard' | 'premium';
  slug: 'mini-monthly' | 'standard-monthly' | 'premium-monthly';
  name: string;
  tagline: string;
  priceInr: number;
  galleryDays: 7 | 15 | 30;
  barWidth: '23%' | '50%' | '100%';
  features: string[];
  cta: string;
  highlighted?: boolean;
}

export interface DriveStep {
  step: number;
  title: string;
  description: string;
  accent?: boolean;
}

export interface ComparisonRow {
  feature: string;
  mini: string;
  standard: string;
  premium: string;
}

export interface PricingFaqItem {
  question: string;
  answer: string;
}

export const trustPoints: readonly string[] = [
  'Unlimited events',
  'Your own Google Drive',
  'No storage-based pricing',
];

export const plans: readonly Plan[] = [
  {
    id: 'mini',
    slug: 'mini-monthly',
    name: 'Mini',
    tagline: 'For small shoots & quick deliveries.',
    priceInr: 199,
    galleryDays: 7,
    barWidth: '23%',
    features: [
      'Unlimited events',
      'Google Drive connection',
      'QR code generation',
      'Guest photo uploads',
      'Photo downloads',
      'Basic album management',
    ],
    cta: 'Choose Mini',
  },
  {
    id: 'standard',
    slug: 'standard-monthly',
    name: 'Standard',
    tagline: 'The sweet spot for working photographers.',
    priceInr: 399,
    galleryDays: 15,
    barWidth: '50%',
    highlighted: true,
    features: [
      'Everything in Mini',
      'Unlimited events',
      'Extended gallery access',
      'Custom album covers',
      'Album management',
    ],
    cta: 'Choose Standard',
  },
  {
    id: 'premium',
    slug: 'premium-monthly',
    name: 'Premium',
    tagline: 'For studios that need full control.',
    priceInr: 599,
    galleryDays: 30,
    barWidth: '100%',
    features: [
      'Everything in Standard',
      'Unlimited events',
      'Extended gallery access',
      'Advanced album controls',
      'Priority support',
    ],
    cta: 'Choose Premium',
  },
];

export const driveSteps: readonly DriveStep[] = [
  { step: 1, title: 'Guests scan the QR', description: 'No account or app needed' },
  { step: 2, title: 'FLUXGET gallery', description: 'Fast, branded, shareable' },
  { step: 3, title: 'Saved in your Google Drive', description: 'Originals stay with you, always', accent: true },
];

export const comparisonRows: readonly ComparisonRow[] = [
  { feature: 'Unlimited events', mini: '✓', standard: '✓', premium: '✓' },
  { feature: 'Google Drive connection', mini: '✓', standard: '✓', premium: '✓' },
  { feature: 'QR code, guest uploads & downloads', mini: '✓', standard: '✓', premium: '✓' },
  { feature: 'Gallery access', mini: '7 days', standard: '15 days', premium: '30 days' },
  { feature: 'Album management', mini: 'Basic', standard: 'Full', premium: 'Advanced controls' },
  { feature: 'Custom album covers', mini: '—', standard: '✓', premium: '✓' },
  { feature: 'Priority support', mini: '—', standard: '—', premium: '✓' },
];

export const pricingFaqs: readonly PricingFaqItem[] = [
  {
    question: 'Do my guests need an account?',
    answer: 'No. Guests scan the QR code and can view, upload and download photos without signing up.',
  },
  {
    question: 'Where are my files stored?',
    answer: 'In your own Google Drive. Your Drive storage quota applies; FLUXGET does not charge by storage.',
  },
  {
    question: 'What happens when my album expires?',
    answer: 'The gallery is removed from FLUXGET. Your original photos in Google Drive remain untouched.',
  },
  {
    question: 'Are my Google Drive photos deleted automatically?',
    answer: 'No. FLUXGET never deletes your Drive photos when a gallery expires.',
  },
  {
    question: 'Can I upgrade or switch plans?',
    answer: 'Yes, you can move between Mini, Standard and Premium whenever your needs change.',
  },
  {
    question: 'Can I create unlimited events?',
    answer: 'Yes. Every plan includes unlimited events; plans differ in how long each gallery stays accessible.',
  },
];
