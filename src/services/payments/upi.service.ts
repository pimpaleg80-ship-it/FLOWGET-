import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import type { AppContext } from '../../context.ts';
import type { DbClient } from '../../db/types.ts';
import { detectImageMime } from '../../security/magic-bytes.ts';
import { CouponsService } from '../billing/coupons.service.ts';
import { EntitlementError, PlansService } from '../billing/plans.service.ts';

export type PaymentStatus =
  | 'CREATED'
  | 'PENDING_PAYMENT'
  | 'SUBMITTED_FOR_VERIFICATION'
  | 'UNDER_REVIEW'
  | 'VERIFIED'
  | 'PAID'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'REFUND_PENDING'
  | 'REFUNDED';

export const ALLOWED_PAYMENT_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  CREATED: ['PENDING_PAYMENT', 'CANCELLED', 'EXPIRED'],
  PENDING_PAYMENT: ['SUBMITTED_FOR_VERIFICATION', 'UNDER_REVIEW', 'EXPIRED', 'CANCELLED'],
  SUBMITTED_FOR_VERIFICATION: ['UNDER_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED'],
  UNDER_REVIEW: ['VERIFIED', 'REJECTED', 'EXPIRED'],
  VERIFIED: ['PAID', 'REJECTED'],
  PAID: ['REFUND_PENDING'],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
  REFUND_PENDING: ['REFUNDED', 'PAID'],
  REFUNDED: [],
};

export const PERSONAL_UPI_BANK_WARNING =
  'Personal UPI accounts (savings / individual VPAs) may be subject to bank, account-type, transaction-limit, or RBI/NPCI commercial collection restrictions. FLUXGET does not claim a personal UPI ID is approved for commercial collections; you must confirm suitability with your bank before enabling live collections.';

const UPI_VPA_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;
const UTR_RE = /^[A-Za-z0-9]{8,32}$/;

export interface UpiSettingsRow {
  id: string;
  upi_id: string;
  payee_name: string;
  business_name: string;
  business_address: string;
  tax_label: string;
  payment_instructions: string;
  currency: string;
  payments_enabled: number | boolean;
  bank_terms_acknowledged: number | boolean;
  bank_terms_acknowledged_at: string | null;
  updated_by: string | null;
  updated_at: string;
}

export interface PaymentRequestRow {
  id: string;
  payment_ref: string;
  photographer_id: string;
  subscription_id: string | null;
  plan_id: string;
  coupon_id: string | null;
  request_type: 'new' | 'renewal' | 'upgrade';
  base_amount_paise: number;
  discount_paise: number;
  expected_amount_paise: number;
  currency: string;
  payee_upi_id: string;
  payee_name: string;
  upi_uri: string;
  status: PaymentStatus;
  submitted_utr: string | null;
  payer_note: string | null;
  evidence_filename: string | null;
  evidence_path: string | null;
  submitted_at: string | null;
  bank_transaction_id: string | null;
  bank_reference: string | null;
  verified_by: string | null;
  verified_at: string | null;
  paid_at: string | null;
  rejection_reason: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export function isValidUpiVpa(vpa: string): boolean {
  return UPI_VPA_RE.test(vpa.trim());
}

/**
 * Construct a spec-compliant NPCI `upi://pay` URI using percent-encoding (`%20` instead of `+`)
 * so Indian UPI intent handlers across GPay, PhonePe, Paytm, and BHIM parse payee/notes cleanly.
 */
export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amountPaise: number;
  transactionRef: string;
  note: string;
}): string {
  const pa = params.upiId.trim();
  const pn = encodeURIComponent(params.payeeName.trim().slice(0, 60) || 'FLUXGET');
  const am = (params.amountPaise / 100).toFixed(2);
  const tn = encodeURIComponent(params.note.trim().slice(0, 80) || 'FLUXGET Subscription');
  const tr = encodeURIComponent(params.transactionRef.trim().slice(0, 35));
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}&tr=${tr}`;
}

export async function renderQrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, {
    width: 320,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#111111', light: '#ffffff' },
  });
}

export async function renderQrSvg(text: string): Promise<string> {
  return QRCode.toString(text, {
    type: 'svg',
    width: 320,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
}

export function assertValidPaymentTransition(from: PaymentStatus, to: PaymentStatus): void {
  const allowed = ALLOWED_PAYMENT_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new EntitlementError('INVALID_PAYMENT_TRANSITION', `Cannot transition payment from ${from} to ${to}`, 409);
  }
}

export async function appendPaymentAudit(
  tx: DbClient,
  input: {
    paymentRequestId: string;
    actorProfileId?: string | null;
    actorRole: string;
    fromStatus: PaymentStatus | null;
    toStatus: PaymentStatus;
    note?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.run(
    `INSERT INTO payment_audit_logs
       (id, payment_request_id, actor_profile_id, actor_role, from_status, to_status, note, metadata_json, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      crypto.randomUUID(),
      input.paymentRequestId,
      input.actorProfileId ?? null,
      input.actorRole,
      input.fromStatus,
      input.toStatus,
      input.note ?? null,
      JSON.stringify(input.metadata ?? {}),
      new Date().toISOString(),
    ],
  );
}

