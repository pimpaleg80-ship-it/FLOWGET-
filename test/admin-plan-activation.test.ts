import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { DEFAULT_GUEST_DESIGN } from '../src/services/albums/guest-design.ts';

describe('FLUXGET Admin-Granted Plan Activation, Sync & Security', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let adminJwt: string;
  let customerJwt: string;
  let photographerId: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-admin-plan-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'admin-plan.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_STAGING_DIR: path.join(tmpDir, 'staging'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-admin-plan-32!!',
      JWT_SECRET: 'test-jwt-secret-admin-plan-32!!!!!',
      ADMIN_EMAIL: 'admin-plan@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
      PUBLIC_GALLERY_BASE_URL: 'https://flowget.vercel.app/album',
    });

    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    const adminLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: cfg.localAdminEmail, password: cfg.localAdminPassword }),
    });
    assert.equal(adminLogin.status, 200);
    adminJwt = ((await adminLogin.json()) as { data: { access_token: string } }).data.access_token;

    // Customer signs up -> starts Free Trial automatically
    const signupRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'trial-customer@fluxget.test',
        password: 'Password123!',
        full_name: 'Trial Customer',
      }),
    });
    assert.equal(signupRes.status, 201);
    customerJwt = ((await signupRes.json()) as { data: { access_token: string } }).data.access_token;

    const phRow = await ctx.db.get<{ id: string }>(
      `SELECT ph.id FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id WHERE pr.email = $1`,
      ['trial-customer@fluxget.test'],
    );
    assert.ok(phRow);
    photographerId = phRow.id;
  });

  after(() => {
    ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('activates Standard, upgrades to Premium, downgrades to Mini with single active subscription and closes pending requests', async () => {
    // Customer creates a pending plan request
    const reqPlan = await app.request('/api/v1/billing/plan-requests', {
      method: 'POST',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ plan_id: 'standard-monthly' }),
    });
    assert.equal(reqPlan.status, 201);

    // Admin grants Standard using normalized identifier 'standard'
    const grantStd = await app.request(`/api/v1/admin/customers/${photographerId}/plan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ plan_id: 'standard', reason: 'Admin verified payment' }),
    });
    assert.equal(grantStd.status, 200);
    const grantStdBody = (await grantStd.json()) as {
      data: {
        invoice?: {
          id: string;
          invoice_number: string;
          plan_name: string;
          billing_period_end: string;
          business_details_json: string;
        } | null;
      };
    };
    assert.ok(grantStdBody.data.invoice?.id, 'Expected auto-generated invoice on plan grant');
    assert.equal(grantStdBody.data.invoice.plan_name, 'Standard');
    assert.ok(grantStdBody.data.invoice.billing_period_end, 'Expected expiry date on invoice');

    const pdfRes = await app.request(`/api/v1/admin/invoices/${grantStdBody.data.invoice.id}/pdf`, {
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(pdfRes.status, 200);
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    assert.ok(pdfBytes.subarray(0, 5).toString('utf8') === '%PDF-');

    // Customer immediately reads authoritative entitlement -> Standard (15 days), pending_request cleared
    const entStdRes = await app.request('/api/v1/billing/subscription', {
      headers: { authorization: `Bearer ${customerJwt}` },
    });
    assert.equal(entStdRes.status, 200);
    const entStd = ((await entStdRes.json()) as {
      data: {
        plan: { slug: string; price_inr: number };
        plan_key: string;
        album_retention_days: number;
        subscription: { status: string; is_trial: boolean };
        pending_request: unknown;
      };
    }).data;
    assert.equal(entStd.plan_key, 'standard');
    assert.equal(entStd.plan.slug, 'standard-monthly');
    assert.equal(entStd.plan.price_inr, 399);
    assert.equal(entStd.album_retention_days, 15);
    assert.equal(entStd.subscription.status, 'ACTIVE');
    assert.equal(entStd.subscription.is_trial, false);
    assert.equal(entStd.pending_request, null);

    // Create & publish album -> verify 15-day retention and permanent QR URL
    const albRes = await app.request('/api/albums', {
      method: 'POST',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Standard Wedding', event_type: 'wedding', event_date: '2026-12-20' }),
    });
    assert.equal(albRes.status, 201);
    const alb = ((await albRes.json()) as { data: { album: { id: string; qr_url: string } } }).data.album;

    const pubRes = await app.request(`/api/albums/${alb.id}/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(pubRes.status, 200);

    // Standard features unlocked, Premium blocked
    const stdDesignOk = await app.request(`/api/albums/${alb.id}/guest-design`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, template: 'full', theme: 'burgundy', animation: 'fade' }),
    });
    assert.equal(stdDesignOk.status, 200);

    const premBlockedOnStd = await app.request(`/api/albums/${alb.id}/guest-design`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, template: 'cinematic' }),
    });
    assert.equal(premBlockedOnStd.status, 403);

    // Admin grants Premium -> Standard closes, Premium activates (30 days), QR unchanged
    const grantPrem = await app.request(`/api/v1/admin/customers/${photographerId}/plan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ plan_id: 'premium', reason: 'Upgraded to Premium' }),
    });
    assert.equal(grantPrem.status, 200);

    const entPrem = ((await (await app.request('/api/v1/billing/subscription', {
      headers: { authorization: `Bearer ${customerJwt}` },
    })).json()) as { data: { plan_key: string; album_retention_days: number } }).data;
    assert.equal(entPrem.plan_key, 'premium');
    assert.equal(entPrem.album_retention_days, 30);

    const premDesignOk = await app.request(`/api/albums/${alb.id}/guest-design`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        ...DEFAULT_GUEST_DESIGN,
        template: 'cinematic',
        theme: 'custom',
        gallery_layout: 'masonry',
        studio_name: 'Studio One',
        watermark_enabled: true,
      }),
    });
    assert.equal(premDesignOk.status, 200);
    const afterPremAlb = ((await premDesignOk.json()) as { data: { album: { qr_url: string } } }).data.album;
    assert.equal(afterPremAlb.qr_url, alb.qr_url);

    // Admin downgrades Premium -> Mini (7 days), verifies only 1 ACTIVE row in DB
    const grantMini = await app.request(`/api/v1/admin/customers/${photographerId}/plan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ plan_id: 'mini', reason: 'Downgraded to Mini' }),
    });
    assert.equal(grantMini.status, 200);

    const activeRows = await ctx.db.query<{ id: string }>(
      `SELECT id FROM subscriptions WHERE photographer_id = $1 AND status IN ('ACTIVE', 'TRIAL')`,
      [photographerId],
    );
    assert.equal(activeRows.length, 1);

    const entMini = ((await (await app.request('/api/v1/billing/subscription', {
      headers: { authorization: `Bearer ${customerJwt}` },
    })).json()) as { data: { plan_key: string; album_retention_days: number } }).data;
    assert.equal(entMini.plan_key, 'mini');
    assert.equal(entMini.album_retention_days, 7);

    // On Mini, attempting to switch to another Premium template is blocked (403)
    const premBlockedOnMini = await app.request(`/api/albums/${alb.id}/guest-design`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, template: 'signature' }),
    });
    assert.equal(premBlockedOnMini.status, 403);
    // Manual invoice generation with embedded QR + PENDING status
    const manualInvRes = await app.request('/api/v1/admin/invoices/manual', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        photographer_id: photographerId,
        plan_name: 'Premium',
        description: 'Premium Album Plan',
        duration_label: '1 Month',
        amount_inr: 599,
        status: 'PENDING',
        due_date: '2026-12-31',
      }),
    });
    assert.equal(manualInvRes.status, 201);
    const manualInv = ((await manualInvRes.json()) as { data: { invoice: { id: string } } }).data.invoice;
    const manualPdfRes = await app.request(`/api/v1/admin/invoices/${manualInv.id}/pdf`, {
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(manualPdfRes.status, 200);
    const manualPdfBytes = Buffer.from(await manualPdfRes.arrayBuffer());
    assert.ok(manualPdfBytes.subarray(0, 5).toString('utf8') === '%PDF-');

    // Admin deletes invoice after downloading -> removed from DB (404 on subsequent PDF fetch)
    const delInvRes = await app.request(`/api/v1/admin/invoices/${manualInv.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(delInvRes.status, 200);
    const afterDelPdf = await app.request(`/api/v1/admin/invoices/${manualInv.id}/pdf`, {
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    assert.equal(afterDelPdf.status, 404);
  });

  it('blocks non-admin customers from granting themselves plans', async () => {
    const selfAssign = await app.request(`/api/v1/admin/customers/${photographerId}/plan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ plan_id: 'premium' }),
    });
    assert.equal(selfAssign.status, 403);

    const selfActivate = await app.request(`/api/v1/admin/customers/${photographerId}/activate-plan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${customerJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        plan_id: 'premium-monthly',
        amount_inr: 599,
        payment_method: 'UPI',
        payment_date: '2026-12-07',
        mode: 'verify_and_activate',
      }),
    });
    assert.equal(selfActivate.status, 403);
  });
});
