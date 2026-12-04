-- FLUXGET Phase 2 SaaS Migration: Multi-photographer events, Plans, Free Trial,
-- Subscriptions, Coupons, Open-Source UPI Collection, Bank Reconciliation,
-- PDF Invoices, Refunds, Admin Audit Controls & Isolated Demo Environment.
-- Follows supabase & supabase-postgres-best-practices:
--   * Idempotent DDL (IF NOT EXISTS / DROP POLICY IF EXISTS)
--   * Strictly NO customer payment binaries / PINs / bank passwords stored
--   * Server-side price lock & duplicate UTR protection via partial unique indexes
--   * RLS enabled + strict private helpers + least-privilege table GRANTs

-- 1. Superadmin differentiation on profiles (for Personal UPI Payment Settings)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_superadmin BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.profiles
SET is_superadmin = TRUE
WHERE role = 'admin'
  AND NOT EXISTS (SELECT 1 FROM public.profiles p2 WHERE p2.role = 'admin' AND p2.is_superadmin = TRUE);

CREATE OR REPLACE FUNCTION private.is_superadmin() RETURNS BOOLEAN
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = (SELECT auth.uid()) AND role = 'admin' AND is_superadmin = TRUE
  );
$$;
REVOKE ALL ON FUNCTION private.is_superadmin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_superadmin() TO authenticated;

-- 2. Extend photo_assets for full processing & retry lifecycle while preserving legacy rows
ALTER TABLE public.photo_assets
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error TEXT;

ALTER TABLE public.photo_assets DROP CONSTRAINT IF EXISTS photo_assets_status_check;
ALTER TABLE public.photo_assets
  ADD CONSTRAINT photo_assets_status_check
  CHECK (status IN ('queued', 'uploading', 'uploaded', 'processing', 'ready', 'failed', 'retry_pending', 'deleting', 'deleted'));

-- 3. Multi-photographer event collaboration (`event_members`)
CREATE TABLE IF NOT EXISTS public.event_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'co_photographer' CHECK (role IN ('owner', 'co_photographer')),
  added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(event_id, photographer_id)
);
CREATE INDEX IF NOT EXISTS idx_event_members_photographer ON public.event_members(photographer_id);
CREATE INDEX IF NOT EXISTS idx_event_members_added_by ON public.event_members(added_by);

