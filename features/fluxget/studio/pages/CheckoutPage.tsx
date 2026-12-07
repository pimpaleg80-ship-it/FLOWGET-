import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, MessageCircle } from 'lucide-react';
import { buildWhatsAppContactUrl } from '../../shared/utils/whatsapp.ts';
import '../studio.css';

const PLAN_LABELS: Record<string, { name: string; price: string; retention: string }> = {
  'mini-monthly': { name: 'Mini Monthly', price: '₹199 / month', retention: '7 days gallery access' },
  'standard-monthly': { name: 'Standard Monthly', price: '₹399 / month', retention: '15 days gallery access' },
  'premium-monthly': { name: 'Premium Monthly', price: '₹599 / month', retention: '30 days gallery access' },
};

export function CheckoutPage() {
  const [searchParams] = useSearchParams();
  const planSlug = searchParams.get('plan') ?? '';
  const selected = PLAN_LABELS[planSlug] ?? null;

  const whatsappUrl = buildWhatsAppContactUrl(
    selected
      ? `Hi FLUXGET, I would like to activate the ${selected.name} plan (${selected.price}, ${selected.retention}). Please share manual payment details.`
      : 'Hi FLUXGET, I completed my trial and would like to activate a monthly studio plan. Please share manual payment details.',
  );

  return (
    <div className="fg-studio min-h-screen bg-[#FAF8F8] text-[#241B1E]">
      <header className="border-b bg-white" style={{ borderColor: '#EEE6E9' }}>
        <div className="fg-wrap flex items-center justify-between py-4">
          <Link to="/" className="fg-logo">
            FLUX<b>GET</b>
          </Link>
          <Link to="/pricing" className="fg-btn flex items-center gap-1.5 !px-3.5 !py-2 !text-[13px]">
            <ArrowLeft size={14} aria-hidden="true" />
            Back to Pricing
          </Link>
        </div>
      </header>

      <main className="fg-wrap grid max-w-2xl gap-6 py-10">
        <div className="rounded-2xl border bg-white p-6 sm:p-8" style={{ borderColor: '#EEE6E9' }}>
          <span className="fg-eyebrow">Manual Plan Activation</span>
          <h1 className="!m-0 !text-[26px] font-bold tracking-[-0.02em]">
            {selected ? `Activate ${selected.name}` : 'Activate your FLUXGET Studio plan'}
          </h1>
          {selected && (
            <div
              className="mt-3 inline-flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px] font-semibold"
              style={{ borderColor: '#F2DCE4', background: '#FCEEF2', color: '#890D32' }}
            >
              <span>{selected.price}</span>
              <span aria-hidden="true">·</span>
              <span>{selected.retention}</span>
              <span aria-hidden="true">·</span>
              <span>Unlimited events</span>
            </div>
          )}
          <p className="mt-3 mb-0 text-[14.5px] leading-relaxed" style={{ color: '#82777C' }}>
            We handle all upgrades manually so you get direct support. Message us on WhatsApp, complete your payment, and we will send your studio email &amp; password right away.
          </p>

          <ol className="mt-6 grid gap-3 p-0 list-none">
            {[
              'Message us on WhatsApp with your studio name and selected monthly plan.',
              'Complete payment manually as guided on WhatsApp.',
              'Receive your studio email & password and sign in to unlock unlimited events and uploads.',
            ].map((step, i) => (
              <li
                key={step}
                className="flex items-start gap-3 rounded-xl border px-4 py-3 text-[13.5px]"
                style={{ borderColor: '#EEE6E9', background: '#FAF8F8' }}
              >
                <CheckCircle2 size={17} className="mt-0.5 shrink-0" style={{ color: '#790D32' }} aria-hidden="true" />
                <span>
                  <strong className="mr-1.5">Step {i + 1}:</strong>
                  {step}
                </span>
              </li>
            ))}
          </ol>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="fg-btn pri inline-flex min-h-[44px] items-center gap-2 !px-6 !py-2.5 !text-[14px]"
            >
              <MessageCircle size={17} aria-hidden="true" />
              Contact us on WhatsApp
            </a>
            <Link to="/login" className="fg-btn inline-flex min-h-[44px] items-center !px-5 !py-2.5 !text-[14px]">
              Sign in with credentials
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