export class UpiPaymentService {
  private ctx: AppContext;
  private plans: PlansService;
  private coupons: CouponsService;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.plans = new PlansService(ctx);
    this.coupons = new CouponsService(ctx);
  }

  async getSettings(): Promise<UpiSettingsRow> {
    const row = await this.ctx.db.get<UpiSettingsRow>(`SELECT * FROM upi_payment_settings WHERE id = 'default'`);
    if (row) return row;
    await this.ctx.db.run(`INSERT INTO upi_payment_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING`);
    return (await this.ctx.db.get<UpiSettingsRow>(`SELECT * FROM upi_payment_settings WHERE id = 'default'`))!;
  }

  async getPublicCollectionStatus() {
    const s = await this.getSettings();
    const ready = Boolean(s.payments_enabled) && Boolean(s.bank_terms_acknowledged) && isValidUpiVpa(s.upi_id);
    return {
      payments_enabled: ready,
      currency: s.currency || 'INR',
      payee_name: s.payee_name || 'FLUXGET',
      payment_instructions: s.payment_instructions,
      requires_manual_verification: true,
    };
  }

  async updateSettings(
    actorProfileId: string,
    patch: Partial<{
      upi_id: string;
      payee_name: string;
      business_name: string;
      business_address: string;
      tax_label: string;
      payment_instructions: string;
      payments_enabled: boolean;
      bank_terms_acknowledged: boolean;
    }>,
  ) {
    const current = await this.getSettings();
    const nextUpi = patch.upi_id !== undefined ? patch.upi_id.trim() : current.upi_id;
    const nextEnabled = patch.payments_enabled !== undefined ? patch.payments_enabled : Boolean(current.payments_enabled);
    const nextAck =
      patch.bank_terms_acknowledged !== undefined
        ? patch.bank_terms_acknowledged
        : Boolean(current.bank_terms_acknowledged);

    if (nextUpi && !isValidUpiVpa(nextUpi)) {
      throw new EntitlementError('INVALID_UPI_ID', 'Enter a valid UPI ID / VPA such as name@okaxis', 400);
    }
    if (nextEnabled && !nextUpi) {
      throw new EntitlementError('UPI_ID_REQUIRED', 'Configure a valid personal UPI ID before enabling payments', 400);
    }
    if (nextEnabled && !nextAck) {
      throw new EntitlementError(
        'BANK_TERMS_ACK_REQUIRED',
        'Acknowledge the personal UPI bank & regulatory restriction notice before enabling live payments.',
        400,
      );
    }

    const now = new Date().toISOString();
    const boolVal = (v: boolean) => (this.ctx.db.dialect === 'postgres' ? v : v ? 1 : 0);
    const ackAt =
      nextAck && !current.bank_terms_acknowledged_at ? now : current.bank_terms_acknowledged_at;

    await this.ctx.db.run(
      `UPDATE upi_payment_settings SET
         upi_id = $1,
         payee_name = $2,
         business_name = $3,
         business_address = $4,
         tax_label = $5,
         payment_instructions = $6,
         payments_enabled = $7,
         bank_terms_acknowledged = $8,
         bank_terms_acknowledged_at = $9,
         updated_by = $10,
         updated_at = $11
       WHERE id = 'default'`,
      [
        nextUpi,
        (patch.payee_name ?? current.payee_name).trim() || 'FLUXGET',
        (patch.business_name ?? current.business_name).trim() || 'FLUXGET Studio SaaS',
        (patch.business_address ?? current.business_address).trim(),
        (patch.tax_label ?? current.tax_label).trim(),
        (patch.payment_instructions ?? current.payment_instructions).trim(),
        boolVal(nextEnabled),
        boolVal(nextAck),
        ackAt,
        actorProfileId,
        now,
      ],
    );
    return this.getSettings();
  }

  private async expireIfStale(row: PaymentRequestRow): Promise<PaymentRequestRow> {
    if (row.status !== 'PENDING_PAYMENT' && row.status !== 'CREATED') return row;
    if (Date.parse(row.expires_at) > Date.now()) return row;

    const now = new Date().toISOString();
    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE payment_requests SET status = 'EXPIRED', updated_at = $1 WHERE id = $2 AND status = $3`,
        [now, row.id, row.status],
      );
      await appendPaymentAudit(tx, {
        paymentRequestId: row.id,
        actorRole: 'system',
        fromStatus: row.status,
        toStatus: 'EXPIRED',
        note: 'Payment window expired before UTR submission',
      });
    });
    return { ...row, status: 'EXPIRED', updated_at: now };
  }

  async createPaymentRequest(
    photographerId: string,
    actorProfileId: string,
    input: {
      plan_id: string;
      coupon_code?: string;
      request_type?: 'new' | 'renewal' | 'upgrade';
    },
  ) {
    const [settings, plan, currentSub] = await Promise.all([
      this.getSettings(),
      this.plans.getPlanById(input.plan_id),
      this.plans.getCurrentSubscription(photographerId),
    ]);

    if (!plan || !plan.is_active || plan.is_trial || plan.price_paise <= 0) {
      throw new EntitlementError('INVALID_PAID_PLAN', 'Select an active paid subscription plan', 400);
    }
    if (!Boolean(settings.payments_enabled) || !Boolean(settings.bank_terms_acknowledged) || !isValidUpiVpa(settings.upi_id)) {
      throw new EntitlementError(
        'UPI_PAYMENTS_DISABLED',
        'Live UPI payments are currently disabled or unconfigured by the platform administrator.',
        503,
      );
    }

    let couponId: string | null = null;
    let discountPaise = 0;
    let expectedAmountPaise = plan.price_paise;
    if (input.coupon_code && input.coupon_code.trim()) {
      const evaluated = await this.coupons.validateForPlan({
        code: input.coupon_code,
        planId: plan.id,
        baseAmountPaise: plan.price_paise,
        photographerId,
      });
      couponId = evaluated.coupon.id;
      discountPaise = evaluated.discountPaise;
      expectedAmountPaise = evaluated.finalAmountPaise;
    }

    const requestId = crypto.randomUUID();
    const paymentRef = `FLX${new Date().toISOString().slice(2, 10).replace(/-/g, '')}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const note = `FLUXGET_${plan.slug.toUpperCase()}_${paymentRef}`;
    const upiUri = buildUpiPaymentUri({
      upiId: settings.upi_id,
      payeeName: settings.payee_name,
      amountPaise: expectedAmountPaise,
      transactionRef: paymentRef,
      note,
    });
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString(); // 60-min checkout window
    const reqType = input.request_type ?? (currentSub ? 'renewal' : 'new');

    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO payment_requests
           (id, payment_ref, photographer_id, subscription_id, plan_id, coupon_id, request_type,
            base_amount_paise, discount_paise, expected_amount_paise, currency,
            payee_upi_id, payee_name, upi_uri, status, expires_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'INR',$11,$12,$13,'PENDING_PAYMENT',$14,$15,$15)`,
        [
          requestId,
          paymentRef,
          photographerId,
          currentSub?.subscription.id ?? null,
          plan.id,
          couponId,
          reqType,
          plan.price_paise,
          discountPaise,
          expectedAmountPaise,
          settings.upi_id,
          settings.payee_name,
          upiUri,
          expiresAt,
          nowIso,
        ],
      );
      if (couponId) {
        await tx.run(
          `INSERT INTO coupon_redemptions (id, coupon_id, photographer_id, payment_request_id, discount_paise, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [crypto.randomUUID(), couponId, photographerId, requestId, discountPaise, nowIso],
        );
        await tx.run(`UPDATE coupons SET redemptions_count = redemptions_count + 1, updated_at = $1 WHERE id = $2`, [
          nowIso,
          couponId,
        ]);
      }
      await appendPaymentAudit(tx, {
        paymentRequestId: requestId,
        actorProfileId,
        actorRole: 'photographer',
        fromStatus: 'CREATED',
        toStatus: 'PENDING_PAYMENT',
        note: `Created UPI payment request for ${plan.name} (₹${(expectedAmountPaise / 100).toFixed(2)})`,
      });
    });

    return this.getCustomerPayment(photographerId, requestId);
  }

  async getCustomerPayment(photographerId: string, paymentId: string) {
    const raw = await this.ctx.db.get<PaymentRequestRow>(
      `SELECT * FROM payment_requests WHERE id = $1 AND photographer_id = $2`,
      [paymentId, photographerId],
    );
    if (!raw) return null;
    const row = await this.expireIfStale(raw);
    const [plan, settings, qrDataUrl, invoice] = await Promise.all([
      this.plans.getPlanById(row.plan_id),
      this.getSettings(),
      renderQrDataUrl(row.upi_uri),
      this.ctx.db.get<{ id: string; invoice_number: string }>(
        `SELECT id, invoice_number FROM invoices WHERE payment_request_id = $1`,
        [row.id],
      ),
    ]);
    return {
      ...row,
      amount_inr: Number((Number(row.expected_amount_paise) / 100).toFixed(2)),
      base_amount_inr: Number((Number(row.base_amount_paise) / 100).toFixed(2)),
      discount_inr: Number((Number(row.discount_paise) / 100).toFixed(2)),
      plan,
      payment_instructions: settings.payment_instructions,
      qr_data_url: qrDataUrl,
      invoice_id: invoice?.id ?? null,
      invoice_number: invoice?.invoice_number ?? null,
    };
  }

  async listCustomerPayments(photographerId: string) {
    const rows = await this.ctx.db.query<
      PaymentRequestRow & { plan_name: string; invoice_id: string | null; invoice_number: string | null }
    >(
      `SELECT pr.*, pl.name AS plan_name, inv.id AS invoice_id, inv.invoice_number
       FROM payment_requests pr
       LEFT JOIN plans pl ON pl.id = pr.plan_id
       LEFT JOIN invoices inv ON inv.payment_request_id = pr.id
       WHERE pr.photographer_id = $1
       ORDER BY pr.created_at DESC LIMIT 50`,
      [photographerId],
    );
    return Promise.all(
      rows.map(async (r) => {
        const synced = await this.expireIfStale(r);
        return { ...r, status: synced.status };
      }),
    );
  }

  /**
   * Customer submits UTR + optional payment screenshot as evidence.
   * CRITICAL SECURITY RULE: This NEVER marks a payment VERIFIED or PAID and NEVER activates a subscription.
   */
  async submitUtrEvidence(
    photographerId: string,
    actorProfileId: string,
    paymentId: string,
    input: {
      utr: string;
      payer_note?: string;
      evidence_filename?: string;
      evidence_base64?: string;
    },
  ) {
    const existing = await this.ctx.db.get<PaymentRequestRow>(
      `SELECT * FROM payment_requests WHERE id = $1 AND photographer_id = $2`,
      [paymentId, photographerId],
    );
    if (!existing) {
      throw new EntitlementError('NOT_FOUND', 'Payment request not found', 404);
    }

    const synced = await this.expireIfStale(existing);
    assertValidPaymentTransition(synced.status, 'SUBMITTED_FOR_VERIFICATION');

    const normalizedUtr = input.utr.trim().toUpperCase();
    if (!UTR_RE.test(normalizedUtr)) {
      throw new EntitlementError('INVALID_UTR', 'Enter a valid 8-32 character alphanumeric UTR / UPI reference', 400);
    }

    const duplicateUtr = await this.ctx.db.get<{ id: string }>(
      `SELECT id FROM payment_requests
       WHERE UPPER(submitted_utr) = $1
         AND id != $2
         AND status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED')
       LIMIT 1`,
      [normalizedUtr, paymentId],
    );
    if (duplicateUtr) {
      throw new EntitlementError(
        'DUPLICATE_UTR',
        'This UTR reference has already been submitted on another payment request',
        409,
      );
    }

    let evidencePath: string | null = synced.evidence_path;
    let evidenceFilename: string | null = synced.evidence_filename;
    if (input.evidence_base64) {
      const cleaned = input.evidence_base64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const buf = Buffer.from(cleaned, 'base64');
      if (buf.length > 2 * 1024 * 1024) {
        throw new EntitlementError('EVIDENCE_TOO_LARGE', 'Supporting screenshot must be 2 MB or smaller', 413);
      }
      const detected = detectImageMime(buf);
      if (!detected) {
        throw new EntitlementError('INVALID_EVIDENCE_TYPE', 'Supporting screenshot must be a valid JPEG, PNG, or WebP image', 415);
      }
      const evidenceDir = path.join(this.ctx.config.previewCacheDir, 'payment-evidence');
      await fs.mkdir(evidenceDir, { recursive: true });
      const ext = detected === 'image/png' ? 'png' : detected === 'image/webp' ? 'webp' : 'jpg';
      const target = path.join(evidenceDir, `${paymentId}.${ext}`);
      await fs.writeFile(target, buf);
      evidencePath = target;
      evidenceFilename = (input.evidence_filename || `utr-proof.${ext}`).slice(0, 120);
    }

    const now = new Date().toISOString();
    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE payment_requests SET
           status = 'SUBMITTED_FOR_VERIFICATION',
           submitted_utr = $1,
           payer_note = $2,
           evidence_filename = $3,
           evidence_path = $4,
           submitted_at = $5,
           updated_at = $5
         WHERE id = $6`,
        [normalizedUtr, input.payer_note?.trim().slice(0, 300) ?? null, evidenceFilename, evidencePath, now, paymentId],
      );
      await appendPaymentAudit(tx, {
        paymentRequestId: paymentId,
        actorProfileId,
        actorRole: 'photographer',
        fromStatus: synced.status,
        toStatus: 'SUBMITTED_FOR_VERIFICATION',
        note: `Customer submitted UTR ${normalizedUtr} (awaiting admin bank verification)`,
      });
    });

    return this.getCustomerPayment(photographerId, paymentId);
  }
}
