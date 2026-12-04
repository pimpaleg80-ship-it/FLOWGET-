import crypto from 'node:crypto';
import { parse } from 'csv-parse/sync';
import type { AppContext } from '../../context.ts';
import { EntitlementError, PlansService } from '../billing/plans.service.ts';
import { InvoiceService } from '../billing/invoice.service.ts';
import { appendPaymentAudit, assertValidPaymentTransition, type PaymentRequestRow } from './upi.service.ts';

export interface BankTransactionRow {
  id: string;
  bank_reference: string;
  utr: string | null;
  amount_paise: number;
  txn_date: string;
  payer_name: string | null;
  payer_vpa: string | null;
  narration: string | null;
  source: 'manual' | 'csv';
  import_batch_id: string | null;
  matched_payment_id: string | null;
  status: 'unmatched' | 'matched' | 'ambiguous' | 'ignored';
  imported_by: string | null;
  imported_at: string;
  created_at: string;
}

export interface CsvColumnMapping {
  reference: string;
  utr?: string;
  amount: string;
  date: string;
  payer_name?: string;
  payer_vpa?: string;
  narration?: string;
}

/** Neutralizes Excel / spreadsheet CSV formula injection (`=`, `+`, `-`, `@`, tab, CR). */
export function sanitizeCsvText(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function parseAmountToPaise(raw: unknown): number {
  const cleaned = String(raw ?? '')
    .replace(/[₹,\sINRinr]/g, '')
    .trim();
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

function extractUtrFromText(text: string): string | null {
  const match = /\b(\d{12}|[A-Z0-9]{10,22})\b/i.exec(text);
  return match ? match[1].toUpperCase() : null;
}

function inferMapping(headers: string[]): CsvColumnMapping {
  const find = (patterns: RegExp[]) => headers.find((h) => patterns.some((p) => p.test(h))) ?? '';
  return {
    reference: find([/ref/i, /txn.?id/i, /utr/i, /rrn/i]) || headers[0] || '',
    utr: find([/utr/i, /rrn/i, /upi.?ref/i]) || undefined,
    amount: find([/credit/i, /amount/i, /amt/i, /deposit/i]) || headers[1] || '',
    date: find([/date/i, /txn.?dt/i, /posted/i]) || headers[2] || '',
    payer_name: find([/name/i, /payer/i, /remitter/i]) || undefined,
    payer_vpa: find([/vpa/i, /upi.?id/i]) || undefined,
    narration: find([/narration/i, /desc/i, /remarks/i, /particular/i]) || undefined,
  };
}

export class ReconciliationService {
  private ctx: AppContext;
  private plans: PlansService;
  private invoices: InvoiceService;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.plans = new PlansService(ctx);
    this.invoices = new InvoiceService(ctx);
  }

  private parseCsvRows(csvText: string): { headers: string[]; records: Array<Record<string, string>> } {
    const trimmed = csvText.trim();
    if (!trimmed) {
      throw new EntitlementError('EMPTY_CSV', 'Uploaded CSV statement is empty', 400);
    }
    if (Buffer.byteLength(trimmed, 'utf8') > 5 * 1024 * 1024) {
      throw new EntitlementError('CSV_TOO_LARGE', 'Bank CSV file exceeds 5 MB limit', 413);
    }
    const records = parse(trimmed, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true,
      relax_column_count: true,
    }) as Array<Record<string, string>>;
    if (!records.length) {
      throw new EntitlementError('EMPTY_CSV', 'CSV statement contains no transaction rows', 400);
    }
    const headers = Object.keys(records[0] ?? {});
    return { headers, records };
  }

  async previewCsv(csvText: string, explicitMapping?: Partial<CsvColumnMapping>) {
    const { headers, records } = this.parseCsvRows(csvText);
    const inferred = inferMapping(headers);
    const mapping: CsvColumnMapping = {
      reference: explicitMapping?.reference || inferred.reference,
      utr: explicitMapping?.utr || inferred.utr,
      amount: explicitMapping?.amount || inferred.amount,
      date: explicitMapping?.date || inferred.date,
      payer_name: explicitMapping?.payer_name || inferred.payer_name,
      payer_vpa: explicitMapping?.payer_vpa || inferred.payer_vpa,
      narration: explicitMapping?.narration || inferred.narration,
    };

    if (!mapping.reference || !mapping.amount || !mapping.date) {
      throw new EntitlementError(
        'MISSING_CSV_COLUMNS',
        'CSV mapping requires reference, amount, and date columns',
        400,
      );
    }

    const pending = await this.ctx.db.query<PaymentRequestRow>(
      `SELECT * FROM payment_requests WHERE status IN ('PENDING_PAYMENT', 'SUBMITTED_FOR_VERIFICATION', 'UNDER_REVIEW')`,
    );

    const previewRows = records.slice(0, 100).map((row, idx) => {
      const refRaw = sanitizeCsvText(row[mapping.reference]);
      const narration = sanitizeCsvText(mapping.narration ? row[mapping.narration] : '');
      const utrRaw = sanitizeCsvText(mapping.utr ? row[mapping.utr] : '') || extractUtrFromText(narration) || refRaw;
      const amountPaise = parseAmountToPaise(row[mapping.amount]);
      const txnDate = sanitizeCsvText(row[mapping.date]);
      const payerName = sanitizeCsvText(mapping.payer_name ? row[mapping.payer_name] : '');
      const payerVpa = sanitizeCsvText(mapping.payer_vpa ? row[mapping.payer_vpa] : '');

      const candidateMatches = pending.filter((p) => {
        const refMatch =
          (p.submitted_utr && utrRaw && p.submitted_utr.toUpperCase() === utrRaw.toUpperCase()) ||
          narration.toUpperCase().includes(p.payment_ref.toUpperCase()) ||
          refRaw.toUpperCase().includes(p.payment_ref.toUpperCase());
        return refMatch && Number(p.expected_amount_paise) === amountPaise;
      });

      return {
        row_index: idx + 1,
        bank_reference: refRaw,
        utr: utrRaw.toUpperCase() || null,
        amount_paise: amountPaise,
        amount_inr: Number((amountPaise / 100).toFixed(2)),
        txn_date: txnDate,
        payer_name: payerName || null,
        payer_vpa: payerVpa || null,
        narration: narration || null,
        candidate_payment_ids: candidateMatches.map((m) => m.id),
      };
    });

    return { headers, mapping, total_rows: records.length, preview_rows: previewRows };
  }

  async addManualTransaction(
    actorProfileId: string,
    input: {
      bank_reference: string;
      utr?: string;
      amount_paise: number;
      txn_date: string;
      payer_name?: string;
      payer_vpa?: string;
      narration?: string;
    },
  ) {
    const bankRef = sanitizeCsvText(input.bank_reference).toUpperCase();
    const utr = input.utr ? sanitizeCsvText(input.utr).toUpperCase() : null;
    if (!bankRef || input.amount_paise <= 0) {
      throw new EntitlementError('INVALID_BANK_TXN', 'Valid bank reference and positive amount are required', 400);
    }

    const dup = await this.ctx.db.get<{ id: string }>(
      `SELECT id FROM bank_transactions
       WHERE (UPPER(bank_reference) = $1 AND amount_paise = $2 AND txn_date = $3)
          OR ($4 IS NOT NULL AND UPPER(utr) = $4)
       LIMIT 1`,
      [bankRef, input.amount_paise, input.txn_date, utr],
    );
    if (dup) {
      throw new EntitlementError('DUPLICATE_BANK_TXN', 'Duplicate bank transaction already recorded', 409);
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.ctx.db.run(
      `INSERT INTO bank_transactions
         (id, bank_reference, utr, amount_paise, txn_date, payer_name, payer_vpa, narration,
          source, status, imported_by, imported_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'manual','unmatched',$9,$10,$10)`,
      [
        id,
        bankRef,
        utr,
        input.amount_paise,
        input.txn_date,
        input.payer_name ? sanitizeCsvText(input.payer_name) : null,
        input.payer_vpa ? sanitizeCsvText(input.payer_vpa) : null,
        input.narration ? sanitizeCsvText(input.narration) : null,
        actorProfileId,
        now,
      ],
    );
    return this.ctx.db.get<BankTransactionRow>(`SELECT * FROM bank_transactions WHERE id = $1`, [id]);
  }

  async importCsvBatch(
    actorProfileId: string,
    filename: string,
    csvText: string,
    mapping: CsvColumnMapping,
  ) {
    const preview = await this.previewCsv(csvText, mapping);
    const { records } = this.parseCsvRows(csvText);
    const batchId = crypto.randomUUID();
    const now = new Date().toISOString();
    let inserted = 0;
    let duplicates = 0;
    let candidateMatched = 0;

    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO bank_import_batches (id, filename, row_count, matched_count, duplicate_count, column_mapping_json, imported_by, created_at)
         VALUES ($1, $2, 0, 0, 0, $3, $4, $5)`,
        [batchId, sanitizeCsvText(filename), JSON.stringify(preview.mapping), actorProfileId, now],
      );

      for (const row of records.slice(0, 2000)) {
        const refRaw = sanitizeCsvText(row[preview.mapping.reference]).toUpperCase();
        const narration = sanitizeCsvText(preview.mapping.narration ? row[preview.mapping.narration] : '');
        const utrRaw =
          (sanitizeCsvText(preview.mapping.utr ? row[preview.mapping.utr] : '') || extractUtrFromText(narration) || refRaw).toUpperCase();
        const amountPaise = parseAmountToPaise(row[preview.mapping.amount]);
        const txnDate = sanitizeCsvText(row[preview.mapping.date]);
        if (!refRaw || amountPaise <= 0 || !txnDate) continue;

        const existing = await tx.get<{ id: string }>(
          `SELECT id FROM bank_transactions
           WHERE (UPPER(bank_reference) = $1 AND amount_paise = $2 AND txn_date = $3)
              OR ($4 <> '' AND UPPER(utr) = $4)
           LIMIT 1`,
          [refRaw, amountPaise, txnDate, utrRaw],
        );
        if (existing) {
          duplicates += 1;
          continue;
        }

        const matches = await tx.query<{ id: string }>(
          `SELECT id FROM payment_requests
           WHERE status IN ('PENDING_PAYMENT', 'SUBMITTED_FOR_VERIFICATION', 'UNDER_REVIEW')
             AND expected_amount_paise = $1
             AND (UPPER(COALESCE(submitted_utr, '')) = $2 OR $3 LIKE '%' || payment_ref || '%')`,
          [amountPaise, utrRaw, narration.toUpperCase()],
        );
        const status = matches.length > 1 ? 'ambiguous' : 'unmatched';
        if (matches.length === 1) candidateMatched += 1;

        await tx.run(
          `INSERT INTO bank_transactions
             (id, bank_reference, utr, amount_paise, txn_date, payer_name, payer_vpa, narration,
              source, import_batch_id, status, imported_by, imported_at, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'csv',$9,$10,$11,$12,$12)`,
          [
            crypto.randomUUID(),
            refRaw,
            utrRaw || null,
            amountPaise,
            txnDate,
            preview.mapping.payer_name ? sanitizeCsvText(row[preview.mapping.payer_name]) : null,
            preview.mapping.payer_vpa ? sanitizeCsvText(row[preview.mapping.payer_vpa]) : null,
            narration || null,
            batchId,
            status,
            actorProfileId,
            now,
          ],
        );
        inserted += 1;
      }

      await tx.run(
        `UPDATE bank_import_batches SET row_count = $1, matched_count = $2, duplicate_count = $3 WHERE id = $4`,
        [inserted, candidateMatched, duplicates, batchId],
      );
    });

    return {
      batch_id: batchId,
      imported_count: inserted,
      duplicate_count: duplicates,
      candidate_match_count: candidateMatched,
    };
  }

  /**
   * Authoritative server-side verification & subscription activation.
   * Marks payment VERIFIED -> PAID only after verifying bank reference or reconciled bank transaction,
   * then activates/extends the subscription and issues an invoice.
   */
  async approvePaymentAndActivate(
    actorProfileId: string,
    paymentId: string,
    input: { bank_transaction_id?: string; bank_reference?: string; note?: string },
  ) {
    const payment = await this.ctx.db.get<PaymentRequestRow>(`SELECT * FROM payment_requests WHERE id = $1`, [paymentId]);
    if (!payment) throw new EntitlementError('NOT_FOUND', 'Payment request not found', 404);
    assertValidPaymentTransition(payment.status, 'VERIFIED');

    const plan = await this.plans.getPlanById(payment.plan_id);
    if (!plan) throw new EntitlementError('PLAN_NOT_FOUND', 'Referenced plan no longer exists', 404);

    let bankRef = input.bank_reference?.trim().toUpperCase() || '';
    let bankTxn: BankTransactionRow | undefined;
    if (input.bank_transaction_id) {
      bankTxn = await this.ctx.db.get<BankTransactionRow>(`SELECT * FROM bank_transactions WHERE id = $1`, [
        input.bank_transaction_id,
      ]);
      if (!bankTxn) {
        throw new EntitlementError('BANK_TXN_NOT_FOUND', 'Bank transaction record not found', 404);
      }
      if (bankTxn.matched_payment_id && bankTxn.matched_payment_id !== payment.id) {
        throw new EntitlementError('BANK_TXN_ALREADY_MATCHED', 'Bank transaction is already matched to another payment', 409);
      }
      if (Number(bankTxn.amount_paise) < Number(payment.expected_amount_paise)) {
        throw new EntitlementError(
          'AMOUNT_MISMATCH',
          `Bank credit ₹${(Number(bankTxn.amount_paise) / 100).toFixed(2)} is less than expected ₹${(Number(payment.expected_amount_paise) / 100).toFixed(2)}`,
          409,
        );
      }
      bankRef = bankTxn.utr || bankTxn.bank_reference;
    }

    if (!bankRef) {
      throw new EntitlementError(
        'BANK_REFERENCE_REQUIRED',
        'Provide a verified bank statement transaction ID or confirmed bank settlement reference.',
        400,
      );
    }

    const customer = await this.ctx.db.get<{ display_name: string; email: string }>(
      `SELECT ph.display_name, pr.email
       FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id
       WHERE ph.id = $1`,
      [payment.photographer_id],
    );
    const settings = await this.ctx.db.get<{
      business_name: string;
      business_address: string;
      tax_label: string;
      upi_id: string;
    }>(`SELECT business_name, business_address, tax_label, upi_id FROM upi_payment_settings WHERE id = 'default'`);

    const now = new Date().toISOString();
    let subscriptionId = '';
    let invoiceId = '';

    await this.ctx.db.transaction(async (tx) => {
      if (bankTxn) {
        await tx.run(
          `UPDATE bank_transactions SET matched_payment_id = $1, status = 'matched' WHERE id = $2`,
          [payment.id, bankTxn.id],
        );
      }

      // Transition VERIFIED -> PAID explicitly inside atomic transaction
      await tx.run(
        `UPDATE payment_requests
         SET status = 'VERIFIED', bank_transaction_id = $1, bank_reference = $2,
             verified_by = $3, verified_at = $4, updated_at = $4
         WHERE id = $5`,
        [bankTxn?.id ?? null, bankRef, actorProfileId, now, payment.id],
      );
      await appendPaymentAudit(tx, {
        paymentRequestId: payment.id,
        actorProfileId,
        actorRole: 'admin',
        fromStatus: payment.status,
        toStatus: 'VERIFIED',
        note: `Bank credit matched (${bankRef})${input.note ? `: ${input.note}` : ''}`,
      });

      const subRes = await this.plans.activateOrExtendPaidTx(tx, {
        photographerId: payment.photographer_id,
        plan,
        actorProfileId,
        reason: `Verified UPI payment ${payment.payment_ref} (${bankRef})`,
      });
      subscriptionId = subRes.subscriptionId;

      await tx.run(
        `UPDATE payment_requests SET status = 'PAID', subscription_id = $1, paid_at = $2, updated_at = $2 WHERE id = $3`,
        [subscriptionId, now, payment.id],
      );
      await appendPaymentAudit(tx, {
        paymentRequestId: payment.id,
        actorProfileId,
        actorRole: 'admin',
        fromStatus: 'VERIFIED',
        toStatus: 'PAID',
        note: `Subscription activated (${plan.name})`,
      });

      const invoice = await this.invoices.createInvoiceForPaymentTx(tx, {
        paymentRequestId: payment.id,
        photographerId: payment.photographer_id,
        planName: plan.name,
        customerName: customer?.display_name || 'Photographer',
        customerEmail: customer?.email || '',
        amountPaise: Number(payment.expected_amount_paise),
        discountPaise: Number(payment.discount_paise),
        billingPeriodStart: subRes.periodStart,
        billingPeriodEnd: subRes.periodEnd,
        paymentReference: `${payment.payment_ref} / ${bankRef}`,
        businessDetails: {
          business_name: settings?.business_name || 'FLUXGET Studio SaaS',
          business_address: settings?.business_address || '',
          tax_label: settings?.tax_label || '',
          payee_upi_id: payment.payee_upi_id,
        },
      });
      invoiceId = invoice.id;
    });

    return { payment_id: payment.id, status: 'PAID' as const, subscription_id: subscriptionId, invoice_id: invoiceId };
  }

  async rejectPayment(actorProfileId: string, paymentId: string, reason: string) {
    const payment = await this.ctx.db.get<PaymentRequestRow>(`SELECT * FROM payment_requests WHERE id = $1`, [paymentId]);
    if (!payment) throw new EntitlementError('NOT_FOUND', 'Payment request not found', 404);
    assertValidPaymentTransition(payment.status, 'REJECTED');

    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new EntitlementError('REJECTION_REASON_REQUIRED', 'Provide a reason for rejecting payment', 400);
    }
    const now = new Date().toISOString();
    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE payment_requests SET status = 'REJECTED', rejection_reason = $1, updated_at = $2 WHERE id = $3`,
        [cleanReason, now, payment.id],
      );
      await appendPaymentAudit(tx, {
        paymentRequestId: payment.id,
        actorProfileId,
        actorRole: 'admin',
        fromStatus: payment.status,
        toStatus: 'REJECTED',
        note: cleanReason,
      });
    });

    return { payment_id: payment.id, status: 'REJECTED' as const, rejection_reason: cleanReason };
  }

  async listBankTransactions(status?: string, limit = 100) {
    if (status) {
      return this.ctx.db.query<BankTransactionRow>(
        `SELECT * FROM bank_transactions WHERE status = $1 ORDER BY imported_at DESC LIMIT $2`,
        [status, limit],
      );
    }
    return this.ctx.db.query<BankTransactionRow>(
      `SELECT * FROM bank_transactions ORDER BY imported_at DESC LIMIT $1`,
      [limit],
    );
  }
}
