import crypto from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { AppContext } from '../../context.ts';
import type { DbClient } from '../../db/types.ts';
import { EntitlementError } from '../billing/plans.service.ts';
import { appendPaymentAudit, assertValidPaymentTransition, type PaymentRequestRow } from '../payments/upi.service.ts';

export interface InvoiceRow {
  id: string;
  invoice_number: string;
  payment_request_id: string;
  photographer_id: string;
  plan_name: string;
  customer_name: string;
  customer_email: string;
  amount_paise: number;
  discount_paise: number;
  currency: string;
  billing_period_start: string;
  billing_period_end: string;
  payment_reference: string;
  business_details_json: string | Record<string, unknown>;
  issued_at: string;
  created_at: string;
}

export interface RefundRow {
  id: string;
  payment_request_id: string;
  photographer_id: string;
  amount_paise: number;
  reason: string;
  status: 'REFUND_PENDING' | 'REFUNDED' | 'REJECTED';
  bank_transfer_ref: string | null;
  refund_date: string | null;
  requested_by: string | null;
  processed_by: string | null;
  created_at: string;
  updated_at: string;
}

export class InvoiceService {
  private ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async createInvoiceForPaymentTx(
    tx: DbClient,
    input: {
      paymentRequestId: string;
      photographerId: string;
      planName: string;
      customerName: string;
      customerEmail: string;
      amountPaise: number;
      discountPaise: number;
      billingPeriodStart: string;
      billingPeriodEnd: string;
      paymentReference: string;
      businessDetails: {
        business_name: string;
        business_address: string;
        tax_label: string;
        payee_upi_id: string;
      };
    },
  ): Promise<InvoiceRow> {
    const existing = await tx.get<InvoiceRow>(`SELECT * FROM invoices WHERE payment_request_id = $1`, [
      input.paymentRequestId,
    ]);
    if (existing) return existing;

    const nowIso = new Date().toISOString();
    const invoiceNumber = `FLX-INV-${nowIso.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const id = crypto.randomUUID();
    await tx.run(
      `INSERT INTO invoices
         (id, invoice_number, payment_request_id, photographer_id, plan_name, customer_name, customer_email,
          amount_paise, discount_paise, currency, billing_period_start, billing_period_end,
          payment_reference, business_details_json, issued_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'INR',$10,$11,$12,$13,$14,$14)`,
      [
        id,
        invoiceNumber,
        input.paymentRequestId,
        input.photographerId,
        input.planName,
        input.customerName,
        input.customerEmail,
        input.amountPaise,
        input.discountPaise,
        input.billingPeriodStart,
        input.billingPeriodEnd,
        input.paymentReference,
        JSON.stringify(input.businessDetails),
        nowIso,
      ],
    );
    const created = await tx.get<InvoiceRow>(`SELECT * FROM invoices WHERE id = $1`, [id]);
    if (!created) throw new Error('Failed to insert invoice');
    return created;
  }

  async issueInvoiceForGrant(input: {
    photographerId: string;
    paymentRequestId?: string;
    subscriptionId: string;
    planName: string;
    planSlug?: string;
    retentionDays?: number;
    amountPaise: number;
    discountPaise?: number;
    billingPeriodStart: string;
    billingPeriodEnd: string;
    paymentReference?: string;
    paymentMethod?: string;
    actorProfileId?: string | null;
  }): Promise<InvoiceRow> {
    return this.ctx.db.transaction(async (tx) => {
      const cust = await tx.get<{ display_name: string | null; email: string }>(
        `SELECT ph.display_name, pr.email
           FROM photographers ph
           JOIN profiles pr ON pr.id = ph.profile_id
          WHERE ph.id = $1`,
        [input.photographerId],
      );
      const settings = await tx.get<{
        business_name: string | null;
        business_address: string | null;
        tax_label: string | null;
        upi_id: string | null;
      }>(`SELECT business_name, business_address, tax_label, upi_id FROM upi_payment_settings LIMIT 1`);

      const now = new Date().toISOString();
      let paymentReqId = input.paymentRequestId;
      let payRef = input.paymentReference || `ADM-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      if (!paymentReqId) {
        // Ensure a verified payment_request record exists to link the invoice cleanly
        const latestVerified = await tx.get<{ id: string; payment_ref: string }>(
          `SELECT id, payment_ref FROM payment_requests
            WHERE photographer_id = $1 AND subscription_id = $2 AND status = 'VERIFIED'
            ORDER BY created_at DESC LIMIT 1`,
          [input.photographerId, input.subscriptionId],
        );
        if (latestVerified) {
          paymentReqId = latestVerified.id;
          payRef = latestVerified.payment_ref;
        } else {
          paymentReqId = crypto.randomUUID();
          const planRow = await tx.get<{ id: string }>(
            `SELECT plan_id AS id FROM subscriptions WHERE id = $1`,
            [input.subscriptionId],
          );
          const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
          await tx.run(
            `INSERT INTO payment_requests
               (id, payment_ref, photographer_id, plan_id, request_type, base_amount_paise, discount_paise,
                expected_amount_paise, currency, payee_upi_id, payee_name, upi_uri, status, submitted_utr,
                payer_note, verified_by, verified_at, subscription_id, expires_at, created_at, updated_at)
             VALUES ($1,$2,$3,$4,'upgrade',$5,$6,$7,'INR',$8,$9,'manual://admin','VERIFIED',$2,
                     'Admin plan activation',$10,$11,$12,$13,$11,$11)`,
            [
              paymentReqId,
              payRef,
              input.photographerId,
              planRow?.id ?? null,
              input.amountPaise + (input.discountPaise ?? 0),
              input.discountPaise ?? 0,
              input.amountPaise,
              input.paymentMethod ?? 'Admin Grant',
              settings?.business_name?.trim() || 'FLUXGET',
              input.actorProfileId ?? null,
              now,
              input.subscriptionId,
              expiresAt,
            ],
          );
        }
      }

      return this.createInvoiceForPaymentTx(tx, {
        paymentRequestId: paymentReqId,
        photographerId: input.photographerId,
        planName: input.planName,
        customerName: cust?.display_name || cust?.email || 'Customer',
        customerEmail: cust?.email || '',
        amountPaise: input.amountPaise,
        discountPaise: input.discountPaise ?? 0,
        billingPeriodStart: input.billingPeriodStart,
        billingPeriodEnd: input.billingPeriodEnd,
        paymentReference: payRef,
        businessDetails: {
          business_name: settings?.business_name?.trim() || 'FLUXGET',
          business_address: settings?.business_address?.trim() || '',
          tax_label: settings?.tax_label?.trim() || '',
          payee_upi_id: settings?.upi_id?.trim() || '',
          ...(input.retentionDays ? { album_retention_days: String(input.retentionDays) } : {}),
        } as {
          business_name: string;
          business_address: string;
          tax_label: string;
          payee_upi_id: string;
        },
      });
    });
  }

  async getInvoiceById(invoiceId: string): Promise<InvoiceRow | null> {
    return (await this.ctx.db.get<InvoiceRow>(`SELECT * FROM invoices WHERE id = $1`, [invoiceId])) ?? null;
  }

  async listCustomerInvoices(photographerId: string): Promise<InvoiceRow[]> {
    return this.ctx.db.query<InvoiceRow>(
      `SELECT * FROM invoices WHERE photographer_id = $1 ORDER BY issued_at DESC LIMIT 50`,
      [photographerId],
    );
  }

  async listAllInvoices(limit = 50, offset = 0): Promise<InvoiceRow[]> {
    return this.ctx.db.query<InvoiceRow>(
      `SELECT * FROM invoices ORDER BY issued_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
  }

  async renderInvoicePdf(invoice: InvoiceRow): Promise<Uint8Array> {
    const biz =
      typeof invoice.business_details_json === 'string'
        ? (JSON.parse(invoice.business_details_json || '{}') as Record<string, string>)
        : (invoice.business_details_json as Record<string, string>);

    const pdf = await PDFDocument.create();
    const page = pdf.addPage([595.28, 841.89]); // A4
    const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

    const maroon = rgb(0.46, 0.03, 0.16);
    const ink = rgb(0.11, 0.11, 0.13);
    const muted = rgb(0.42, 0.42, 0.47);
    const ruleColor = rgb(0.88, 0.88, 0.9);

    // Header band
    const companyName = (biz.business_name || 'FLUXGET').trim();
    page.drawRectangle({ x: 0, y: 760, width: 595.28, height: 81.89, color: maroon });
    page.drawText(companyName.slice(0, 32), { x: 48, y: 794, size: 20, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText('INVOICE / RECEIPT', { x: 410, y: 796, size: 12, font: fontBold, color: rgb(1, 1, 1) });

    let y = 720;
    const drawLine = (label: string, value: string, xLabel = 48, xVal = 200) => {
      page.drawText(label, { x: xLabel, y, size: 10, font: fontBold, color: muted });
      page.drawText(value, { x: xVal, y, size: 10.5, font: fontRegular, color: ink });
      y -= 20;
    };

    drawLine('Invoice Number', invoice.invoice_number);
    drawLine('Issued Date', invoice.issued_at.slice(0, 10));
    drawLine('Payment Reference', invoice.payment_reference);
    drawLine('Company', companyName);
    if (biz.business_address) drawLine('Address', biz.business_address);
    if (biz.tax_label) drawLine('Tax Registration', biz.tax_label);

    y -= 10;
    page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: ruleColor });
    y -= 24;

    drawLine('Billed To', `${invoice.customer_name} (${invoice.customer_email})`);
    drawLine('Subscription Plan', invoice.plan_name);
    drawLine(
      'Billing Period',
      `${invoice.billing_period_start.slice(0, 10)} to ${invoice.billing_period_end.slice(0, 10)}`,
    );
    drawLine('Plan Expiry Date', invoice.billing_period_end.slice(0, 10));
    if (biz.album_retention_days) {
      drawLine('Album Retention', `${biz.album_retention_days} days per published album`);
    }

    y -= 10;
    page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: ruleColor });
    y -= 24;

    const grossInr = ((Number(invoice.amount_paise) + Number(invoice.discount_paise)) / 100).toFixed(2);
    const discountInr = (Number(invoice.discount_paise) / 100).toFixed(2);
    const paidInr = (Number(invoice.amount_paise) / 100).toFixed(2);

    drawLine('Subtotal (INR)', `INR ${grossInr}`);
    if (Number(invoice.discount_paise) > 0) {
      drawLine('Coupon Discount', `- INR ${discountInr}`);
    }
    page.drawText('Total Paid (Verified)', { x: 48, y, size: 11, font: fontBold, color: maroon });
    page.drawText(`INR ${paidInr}`, { x: 240, y, size: 13, font: fontBold, color: maroon });

    const termsY = 112;
    page.drawLine({ start: { x: 48, y: termsY + 14 }, end: { x: 547, y: termsY + 14 }, thickness: 0.75, color: ruleColor });
    page.drawText('Terms & Conditions:', { x: 48, y: termsY, size: 8, font: fontBold, color: muted });
    page.drawText(
      '1. Subscription is active only for the billing period and expiry date shown above (no auto-renewal).',
      { x: 48, y: termsY - 12, size: 7.5, font: fontRegular, color: muted },
    );
    page.drawText(
      '2. Published galleries remain accessible for your plan retention window; Google Drive originals are never deleted on expiry.',
      { x: 48, y: termsY - 23, size: 7.5, font: fontRegular, color: muted },
    );
    page.drawText(
      `3. Computer-generated invoice issued by ${companyName}. Fees are non-transferable unless refunded per policy.`,
      { x: 48, y: termsY - 34, size: 7.5, font: fontRegular, color: muted },
    );

    return pdf.save();
  }

  async requestRefund(actorProfileId: string, actorRole: string, input: { payment_request_id: string; reason: string }) {
    const payment = await this.ctx.db.get<PaymentRequestRow>(`SELECT * FROM payment_requests WHERE id = $1`, [
      input.payment_request_id,
    ]);
    if (!payment) throw new EntitlementError('NOT_FOUND', 'Payment not found', 404);
    assertValidPaymentTransition(payment.status, 'REFUND_PENDING');

    const now = new Date().toISOString();
    const refundId = crypto.randomUUID();
    await this.ctx.db.transaction(async (tx) => {
      await tx.run(`UPDATE payment_requests SET status = 'REFUND_PENDING', updated_at = $1 WHERE id = $2`, [
        now,
        payment.id,
      ]);
      await tx.run(
        `INSERT INTO refunds
           (id, payment_request_id, photographer_id, amount_paise, reason, status, requested_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'REFUND_PENDING', $6, $7, $7)`,
        [refundId, payment.id, payment.photographer_id, payment.expected_amount_paise, input.reason.trim(), actorProfileId, now],
      );
      await appendPaymentAudit(tx, {
        paymentRequestId: payment.id,
        actorProfileId,
        actorRole,
        fromStatus: payment.status,
        toStatus: 'REFUND_PENDING',
        note: input.reason.trim(),
      });
    });
    return this.ctx.db.get<RefundRow>(`SELECT * FROM refunds WHERE id = $1`, [refundId]);
  }

  /**
   * Only marks REFUNDED after admin confirms actual bank transfer reference & refund date.
   */
  async confirmRefund(
    actorProfileId: string,
    refundId: string,
    input: { bank_transfer_ref: string; refund_date: string },
  ) {
    const refund = await this.ctx.db.get<RefundRow>(`SELECT * FROM refunds WHERE id = $1`, [refundId]);
    if (!refund) throw new EntitlementError('NOT_FOUND', 'Refund record not found', 404);
    if (refund.status !== 'REFUND_PENDING') {
      throw new EntitlementError('INVALID_REFUND_STATE', `Refund is already ${refund.status}`, 409);
    }

    const payment = await this.ctx.db.get<PaymentRequestRow>(`SELECT * FROM payment_requests WHERE id = $1`, [
      refund.payment_request_id,
    ]);
    if (!payment) throw new EntitlementError('NOT_FOUND', 'Parent payment not found', 404);
    assertValidPaymentTransition(payment.status, 'REFUNDED');

    const ref = input.bank_transfer_ref.trim();
    if (ref.length < 4) {
      throw new EntitlementError('BANK_REF_REQUIRED', 'Bank transfer reference is required to mark REFUNDED', 400);
    }

    const now = new Date().toISOString();
    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE refunds
         SET status = 'REFUNDED', bank_transfer_ref = $1, refund_date = $2, processed_by = $3, updated_at = $4
         WHERE id = $5`,
        [ref, input.refund_date, actorProfileId, now, refund.id],
      );
      await tx.run(`UPDATE payment_requests SET status = 'REFUNDED', updated_at = $1 WHERE id = $2`, [now, payment.id]);
      await appendPaymentAudit(tx, {
        paymentRequestId: payment.id,
        actorProfileId,
        actorRole: 'admin',
        fromStatus: payment.status,
        toStatus: 'REFUNDED',
        note: `Bank refund confirmed (${ref} on ${input.refund_date})`,
      });
    });
    return this.ctx.db.get<RefundRow>(`SELECT * FROM refunds WHERE id = $1`, [refundId]);
  }
}
