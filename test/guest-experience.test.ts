import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import {
  DEFAULT_GUEST_DESIGN,
  GALLERY_TEMPLATE_IDS,
  GALLERY_TEMPLATE_NEED,
  validateGuestDesignForTier,
  type GalleryTemplateSelectionId,
} from '../src/services/albums/guest-design.ts';

describe('FLUXGET Guest Experience Tier Enforcement, Security & QR Stability', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let adminJwt: string;
  let miniUser: { token: string; albumId: string; shareToken: string; qrUrl: string };
  let standardUser: { token: string; albumId: string };
  let premiumUser: { token: string; albumId: string; shareToken: string; qrUrl: string };

  async function setupPhotographerWithPlan(
    email: string,
    planSlug: 'mini-monthly' | 'standard-monthly' | 'premium-monthly',
  ) {
    const inviteRes = await app.request('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminJwt}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        email,
        full_name: email.split('@')[0],
        password: 'TestPassword123!',
        activate_immediately: true,
      }),
    });
    assert.equal(inviteRes.status, 201);

    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'TestPassword123!' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as {
      data: { access_token: string };
    };
    const token = loginData.data.access_token;
    // Ensure a subscription row is auto-provisioned before updating its plan
    await app.request('/api/v1/billing/subscription', {
      headers: { authorization: `Bearer ${token}` },
    });
    const phRow = await ctx.db.get<{ id: string }>(
      `SELECT ph.id FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id WHERE pr.email = $1`,
      [email],
    );
    assert.ok(phRow, `Missing photographer for ${email}`);
    const photographerId = phRow.id;

    // Assign requested plan directly via DB subscription row
    const planRow = await ctx.db.get<{ id: string }>(
      `SELECT id FROM plans WHERE slug = $1`,
      [planSlug],
    );
    assert.ok(planRow, `Missing plan ${planSlug}`);

    const now = new Date().toISOString();
    const end = new Date(Date.now() + 30 * 86_400_000).toISOString();
    await ctx.db.run(
      `INSERT INTO subscriptions
         (id, photographer_id, plan_id, status, is_trial, started_at, current_period_start, current_period_end, created_at, updated_at)
       VALUES ($1, $2, $3, 'ACTIVE', 0, $4, $4, $5, $4, $4)`,
      [crypto.randomUUID(), photographerId, planRow.id, now, end],
    );
    const verifySub = await app.request('/api/v1/billing/subscription', {
      headers: { authorization: `Bearer ${token}` },
    });
    const verifyBody = await verifySub.text();
    assert.ok(verifyBody.includes(planSlug), `Expected plan ${planSlug}, got: ${verifyBody}`);

    const albumRes = await app.request('/api/albums', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: `Guest Exp ${planSlug}`,
        event_type: 'wedding',
        event_date: '2026-12-12',
        access_mode: 'public',
      }),
    });
    assert.equal(albumRes.status, 201);
    const album = ((await albumRes.json()) as { data: { album: { id: string; qr_url: string; qr_prefix: string } } })
      .data.album;

    const qrRes = await app.request(`/api/albums/${album.id}/qr`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ regenerate: false }),
    });
    assert.ok(qrRes.status === 200 || qrRes.status === 201);
    const qrData = ((await qrRes.json()) as { data: { qr_url: string; qr_prefix: string } }).data;
    const shareToken = qrData.qr_url.split('/').pop() || '';

    return { token, albumId: album.id, shareToken, qrUrl: qrData.qr_url };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-guest-exp-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'guest.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_STAGING_DIR: path.join(tmpDir, 'staging'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-guest-32-bytes!!',
      JWT_SECRET: 'test-jwt-secret-guest-32-bytes!!!',
      ADMIN_EMAIL: 'admin-guest@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
      PUBLIC_GALLERY_BASE_URL: 'https://flowget.vercel.app/album',
    });

    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    // Ensure default plans are seeded
    await app.request('/api/v1/billing/plans');

    const adminLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: cfg.localAdminEmail, password: cfg.localAdminPassword }),
    });
    assert.equal(adminLogin.status, 200);
    adminJwt = ((await adminLogin.json()) as { data: { access_token: string } }).data.access_token;

    miniUser = await setupPhotographerWithPlan('mini@fluxget.test', 'mini-monthly');
    standardUser = await setupPhotographerWithPlan('standard@fluxget.test', 'standard-monthly');
    premiumUser = await setupPhotographerWithPlan('premium@fluxget.test', 'premium-monthly');
  });

  after(() => {
    ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces Mini, Standard, and Premium tier boundaries server-side', async () => {
    // Mini cannot save Standard template 'full'
    const miniBlocked = await app.request(`/api/albums/${miniUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${miniUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, template: 'full' }),
    });
    assert.equal(miniBlocked.status, 403);

    // Mini can save Classic + Grid
    const miniAllowed = await app.request(`/api/albums/${miniUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${miniUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, template: 'classic', gallery_layout: 'grid' }),
    });
    assert.equal(miniAllowed.status, 200);

    // Standard cannot save Premium 'cinematic' template
    const stdBlocked = await app.request(`/api/albums/${standardUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${standardUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, template: 'cinematic' }),
    });
    assert.equal(stdBlocked.status, 403);

    // Standard can save 'full' + 'burgundy' + 'fade' + welcome message
    const stdAllowed = await app.request(`/api/albums/${standardUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${standardUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        ...DEFAULT_GUEST_DESIGN,
        template: 'full',
        theme: 'burgundy',
        animation: 'fade',
        font: 'classic',
        welcome_heading: 'Welcome Guests',
      }),
    });
    const stdBody = await stdAllowed.text();
    assert.equal(stdAllowed.status, 200, stdBody);

    // Premium can save all features including custom colors, masonry, branding, watermark
    const premAllowed = await app.request(`/api/albums/${premiumUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${premiumUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        ...DEFAULT_GUEST_DESIGN,
        template: 'cinematic',
        theme: 'custom',
        background_color: '#111827',
        accent_color: '#FFD60A',
        text_color: '#F8FAFC',
        animation: 'cinematic',
        font: 'sans',
        gallery_layout: 'masonry',
        studio_name: 'Lumen Studio',
        branding_position: 'tc',
        watermark_enabled: true,
      }),
    });
    const premBody = await premAllowed.text();
    assert.equal(premAllowed.status, 200, premBody);
  });

  it('blocks cross-account guest-design updates and preserves permanent QR URL', async () => {
    const crossRes = await app.request(`/api/albums/${premiumUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${miniUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, template: 'classic' }),
    });
    assert.ok(crossRes.status === 403 || crossRes.status === 404);

    // Update design repeatedly and assert QR URL is identical
    for (const tpl of ['editorial', 'minimal', 'frames', 'signature', 'cinematic'] as const) {
      const res = await app.request(`/api/albums/${premiumUser.albumId}/guest-design`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${premiumUser.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, template: tpl }),
      });
      assert.equal(res.status, 200);
      const updated = ((await res.json()) as { data: { album: { qr_url: string } } }).data.album;
      assert.equal(updated.qr_url, premiumUser.qrUrl);
    }

    // Public album lookup exposes saved guest_design
    const pubRes = await app.request(`/api/public/albums/${premiumUser.shareToken}`);
    assert.equal(pubRes.status, 200);
    const pubData = (await pubRes.json()) as {
      data: { album: { guest_design?: { template: string } } };
    };
    assert.equal(pubData.data.album.guest_design?.template, 'cinematic');
  });

  it('persists per-album layouts independently across uploads, renames, legacy defaults, and safe downgrade', async () => {
    // 1. Legacy/new album without guest_design_json defaults to classic + grid
    const secondCreate = await app.request('/api/albums', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${premiumUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Reception Evening',
        event_type: 'wedding',
        event_date: '2026-12-15',
        access_mode: 'public',
      }),
    });
    assert.equal(secondCreate.status, 201);
    const secondAlbum = ((await secondCreate.json()) as {
      data: { album: { id: string; qr_url: string; guest_design: typeof DEFAULT_GUEST_DESIGN } };
    }).data.album;
    assert.equal(secondAlbum.guest_design.template, 'classic');
    assert.equal(secondAlbum.guest_design.gallery_layout, 'grid');
    const secondQr = await app.request(`/api/albums/${secondAlbum.id}/qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${premiumUser.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ regenerate: false }),
    });
    const secondShareToken = (((await secondQr.json()) as { data: { qr_url: string } }).data.qr_url).split('/').pop() || '';

    // 2. Assign different layouts + spacing/radius/alignment to two albums owned by same photographer
    const saveFirst = await app.request(`/api/albums/${premiumUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${premiumUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        ...DEFAULT_GUEST_DESIGN,
        template: 'editorial',
        theme: 'midnight',
        gallery_layout: 'masonry',
        image_spacing: 'spacious',
        image_radius: 'sharp',
        header_align: 'left',
        watermark_enabled: true,
        studio_name: 'Lumiere Studio',
      }),
    });
    assert.equal(saveFirst.status, 200);

    const saveSecond = await app.request(`/api/albums/${secondAlbum.id}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${premiumUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        ...DEFAULT_GUEST_DESIGN,
        template: 'split',
        theme: 'ivory',
        gallery_layout: 'featured',
        image_spacing: 'compact',
        image_radius: 'soft',
        header_align: 'center',
      }),
    });
    assert.equal(saveSecond.status, 200);

    // 3. Upload a photo and rename first album -> guest_design + QR URL stay unchanged
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2d8AAAAASUVORK5CYII=',
      'base64',
    );
    const form = new FormData();
    form.append('file', new Blob([tinyPng], { type: 'image/png' }), 'ceremony.png');
    const upRes = await app.request(`/api/albums/${premiumUser.albumId}/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${premiumUser.token}` },
      body: form,
    });
    assert.equal(upRes.status, 201);

    const renameRes = await app.request(`/api/albums/${premiumUser.albumId}`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${premiumUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Wedding Reception Updated', status: 'published' }),
    });
    assert.equal(renameRes.status, 200);

    const pubFirst = await app.request(`/api/public/albums/${premiumUser.shareToken}`);
    assert.equal(pubFirst.status, 200);
    const firstJson = (await pubFirst.json()) as {
      data: {
        album: {
          title: string;
          guest_design: typeof DEFAULT_GUEST_DESIGN;
        };
      };
    };
    assert.equal(firstJson.data.album.title, 'Wedding Reception Updated');
    assert.equal(firstJson.data.album.guest_design.gallery_layout, 'masonry');
    assert.equal(firstJson.data.album.guest_design.image_spacing, 'spacious');
    assert.equal(firstJson.data.album.guest_design.image_radius, 'sharp');
    assert.equal(firstJson.data.album.guest_design.header_align, 'left');
    assert.equal(firstJson.data.album.guest_design.watermark_enabled, true);

    const pubSecond = await app.request(`/api/public/albums/${secondShareToken}`);
    assert.equal(pubSecond.status, 200);
    const secondJson = (await pubSecond.json()) as {
      data: { album: { guest_design: typeof DEFAULT_GUEST_DESIGN } };
    };
    assert.equal(secondJson.data.album.guest_design.gallery_layout, 'featured');
    assert.equal(secondJson.data.album.guest_design.image_spacing, 'compact');
    assert.equal(secondJson.data.album.guest_design.image_radius, 'soft');

    // 4. Downgrade photographer from Premium to Mini -> preserves existing saved design on public route, blocks new locked layout change
    const phRow = await ctx.db.get<{ id: string }>(
      `SELECT ph.id FROM photographers ph JOIN profiles pr ON pr.id = ph.profile_id WHERE pr.email = $1`,
      ['premium@fluxget.test'],
    );
    const miniPlan = await ctx.db.get<{ id: string }>(`SELECT id FROM plans WHERE slug = 'mini-monthly'`);
    assert.ok(phRow && miniPlan);
    await ctx.db.run(
      `UPDATE subscriptions SET plan_id = $1 WHERE photographer_id = $2`,
      [miniPlan.id, phRow.id],
    );

    const blockedAfterDowngrade = await app.request(`/api/albums/${premiumUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${premiumUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        ...firstJson.data.album.guest_design,
        gallery_layout: 'editorial',
      }),
    });
    assert.equal(blockedAfterDowngrade.status, 403);

    // Existing saved masonry layout still renders cleanly for guests without being destroyed
    const stillMasonryRes = await app.request(`/api/public/albums/${premiumUser.shareToken}`);
    assert.equal(stillMasonryRes.status, 200);
    const stillMasonry = (await stillMasonryRes.json()) as {
      data: { album: { guest_design: typeof DEFAULT_GUEST_DESIGN } };
    };
    assert.equal(stillMasonry.data.album.guest_design.gallery_layout, 'masonry');
  });

  it('enforces pricing plan tiers across all 15 gallery templates and persists each end-to-end', async () => {
    // 1. Validate tier rules across all 16 template options (classic-default + 15 imported templates)
    assert.equal(GALLERY_TEMPLATE_IDS.length, 16);
    const tierOrder = { trial: 0, mini: 0, standard: 1, premium: 2 } as const;

    for (const tplId of GALLERY_TEMPLATE_IDS) {
      const need = GALLERY_TEMPLATE_NEED[tplId];
      for (const tier of ['trial', 'mini', 'standard', 'premium'] as const) {
        const res = validateGuestDesignForTier(
          { ...DEFAULT_GUEST_DESIGN, gallery_template: tplId },
          tier,
          null,
        );
        if (tierOrder[tier] >= tierOrder[need]) {
          assert.equal(res.ok, true, `Expected ${tplId} (${need}) to be allowed for ${tier}`);
        } else {
          assert.equal(res.ok, false, `Expected ${tplId} (${need}) to be blocked for ${tier}`);
        }
      }
    }

    // 2. Mini user can save Mini templates ('soft-minimal') and is blocked from Standard ('bento-moments') & Premium ('editorial-luxe')
    const miniAllow = await app.request(`/api/albums/${miniUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${miniUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, gallery_template: 'soft-minimal' }),
    });
    assert.equal(miniAllow.status, 200);

    const miniBlockedStd = await app.request(`/api/albums/${miniUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${miniUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, gallery_template: 'bento-moments' }),
    });
    assert.equal(miniBlockedStd.status, 403);

    // 3. Standard user can save Standard templates ('storyline') and is blocked from Premium ('royal-wedding')
    const stdAllow = await app.request(`/api/albums/${standardUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${standardUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, gallery_template: 'storyline' }),
    });
    assert.equal(stdAllow.status, 200);

    const stdBlockedPrem = await app.request(`/api/albums/${standardUser.albumId}/guest-design`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${standardUser.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, gallery_template: 'royal-wedding' }),
    });
    assert.equal(stdBlockedPrem.status, 403);

    // 4. Premium user can save and serve every single imported template on the public album endpoint
    const premUser2 = await setupPhotographerWithPlan('premium-tpl@fluxget.test', 'premium-monthly');
    const importedIds = GALLERY_TEMPLATE_IDS.filter(
      (id): id is Exclude<GalleryTemplateSelectionId, 'classic-default'> => id !== 'classic-default',
    );
    assert.equal(importedIds.length, 15);

    for (const tplId of importedIds) {
      const saveRes = await app.request(`/api/albums/${premUser2.albumId}/guest-design`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${premUser2.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ...DEFAULT_GUEST_DESIGN, gallery_template: tplId }),
      });
      assert.equal(saveRes.status, 200, `Expected PATCH to succeed for template ${tplId}`);

      const pubRes = await app.request(`/api/public/albums/${premUser2.shareToken}`);
      assert.equal(pubRes.status, 200);
      const pubJson = (await pubRes.json()) as {
        data: { album: { guest_design: { gallery_template: string } } };
      };
      assert.equal(pubJson.data.album.guest_design.gallery_template, tplId);
    }

    // 5. Saved Premium template survives plan downgrade cleanly
    const downgradedKeep = validateGuestDesignForTier(
      {
        ...DEFAULT_GUEST_DESIGN,
        gallery_template: 'editorial-luxe',
        image_spacing: 'compact',
      },
      'mini',
      {
        ...DEFAULT_GUEST_DESIGN,
        gallery_template: 'editorial-luxe',
      },
    );
    assert.equal(downgradedKeep.ok, true);
  });
});
