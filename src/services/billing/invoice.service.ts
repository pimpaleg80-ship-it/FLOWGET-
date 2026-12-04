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
    page.drawRectangle({ x: 0, y: 760, width: 595.28, height: 81.89, color: maroon });
    page.drawText('FLUXGET', { x: 48, y: 794, size: 22, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText('PAYMENT RECEIPT / INVOICE', { x: 350, y: 796, size: 12, font: fontBold, color: rgb(1, 1, 1) });

    let y = 720;
    const drawLine = (label: string, value: string, xLabel = 48, xVal = 200) => {
      page.drawText(label, { x: xLabel, y, size: 10, font: fontBold, color: muted });
      page.drawText(value, { x: xVal, y, size: 10.5, font: fontRegular, color: ink });
      y -= 20;
    };

    drawLine('Invoice Number', invoice.invoice_number);
    drawLine('Issued Date', invoice.issued_at.slice(0, 10));
    drawLine('Payment Reference', invoice.payment_reference);
    drawLine('Issuer', biz.business_name || 'FLUXGET Studio SaaS');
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
    page.drawText('Total Paid (Verified Bank Credit)', { x: 48, y, size: 11, font: fontBold, color: maroon });
    page.drawText(`INR ${paidInr}`, { x: 240, y, size: 13, font: fontBold, color: maroon });

    page.drawText(
      'Payment verified against bank statement / settlement reference. Computer-generated receipt.',
      { x: 48, y: 56, size: 9, font: fontRegular, color: muted },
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
