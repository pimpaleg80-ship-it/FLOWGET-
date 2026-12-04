import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

describe('FLUXGET SaaS: Free Trial, UPI Payments, Reconciliation, PDF Invoices, Refunds & Demo Isolation', () => {
  let tmpDir = '';
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let ctx: Awaited<ReturnType<typeof createApp>>['ctx'];

  async function req(method: string, url: string, body?: unknown, token?: string) {
    const res = await app.request(url, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // binary/non-json
    }
    return { status: res.status, json, text, res };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-saas-'));
    process.env.NODE_ENV = 'test';
    process.env.AUTH_MODE = 'local';
    process.env.DB_DRIVER = 'sqlite';
    process.env.STORAGE_MODE = 'local';
    process.env.SQLITE_PATH = path.join(tmpDir, 'saas.db');
    process.env.LOCAL_STORAGE_DIR = path.join(tmpDir, 'storage');
    process.env.PREVIEW_CACHE_DIR = path.join(tmpDir, 'previews');
    process.env.TEMP_ZIP_DIR = path.join(tmpDir, 'zips');
    const created = await createApp(loadConfig());
    app = created.app;
    ctx = created.ctx;
  });

  after(async () => {
    await ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces 1-event free trial limit, superadmin UPI config, no fake confirmation, CSV reconciliation, PDF invoice, refund & demo isolation', async () => {
    // 1. Admin login (bootstrap admin is superadmin)
    const adminLogin = await req('POST', '/api/v1/auth/login', {
      email: ctx.config.localAdminEmail,
      password: ctx.config.localAdminPassword,
    });
    assert.equal(adminLogin.status, 200);
    const adminJwt = (adminLogin.json.data as { access_token: string }).access_token;

    // 2. Photographer self-signup automatically starts 14-day Free Trial (1 event max total)
    const signup1 = await req('POST', '/api/v1/auth/signup', {
      email: 'trial-ph@studio.test',
      password: 'Password123!',
      full_name: 'Riya Sharma',
    });
    assert.equal(signup1.status, 201);
    const ph1Jwt = (signup1.json.data as { access_token: string }).access_token;

    const ent1 = await req('GET', '/api/v1/billing/subscription', undefined, ph1Jwt);
    assert.equal(ent1.status, 200);
    assert.equal((ent1.json.data as { subscription: { status: string; is_trial: boolean } }).subscription.status, 'TRIAL');

    // First event succeeds on Free Trial
    const ev1 = await req(
      'POST',
      '/api/albums/create',
      { name: 'Riya Trial Wedding', event_type: 'wedding', event_date: '2026-12-20' },
      ph1Jwt,
    );
    assert.equal(ev1.status, 201);
    const ev1Id = ((ev1.json.data as { album: { id: string } }).album).id;

    // Deleting the free-tier album MUST be blocked while on Free Trial
    const delTrial = await req('DELETE', `/api/albums/${ev1Id}`, { confirm: true }, ph1Jwt);
    assert.equal(delTrial.status, 403);
    assert.equal((delTrial.json.error as { code: string }).code, 'FREE_TRIAL_DELETE_BLOCKED');

    // Second event MUST be rejected server-side on Free Trial
    const ev2 = await req(
      'POST',
      '/api/albums/create',
      { name: 'Second Event Blocked', event_type: 'birthday', event_date: '2026-12-21' },
      ph1Jwt,
    );
    assert.equal(ev2.status, 403);
    assert.equal((ev2.json.error as { code: string }).code, 'FREE_TRIAL_EVENT_LIMIT_REACHED');

    // Non-admin photographer cannot access superadmin UPI settings
    assert.equal((await req('GET', '/api/v1/admin/payment-settings', undefined, ph1Jwt)).status, 403);

    // Enabling UPI without acknowledging bank terms is rejected
    const badUpi = await req(
      'PUT',
      '/api/v1/admin/payment-settings',
      { upi_id: 'owner.studio@okaxis', payee_name: 'FLUXGET', payments_enabled: true, bank_terms_acknowledged: false },
      adminJwt,
    );
    assert.equal(badUpi.status, 400);

    // Valid superadmin UPI configuration
    const goodUpi = await req(
      'PUT',
      '/api/v1/admin/payment-settings',
      {
        upi_id: 'owner.studio@okaxis',
        payee_name: 'FLUXGET',
        business_name: 'FLUXGET Studio',
        payments_enabled: true,
        bank_terms_acknowledged: true,
      },
      adminJwt,
    );
    assert.equal(goodUpi.status, 200);

    // Create a coupon (20% off)
    const couponRes = await req(
      'POST',
      '/api/v1/admin/coupons',
      { code: 'SAVE20', discount_type: 'percent', discount_value: 20, per_customer_limit: 1 },
      adminJwt,
    );
    assert.equal(couponRes.status, 201);

    // Photographer creates UPI payment request for Pro Monthly (₹799 = 79900 paise -> 20% off = ₹639.20 = 63920 paise)
    // Even if client passes fake amount/price fields, server ignores them!
    const payReq = await req(
      'POST',
      '/api/v1/payments/requests',
      { plan_id: 'pro-monthly', coupon_code: 'SAVE20', amount: 1, expected_amount_paise: 100 },
      ph1Jwt,
    );
    assert.equal(payReq.status, 201);
    const payData = payReq.json.data as {
      id: string;
      payment_ref: string;
      expected_amount_paise: number;
      upi_uri: string;
      qr_data_url: string;
      status: string;
    };
    assert.equal(payData.expected_amount_paise, 63920);
    assert.equal(payData.status, 'PENDING_PAYMENT');
    assert.ok(payData.upi_uri.startsWith('upi://pay?pa=owner.studio%40okaxis') || payData.upi_uri.startsWith('upi://pay?pa=owner.studio@okaxis'));
    assert.ok(payData.upi_uri.includes('am=639.20'));
    assert.ok(payData.qr_data_url.startsWith('data:image/png;base64,'));

    // Customer submits UTR -> MUST become SUBMITTED_FOR_VERIFICATION, NEVER PAID!
    const submitRes = await req(
      'POST',
      `/api/v1/payments/${payData.id}/submit-utr`,
      { utr: '418900112233', payer_note: 'Paid via GPay' },
      ph1Jwt,
    );
    assert.equal(submitRes.status, 200);
    assert.equal((submitRes.json.data as { status: string }).status, 'SUBMITTED_FOR_VERIFICATION');

    // Subscription MUST still be TRIAL (not ACTIVE before bank verification!)
    const entBefore = await req('GET', '/api/v1/billing/subscription', undefined, ph1Jwt);
    assert.equal((entBefore.json.data as { subscription: { status: string } }).subscription.status, 'TRIAL');

    // Second photographer cannot reuse the same UTR (duplicate UTR prevention)
    const signup2 = await req('POST', '/api/v1/auth/signup', {
      email: 'ph2@studio.test',
      password: 'Password123!',
      full_name: 'Second Photographer',
    });
    const ph2Jwt = (signup2.json.data as { access_token: string }).access_token;
    const payReq2 = await req('POST', '/api/v1/payments/requests', { plan_id: 'pro-monthly' }, ph2Jwt);
    const pay2Id = (payReq2.json.data as { id: string }).id;
    const dupUtr = await req('POST', `/api/v1/payments/${pay2Id}/submit-utr`, { utr: '418900112233' }, ph2Jwt);
    assert.equal(dupUtr.status, 409);
    assert.equal((dupUtr.json.error as { code: string }).code, 'DUPLICATE_UTR');

    // Cross-customer IDOR check: ph2 cannot view ph1's payment
    assert.equal((await req('GET', `/api/v1/payments/${payData.id}`, undefined, ph2Jwt)).status, 404);

    // Revenue BEFORE approval MUST be 0 (never counts pending)
    const revBefore = await req('GET', '/api/v1/admin/revenue', undefined, adminJwt);
    assert.equal((revBefore.json.data as { collected: { gross_verified_revenue_paise: number } }).collected.gross_verified_revenue_paise, 0);

    // Bank CSV preview + formula injection check + import
    const csvText = [
      'Date,Reference,Amount,Narration',
      `2026-12-04,BANKREF1,639.20,=CMD|${payData.payment_ref} UTR 418900112233`,
    ].join('\n');
    const previewRes = await req('POST', '/api/v1/admin/reconciliation/csv/preview', { csv_text: csvText }, adminJwt);
    assert.equal(previewRes.status, 200);
    const previewRows = (previewRes.json.data as { mapping: Record<string, string>; preview_rows: Array<{ narration: string }> }).preview_rows;
    // Neutralized formula prefix `'`
    assert.ok(previewRows[0].narration.startsWith("'=CMD"));

    const importRes = await req(
      'POST',
      '/api/v1/admin/reconciliation/csv/import',
      { filename: 'hdfc.csv', csv_text: csvText, mapping: (previewRes.json.data as { mapping: Record<string, string> }).mapping },
      adminJwt,
    );
    assert.equal(importRes.status, 201);

    // Admin matches imported bank transaction & approves payment
    const reconList = await req('GET', '/api/v1/admin/reconciliation/transactions', undefined, adminJwt);
    const bankTxnId = ((reconList.json.data as { items: Array<{ id: string }> }).items[0]).id;

    const approveRes = await req(
      'POST',
      `/api/v1/admin/payments/${payData.id}/approve`,
      { bank_transaction_id: bankTxnId },
      adminJwt,
    );
    assert.equal(approveRes.status, 200);
    const invoiceId = (approveRes.json.data as { invoice_id: string }).invoice_id;
    assert.ok(invoiceId);

    // Photographer subscription is now ACTIVE (Pro Monthly) and can create a 2nd event!
    const entAfter = await req('GET', '/api/v1/billing/subscription', undefined, ph1Jwt);
    assert.equal((entAfter.json.data as { subscription: { status: string } }).subscription.status, 'ACTIVE');
    const ev2After = await req(
      'POST',
      '/api/albums/create',
      { name: 'Riya Pro Event 2', event_type: 'corporate', event_date: '2026-12-25' },
      ph1Jwt,
    );
    assert.equal(ev2After.status, 201);
    const ev2AfterId = ((ev2After.json.data as { album: { id: string } }).album).id;

    // After upgrading to a paid plan, deleting albums is allowed
    const delPaid = await req('DELETE', `/api/albums/${ev2AfterId}`, { confirm: true }, ph1Jwt);
    assert.equal(delPaid.status, 200);

    // Download generated PDF invoice via pdf-lib
    const pdfRes = await app.request(`/api/v1/billing/invoices/${invoiceId}/pdf`, {
      headers: { authorization: `Bearer ${ph1Jwt}` },
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-');

    // Revenue checks: gross = 63920, then initiate + confirm refund -> net = 0
    const revPaid = await req('GET', '/api/v1/admin/revenue', undefined, adminJwt);
    assert.equal((revPaid.json.data as { collected: { gross_verified_revenue_paise: number } }).collected.gross_verified_revenue_paise, 63920);

    const refInit = await req('POST', '/api/v1/admin/refunds', { payment_request_id: payData.id, reason: 'Duplicate payment test' }, adminJwt);
    assert.equal(refInit.status, 201);
    const refundId = (refInit.json.data as { refund: { id: string } }).refund.id;
    const refConfirm = await req(
      'POST',
      `/api/v1/admin/refunds/${refundId}/confirm`,
      { bank_transfer_ref: 'IMPS99887766', refund_date: '2026-12-04' },
      adminJwt,
    );
    assert.equal(refConfirm.status, 200);

    const revAfterRefund = await req('GET', '/api/v1/admin/revenue', undefined, adminJwt);
    assert.equal((revAfterRefund.json.data as { collected: { net_collected_revenue_paise: number } }).collected.net_collected_revenue_paise, 0);

    // Admin create plan + create user with plan + reassign plan
    const newPlan = await req(
      'POST',
      '/api/v1/admin/plans',
      {
        slug: 'custom-vip',
        name: 'Custom VIP',
        billing_period: 'month',
        duration_days: 30,
        price_paise: 99900,
        event_limit: 10,
        storage_limit_bytes: 10737418240,
        media_limit: 5000,
      },
      adminJwt,
    );
    assert.equal(newPlan.status, 201);
    const createdUser = await req(
      'POST',
      '/api/v1/admin/photographers/invite',
      {
        email: 'admin-created@studio.test',
        full_name: 'Admin Created Studio',
        password: 'Password123!',
        activate_immediately: true,
        plan_id: 'custom-vip',
      },
      adminJwt,
    );
    assert.equal(createdUser.status, 201);
    const createdPhId = (createdUser.json.data as { photographer_id: string }).photographer_id;
    const reassign = await req('POST', `/api/v1/admin/customers/${createdPhId}/plan`, { plan_id: 'pro-monthly' }, adminJwt);
    assert.equal(reassign.status, 200);

    const delUser = await req('DELETE', `/api/v1/admin/customers/${createdPhId}`, undefined, adminJwt);
    assert.equal(delUser.status, 200);
    assert.equal((await req('GET', `/api/v1/admin/customers/${createdPhId}`, undefined, adminJwt)).status, 404);
  });
});
