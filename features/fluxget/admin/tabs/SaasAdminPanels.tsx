import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Download, RefreshCw, Search, ShieldCheck, Upload } from 'lucide-react';
import { sizeOf } from '../../shared/utils/format.ts';
import { broadcastSubscriptionSync } from '../../studio/services/billingService.ts';
import { saasAdminApi, type AdminSectionId } from '../services/saasAdminApi.ts';
import { AlbumExpiryTab } from './AlbumExpiryTab.tsx';

function inrFromPaise(paise: unknown): string {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function SaasAdminPanels({
  section,
  onToast,
}: {
  section: AdminSectionId;
  onToast: (msg: string) => void;
}) {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Interactive form states
  const [searchQ, setSearchQ] = useState('');
  const [customerFilter, setCustomerFilter] = useState('all');
  const [customerPage, setCustomerPage] = useState(0);
  const [customerDetail, setCustomerDetail] = useState<Record<string, unknown> | null>(null);
  const [activationForm, setActivationForm] = useState<{
    photographer_id: string;
    customer_label: string;
    request_id?: string;
    plan_id: string;
    amount_inr: string;
    payment_method: 'UPI' | 'Bank Transfer' | 'Cash' | 'Other';
    transaction_ref: string;
    payment_date: string;
    admin_note: string;
    override_reason: string;
  } | null>(null);
  const [activationBusy, setActivationBusy] = useState(false);
  const [nowMs] = useState(() => Date.now());
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [newUserForm, setNewUserForm] = useState({ full_name: '', email: '', password: '', plan_id: '' });
  const [assignPlanPick, setAssignPlanPick] = useState<Record<string, string>>({});
  const [newPlanForm, setNewPlanForm] = useState({
    name: '',
    slug: '',
    billing_period: 'month' as 'day' | 'month' | 'year',
    price_inr: '499',
    duration_days: '30',
    event_limit: '5',
    media_limit: '2500',
    storage_gb: '50',
  });
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [editPlanForm, setEditPlanForm] = useState({ price_inr: '', duration_days: '', event_limit: '', media_limit: '' });
  const [rejectReasonInput, setRejectReasonInput] = useState<Record<string, string>>({});
  const [manualTxn, setManualTxn] = useState({ bank_reference: '', utr: '', amount_inr: '', txn_date: new Date().toISOString().slice(0, 10), narration: '' });
  const [csvText, setCsvText] = useState('');
  const [csvFilename, setCsvFilename] = useState('statement.csv');
  const [csvPreview, setCsvPreview] = useState<{ headers: string[]; mapping: Record<string, string>; preview_rows: Array<Record<string, unknown>> } | null>(null);
  const [manualInvForm, setManualInvForm] = useState(() => ({
    photographer_id: '',
    plan_name: 'Standard',
    description: 'Standard Album Plan',
    duration_label: '1 Month',
    amount_inr: '399',
    status: 'PAID' as 'PAID' | 'PENDING',
    due_date: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
    upi_id: '',
  }));
  const [manualInvBusy, setManualInvBusy] = useState(false);
  const [confirmDeleteInvId, setConfirmDeleteInvId] = useState<string | null>(null);
  const [couponForm, setCouponForm] = useState({ code: '', discount_type: 'percent', discount_value: '20', description: '' });
  const [refundConfirm, setRefundConfirm] = useState<Record<string, { ref: string; date: string }>>({});
  const [upiForm, setUpiForm] = useState({
    upi_id: '',
    payee_name: 'FLUXGET',
    business_name: 'FLUXGET Studio SaaS',
    business_address: '',
    tax_label: '',
    payment_instructions: '',
    payments_enabled: false,
    bank_terms_acknowledged: false,
  });

  const fetchSection = useCallback(async (): Promise<Record<string, unknown>> => {
    if (section === 'album-expiry') return {};
    if (section === 'overview') return saasAdminApi.getOverview();
    if (section === 'revenue') return saasAdminApi.getRevenue();
    if (section === 'payments') {
      const [pay, pl] = await Promise.all([saasAdminApi.getPayments(), saasAdminApi.getPlans()]);
      return { items: pay.items, plans: pl.items };
    }
    if (section === 'payment-reconciliation') return saasAdminApi.getReconciliation();
    if (section === 'subscriptions') return saasAdminApi.getSubscriptions();
    if (section === 'plans') return saasAdminApi.getPlans();
    if (section === 'customers') {
      const [custs, pl] = await Promise.all([
        saasAdminApi.getCustomers(searchQ, customerFilter, 25, customerPage * 25),
        saasAdminApi.getPlans(),
      ]);
      return { items: custs.items, total: custs.total ?? custs.items.length, plans: pl.items };
    }
    if (section === 'storage') return saasAdminApi.getStorage();
    if (section === 'coupons') return saasAdminApi.getCoupons();
    if (section === 'invoices') {
      const [invs, custs] = await Promise.all([
        saasAdminApi.getInvoices(),
        saasAdminApi.getCustomers('', 'all', 100, 0),
      ]);
      return { items: invs.items, customers: custs.items };
    }
    if (section === 'refunds') return saasAdminApi.getRefunds();
    if (section === 'payment-settings') return saasAdminApi.getPaymentSettings();
    return saasAdminApi.getAuditLogs();
  }, [section, searchQ, customerFilter, customerPage]);

  const applySectionData = useCallback(
    (res: Record<string, unknown>) => {
      setData(res);
      if (section === 'payment-settings') {
        const s = res.settings as Record<string, unknown> | undefined;
        if (s) {
          setUpiForm({
            upi_id: String(s.upi_id ?? ''),
            payee_name: String(s.payee_name ?? 'FLUXGET'),
            business_name: String(s.business_name ?? 'FLUXGET Studio SaaS'),
            business_address: String(s.business_address ?? ''),
            tax_label: String(s.tax_label ?? ''),
            payment_instructions: String(s.payment_instructions ?? ''),
            payments_enabled: Boolean(s.payments_enabled),
            bank_terms_acknowledged: Boolean(s.bank_terms_acknowledged),
          });
        }
      }
    },
    [section],
  );

  const load = useCallback(async () => {
    if (section === 'album-expiry') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      applySectionData(await fetchSection());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data');
    } finally {
      setLoading(false);
    }
  }, [applySectionData, fetchSection, section]);

  useEffect(() => {
    let active = true;
    fetchSection()
      .then((res) => {
        if (!active) return;
        setError(null);
        applySectionData(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load admin data');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applySectionData, fetchSection, section]);

  if (section === 'album-expiry') {
    return <AlbumExpiryTab onToast={onToast} />;
  }

  if (loading && !data) {
    return <div className="fx-pane p-8 text-center text-[13.5px]">Loading…</div>;
  }
  if (error) {
    return (
      <div className="fx-pane p-5 text-[13.5px]" style={{ color: '#9f1239' }}>
        {error}
      </div>
    );
  }
  if (!data) return null;

  if (section === 'overview') {
    const cards = [
      ['Total Customers', String(data.registered_customers ?? 0)],
      ['Active Free Trials', String(data.active_trials ?? 0)],
      ['Expired Trials', String(data.expired_subscriptions ?? 0)],
      ['Active Paid Plans', String(data.active_subscriptions ?? 0)],
      ['Mini Subscribers', String(data.mini_subscribers ?? 0)],
      ['Standard Subscribers', String(data.standard_subscribers ?? 0)],
      ['Premium Subscribers', String(data.premium_subscribers ?? 0)],
      ['Expiring Soon (5d)', String(data.expiring_soon ?? 0)],
      ['Pending Plan Requests', String(data.pending_plan_requests ?? data.pending_payment_verifications ?? 0)],
      ['Active Accounts', String(data.total_active_customers ?? data.registered_customers ?? 0)],
    ];
    const recent = (data.recent_activities as Array<Record<string, unknown>>) ?? [];
    return (
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {cards.map(([label, val]) => (
            <div key={label} className="fx-pane p-4">
              <div className="fx-m text-[12px]">{label}</div>
              <div className="mt-1 text-[22px] font-extrabold">{val}</div>
            </div>
          ))}
        </div>
        <div className="fx-pane p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-bold">Recent Business Activity</h2>
            <button type="button" onClick={() => void load()} className="fx-btn fx-sm inline-flex items-center gap-1">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          <div className="grid gap-2 text-[12.5px]">
            {recent.map((r) => (
              <div key={String(r.id)} className="flex flex-wrap justify-between gap-2 border-b pb-1.5" style={{ borderColor: 'var(--line)' }}>
                <span><strong className="capitalize">{String(r.action).replace(/\./g, ' ')}</strong> · {String(r.actor_email || r.actor_role)}</span>
                <span className="fx-m">{String(r.created_at).slice(0, 19).replace('T', ' ')}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (section === 'revenue') {
    const collected = (data.collected as Record<string, unknown>) ?? {};
    const recurring = (data.recurring_estimate as Record<string, unknown>) ?? {};
    const pipeline = (data.pipeline as Record<string, unknown>) ?? {};
    const subs = (data.subscriptions as Record<string, unknown>) ?? {};
    const byPlan = (data.revenue_by_plan as Array<Record<string, unknown>>) ?? [];
    const byMonth = (data.revenue_by_month as Array<Record<string, unknown>>) ?? [];
    return (
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="fx-pane p-4">
            <div className="fx-m text-[12px]">Gross Verified Revenue</div>
            <div className="mt-1 text-[22px] font-extrabold">{inrFromPaise(collected.gross_verified_revenue_paise)}</div>
          </div>
          <div className="fx-pane p-4">
            <div className="fx-m text-[12px]">Net Collected (After Refunds)</div>
            <div className="mt-1 text-[22px] font-extrabold text-emerald-700">{inrFromPaise(collected.net_collected_revenue_paise)}</div>
          </div>
          <div className="fx-pane p-4">
            <div className="fx-m text-[12px]">Estimated MRR / ARR</div>
            <div className="mt-1 text-[18px] font-extrabold">
              {inrFromPaise(recurring.estimated_mrr_paise)} / {inrFromPaise(recurring.estimated_arr_paise)}
            </div>
          </div>
          <div className="fx-pane p-4">
            <div className="fx-m text-[12px]">Pending / Rejected (Excluded)</div>
            <div className="mt-1 text-[16px] font-bold">
              {inrFromPaise(pipeline.pending_verification_paise)} ({String(pipeline.pending_verification_count ?? 0)}) · Rejects: {String(pipeline.rejected_count ?? 0)}
            </div>
          </div>
        </div>
        <div className="fx-pane p-4 text-[12.5px]">
          <strong>Subscriptions:</strong> Active {String(subs.active ?? 0)} · Trial {String(subs.trial ?? 0)} · Expired {String(subs.expired ?? 0)} · Cancelled {String(subs.cancelled ?? 0)} · Trial conversions: {String(subs.trial_conversions ?? 0)}
          <div className="fx-m mt-1">{String(collected.note || '')}</div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="fx-pane p-4">
            <h3 className="mb-2 text-[14px] font-bold">Revenue by Plan</h3>
            {byPlan.map((p) => (
              <div key={String(p.plan_id)} className="flex justify-between border-b py-1.5 text-[13px]" style={{ borderColor: 'var(--line)' }}>
                <span>{String(p.plan_name)} ({String(p.count)} paid)</span>
                <strong>{inrFromPaise(p.gross_paise)}</strong>
              </div>
            ))}
          </div>
          <div className="fx-pane p-4">
            <h3 className="mb-2 text-[14px] font-bold">Revenue by Month</h3>
            {byMonth.map((m) => (
              <div key={String(m.month)} className="flex justify-between border-b py-1.5 text-[13px]" style={{ borderColor: 'var(--line)' }}>
                <span>{String(m.month)} ({String(m.count)} paid)</span>
                <strong>{inrFromPaise(m.gross_paise)}</strong>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (section === 'payments') {
    const items = (data.items as Array<Record<string, unknown>>) ?? [];
    const statusLabel = (s: string) => {
      if (s === 'PENDING_PAYMENT') return 'Awaiting Payment';
      if (s === 'UNDER_REVIEW' || s === 'SUBMITTED_FOR_VERIFICATION') return 'Payment Received';
      if (s === 'VERIFIED' || s === 'PAID') return 'Activated';
      if (s === 'REJECTED') return 'Rejected';
      if (s === 'CANCELLED') return 'Cancelled';
      return s;
    };
    const submitActivation = (mode: 'payment_received' | 'verify_and_activate') => {
      if (!activationForm || activationBusy) return;
      setActivationBusy(true);
      void saasAdminApi
        .activateCustomerPlan(activationForm.photographer_id, {
          plan_id: activationForm.plan_id,
          amount_inr: Number(activationForm.amount_inr || 0),
          payment_method: activationForm.payment_method,
          transaction_ref: activationForm.transaction_ref.trim() || undefined,
          payment_date: activationForm.payment_date,
          admin_note: activationForm.admin_note.trim() || undefined,
          override_reason: activationForm.override_reason.trim() || undefined,
          request_id: activationForm.request_id,
          mode,
        })
        .then((res) => {
          const ent = (res as { entitlement?: { plan?: { name?: string }; subscription?: { status?: string } } })?.entitlement;
          if (mode === 'verify_and_activate') {
            if (!ent?.plan || ent.subscription?.status !== 'ACTIVE') {
              onToast('The plan could not be activated. No subscription changes were made.');
              return;
            }
            broadcastSubscriptionSync();
            onToast(`${ent.plan.name ?? 'Selected'} plan activated successfully.`);
          } else {
            onToast('Saved as Payment Received (awaiting activation).');
          }
          setActivationForm(null);
          void load();
        })
        .catch(() => onToast('The plan could not be activated. No subscription changes were made.'))
        .finally(() => setActivationBusy(false));
    };

    return (
      <div className="grid gap-4">
        {activationForm && (
          <div className="fx-pane grid gap-3 p-5">
            <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--line)' }}>
              <div>
                <h3 className="text-[15px] font-bold">Manual Payment &amp; Plan Activation</h3>
                <div className="fx-m text-[12px]">Customer: {activationForm.customer_label}</div>
              </div>
              <button type="button" className="fx-btn fx-sm" onClick={() => setActivationForm(null)}>Close</button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="grid gap-1 text-[12px]">
                <span className="font-semibold">Selected Plan</span>
                <select
                  className="fx-in"
                  value={activationForm.plan_id}
                  onChange={(e) => {
                    const nextSlug = e.target.value;
                    const defaultAmt = nextSlug === 'mini-monthly' ? '199' : nextSlug === 'standard-monthly' ? '399' : '599';
                    setActivationForm((f) => (f ? { ...f, plan_id: nextSlug, amount_inr: defaultAmt } : f));
                  }}
                >
                  <option value="mini-monthly">Mini — ₹199/month (7d retention)</option>
                  <option value="standard-monthly">Standard — ₹399/month (15d retention)</option>
                  <option value="premium-monthly">Premium — ₹599/month (30d retention)</option>
                </select>
              </label>
              <label className="grid gap-1 text-[12px]">
                <span className="font-semibold">Amount Received (₹)</span>
                <input
                  type="number"
                  min="0"
                  className="fx-in"
                  value={activationForm.amount_inr}
                  onChange={(e) => setActivationForm((f) => (f ? { ...f, amount_inr: e.target.value } : f))}
                />
              </label>
              <label className="grid gap-1 text-[12px]">
                <span className="font-semibold">Payment Method</span>
                <select
                  className="fx-in"
                  value={activationForm.payment_method}
                  onChange={(e) =>
                    setActivationForm((f) =>
                      f ? { ...f, payment_method: e.target.value as 'UPI' | 'Bank Transfer' | 'Cash' | 'Other' } : f,
                    )
                  }
                >
                  <option value="UPI">UPI</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cash">Cash</option>
                  <option value="Other">Other</option>
                </select>
              </label>
              <label className="grid gap-1 text-[12px]">
                <span className="font-semibold">Transaction Reference</span>
                <input
                  className="fx-in"
                  placeholder="Optional for cash"
                  value={activationForm.transaction_ref}
                  onChange={(e) => setActivationForm((f) => (f ? { ...f, transaction_ref: e.target.value } : f))}
                />
              </label>
              <label className="grid gap-1 text-[12px]">
                <span className="font-semibold">Payment Date</span>
                <input
                  type="date"
                  className="fx-in"
                  value={activationForm.payment_date}
                  onChange={(e) => setActivationForm((f) => (f ? { ...f, payment_date: e.target.value } : f))}
                />
              </label>
              <label className="grid gap-1 text-[12px]">
                <span className="font-semibold">Override Reason (if custom amount)</span>
                <input
                  className="fx-in"
                  placeholder="Optional discount / override note"
                  value={activationForm.override_reason}
                  onChange={(e) => setActivationForm((f) => (f ? { ...f, override_reason: e.target.value } : f))}
                />
              </label>
            </div>
            <label className="grid gap-1 text-[12px]">
              <span className="font-semibold">Admin Note</span>
              <input
                className="fx-in"
                placeholder="Internal note for payment verification"
                value={activationForm.admin_note}
                onChange={(e) => setActivationForm((f) => (f ? { ...f, admin_note: e.target.value } : f))}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={activationBusy}
                onClick={() => submitActivation('payment_received')}
                className="fx-btn"
              >
                Save as Payment Received
              </button>
              <button
                type="button"
                disabled={activationBusy}
                onClick={() => submitActivation('verify_and_activate')}
                className="fx-btn"
                style={{ background: '#790D32', borderColor: '#790D32', color: '#FFFFFF' }}
              >
                {activationBusy ? 'Activating…' : 'Verify Payment & Activate Plan'}
              </button>
            </div>
          </div>
        )}

        <div className="fx-pane p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[16px] font-bold">Plan Requests &amp; Payments</h2>
            <button type="button" onClick={() => void load()} className="fx-btn fx-sm">Refresh</button>
          </div>
          <div className="grid gap-3">
            {items.map((p) => {
              const id = String(p.id);
              const statusStr = String(p.status);
              const canActivate = statusStr === 'PENDING_PAYMENT' || statusStr === 'SUBMITTED_FOR_VERIFICATION' || statusStr === 'UNDER_REVIEW';
              return (
                <div key={id} className="rounded-xl border p-3 text-[13px]" style={{ borderColor: 'var(--line)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                    <span>{String(p.customer_name || p.customer_email || 'Customer')} ({String(p.customer_email || '')}) · {String(p.plan_name || 'Plan')}</span>
                    <span>{inrFromPaise(p.expected_amount_paise)} · {statusLabel(statusStr)}</span>
                  </div>
                  <div className="fx-m mt-1 text-[12px]">
                    Ref: <strong>{String(p.payment_ref)}</strong> · Requested: {String(p.created_at).slice(0, 10)} · Txn Ref: <strong>{String(p.submitted_utr || '—')}</strong>
                  </div>
                  {canActivate && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="fx-btn fx-sm"
                        style={{ background: '#790D32', borderColor: '#790D32', color: '#FFFFFF' }}
                        onClick={() =>
                          setActivationForm({
                            photographer_id: String(p.photographer_id),
                            customer_label: `${String(p.customer_name || '')} (${String(p.customer_email || '')})`,
                            request_id: id,
                            plan_id: String(p.plan_id || 'standard-monthly'),
                            amount_inr: String(Math.round(Number(p.expected_amount_paise || 39900) / 100)),
                            payment_method: 'UPI',
                            transaction_ref: String(p.submitted_utr || ''),
                            payment_date: new Date().toISOString().slice(0, 10),
                            admin_note: '',
                            override_reason: '',
                          })
                        }
                      >
                        Activate Plan
                      </button>
                      <input
                        type="text"
                        placeholder="Rejection reason"
                        value={rejectReasonInput[id] ?? ''}
                        onChange={(e) => setRejectReasonInput((prev) => ({ ...prev, [id]: e.target.value }))}
                        className="fx-in !w-44 !py-1.5 !text-[12.5px]"
                      />
                      <button
                        type="button"
                        className="fx-btn fx-sm"
                        onClick={() =>
                          void saasAdminApi
                            .rejectPayment(id, rejectReasonInput[id] || 'Payment not verified')
                            .then(() => { onToast('Plan request rejected'); void load(); })
                            .catch((err) => onToast(err instanceof Error ? err.message : 'Could not reject request'))
                        }
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {items.length === 0 && (
              <p className="fx-m text-[13px]">No plan requests or payments recorded yet.</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (section === 'payment-reconciliation') {
    const items = (data.items as Array<Record<string, unknown>>) ?? [];
    const handleAddManual = async (e: FormEvent) => {
      e.preventDefault();
      try {
        await saasAdminApi.addManualTxn({
          bank_reference: manualTxn.bank_reference,
          utr: manualTxn.utr || undefined,
          amount_paise: Math.round(Number(manualTxn.amount_inr || 0) * 100),
          txn_date: manualTxn.txn_date,
          narration: manualTxn.narration || undefined,
        });
        onToast('Bank transaction recorded');
        setManualTxn({ bank_reference: '', utr: '', amount_inr: '', txn_date: new Date().toISOString().slice(0, 10), narration: '' });
        void load();
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed');
      }
    };
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={(e) => void handleAddManual(e)} className="fx-pane grid content-start gap-2.5 p-4">
          <h3 className="text-[15px] font-bold">Manual Bank Credit Entry</h3>
          <input required placeholder="Bank Reference / RRN" className="fx-in" value={manualTxn.bank_reference} onChange={(e) => setManualTxn((p) => ({ ...p, bank_reference: e.target.value }))} />
          <input placeholder="UTR (optional)" className="fx-in" value={manualTxn.utr} onChange={(e) => setManualTxn((p) => ({ ...p, utr: e.target.value }))} />
          <input required type="number" step="0.01" placeholder="Amount in INR (e.g. 799)" className="fx-in" value={manualTxn.amount_inr} onChange={(e) => setManualTxn((p) => ({ ...p, amount_inr: e.target.value }))} />
          <input required type="date" className="fx-in" value={manualTxn.txn_date} onChange={(e) => setManualTxn((p) => ({ ...p, txn_date: e.target.value }))} />
          <input placeholder="Narration" className="fx-in" value={manualTxn.narration} onChange={(e) => setManualTxn((p) => ({ ...p, narration: e.target.value }))} />
          <button type="submit" className="fx-btn">Record Bank Transaction</button>
        </form>

        <div className="fx-pane grid content-start gap-2.5 p-4">
          <h3 className="text-[15px] font-bold">Import Bank Statement CSV</h3>
          <p className="fx-m m-0 text-[12px]">Formula-injection guarded. Preview columns &amp; candidate matches before committing.</p>
          <label className="fx-btn inline-flex cursor-pointer items-center gap-1.5">
            <Upload size={14} /> Choose CSV file ({csvFilename})
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setCsvFilename(file.name);
                void file.text().then(setCsvText);
              }}
            />
          </label>
          <textarea rows={4} placeholder="Or paste CSV lines (Date,Reference,Amount,Narration)" className="fx-in text-[12px]" value={csvText} onChange={(e) => setCsvText(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="fx-btn fx-sm"
              onClick={() => void saasAdminApi.previewCsv(csvText).then(setCsvPreview).catch((err) => onToast(err instanceof Error ? err.message : 'Preview failed'))}
            >
              Preview CSV
            </button>
            {csvPreview && (
              <button
                type="button"
                className="fx-btn fx-sm"
                onClick={() =>
                  void saasAdminApi
                    .importCsv(csvFilename, csvText, csvPreview.mapping)
                    .then(() => { onToast('CSV batch imported'); setCsvPreview(null); void load(); })
                    .catch((err) => onToast(err instanceof Error ? err.message : 'Import failed'))
                }
              >
                Commit Import ({csvPreview.preview_rows.length} previewed)
              </button>
            )}
          </div>
          {csvPreview && (
            <div className="max-h-40 overflow-auto rounded-lg border p-2 text-[11.5px]" style={{ borderColor: 'var(--line)' }}>
              {csvPreview.preview_rows.slice(0, 8).map((r) => (
                <div key={String(r.row_index)}>#{String(r.row_index)} · {String(r.txn_date)} · {String(r.bank_reference)} · {inrFromPaise(r.amount_paise)}</div>
              ))}
            </div>
          )}
        </div>

        <div className="fx-pane p-4 lg:col-span-2">
          <h3 className="mb-2 text-[14px] font-bold">Bank Transactions ({items.length})</h3>
          <div className="grid gap-1.5 text-[12.5px]">
            {items.map((t) => (
              <div key={String(t.id)} className="flex flex-wrap justify-between border-b py-1.5" style={{ borderColor: 'var(--line)' }}>
                <span><strong>{String(t.bank_reference)}</strong> {t.utr ? `(UTR ${String(t.utr)})` : ''} · {String(t.txn_date)} · [{String(t.status)}]</span>
                <strong>{inrFromPaise(t.amount_paise)}</strong>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (section === 'payment-settings') {
    const saveSettings = async (e: FormEvent) => {
      e.preventDefault();
      try {
        await saasAdminApi.updatePaymentSettings(upiForm);
        onToast('Personal UPI settings saved');
        void load();
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Save failed');
      }
    };
    return (
      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <form onSubmit={(e) => void saveSettings(e)} className="fx-pane grid gap-3 p-5">
          <div className="flex items-center gap-2 text-[16px] font-bold">
            <ShieldCheck size={18} /> Personal UPI Collection Settings (Superadmin Only)
          </div>
          <div className="flex items-start gap-2 rounded-xl border p-3 text-[12.5px]" style={{ borderColor: '#f59e0b', background: '#fffbeb', color: '#92400e' }}>
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>{String(data.bank_warning ?? '')}</span>
          </div>
          <label className="grid gap-1 text-[12.5px]">
            <span className="font-semibold">Personal UPI ID / VPA</span>
            <input className="fx-in" placeholder="yourname@okaxis" value={upiForm.upi_id} onChange={(e) => setUpiForm((p) => ({ ...p, upi_id: e.target.value }))} />
          </label>
          <label className="grid gap-1 text-[12.5px]">
            <span className="font-semibold">Payee Display Name</span>
            <input className="fx-in" value={upiForm.payee_name} onChange={(e) => setUpiForm((p) => ({ ...p, payee_name: e.target.value }))} />
          </label>
          <label className="grid gap-1 text-[12.5px]">
            <span className="font-semibold">Business Name (for PDF Invoices)</span>
            <input className="fx-in" value={upiForm.business_name} onChange={(e) => setUpiForm((p) => ({ ...p, business_name: e.target.value }))} />
          </label>
          <label className="grid gap-1 text-[12.5px]">
            <span className="font-semibold">Payment Instructions</span>
            <textarea rows={2} className="fx-in" value={upiForm.payment_instructions} onChange={(e) => setUpiForm((p) => ({ ...p, payment_instructions: e.target.value }))} />
          </label>
          <label className="flex items-center gap-2 text-[12.5px]">
            <input type="checkbox" checked={upiForm.bank_terms_acknowledged} onChange={(e) => setUpiForm((p) => ({ ...p, bank_terms_acknowledged: e.target.checked }))} />
            I confirm I checked bank &amp; commercial collection suitability for my personal UPI account.
          </label>
          <label className="flex items-center gap-2 text-[12.5px] font-semibold">
            <input type="checkbox" checked={upiForm.payments_enabled} onChange={(e) => setUpiForm((p) => ({ ...p, payments_enabled: e.target.checked }))} />
            Enable live UPI subscription collection (INR)
          </label>
          <button type="submit" className="fx-btn">Save UPI Settings</button>
        </form>
        <div className="fx-pane flex flex-col items-center justify-center gap-3 p-5 text-center">
          <h3 className="text-[14px] font-bold">Test UPI QR Preview</h3>
          {data.preview_qr_data_url ? (
            <>
              <img src={String(data.preview_qr_data_url)} alt="Preview UPI QR" className="h-48 w-48 rounded-xl border p-2" />
              <code className="max-w-full break-all text-[11px]">{String(data.preview_uri || '')}</code>
            </>
          ) : (
            <p className="fx-m text-[12.5px]">Save a valid UPI VPA to preview test QR generation.</p>
          )}
        </div>
      </div>
    );
  }

  if (section === 'customers') {
    const items = (data.items as Array<Record<string, unknown>>) ?? [];
    const planOptions = (data.plans as Array<Record<string, unknown>>) ?? [];
    const handleCreateUser = (e: FormEvent) => {
      e.preventDefault();
      void saasAdminApi
        .createUser({
          full_name: newUserForm.full_name.trim(),
          email: newUserForm.email.trim(),
          password: newUserForm.password,
          ...(newUserForm.plan_id ? { plan_id: newUserForm.plan_id } : {}),
        })
        .then(() => {
          onToast('User account created');
          setNewUserForm({ full_name: '', email: '', password: '', plan_id: '' });
          void load();
        })
        .catch((err) => onToast(err instanceof Error ? err.message : 'User creation failed'));
    };
    return (
      <div className="grid gap-4">
        <form onSubmit={handleCreateUser} className="fx-pane grid gap-3 p-4">
          <h3 className="text-[15px] font-bold">Create User Account</h3>
          <div className="grid gap-2 md:grid-cols-4">
            <input className="fx-in" placeholder="Full / Studio name" required value={newUserForm.full_name} onChange={(e) => setNewUserForm((f) => ({ ...f, full_name: e.target.value }))} />
            <input className="fx-in" type="email" placeholder="Email address" required value={newUserForm.email} onChange={(e) => setNewUserForm((f) => ({ ...f, email: e.target.value }))} />
            <input className="fx-in" type="password" placeholder="Password (min 8 chars)" minLength={8} required value={newUserForm.password} onChange={(e) => setNewUserForm((f) => ({ ...f, password: e.target.value }))} />
            <select className="fx-in" value={newUserForm.plan_id} onChange={(e) => setNewUserForm((f) => ({ ...f, plan_id: e.target.value }))}>
              <option value="">No initial plan</option>
              {planOptions.map((pl) => (
                <option key={String(pl.id)} value={String(pl.id)}>
                  {String(pl.name)} ({inrFromPaise(pl.price_paise)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <button type="submit" className="fx-btn">Create User</button>
          </div>
        </form>
        <div className="fx-pane grid gap-3 p-3">
          <div className="flex flex-wrap gap-2">
            <input
              className="fx-in flex-1"
              placeholder="Search customers by name or email…"
              value={searchQ}
              onChange={(e) => {
                setSearchQ(e.target.value);
                setCustomerPage(0);
              }}
            />
            <button type="button" onClick={() => void load()} className="fx-btn inline-flex items-center gap-1.5">
              <Search size={14} /> Search
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              ['all', 'All'],
              ['trial_active', 'Trial Active'],
              ['trial_expired', 'Trial Expired'],
              ['mini', 'Mini'],
              ['standard', 'Standard'],
              ['premium', 'Premium'],
              ['payment_pending', 'Payment Pending'],
              ['expiring_soon', 'Expiring Soon'],
              ['inactive', 'Inactive'],
            ].map(([fid, flabel]) => (
              <button
                key={fid}
                type="button"
                onClick={() => {
                  setCustomerFilter(fid);
                  setCustomerPage(0);
                }}
                className="fx-btn fx-sm"
                style={
                  customerFilter === fid
                    ? { background: '#790D32', borderColor: '#790D32', color: '#FFFFFF' }
                    : undefined
                }
              >
                {flabel}
              </button>
            ))}
          </div>
        </div>
        <div className="fx-pane grid gap-2 p-4 text-[13px]">
          {items.map((c) => {
            const cid = String(c.id);
            const selectedPlanId = assignPlanPick[cid] ?? '';
            return (
              <div key={cid} className="flex flex-wrap items-center justify-between gap-2 border-b py-2" style={{ borderColor: 'var(--line)' }}>
                <div>
                  <strong>{String(c.display_name || c.full_name || 'Customer')}</strong> ({String(c.email)})
                  <div className="fx-m text-[12px]">
                    Plan: <strong>{String(c.plan_name || 'None')}</strong> [{String(c.subscription_status || 'none')}]
                    {c.current_period_end ? ` · Expires ${String(c.current_period_end).slice(0, 10)}` : ''}
                    {` · Albums: ${String(c.event_count ?? 0)} · Joined: ${String(c.created_at ?? '').slice(0, 10)}`}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="fx-in !py-1 !text-[12px]"
                    value={selectedPlanId}
                    onChange={(e) => setAssignPlanPick((p) => ({ ...p, [cid]: e.target.value }))}
                  >
                    <option value="">Grant plan…</option>
                    {planOptions.map((pl) => (
                      <option key={String(pl.id)} value={String(pl.id)}>
                        {String(pl.name)}
                      </option>
                    ))}
                  </select>
                  {selectedPlanId && (
                    <button
                      type="button"
                      className="fx-btn fx-sm"
                      onClick={() =>
                        void saasAdminApi
                          .assignCustomerPlan(cid, selectedPlanId)
                          .then((res) => {
                            const ent = (res as { entitlement?: { plan?: { name?: string }; subscription?: { status?: string } } })?.entitlement;
                            if (!ent?.plan || (ent.subscription?.status !== 'ACTIVE' && ent.subscription?.status !== 'TRIAL')) {
                              onToast('The plan could not be activated. No subscription changes were made.');
                              return;
                            }
                            broadcastSubscriptionSync();
                            onToast(`${ent.plan.name ?? 'Selected'} plan activated successfully.`);
                            setAssignPlanPick((p) => ({ ...p, [cid]: '' }));
                            void load();
                          })
                          .catch(() => onToast('The plan could not be activated. No subscription changes were made.'))
                      }
                    >
                      Apply
                    </button>
                  )}
                  <button type="button" className="fx-btn fx-sm" onClick={() => void saasAdminApi.getCustomerDetail(cid).then(setCustomerDetail)}>Details</button>
                  <button
                    type="button"
                    className="fx-btn fx-sm"
                    onClick={() =>
                      void saasAdminApi
                        .setCustomerStatus(cid, c.status === 'active' ? 'suspended' : 'active', 'Admin console toggle')
                        .then(() => { onToast(c.status === 'active' ? 'Account suspended' : 'Account restored'); void load(); })
                        .catch((err) => onToast(err instanceof Error ? err.message : 'Status update failed'))
                    }
                  >
                    {c.status === 'active' ? 'Suspend' : 'Restore'}
                  </button>
                  {confirmDeleteUserId === cid ? (
                    <>
                      <button
                        type="button"
                        className="fx-btn fx-sm"
                        style={{ borderColor: '#dc2626', color: '#dc2626' }}
                        onClick={() =>
                          void saasAdminApi
                            .deleteCustomer(cid)
                            .then(() => {
                              setConfirmDeleteUserId(null);
                              if ((customerDetail?.customer as Record<string, unknown> | undefined)?.id === cid) {
                                setCustomerDetail(null);
                              }
                              onToast('Customer removed');
                              void load();
                            })
                            .catch((err) => onToast(err instanceof Error ? err.message : 'Could not remove customer'))
                        }
                      >
                        Confirm Delete
                      </button>
                      <button type="button" className="fx-btn fx-sm" onClick={() => setConfirmDeleteUserId(null)}>Cancel</button>
                    </>
                  ) : (
                    <button type="button" className="fx-btn fx-sm" onClick={() => setConfirmDeleteUserId(cid)}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {items.length === 0 && (
            <p className="fx-m text-[13px]">No customers match the current search or filter.</p>
          )}
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <span className="fx-m">Showing {items.length} of {String(data.total ?? items.length)} customers</span>
            <div className="flex gap-2">
              <button type="button" disabled={customerPage === 0} onClick={() => setCustomerPage((p) => Math.max(0, p - 1))} className="fx-btn fx-sm disabled:opacity-40">
                Prev
              </button>
              <button
                type="button"
                disabled={(customerPage + 1) * 25 >= Number(data.total ?? items.length)}
                onClick={() => setCustomerPage((p) => p + 1)}
                className="fx-btn fx-sm disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </div>
        {customerDetail && (() => {
          const cust = (customerDetail.customer as Record<string, unknown>) ?? {};
          const custId = String(cust.id ?? '');
          const ent = (customerDetail.entitlement as Record<string, unknown>) ?? {};
          const sub = (ent.subscription as Record<string, unknown>) ?? null;
          const plan = (ent.plan as Record<string, unknown>) ?? null;
          const usage = (ent.usage as Record<string, unknown>) ?? {};
          const payments = (customerDetail.payments as Array<Record<string, unknown>>) ?? [];
          const custInvoices = (customerDetail.invoices as Array<Record<string, unknown>>) ?? [];
          const endMs = sub?.current_period_end ? Date.parse(String(sub.current_period_end)) : NaN;
          const remDays = Number.isFinite(endMs) ? Math.max(0, Math.ceil((endMs - nowMs) / 86_400_000)) : null;

          return (
            <div className="fx-pane grid gap-4 p-5 text-[13px]">
              <div className="flex items-center justify-between border-b pb-2 font-bold" style={{ borderColor: 'var(--line)' }}>
                <span>Customer Profile · {String(cust.display_name || cust.email || 'User')}</span>
                <button type="button" className="text-[12px] underline" onClick={() => setCustomerDetail(null)}>Close</button>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <div><div className="fx-m text-[11px]">Email</div><div>{String(cust.email || '—')}</div></div>
                <div><div className="fx-m text-[11px]">Account Status</div><div className="capitalize">{String(cust.status || '—')}</div></div>
                <div><div className="fx-m text-[11px]">Joined</div><div>{String(cust.created_at || '').slice(0, 10) || '—'}</div></div>
                <div><div className="fx-m text-[11px]">Google Drive</div><div>{String(cust.drive_status || 'not connected')}</div></div>

                <div><div className="fx-m text-[11px]">Current Plan</div><div>{plan ? String(plan.name) : 'None'}</div></div>
                <div><div className="fx-m text-[11px]">Subscription Status</div><div>{sub ? String(sub.status) : 'None'}</div></div>
                <div><div className="fx-m text-[11px]">Activated / Period End</div><div>{sub?.current_period_end ? `${String(sub.started_at || '').slice(0, 10)} → ${String(sub.current_period_end).slice(0, 10)} (${remDays ?? 0}d left)` : '—'}</div></div>
                <div><div className="fx-m text-[11px]">Album Retention</div><div>{ent.album_retention_days ? `${String(ent.album_retention_days)} days` : '—'}</div></div>
                <div><div className="fx-m text-[11px]">Payment Status</div><div>{payments[0] ? String(payments[0].status) : 'No payment record'}</div></div>
                <div><div className="fx-m text-[11px]">Usage</div><div>{String(usage.events_total ?? 0)} albums · {String(usage.media_count ?? 0)} media</div></div>
              </div>

              <div className="flex flex-wrap gap-2 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
                {['mini-monthly', 'standard-monthly', 'premium-monthly'].map((slug) => (
                  <button
                    key={slug}
                    type="button"
                    className="fx-btn fx-sm"
                    onClick={() =>
                      void saasAdminApi
                        .assignCustomerPlan(custId, slug, `Admin activated ${slug}`)
                        .then((res) => {
                          const updatedEnt = (res as { entitlement?: { plan?: { name?: string }; subscription?: { status?: string } } })?.entitlement;
                          if (!updatedEnt?.plan || updatedEnt.subscription?.status !== 'ACTIVE') {
                            onToast('The plan could not be activated. No subscription changes were made.');
                            return;
                          }
                          broadcastSubscriptionSync();
                          onToast(`${updatedEnt.plan.name ?? 'Selected'} plan activated successfully.`);
                          void saasAdminApi.getCustomerDetail(custId).then(setCustomerDetail);
                          void load();
                        })
                        .catch(() => onToast('The plan could not be activated. No subscription changes were made.'))
                    }
                  >
                    Activate {slug.replace('-monthly', '').replace(/^./, (ch) => ch.toUpperCase())}
                  </button>
                ))}
                {custInvoices[0] && (
                  <button
                    type="button"
                    className="fx-btn fx-sm inline-flex items-center gap-1"
                    onClick={() =>
                      void saasAdminApi.downloadInvoicePdf(
                        String(custInvoices[0].id),
                        String(custInvoices[0].invoice_number || 'invoice'),
                      )
                    }
                  >
                    <Download size={13} /> Download Invoice
                  </button>
                )}
                <button
                  type="button"
                  className="fx-btn fx-sm"
                  onClick={() =>
                    void saasAdminApi
                      .setCustomerStatus(custId, cust.status === 'active' ? 'suspended' : 'active', 'Admin detail action')
                      .then(() => {
                        onToast(cust.status === 'active' ? 'Account suspended' : 'Account restored');
                        void saasAdminApi.getCustomerDetail(custId).then(setCustomerDetail);
                        void load();
                      })
                  }
                >
                  {cust.status === 'active' ? 'Suspend Account' : 'Restore Account'}
                </button>
                <button
                  type="button"
                  className="fx-btn fx-sm"
                  onClick={() =>
                    void saasAdminApi
                      .cancelCustomerSubscription(custId, 'Cancelled from admin customer detail')
                      .then(() => {
                        onToast('Subscription cancelled');
                        void saasAdminApi.getCustomerDetail(custId).then(setCustomerDetail);
                        void load();
                      })
                      .catch((err) => onToast(err instanceof Error ? err.message : 'Cancel failed'))
                  }
                >
                  Cancel Subscription
                </button>
              </div>

              {payments.length > 0 && (
                <div className="grid gap-1 border-t pt-2 text-[12px]" style={{ borderColor: 'var(--line)' }}>
                  <div className="font-semibold">Payment History</div>
                  {payments.slice(0, 6).map((p) => (
                    <div key={String(p.id)} className="flex justify-between">
                      <span>{String(p.payment_ref)} · {String(p.status)} · {String(p.created_at || '').slice(0, 10)}</span>
                      <span>{inrFromPaise(p.expected_amount_paise)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    );
  }

  if (section === 'plans') {
    const items = (data.items as Array<Record<string, unknown>>) ?? [];
    const handleCreatePlan = (e: FormEvent) => {
      e.preventDefault();
      void saasAdminApi
        .createPlan({
          name: newPlanForm.name.trim(),
          slug: newPlanForm.slug.trim().toLowerCase(),
          billing_period: newPlanForm.billing_period,
          price_paise: Math.round(Number(newPlanForm.price_inr || 0) * 100),
          duration_days: Number(newPlanForm.duration_days || 30),
          event_limit: Number(newPlanForm.event_limit || 1),
          media_limit: Number(newPlanForm.media_limit || 500),
          storage_limit_bytes: Math.round(Number(newPlanForm.storage_gb || 10) * 1024 * 1024 * 1024),
        })
        .then(() => {
          onToast('Plan created');
          setNewPlanForm({ name: '', slug: '', billing_period: 'month', price_inr: '499', duration_days: '30', event_limit: '5', media_limit: '2500', storage_gb: '50' });
          void load();
        })
        .catch((err) => onToast(err instanceof Error ? err.message : 'Plan create failed'));
    };
    return (
      <div className="grid gap-4">
        <form onSubmit={handleCreatePlan} className="fx-pane grid gap-3 p-4">
          <h3 className="text-[15px] font-bold">Create Subscription Plan</h3>
          <div className="grid gap-2 md:grid-cols-4">
            <input className="fx-in" placeholder="Plan name (e.g. Studio Pro)" required value={newPlanForm.name} onChange={(e) => setNewPlanForm((f) => ({ ...f, name: e.target.value }))} />
            <input className="fx-in" placeholder="Slug (e.g. studio-pro)" required value={newPlanForm.slug} onChange={(e) => setNewPlanForm((f) => ({ ...f, slug: e.target.value }))} />
            <select className="fx-in" value={newPlanForm.billing_period} onChange={(e) => setNewPlanForm((f) => ({ ...f, billing_period: e.target.value as 'day' | 'month' | 'year' }))}>
              <option value="day">Daily</option>
              <option value="month">Monthly</option>
              <option value="year">Yearly</option>
            </select>
            <input className="fx-in" type="number" min="0" placeholder="Price (INR)" required value={newPlanForm.price_inr} onChange={(e) => setNewPlanForm((f) => ({ ...f, price_inr: e.target.value }))} />
            <input className="fx-in" type="number" min="1" placeholder="Duration (days)" required value={newPlanForm.duration_days} onChange={(e) => setNewPlanForm((f) => ({ ...f, duration_days: e.target.value }))} />
            <input className="fx-in" type="number" min="1" placeholder="Event limit" required value={newPlanForm.event_limit} onChange={(e) => setNewPlanForm((f) => ({ ...f, event_limit: e.target.value }))} />
            <input className="fx-in" type="number" min="1" placeholder="Media limit" required value={newPlanForm.media_limit} onChange={(e) => setNewPlanForm((f) => ({ ...f, media_limit: e.target.value }))} />
            <input className="fx-in" type="number" min="1" placeholder="Storage (GB)" required value={newPlanForm.storage_gb} onChange={(e) => setNewPlanForm((f) => ({ ...f, storage_gb: e.target.value }))} />
          </div>
          <div>
            <button type="submit" className="fx-btn">Create Plan</button>
          </div>
        </form>
        <div className="grid gap-3 md:grid-cols-2">
          {items.map((pl) => {
            const pid = String(pl.id);
            const isEditing = editingPlanId === pid;
            return (
              <div key={pid} className="fx-pane grid gap-2 p-4 text-[13px]">
                <div className="flex justify-between font-bold">
                  <span>{String(pl.name)} ({String(pl.billing_period)})</span>
                  <span>{inrFromPaise(pl.price_paise)}</span>
                </div>
                <div className="fx-m text-[12px]">
                  Events: {String(pl.event_limit)} · Media: {String(pl.media_limit)} · Duration: {String(pl.duration_days)}d · {pl.is_active ? 'Active' : 'Inactive'}
                </div>
                {isEditing && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <input className="fx-in !py-1" type="number" min="0" placeholder="Price INR" value={editPlanForm.price_inr} onChange={(e) => setEditPlanForm((f) => ({ ...f, price_inr: e.target.value }))} />
                    <input className="fx-in !py-1" type="number" min="1" placeholder="Days" value={editPlanForm.duration_days} onChange={(e) => setEditPlanForm((f) => ({ ...f, duration_days: e.target.value }))} />
                    <input className="fx-in !py-1" type="number" min="1" placeholder="Events" value={editPlanForm.event_limit} onChange={(e) => setEditPlanForm((f) => ({ ...f, event_limit: e.target.value }))} />
                    <input className="fx-in !py-1" type="number" min="1" placeholder="Media" value={editPlanForm.media_limit} onChange={(e) => setEditPlanForm((f) => ({ ...f, media_limit: e.target.value }))} />
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="fx-btn fx-sm"
                    onClick={() =>
                      void saasAdminApi.updatePlan(pid, { is_active: !pl.is_active }).then(() => { onToast('Plan updated'); void load(); })
                    }
                  >
                    {pl.is_active ? 'Disable' : 'Enable'}
                  </button>
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        className="fx-btn fx-sm"
                        onClick={() =>
                          void saasAdminApi
                            .updatePlan(pid, {
                              price_paise: Math.round(Number(editPlanForm.price_inr || 0) * 100),
                              duration_days: Number(editPlanForm.duration_days || 1),
                              event_limit: Number(editPlanForm.event_limit || 1),
                              media_limit: Number(editPlanForm.media_limit || 1),
                            })
                            .then(() => {
                              setEditingPlanId(null);
                              onToast('Plan saved');
                              void load();
                            })
                            .catch((err) => onToast(err instanceof Error ? err.message : 'Save failed'))
                        }
                      >
                        Save
                      </button>
                      <button type="button" className="fx-btn fx-sm" onClick={() => setEditingPlanId(null)}>Cancel</button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="fx-btn fx-sm"
                      onClick={() => {
                        setEditingPlanId(pid);
                        setEditPlanForm({
                          price_inr: String(Math.round(Number(pl.price_paise || 0) / 100)),
                          duration_days: String(pl.duration_days || 30),
                          event_limit: String(pl.event_limit || 1),
                          media_limit: String(pl.media_limit || 500),
                        });
                      }}
                    >
                      Edit
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (section === 'coupons') {
    const items = (data.items as Array<Record<string, unknown>>) ?? [];
    return (
      <div className="grid gap-4 lg:grid-cols-[0.9fr_1.1fr]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saasAdminApi
              .createCoupon({
                code: couponForm.code,
                discount_type: couponForm.discount_type,
                discount_value: Number(couponForm.discount_value),
                description: couponForm.description,
              })
              .then(() => { onToast('Coupon created'); setCouponForm({ code: '', discount_type: 'percent', discount_value: '20', description: '' }); void load(); })
              .catch((err) => onToast(err instanceof Error ? err.message : 'Coupon create failed'));
          }}
          className="fx-pane grid content-start gap-2.5 p-4"
        >
          <h3 className="text-[15px] font-bold">Create Coupon</h3>
          <input required className="fx-in" placeholder="Code (e.g. WEDDING20)" value={couponForm.code} onChange={(e) => setCouponForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))} />
          <select className="fx-in" value={couponForm.discount_type} onChange={(e) => setCouponForm((p) => ({ ...p, discount_type: e.target.value }))}>
            <option value="percent">Percent (%)</option>
            <option value="fixed_paise">Fixed Amount (Paise)</option>
          </select>
          <input required type="number" className="fx-in" placeholder="Value" value={couponForm.discount_value} onChange={(e) => setCouponForm((p) => ({ ...p, discount_value: e.target.value }))} />
          <button type="submit" className="fx-btn">Create Coupon</button>
        </form>
        <div className="fx-pane grid content-start gap-2 p-4 text-[13px]">
          <h3 className="text-[15px] font-bold">Coupons ({items.length})</h3>
          {items.map((cp) => (
            <div key={String(cp.id)} className="flex items-center justify-between border-b py-1.5" style={{ borderColor: 'var(--line)' }}>
              <span><strong>{String(cp.code)}</strong> · {String(cp.discount_type)} {String(cp.discount_value)} · Used {String(cp.redemptions_count)}</span>
              <button type="button" className="fx-btn fx-sm" onClick={() => void saasAdminApi.toggleCoupon(String(cp.id), !cp.is_active).then(() => void load())}>
                {cp.is_active ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (section === 'invoices') {
    const items = (data.items as Array<Record<string, unknown>>) ?? [];
    const customers = (data.customers as Array<Record<string, unknown>>) ?? [];
    return (
      <div className="grid gap-4">
        <form
          className="fx-pane grid gap-3 p-4 text-[13px]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!manualInvForm.photographer_id || manualInvBusy) return;
            setManualInvBusy(true);
            void saasAdminApi
              .createManualInvoice({
                photographer_id: manualInvForm.photographer_id,
                plan_name: manualInvForm.plan_name.trim(),
                description: manualInvForm.description.trim() || undefined,
                duration_label: manualInvForm.duration_label.trim() || undefined,
                amount_inr: Number(manualInvForm.amount_inr || 0),
                status: manualInvForm.status,
                due_date: manualInvForm.due_date || undefined,
                upi_id: manualInvForm.upi_id.trim() || undefined,
              })
              .then((res) => {
                onToast(`Invoice ${String(res.invoice.invoice_number ?? '')} generated`);
                void load();
              })
              .catch((err) => onToast(err instanceof Error ? err.message : 'Could not generate invoice'))
              .finally(() => setManualInvBusy(false));
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold">Manual Invoice Generator (with QR)</h2>
            <span className="fx-m text-[11.5px]">Saved directly to billing records</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <select
              required
              className="fx-in"
              value={manualInvForm.photographer_id}
              onChange={(e) => setManualInvForm((p) => ({ ...p, photographer_id: e.target.value }))}
            >
              <option value="">Select customer…</option>
              {customers.map((c) => (
                <option key={String(c.id)} value={String(c.id)}>
                  {String(c.display_name || c.full_name || c.email)} ({String(c.email)})
                </option>
              ))}
            </select>
            <input
              required
              className="fx-in"
              placeholder="Plan name (e.g. Standard)"
              value={manualInvForm.plan_name}
              onChange={(e) => setManualInvForm((p) => ({ ...p, plan_name: e.target.value }))}
            />
            <input
              className="fx-in"
              placeholder="Description (e.g. Standard Album Plan)"
              value={manualInvForm.description}
              onChange={(e) => setManualInvForm((p) => ({ ...p, description: e.target.value }))}
            />
            <input
              className="fx-in"
              placeholder="Duration (e.g. 1 Month)"
              value={manualInvForm.duration_label}
              onChange={(e) => setManualInvForm((p) => ({ ...p, duration_label: e.target.value }))}
            />
            <input
              required
              type="number"
              min="0"
              step="0.01"
              className="fx-in"
              placeholder="Amount (INR)"
              value={manualInvForm.amount_inr}
              onChange={(e) => setManualInvForm((p) => ({ ...p, amount_inr: e.target.value }))}
            />
            <select
              className="fx-in"
              value={manualInvForm.status}
              onChange={(e) => setManualInvForm((p) => ({ ...p, status: e.target.value as 'PAID' | 'PENDING' }))}
            >
              <option value="PAID">Status: PAID</option>
              <option value="PENDING">Status: PENDING</option>
            </select>
            <input
              type="date"
              className="fx-in"
              title="Expiry / Due Date"
              value={manualInvForm.due_date}
              onChange={(e) => setManualInvForm((p) => ({ ...p, due_date: e.target.value }))}
            />
            <input
              className="fx-in"
              placeholder="Optional UPI ID (uses PhonePe QR if blank)"
              value={manualInvForm.upi_id}
              onChange={(e) => setManualInvForm((p) => ({ ...p, upi_id: e.target.value }))}
            />
            <button
              type="submit"
              disabled={manualInvBusy}
              className="fx-btn"
              style={{ background: '#790D32', borderColor: '#790D32', color: '#FFFFFF' }}
            >
              {manualInvBusy ? 'Generating…' : 'Generate Invoice PDF'}
            </button>
          </div>
        </form>

        <div className="fx-pane grid gap-2 p-4 text-[13px]">
          <h2 className="text-[16px] font-bold">Generated Invoices ({items.length})</h2>
          {items.map((inv) => {
            const invId = String(inv.id);
            const invNum = String(inv.invoice_number);
            return (
              <div key={invId} className="flex flex-wrap items-center justify-between gap-2 border-b py-2" style={{ borderColor: 'var(--line)' }}>
                <span><strong>{invNum}</strong> · {String(inv.customer_email)} · {String(inv.plan_name)} · {inrFromPaise(inv.amount_paise)}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="fx-btn fx-sm inline-flex items-center gap-1"
                    onClick={() => void saasAdminApi.downloadInvoicePdf(invId, invNum)}
                  >
                    <Download size={13} /> Download PDF
                  </button>
                  {confirmDeleteInvId === invId ? (
                    <>
                      <button
                        type="button"
                        className="fx-btn fx-sm"
                        style={{ background: '#9f1239', borderColor: '#9f1239', color: '#FFFFFF' }}
                        onClick={() =>
                          void saasAdminApi
                            .deleteInvoice(invId)
                            .then(() => {
                              setConfirmDeleteInvId(null);
                              onToast(`Deleted invoice ${invNum}`);
                              void load();
                            })
                            .catch((err) => onToast(err instanceof Error ? err.message : 'Could not delete invoice'))
                        }
                      >
                        Confirm Delete
                      </button>
                      <button type="button" className="fx-btn fx-sm" onClick={() => setConfirmDeleteInvId(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="fx-btn fx-sm"
                      onClick={() => setConfirmDeleteInvId(invId)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (section === 'refunds') {
    const items = (data.items as Array<Record<string, unknown>>) ?? [];
    return (
      <div className="fx-pane grid gap-3 p-4 text-[13px]">
        <h2 className="text-[16px] font-bold">Refunds ({items.length})</h2>
        {items.map((r) => {
          const id = String(r.id);
          const vals = refundConfirm[id] ?? { ref: '', date: new Date().toISOString().slice(0, 10) };
          return (
            <div key={id} className="rounded-xl border p-3" style={{ borderColor: 'var(--line)' }}>
              <div className="flex justify-between font-bold">
                <span>{String(r.payment_ref)} · {String(r.customer_email)} · [{String(r.status)}]</span>
                <span>{inrFromPaise(r.amount_paise)}</span>
              </div>
              <div className="fx-m mt-1 text-[12px]">Reason: {String(r.reason)} {r.bank_transfer_ref ? `· Transfer Ref: ${String(r.bank_transfer_ref)}` : ''}</div>
              {r.status === 'REFUND_PENDING' && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <input className="fx-in !w-48 !py-1" placeholder="Bank transfer ref" value={vals.ref} onChange={(e) => setRefundConfirm((p) => ({ ...p, [id]: { ...vals, ref: e.target.value } }))} />
                  <input type="date" className="fx-in !w-40 !py-1" value={vals.date} onChange={(e) => setRefundConfirm((p) => ({ ...p, [id]: { ...vals, date: e.target.value } }))} />
                  <button type="button" className="fx-btn fx-sm" onClick={() => void saasAdminApi.confirmRefund(id, vals.ref, vals.date).then(() => { onToast('Marked REFUNDED'); void load(); }).catch((err) => onToast(err instanceof Error ? err.message : 'Failed'))}>
                    <CheckCircle2 size={13} /> Confirm Bank Refund
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // Remaining tabular views: subscriptions, storage, audit-logs
  const listKey = section === 'audit-logs' ? 'admin_logs' : 'items';
  const rows = (data[listKey] as Array<Record<string, unknown>>) ?? [];
  return (
    <div className="fx-pane p-4 text-[12.5px]">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[16px] font-bold uppercase tracking-wide">{section.replace('-', ' ')} ({rows.length})</h2>
        <button type="button" onClick={() => void load()} className="fx-btn fx-sm">Refresh</button>
      </div>
      <div className="grid max-h-[540px] gap-2 overflow-auto">
        {rows.length === 0 ? (
          <p className="fx-m">No records yet.</p>
        ) : (
          rows.map((row, idx) => (
            <div key={String(row.id ?? idx)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5" style={{ borderColor: 'var(--line)' }}>
              {section === 'subscriptions' ? (
                <>
                  <span><strong>{String(row.display_name || row.email)}</strong> ({String(row.email || '')}) · {String(row.plan_name || '')}</span>
                  <span className="fx-m">{String(row.status || '')} · {inrFromPaise(row.price_paise)} · Ends {String(row.current_period_end || '').slice(0, 10)}</span>
                </>
              ) : section === 'storage' ? (
                <>
                  <span><strong>{String(row.display_name || row.email)}</strong> ({String(row.email || '')})</span>
                  <span className="fx-m">Drive: {String(row.drive_status || 'not connected')} · Albums: {String(row.event_count ?? 0)} · {sizeOf(Number(row.storage_bytes || 0) / (1024 * 1024))}</span>
                </>
              ) : (
                <>
                  <span><strong>{String(row.action || 'Activity')}</strong> · {String(row.actor_role || '')} · {String(row.resource_type || '')}</span>
                  <span className="fx-m">{String(row.created_at || '').slice(0, 19).replace('T', ' ')}</span>
                </>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
