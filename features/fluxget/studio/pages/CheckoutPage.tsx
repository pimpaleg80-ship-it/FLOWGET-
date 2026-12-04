import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Printer,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { SiteFooter } from '../../site/components/SiteFooter.tsx';
import { SiteNav } from '../../site/components/SiteNav.tsx';
import '../../site/site.css';
import { useStudioAuth } from '../hooks/useStudioAuth.ts';
import * as billingService from '../services/billingService.ts';
import type { SaasPlan, UpiPaymentDetails } from '../services/billingService.ts';
import '../studio.css';

export function CheckoutPage() {
  const auth = useStudioAuth();
  const navigate = useNavigate();
  const { paymentId } = useParams<{ paymentId: string }>();
  const [searchParams] = useSearchParams();
  const initialPlanParam = searchParams.get('plan') ?? '';

  const [plans, setPlans] = useState<SaasPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string>(initialPlanParam);
  const [couponCode, setCouponCode] = useState('');
  const [couponPreview, setCouponPreview] = useState<{ code: string; discount_paise: number; final_amount_inr: number } | null>(null);
  const [payment, setPayment] = useState<UpiPaymentDetails | null>(null);
  const [history, setHistory] = useState<UpiPaymentDetails[]>([]);

  const [utr, setUtr] = useState('');
  const [payerNote, setPayerNote] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<{ filename: string; base64: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const planList = await billingService.fetchPublicPlans().catch(() => []);
    const paid = planList.filter((p) => !p.is_trial && p.price_paise > 0);
    setPlans(paid);
    if (!selectedPlanId && paid.length > 0) {
      const matched = paid.find((p) => p.slug === initialPlanParam || p.id === initialPlanParam);
      setSelectedPlanId((matched ?? paid[0]).id);
    }
    if (auth.session && auth.session.mode === 'api') {
      const items = await billingService.listMyPayments(auth.session).catch(() => []);
      setHistory(items);
      if (paymentId) {
        const detail = await billingService.fetchUpiPayment(auth.session, paymentId).catch(() => null);
        setPayment(detail);
      }
    }
  }, [auth.session, initialPlanParam, paymentId, selectedPlanId]);

  useEffect(() => {
    let active = true;
    billingService
      .fetchPublicPlans()
      .catch(() => [])
      .then((planList) => {
        if (!active) return;
        const paid = planList.filter((p) => !p.is_trial && p.price_paise > 0);
        setPlans(paid);
        if (!selectedPlanId && paid.length > 0) {
          const matched = paid.find((p) => p.slug === initialPlanParam || p.id === initialPlanParam);
          setSelectedPlanId((matched ?? paid[0]).id);
        }
      });
    if (auth.session && auth.session.mode === 'api') {
      billingService
        .listMyPayments(auth.session)
        .catch(() => [])
        .then((items) => {
          if (active) setHistory(items);
        });
      if (paymentId) {
        billingService
          .fetchUpiPayment(auth.session, paymentId)
          .catch(() => null)
          .then((detail) => {
            if (active) setPayment(detail);
          });
      }
    }
    return () => {
      active = false;
    };
  }, [auth.session, initialPlanParam, paymentId, selectedPlanId]);

  const activePlan = plans.find((p) => p.id === selectedPlanId || p.slug === selectedPlanId) ?? plans[0] ?? null;

  const handleApplyCoupon = async () => {
    if (!auth.session || auth.session.mode !== 'api' || !activePlan || !couponCode.trim()) return;
    setError(null);
    try {
      const res = await billingService.validateCoupon(auth.session, couponCode.trim(), activePlan.id);
      setCouponPreview(res);
      setNotice(`Coupon ${res.code} applied — discounted payable amount ₹${res.final_amount_inr.toFixed(2)}`);
    } catch (err) {
      setCouponPreview(null);
      setError(err instanceof Error ? err.message : 'Coupon invalid');
    }
  };

  const handleCreateCheckout = async () => {
    if (!auth.session || auth.session.mode !== 'api') {
      navigate('/login');
      return;
    }
    if (!activePlan) return;
    setBusy(true);
    setError(null);
    try {
      const created = await billingService.createUpiPaymentRequest(auth.session, {
        plan_id: activePlan.id,
        coupon_code: couponPreview?.code || undefined,
      });
      setPayment(created);
      navigate(`/checkout/${created.id}`, { replace: true });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not initiate UPI payment request');
    } finally {
      setBusy(false);
    }
  };

  const handleEvidenceSelect = (file: File | null) => {
    if (!file) {
      setEvidenceFile(null);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Supporting screenshot must be 2 MB or less.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setEvidenceFile({ filename: file.name, base64: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitUtr = async (e: FormEvent) => {
    e.preventDefault();
    if (!auth.session || !payment) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await billingService.submitPaymentUtr(auth.session, payment.id, {
        utr: utr.trim(),
        payer_note: payerNote.trim() || undefined,
        evidence_filename: evidenceFile?.filename,
        evidence_base64: evidenceFile?.base64,
      });
      setPayment(updated);
      setNotice('UTR submitted for verification. Subscription activates after bank credit verification.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit UTR');
    } finally {
      setBusy(false);
    }
  };

  const copyText = (text: string, label: string) => {
    void navigator.clipboard.writeText(text);
    setNotice(`${label} copied`);
  };

  return (
    <div className="fg-site">
      <SiteNav />
      <main className="fg-page">
        <div className="fg-wrap max-w-5xl">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="fg-eyebrow">Direct UPI Checkout</span>
              <h1 className="!mt-1 !text-[34px]">Pay via UPI</h1>
              <p className="m-0 text-[15px]" style={{ color: 'var(--muted)' }}>
                Zero gateway fees. Scan the QR or open any UPI app, then submit your UTR for bank verification.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link to="/studio" className="fg-btn">
                Back to Studio
              </Link>
            </div>
          </div>

          {!auth.session || auth.session.mode !== 'api' ? (
            <div className="fg-studio-card grid gap-4 p-8 text-center">
              <h2 className="!text-[22px]">Sign in to subscribe</h2>
              <p className="mx-auto max-w-md text-[14.5px]" style={{ color: 'var(--muted)' }}>
                Create your photographer account to start a 14-day Free Trial (1 event included) or pay for a plan via UPI.
              </p>
              <div className="flex justify-center gap-3">
                <Link to="/login" className="fg-btn pri">
                  Sign in / Create account
                </Link>
              </div>
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[1fr_1.15fr]">
              {/* Left: Plan + Coupon selector */}
              <div className="fg-studio-card grid content-start gap-4 p-6">
                <h2 className="!text-[19px]">1. Choose Plan</h2>
                <div className="grid gap-2.5">
                  {plans.map((p) => {
                    const selected = activePlan?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPlanId(p.id);
                          setCouponPreview(null);
                        }}
                        className="flex items-center justify-between rounded-2xl border p-3.5 text-left transition"
                        style={{
                          borderColor: selected ? 'var(--maroon)' : 'var(--line)',
                          background: selected ? 'var(--blush)' : 'var(--surface)',
                        }}
                      >
                        <div>
                          <div className="text-[14.5px] font-bold">{p.name}</div>
                          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                            {p.event_limit} events · {p.duration_days} days
                          </div>
                        </div>
                        <div className="text-[16px] font-extrabold" style={{ color: 'var(--maroon)' }}>
                          ₹{p.price_inr.toLocaleString('en-IN')}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="grid gap-2 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
                  <label className="text-[12.5px] font-semibold">Coupon code (optional)</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={couponCode}
                      onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                      placeholder="WELCOME10"
                      className="flex-1 rounded-xl border px-3 py-2 text-[13.5px]"
                      style={{ borderColor: 'var(--line)' }}
                    />
                    <button type="button" onClick={() => void handleApplyCoupon()} className="fg-btn !px-4 !py-2">
                      Apply
                    </button>
                  </div>
                </div>

                {activePlan && (
                  <div className="rounded-2xl p-4" style={{ background: 'var(--bg-soft)' }}>
                    <div className="flex justify-between text-[13.5px]">
                      <span>Plan Price</span>
                      <span>₹{activePlan.price_inr.toFixed(2)} INR</span>
                    </div>
                    {couponPreview && (
                      <div className="mt-1 flex justify-between text-[13px] text-emerald-700">
                        <span>Discount ({couponPreview.code})</span>
                        <span>- ₹{(couponPreview.discount_paise / 100).toFixed(2)} INR</span>
                      </div>
                    )}
                    <div className="mt-2 flex justify-between border-t pt-2 text-[16px] font-extrabold" style={{ borderColor: 'var(--line)' }}>
                      <span>Payable via UPI</span>
                      <span style={{ color: 'var(--maroon)' }}>
                        ₹{(couponPreview ? couponPreview.final_amount_inr : activePlan.price_inr).toFixed(2)} INR
                      </span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={busy || !activePlan}
                  onClick={() => void handleCreateCheckout()}
                  className="fg-btn pri w-full !py-3"
                >
                  {busy ? 'Generating UPI QR…' : 'Generate UPI Payment Link & QR'}
                </button>
              </div>

              {/* Right: Active UPI Payment + UTR submission */}
              <div className="fg-studio-card grid content-start gap-4 p-6">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="!text-[19px]">2. Scan QR & Submit UTR</h2>
                  {payment && (
                    <span className="rounded-full px-3 py-1 text-[11.5px] font-bold" style={{ background: 'var(--yellow)', color: 'var(--maroon-d)' }}>
                      {payment.status}
                    </span>
                  )}
                </div>

                {notice && (
                  <div className="rounded-xl px-3.5 py-2.5 text-[13px] font-semibold" style={{ background: '#ecfdf5', color: '#065f46' }}>
                    {notice}
                  </div>
                )}
                {error && (
                  <div className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-medium" style={{ background: '#fff1f2', color: '#9f1239' }}>
                    <AlertCircle size={16} className="mt-0.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {!payment ? (
                  <div className="rounded-2xl border border-dashed p-8 text-center text-[13.5px]" style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}>
                    Select a plan on the left and click &ldquo;Generate UPI Payment Link &amp; QR&rdquo; to view your live payment details.
                  </div>
                ) : (
                  <div className="grid gap-4">
                    <div className="flex flex-col items-center gap-3 rounded-2xl border p-5 text-center" style={{ borderColor: 'var(--line)' }}>
                      <div className="text-[28px] font-extrabold" style={{ color: 'var(--maroon)' }}>
                        ₹{payment.amount_inr.toFixed(2)} <span className="text-[14px] font-semibold">INR</span>
                      </div>
                      <img src={payment.qr_data_url} alt="UPI Payment QR" className="h-56 w-56 rounded-xl border p-2" style={{ borderColor: 'var(--line)' }} />
                      <div className="flex flex-wrap justify-center gap-2">
                        <a href={payment.upi_uri} className="fg-btn pri inline-flex items-center gap-1.5 !px-4 !py-2">
                          <ExternalLink size={15} />
                          Pay with UPI App
                        </a>
                        <button type="button" onClick={() => copyText(payment.upi_uri, 'UPI link')} className="fg-btn inline-flex items-center gap-1.5 !px-3.5 !py-2">
                          <Copy size={14} />
                          Copy Link
                        </button>
                        <button type="button" onClick={() => window.print()} className="fg-btn inline-flex items-center gap-1.5 !px-3.5 !py-2">
                          <Printer size={14} />
                          Print QR
                        </button>
                      </div>
                      <div className="grid w-full gap-1.5 rounded-xl p-3 text-left text-[12.5px]" style={{ background: 'var(--bg-soft)' }}>
                        <div className="flex items-center justify-between gap-2">
                          <span>UPI ID: <strong>{payment.payee_upi_id}</strong></span>
                          <button type="button" onClick={() => copyText(payment.payee_upi_id, 'UPI ID')} className="underline">Copy</button>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>Payment Ref: <strong>{payment.payment_ref}</strong></span>
                          <button type="button" onClick={() => copyText(payment.payment_ref, 'Payment Reference')} className="underline">Copy</button>
                        </div>
                        <div style={{ color: 'var(--muted)' }}>{payment.payment_instructions}</div>
                      </div>
                    </div>

                    {payment.status === 'PAID' ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4" style={{ background: '#ecfdf5', color: '#065f46' }}>
                        <div className="flex items-center gap-2 text-[13.5px] font-bold">
                          <CheckCircle2 size={18} />
                          Payment verified against bank credit. Subscription active!
                        </div>
                        {payment.invoice_id && (
                          <button
                            type="button"
                            onClick={() => void billingService.downloadCustomerInvoicePdf(auth.session!, payment.invoice_id!, payment.invoice_number || 'fluxget-invoice')}
                            className="fg-btn pri inline-flex items-center gap-1.5 !px-3.5 !py-2"
                          >
                            <Download size={14} />
                            Download Invoice PDF
                          </button>
                        )}
                      </div>
                    ) : payment.status === 'SUBMITTED_FOR_VERIFICATION' || payment.status === 'UNDER_REVIEW' ? (
                      <div className="flex items-start gap-2.5 rounded-2xl p-4 text-[13px]" style={{ background: '#fffbeb', color: '#92400e' }}>
                        <Clock size={18} className="mt-0.5 shrink-0" />
                        <div>
                          <div className="font-bold">UTR {payment.submitted_utr} submitted — awaiting bank verification</div>
                          <div>Your subscription will activate as soon as an administrator verifies the credit in bank settlement records.</div>
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={(e) => void handleSubmitUtr(e)} className="grid gap-3 rounded-2xl border p-4" style={{ borderColor: 'var(--line)' }}>
                        <div className="flex items-center gap-2 text-[13.5px] font-bold">
                          <ShieldCheck size={16} style={{ color: 'var(--maroon)' }} />
                          Already paid? Submit your UTR / Transaction Reference
                        </div>
                        <input
                          type="text"
                          required
                          minLength={8}
                          maxLength={32}
                          value={utr}
                          onChange={(e) => setUtr(e.target.value.toUpperCase())}
                          placeholder="e.g. 418912345678 (12-digit UTR)"
                          className="rounded-xl border px-3 py-2 text-[13.5px]"
                          style={{ borderColor: 'var(--line)' }}
                        />
                        <input
                          type="text"
                          value={payerNote}
                          onChange={(e) => setPayerNote(e.target.value)}
                          placeholder="Optional note (payer app / name)"
                          className="rounded-xl border px-3 py-2 text-[13px]"
                          style={{ borderColor: 'var(--line)' }}
                        />
                        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-[12.5px]" style={{ borderColor: 'var(--line)' }}>
                          <Upload size={15} />
                          <span>{evidenceFile ? evidenceFile.filename : 'Attach payment screenshot (optional, max 2 MB)'}</span>
                          <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => handleEvidenceSelect(e.target.files?.[0] ?? null)} />
                        </label>
                        <button type="submit" disabled={busy} className="fg-btn pri !py-2.5">
                          {busy ? 'Submitting…' : 'Submit UTR for Verification'}
                        </button>
                      </form>
                    )}
                  </div>
                )}

                {history.length > 0 && (
                  <div className="mt-2 border-t pt-4" style={{ borderColor: 'var(--line)' }}>
                    <h3 className="mb-2 text-[14px] font-bold">Your Recent Payment Requests</h3>
                    <div className="grid gap-2 text-[12.5px]">
                      {history.slice(0, 6).map((item) => (
                        <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2" style={{ borderColor: 'var(--line)' }}>
                          <div>
                            <strong>{item.payment_ref}</strong> · ₹{(Number(item.expected_amount_paise) / 100).toFixed(2)}
                            <span className="ml-2 font-semibold">{item.status}</span>
                          </div>
                          <div className="flex gap-2">
                            <button type="button" onClick={() => navigate(`/checkout/${item.id}`)} className="underline">
                              Open
                            </button>
                            {item.invoice_id && (
                              <button
                                type="button"
                                onClick={() => void billingService.downloadCustomerInvoicePdf(auth.session!, item.invoice_id!, item.invoice_number || 'invoice')}
                                className="underline"
                              >
                                PDF
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
