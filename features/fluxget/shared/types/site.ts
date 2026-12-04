export type PricingPeriod = 'day' | 'month' | 'year';

export interface SiteFeature {
  num: string;
  title: string;
  description: string;
}

export interface SimpleCardItem {
  title: string;
  description: string;
}

export interface QrPlaceItem {
  variantClass: string;
  title: string;
  description: string;
  mockHeading: string;
  mockCaption: string;
}

export interface VersusColumn {
  heading: string;
  highlight?: boolean;
  bullets: readonly string[];
}

export interface PricingPlan {
  name: string;
  price: string;
  features: readonly string[];
  popular?: boolean;
  save?: string;
}

export interface PricingTierGroup {
  unit: string;
  plans: readonly PricingPlan[];
}

export interface FaqItem {
  question: string;
  answer: string;
}

export interface StepItem {
  num: string;
  eyebrow?: string;
  title: string;
  description: string;
  image?: string;
  overlay?: string;
}

export interface CubeStorySlide {
  title: string;
  lead: string;
}

export type LegalBlock =
  | { type: 'paragraph'; boldPrefix?: string; text: string }
  | { type: 'heading'; text: string }
  | { type: 'list'; items: readonly string[] };
