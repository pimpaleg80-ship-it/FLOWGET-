import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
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

  async issueManualInvoice(input: {
    photographerId: string;
    planName: string;
    description?: string;
    durationLabel?: string;
    amountPaise: number;
    discountPaise?: number;
    status?: 'PAID' | 'PENDING';
    billingPeriodStart?: string;
    billingPeriodEnd?: string;
    customerAddress?: string;
    paymentReference?: string;
    upiIdOverride?: string;
    actorProfileId?: string | null;
  }): Promise<InvoiceRow> {
    return this.ctx.db.transaction(async (tx) => {
      const cust = await tx.get<{ id: string; display_name: string | null; email: string }>(
        `SELECT ph.id, ph.display_name, pr.email
           FROM photographers ph
           JOIN profiles pr ON pr.id = ph.profile_id
          WHERE ph.id = $1`,
        [input.photographerId],
      );
      if (!cust) throw new EntitlementError('CUSTOMER_NOT_FOUND', 'Customer not found', 404);

      const settings = await tx.get<{
        business_name: string | null;
        business_address: string | null;
        tax_label: string | null;
        upi_id: string | null;
      }>(`SELECT business_name, business_address, tax_label, upi_id FROM upi_payment_settings LIMIT 1`);

      const now = new Date();
      const nowIso = now.toISOString();
      const startIso = input.billingPeriodStart || nowIso;
      const endIso = input.billingPeriodEnd || new Date(now.getTime() + 30 * 86_400_000).toISOString();
      const payReqId = crypto.randomUUID();
      const payRef =
        input.paymentReference?.trim() ||
        `MAN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const invStatus = input.status === 'PENDING' ? 'PENDING' : 'PAID';
      const reqStatus = invStatus === 'PAID' ? 'VERIFIED' : 'PENDING_PAYMENT';
      const discount = Math.max(0, input.discountPaise ?? 0);
      const amount = Math.max(0, input.amountPaise);
      const expiresAt = new Date(now.getTime() + 7 * 86_400_000).toISOString();

      const matchedPlan =
        (await tx.get<{ id: string }>(
          `SELECT id FROM plans WHERE LOWER(name) = LOWER($1) OR LOWER(slug) = LOWER($1) LIMIT 1`,
          [input.planName.trim()],
        )) ?? (await tx.get<{ id: string }>(`SELECT id FROM plans ORDER BY sort_order ASC LIMIT 1`));
      if (!matchedPlan) throw new EntitlementError('PLAN_NOT_FOUND', 'No plan catalog record available', 400);

      await tx.run(
        `INSERT INTO payment_requests
           (id, payment_ref, photographer_id, plan_id, request_type, base_amount_paise, discount_paise,
            expected_amount_paise, currency, payee_upi_id, payee_name, upi_uri, status, submitted_utr,
            payer_note, verified_by, verified_at, expires_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,'upgrade',$5,$6,$7,'INR',$8,$9,'manual://invoice',$10,$2,
                 $11,$12,$13,$14,$15,$15)`,
        [
          payReqId,
          payRef,
          input.photographerId,
          matchedPlan.id,
          amount + discount,
          discount,
          amount,
          input.upiIdOverride?.trim() || settings?.upi_id?.trim() || 'PhonePe QR',
          settings?.business_name?.trim() || 'FLUXGET',
          reqStatus,
          input.description?.trim() || `Manual invoice: ${input.planName}`,
          invStatus === 'PAID' ? input.actorProfileId ?? null : null,
          invStatus === 'PAID' ? nowIso : null,
          expiresAt,
          nowIso,
        ],
      );

      return this.createInvoiceForPaymentTx(tx, {
        paymentRequestId: payReqId,
        photographerId: input.photographerId,
        planName: input.planName,
        customerName: cust.display_name || cust.email,
        customerEmail: cust.email,
        amountPaise: amount,
        discountPaise: discount,
        billingPeriodStart: startIso,
        billingPeriodEnd: endIso,
        paymentReference: payRef,
        businessDetails: {
          business_name: settings?.business_name?.trim() || 'FLUXGET',
          business_address: settings?.business_address?.trim() || '',
          tax_label: settings?.tax_label?.trim() || '',
          payee_upi_id: input.upiIdOverride?.trim() || settings?.upi_id?.trim() || '',
          description: input.description?.trim() || `${input.planName} Plan`,
          duration_label: input.durationLabel?.trim() || '1 Month',
          invoice_status: invStatus,
          customer_address: input.customerAddress?.trim() || '',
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

  async deleteInvoice(invoiceId: string): Promise<{ deleted: boolean; invoice_number?: string }> {
    const existing = await this.getInvoiceById(invoiceId);
    if (!existing) return { deleted: false };
    const res = await this.ctx.db.run(`DELETE FROM invoices WHERE id = $1`, [invoiceId]);
    return { deleted: res.changes > 0, invoice_number: existing.invoice_number };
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

    const maroon = rgb(0.48, 0.04, 0.18); // #7A0B2E
    const fluxYellow = rgb(1, 0.84, 0.04); // #FFD60A
    const ink = rgb(0.11, 0.11, 0.13);
    const muted = rgb(0.42, 0.42, 0.47);
    const ruleColor = rgb(0.86, 0.82, 0.84);
    const softBg = rgb(0.99, 0.96, 0.97);
    const emerald = rgb(0.06, 0.47, 0.29);

    const companyName = (biz.business_name || 'FLUXGET').trim();
    const invStatus = (biz.invoice_status || 'PAID').toUpperCase();
    const durationLabel = biz.duration_label || (biz.album_retention_days ? `1 Month (${biz.album_retention_days}d retention)` : '1 Month');
    const description = biz.description || `${invoice.plan_name} Subscription`;

    // Top Header: Brand Logo on left, INVOICE + dates on right
    page.drawText('FLUX', { x: 46, y: 778, size: 24, font: fontBold, color: maroon });
    page.drawRectangle({ x: 112, y: 772, width: 58, height: 28, color: fluxYellow });
    page.drawText('GET', { x: 119, y: 778, size: 22, font: fontBold, color: maroon });

    page.drawText('INVOICE', { x: 428, y: 782, size: 24, font: fontBold, color: maroon });
    page.drawText(`Invoice No: ${invoice.invoice_number}`, { x: 378, y: 762, size: 9, font: fontRegular, color: ink });
    page.drawText(`Issue Date: ${invoice.issued_at.slice(0, 10)}`, { x: 378, y: 749, size: 9, font: fontRegular, color: ink });
    page.drawText(`Expiry / Due: ${invoice.billing_period_end.slice(0, 10)}`, { x: 378, y: 736, size: 9, font: fontRegular, color: ink });

    page.drawLine({ start: { x: 46, y: 722 }, end: { x: 549, y: 722 }, thickness: 1, color: ruleColor });

    // BILL TO & FROM pills
    page.drawRectangle({ x: 46, y: 690, width: 74, height: 18, color: maroon });
    page.drawText('BILL TO', { x: 58, y: 695, size: 9, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText(invoice.customer_name.slice(0, 36), { x: 46, y: 672, size: 11, font: fontBold, color: ink });
    page.drawText(invoice.customer_email.slice(0, 42), { x: 46, y: 657, size: 9.5, font: fontRegular, color: muted });
    if (biz.customer_address) {
      page.drawText(biz.customer_address.slice(0, 46), { x: 46, y: 643, size: 9, font: fontRegular, color: muted });
    }

    page.drawRectangle({ x: 325, y: 690, width: 64, height: 18, color: maroon });
    page.drawText('FROM', { x: 340, y: 695, size: 9, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText(companyName.slice(0, 34), { x: 325, y: 672, size: 11, font: fontBold, color: ink });
    let fromY = 657;
    if (biz.business_address) {
      page.drawText(biz.business_address.slice(0, 44), { x: 325, y: fromY, size: 9, font: fontRegular, color: muted });
      fromY -= 13;
    }
    if (biz.tax_label) {
      page.drawText(`Tax ID: ${biz.tax_label.slice(0, 32)}`, { x: 325, y: fromY, size: 9, font: fontRegular, color: muted });
      fromY -= 13;
    }
    page.drawText('Email: hqfluxget@gmail.com', { x: 325, y: fromY, size: 9, font: fontRegular, color: muted });
    page.drawText('Website: flowget.vercel.app', { x: 325, y: fromY - 13, size: 9, font: fontRegular, color: muted });

    // | INVOICE DETAILS Table
    const secY = 598;
    page.drawRectangle({ x: 46, y: secY, width: 3.5, height: 15, color: maroon });
    page.drawText('INVOICE DETAILS', { x: 56, y: secY + 2, size: 12, font: fontBold, color: maroon });

    const tblTop = 566;
    page.drawRectangle({ x: 46, y: tblTop, width: 503, height: 24, color: maroon });
    page.drawText('DESCRIPTION', { x: 58, y: tblTop + 8, size: 9, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText('PLAN', { x: 256, y: tblTop + 8, size: 9, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText('DURATION', { x: 356, y: tblTop + 8, size: 9, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText('AMOUNT', { x: 472, y: tblTop + 8, size: 9, font: fontBold, color: rgb(1, 1, 1) });

    const grossInr = ((Number(invoice.amount_paise) + Number(invoice.discount_paise)) / 100).toFixed(2);
    const discountInr = (Number(invoice.discount_paise) / 100).toFixed(2);
    const paidInr = (Number(invoice.amount_paise) / 100).toFixed(2);

    const rowY = tblTop - 28;
    page.drawRectangle({
      x: 46,
      y: rowY,
      width: 503,
      height: 28,
      color: rgb(1, 1, 1),
      borderColor: ruleColor,
      borderWidth: 1,
    });
    page.drawText(description.slice(0, 32), { x: 58, y: rowY + 10, size: 9.5, font: fontRegular, color: ink });
    page.drawText(invoice.plan_name.slice(0, 14), { x: 256, y: rowY + 10, size: 9.5, font: fontBold, color: maroon });
    page.drawText(durationLabel.slice(0, 20), { x: 356, y: rowY + 10, size: 9, font: fontRegular, color: ink });
    page.drawText(`Rs. ${grossInr}`, { x: 472, y: rowY + 10, size: 9.5, font: fontBold, color: ink });

    const periodRowY = rowY - 24;
    page.drawRectangle({
      x: 46,
      y: periodRowY,
      width: 503,
      height: 24,
      color: softBg,
      borderColor: ruleColor,
      borderWidth: 1,
    });
    page.drawText(
      `Period: ${invoice.billing_period_start.slice(0, 10)} to ${invoice.billing_period_end.slice(0, 10)}   |   Ref: ${invoice.payment_reference}`,
      { x: 58, y: periodRowY + 8, size: 8.5, font: fontRegular, color: muted },
    );

    // | PAYMENT DETAILS (QR on left, totals + status pill on right)
    const payY = 474;
    page.drawRectangle({ x: 46, y: payY, width: 3.5, height: 15, color: maroon });
    page.drawText('PAYMENT DETAILS', { x: 56, y: payY + 2, size: 12, font: fontBold, color: maroon });

    // Vertical divider between QR and totals
    page.drawLine({ start: { x: 300, y: 270 }, end: { x: 300, y: payY - 8 }, thickness: 1, color: ruleColor });

    // QR Code Box (embed dynamic UPI QR if upi_id configured, else bundled PhonePe QR)
    page.drawRectangle({
      x: 92,
      y: 332,
      width: 120,
      height: 120,
      borderColor: maroon,
      borderWidth: 1.5,
      color: rgb(1, 1, 1),
    });

    let qrEmbedded = false;
    const upiId = (biz.payee_upi_id || '').trim();
    if (upiId && upiId.includes('@')) {
      const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(companyName)}&am=${paidInr}&cu=INR&tn=${encodeURIComponent(invoice.invoice_number)}`;
      const qrPng = await QRCode.toBuffer(upiUri, { type: 'png', width: 240, margin: 1 }).catch(() => null);
      if (qrPng) {
        const img = await pdf.embedPng(qrPng);
        page.drawImage(img, { x: 96, y: 336, width: 112, height: 112 });
        qrEmbedded = true;
      }
    }
    if (!qrEmbedded) {
      const phonePePath = path.resolve('migrations/phonepe-qr.jpg');
      if (fs.existsSync(phonePePath)) {
        const jpgBytes = fs.readFileSync(phonePePath);
        const img = await pdf.embedJpg(jpgBytes);
        page.drawImage(img, { x: 96, y: 336, width: 112, height: 112 });
        qrEmbedded = true;
      }
    }
    if (!qrEmbedded) {
      const fallbackPng = await QRCode.toBuffer('https://flowget.vercel.app', { type: 'png', width: 220, margin: 1 });
      const img = await pdf.embedPng(fallbackPng);
      page.drawImage(img, { x: 96, y: 336, width: 112, height: 112 });
    }

    page.drawText(`UPI ID: ${upiId || 'Scan PhonePe QR'}`, { x: 84, y: 314, size: 9, font: fontBold, color: ink });
    page.drawText('Scan the QR code or use the UPI ID to pay.', { x: 64, y: 298, size: 8, font: fontRegular, color: muted });
    page.drawText('Share payment confirmation after transfer.', { x: 66, y: 286, size: 8, font: fontRegular, color: muted });

    // Right side totals
    let totY = 434;
    page.drawText('Subtotal', { x: 330, y: totY, size: 11, font: fontBold, color: ink });
    page.drawText(`Rs. ${grossInr}`, { x: 458, y: totY, size: 11, font: fontRegular, color: ink });
    totY -= 22;
    if (Number(invoice.discount_paise) > 0) {
      page.drawText('Discount', { x: 330, y: totY, size: 11, font: fontBold, color: ink });
      page.drawText(`- Rs. ${discountInr}`, { x: 454, y: totY, size: 11, font: fontRegular, color: ink });
      totY -= 22;
    }
    page.drawLine({ start: { x: 330, y: totY + 6 }, end: { x: 540, y: totY + 6 }, thickness: 1, color: ruleColor });
    totY -= 16;
    page.drawText('GRAND TOTAL', { x: 330, y: totY, size: 12, font: fontBold, color: maroon });
    page.drawText(`Rs. ${paidInr}`, { x: 452, y: totY, size: 13, font: fontBold, color: maroon });

    const isPending = invStatus === 'PENDING';
    page.drawRectangle({
      x: 382,
      y: totY - 40,
      width: 118,
      height: 24,
      color: isPending ? fluxYellow : emerald,
    });
    page.drawText(isPending ? 'PENDING' : 'PAID', {
      x: isPending ? 416 : 426,
      y: totY - 32,
      size: 10.5,
      font: fontBold,
      color: isPending ? maroon : rgb(1, 1, 1),
    });

    // Small Terms & Conditions
    const termsY = 128;
    page.drawLine({ start: { x: 46, y: termsY + 14 }, end: { x: 549, y: termsY + 14 }, thickness: 0.75, color: ruleColor });
    page.drawText('Terms & Conditions:', { x: 46, y: termsY, size: 8, font: fontBold, color: maroon });
    page.drawText(
      '1. Valid only for the billing period and expiry date shown above (manual renewal; no auto-debit).',
      { x: 46, y: termsY - 12, size: 7.5, font: fontRegular, color: muted },
    );
    page.drawText(
      '2. Published albums stay live for your plan retention window; original Google Drive photos remain untouched.',
      { x: 46, y: termsY - 23, size: 7.5, font: fontRegular, color: muted },
    );
    page.drawText(
      `3. Computer-generated invoice issued by ${companyName}. Non-transferable unless refunded per policy.`,
      { x: 46, y: termsY - 34, size: 7.5, font: fontRegular, color: muted },
    );

    // Bottom Branded Footer
    page.drawLine({ start: { x: 46, y: 66 }, end: { x: 549, y: 66 }, thickness: 1, color: ruleColor });
    page.drawText('Thank you for choosing FLUXGET.', { x: 46, y: 46, size: 9, font: fontBold, color: maroon });
    page.drawText('Support: hqfluxget@gmail.com   |   flowget.vercel.app', {
      x: 274,
      y: 46,
      size: 9,
      font: fontRegular,
      color: muted,
    });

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