-- Helper for RLS membership checks (avoids recursive policy cycles)
CREATE OR REPLACE FUNCTION private.can_access_event(target_event_id UUID) RETURNS BOOLEAN
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = target_event_id
      AND e.deleted_at IS NULL
      AND (
        e.photographer_id = (SELECT private.active_photographer_id())
        OR EXISTS (
          SELECT 1 FROM public.event_members em
          WHERE em.event_id = e.id
            AND em.photographer_id = (SELECT private.active_photographer_id())
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION private.can_access_event(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_access_event(UUID) TO authenticated;

-- 4. Centralized Subscription Plans & Entitlements
CREATE TABLE IF NOT EXISTS public.plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  billing_period TEXT NOT NULL CHECK (billing_period IN ('trial', 'day', 'month', 'year')),
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  price_paise BIGINT NOT NULL CHECK (price_paise >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  event_limit INTEGER NOT NULL DEFAULT 1 CHECK (event_limit >= 1),
  storage_limit_bytes BIGINT NOT NULL DEFAULT 5368709120,
  media_limit INTEGER NOT NULL DEFAULT 500,
  features_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_trial BOOLEAN NOT NULL DEFAULT FALSE,
  trial_days INTEGER NOT NULL DEFAULT 14,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_plans_active_sort ON public.plans(is_active, sort_order);

-- Seed default FLUXGET plans (idempotent)
INSERT INTO public.plans
  (id, slug, name, description, billing_period, duration_days, price_paise, currency, event_limit, storage_limit_bytes, media_limit, features_json, is_trial, trial_days, is_active, sort_order)
VALUES
  ('10000000-0000-4000-8000-000000000001', 'free-trial', 'Free Trial', 'Try FLUXGET with 1 event total and full QR gallery delivery.', 'trial', 14, 0, 'INR', 1, 5368709120, 500, '["1 event maximum total","Google Drive integration","QR code & public gallery","Original downloads"]'::jsonb, TRUE, 14, TRUE, 1),
  ('10000000-0000-4000-8000-000000000002', 'day-pass', 'Day Event Pass', 'Single-day or weekend wedding & corporate event delivery.', 'day', 1, 19900, 'INR', 3, 26843545600, 5000, '["Up to 3 active events","Google Drive original backups","PIN / OTP QR protection","ZIP batch downloads"]'::jsonb, FALSE, 0, TRUE, 2),
  ('10000000-0000-4000-8000-000000000003', 'pro-monthly', 'Pro Monthly', 'Built for independent photographers running weekly events.', 'month', 30, 79900, 'INR', 25, 107374182400, 50000, '["Up to 25 events","Co-photographer collaboration","AI selfie photo finder","Custom branding & analytics"]'::jsonb, FALSE, 0, TRUE, 3),
  ('10000000-0000-4000-8000-000000000004', 'ultra-monthly', 'Ultra Studio Monthly', 'High-volume studios, agencies, and multi-photographer teams.', 'month', 30, 199900, 'INR', 200, 536870912000, 250000, '["Up to 200 events","Multi-photographer workspaces","Priority processing queue","Dedicated archive & export"]'::jsonb, FALSE, 0, TRUE, 4),
  ('10000000-0000-4000-8000-000000000005', 'pro-yearly', 'Pro Yearly', 'Annual studio plan with 2 months savings.', 'year', 365, 799000, 'INR', 50, 268435456000, 100000, '["Up to 50 events","Everything in Pro Monthly","2 months free vs monthly","Annual GST-ready PDF invoices"]'::jsonb, FALSE, 0, TRUE, 5),
  ('10000000-0000-4000-8000-000000000006', 'ultra-yearly', 'Ultra Studio Yearly', 'Annual multi-studio plan for flagship wedding & event teams.', 'year', 365, 1999000, 'INR', 500, 1099511627776, 500000, '["Up to 500 events","Unlimited co-photographers","Full analytics & audit trail","Annual studio invoicing"]'::jsonb, FALSE, 0, TRUE, 6)
ON CONFLICT (slug) DO NOTHING;

-- 5. Subscriptions & History
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES public.plans(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED', 'SUSPENDED')),
  is_trial BOOLEAN NOT NULL DEFAULT FALSE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ NOT NULL,
  trial_ends_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  suspended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_photographer ON public.subscriptions(photographer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON public.subscriptions(status, current_period_end);
-- Each photographer can hold at most one active/trial subscription row at a time
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_one_current
  ON public.subscriptions(photographer_id)
  WHERE status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD');

CREATE TABLE IF NOT EXISTS public.subscription_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  from_plan_id UUID REFERENCES public.plans(id) ON DELETE SET NULL,
  to_plan_id UUID REFERENCES public.plans(id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT,
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sub_history_photographer ON public.subscription_history(photographer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_history_sub ON public.subscription_history(subscription_id);

-- 6. Personal UPI Payment Settings (Superadmin-managed singleton; never hardcoded)
CREATE TABLE IF NOT EXISTS public.upi_payment_settings (
  id TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  upi_id TEXT NOT NULL DEFAULT '',
  payee_name TEXT NOT NULL DEFAULT 'FLUXGET',
  business_name TEXT NOT NULL DEFAULT 'FLUXGET Studio SaaS',
  business_address TEXT NOT NULL DEFAULT '',
  tax_label TEXT NOT NULL DEFAULT '',
  payment_instructions TEXT NOT NULL DEFAULT 'Scan the QR or tap Pay with UPI. After paying, submit your 12-digit UTR for bank credit verification.',
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  payments_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  bank_terms_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  bank_terms_acknowledged_at TIMESTAMPTZ,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.upi_payment_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- 7. Coupons
CREATE TABLE IF NOT EXISTS public.coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed_paise')),
  discount_value BIGINT NOT NULL CHECK (discount_value > 0),
  max_discount_paise BIGINT,
  plan_id UUID REFERENCES public.plans(id) ON DELETE SET NULL,
  max_redemptions INTEGER,
  per_customer_limit INTEGER NOT NULL DEFAULT 1,
  redemptions_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_coupons_active ON public.coupons(is_active, expires_at);

-- 8. Payment Requests, Evidence, Audit Logs & Coupon Redemptions
CREATE TABLE IF NOT EXISTS public.payment_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_ref TEXT NOT NULL UNIQUE,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  plan_id UUID NOT NULL REFERENCES public.plans(id) ON DELETE RESTRICT,
  coupon_id UUID REFERENCES public.coupons(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL DEFAULT 'new' CHECK (request_type IN ('new', 'renewal', 'upgrade')),
  base_amount_paise BIGINT NOT NULL CHECK (base_amount_paise >= 0),
  discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  expected_amount_paise BIGINT NOT NULL CHECK (expected_amount_paise >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  payee_upi_id TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  upi_uri TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (status IN (
    'CREATED',
    'PENDING_PAYMENT',
    'SUBMITTED_FOR_VERIFICATION',
    'UNDER_REVIEW',
    'VERIFIED',
    'PAID',
    'REJECTED',
    'EXPIRED',
    'CANCELLED',
    'REFUND_PENDING',
    'REFUNDED'
  )),
  submitted_utr TEXT,
  payer_note TEXT,
  evidence_filename TEXT,
  evidence_path TEXT,
  submitted_at TIMESTAMPTZ,
  bank_transaction_id UUID,
  bank_reference TEXT,
  verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  rejection_reason TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_photographer_created ON public.payment_requests(photographer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status_created ON public.payment_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_plan ON public.payment_requests(plan_id);
-- Prevent duplicate UTR reuse across active/submitted/verified/paid payment requests
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_unique_active_utr
  ON public.payment_requests(UPPER(submitted_utr))
  WHERE submitted_utr IS NOT NULL AND status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED');
-- Prevent matching the same bank transaction to multiple payment requests
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_unique_bank_txn
  ON public.payment_requests(bank_transaction_id)
  WHERE bank_transaction_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  payment_request_id UUID NOT NULL REFERENCES public.payment_requests(id) ON DELETE CASCADE,
  discount_paise BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(coupon_id, payment_request_id)
);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_customer ON public.coupon_redemptions(coupon_id, photographer_id);

CREATE TABLE IF NOT EXISTS public.payment_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_request_id UUID NOT NULL REFERENCES public.payment_requests(id) ON DELETE CASCADE,
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_audit_req ON public.payment_audit_logs(payment_request_id, created_at);

-- 9. Bank Reconciliation & Statement Imports
CREATE TABLE IF NOT EXISTS public.bank_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  column_mapping_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  imported_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bank_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_reference TEXT NOT NULL,
  utr TEXT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  txn_date TEXT NOT NULL,
  payer_name TEXT,
  payer_vpa TEXT,
  narration TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual', 'csv')),
  import_batch_id UUID REFERENCES public.bank_import_batches(id) ON DELETE SET NULL,
  matched_payment_id UUID REFERENCES public.payment_requests(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'unmatched' CHECK (status IN ('unmatched', 'matched', 'ambiguous', 'ignored')),
  imported_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_txn_unique_ref
  ON public.bank_transactions(UPPER(bank_reference), amount_paise, txn_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_txn_unique_utr
  ON public.bank_transactions(UPPER(utr))
  WHERE utr IS NOT NULL AND utr <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_txn_unique_matched_payment
  ON public.bank_transactions(matched_payment_id)
  WHERE matched_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bank_txn_status_date ON public.bank_transactions(status, txn_date DESC);

-- 10. Invoices & Refunds
CREATE TABLE IF NOT EXISTS public.invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number TEXT NOT NULL UNIQUE,
  payment_request_id UUID NOT NULL UNIQUE REFERENCES public.payment_requests(id) ON DELETE CASCADE,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  plan_name TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  amount_paise BIGINT NOT NULL,
  discount_paise BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  billing_period_start TIMESTAMPTZ NOT NULL,
  billing_period_end TIMESTAMPTZ NOT NULL,
  payment_reference TEXT NOT NULL,
  business_details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_invoices_photographer ON public.invoices(photographer_id, issued_at DESC);

CREATE TABLE IF NOT EXISTS public.refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_request_id UUID NOT NULL REFERENCES public.payment_requests(id) ON DELETE CASCADE,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'REFUND_PENDING' CHECK (status IN ('REFUND_PENDING', 'REFUNDED', 'REJECTED')),
  bank_transfer_ref TEXT,
  refund_date TEXT,
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  processed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON public.refunds(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refunds_payment ON public.refunds(payment_request_id);

-- 11. Isolated Demo Environment (never triggers real UPI or live revenue)
CREATE TABLE IF NOT EXISTS public.demo_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_label TEXT NOT NULL DEFAULT 'Demo Studio',
  role TEXT NOT NULL DEFAULT 'photographer' CHECK (role IN ('photographer', 'admin')),
  active_plan_slug TEXT NOT NULL DEFAULT 'free-trial',
  subscription_status TEXT NOT NULL DEFAULT 'TRIAL',
  events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS public.demo_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_session_id UUID NOT NULL REFERENCES public.demo_sessions(id) ON DELETE CASCADE,
  payment_ref TEXT NOT NULL UNIQUE,
  plan_id TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  amount_paise BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  payee_upi_id TEXT NOT NULL DEFAULT 'fluxget.demo@demoupi',
  upi_uri TEXT NOT NULL,
  submitted_utr TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
  invoice_number TEXT,
  refund_reason TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_demo = TRUE),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_demo_txns_session ON public.demo_transactions(demo_session_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- Strict RLS & Least-Privilege Grants
-- -----------------------------------------------------------------------------
ALTER TABLE public.event_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upi_payment_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.demo_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.demo_transactions ENABLE ROW LEVEL SECURITY;

-- Plans: public catalog readable by authenticated; mutations admin-only / service_role
DROP POLICY IF EXISTS plans_read_active ON public.plans;
CREATE POLICY plans_read_active ON public.plans
  FOR SELECT TO authenticated
  USING (is_active = TRUE OR (SELECT private.is_admin()));

DROP POLICY IF EXISTS plans_admin_all ON public.plans;
CREATE POLICY plans_admin_all ON public.plans
  FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

-- Subscriptions & history: owner read-only; admin all
DROP POLICY IF EXISTS subs_self_select ON public.subscriptions;
CREATE POLICY subs_self_select ON public.subscriptions
  FOR SELECT TO authenticated
  USING (photographer_id = (SELECT private.active_photographer_id()) OR (SELECT private.is_admin()));

DROP POLICY IF EXISTS sub_history_self_select ON public.subscription_history;
CREATE POLICY sub_history_self_select ON public.subscription_history
  FOR SELECT TO authenticated
  USING (photographer_id = (SELECT private.active_photographer_id()) OR (SELECT private.is_admin()));

-- Payment requests & invoices & refunds: strict owner read-only, admin full review
DROP POLICY IF EXISTS payments_self_select ON public.payment_requests;
CREATE POLICY payments_self_select ON public.payment_requests
  FOR SELECT TO authenticated
  USING (photographer_id = (SELECT private.active_photographer_id()) OR (SELECT private.is_admin()));

DROP POLICY IF EXISTS invoices_self_select ON public.invoices;
CREATE POLICY invoices_self_select ON public.invoices
  FOR SELECT TO authenticated
  USING (photographer_id = (SELECT private.active_photographer_id()) OR (SELECT private.is_admin()));

DROP POLICY IF EXISTS refunds_self_select ON public.refunds;
CREATE POLICY refunds_self_select ON public.refunds
  FOR SELECT TO authenticated
  USING (photographer_id = (SELECT private.active_photographer_id()) OR (SELECT private.is_admin()));

-- Event members: event owner & members can read; owner manages via backend
DROP POLICY IF EXISTS event_members_select ON public.event_members;
CREATE POLICY event_members_select ON public.event_members
  FOR SELECT TO authenticated
  USING ((SELECT private.can_access_event(event_id)) OR (SELECT private.is_admin()));

-- Personal UPI settings: STRICTLY superadmin-only
DROP POLICY IF EXISTS upi_settings_superadmin_all ON public.upi_payment_settings;
CREATE POLICY upi_settings_superadmin_all ON public.upi_payment_settings
  FOR ALL TO authenticated
  USING ((SELECT private.is_superadmin()))
  WITH CHECK ((SELECT private.is_superadmin()));

-- Admin-only financial / reconciliation / audit tables
DROP POLICY IF EXISTS bank_batches_admin_all ON public.bank_import_batches;
CREATE POLICY bank_batches_admin_all ON public.bank_import_batches
  FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

DROP POLICY IF EXISTS bank_txns_admin_all ON public.bank_transactions;
CREATE POLICY bank_txns_admin_all ON public.bank_transactions
  FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

DROP POLICY IF EXISTS payment_audit_admin_select ON public.payment_audit_logs;
CREATE POLICY payment_audit_admin_select ON public.payment_audit_logs
  FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));

DROP POLICY IF EXISTS coupons_admin_all ON public.coupons;
CREATE POLICY coupons_admin_all ON public.coupons
  FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

-- Explicit least-privilege table grants
REVOKE ALL ON
  public.event_members,
  public.plans,
  public.subscriptions,
  public.subscription_history,
  public.upi_payment_settings,
  public.coupons,
  public.payment_requests,
  public.coupon_redemptions,
  public.payment_audit_logs,
  public.bank_import_batches,
  public.bank_transactions,
  public.invoices,
  public.refunds,
  public.demo_sessions,
  public.demo_transactions
FROM PUBLIC, anon, authenticated;

GRANT ALL ON
  public.event_members,
  public.plans,
  public.subscriptions,
  public.subscription_history,
  public.upi_payment_settings,
  public.coupons,
  public.payment_requests,
  public.coupon_redemptions,
  public.payment_audit_logs,
  public.bank_import_batches,
  public.bank_transactions,
  public.invoices,
  public.refunds,
  public.demo_sessions,
  public.demo_transactions
TO service_role;

GRANT SELECT ON
  public.plans,
  public.subscriptions,
  public.subscription_history,
  public.payment_requests,
  public.invoices,
  public.refunds,
  public.event_members
TO authenticated;
