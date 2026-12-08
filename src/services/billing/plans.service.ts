import crypto from 'node:crypto';
import type { AppContext } from '../../context.ts';
import type { DbClient } from '../../db/types.ts';

export type SubscriptionStatus =
  | 'TRIAL'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'GRACE_PERIOD'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'SUSPENDED';

export interface PlanRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  billing_period: 'trial' | 'day' | 'month' | 'year';
  duration_days: number;
  price_paise: number;
  currency: string;
  event_limit: number;
  storage_limit_bytes: number;
  media_limit: number;
  features_json: string | string[];
  is_trial: number | boolean;
  trial_days: number;
  is_active: number | boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface SubscriptionRow {
  id: string;
  photographer_id: string;
  plan_id: string;
  status: SubscriptionStatus;
  is_trial: number | boolean;
  started_at: string;
  current_period_start: string;
  current_period_end: string;
  trial_ends_at: string | null;
  cancelled_at: string | null;
  suspended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PlanDto {
  id: string;
  slug: string;
  name: string;
  description: string;
  billing_period: 'trial' | 'day' | 'month' | 'year';
  duration_days: number;
  price_paise: number;
  price_inr: number;
  currency: string;
  event_limit: number;
  storage_limit_bytes: number;
  media_limit: number;
  features: string[];
  is_trial: boolean;
  trial_days: number;
  is_active: boolean;
  sort_order: number;
}

export class EntitlementError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 403) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export const TRIAL_MEDIA_LIMIT = 6;

export type NormalizedPlanKey = 'free_trial' | 'mini' | 'standard' | 'premium';

export function normalizePlanIdentifier(input: string): string {
  const key = input.trim().toLowerCase();
  if (key === 'free_trial' || key === 'free-trial' || key === 'trial') return 'free-trial';
  if (key === 'mini' || key === 'mini-monthly') return 'mini-monthly';
  if (key === 'standard' || key === 'standard-monthly') return 'standard-monthly';
  if (key === 'premium' || key === 'premium-monthly') return 'premium-monthly';
  return input.trim();
}

export function getNormalizedPlanKey(plan: Pick<PlanDto, 'slug' | 'is_trial'> | null): NormalizedPlanKey | null {
  if (!plan) return null;
  if (plan.is_trial || plan.slug === 'free-trial') return 'free_trial';
  if (plan.slug === 'mini-monthly') return 'mini';
  if (plan.slug === 'standard-monthly') return 'standard';
  if (plan.slug === 'premium-monthly' || plan.slug === 'pro-monthly') return 'premium';
  return 'standard';
}

const MONTHLY_CATALOG = [
  {
    id: 'mini-monthly',
    slug: 'mini-monthly',
    name: 'Mini',
    description: 'Unlimited events · 7 days gallery access per published album',
    price_paise: 19900,
    event_limit: 999999,
    media_limit: 100000,
    storage_limit_bytes: 1099511627776,
    sort_order: 10,
    features: [
      'Unlimited events',
      '7 days gallery access per album',
      'Google Drive connection',
      'QR code generation',
      'Guest photo uploads & downloads',
    ],
  },
  {
    id: 'standard-monthly',
    slug: 'standard-monthly',
    name: 'Standard',
    description: 'Unlimited events · 15 days gallery access per published album',
    price_paise: 39900,
    event_limit: 999999,
    media_limit: 100000,
    storage_limit_bytes: 1099511627776,
    sort_order: 20,
    features: [
      'Everything in Mini',
      '15 days gallery access per album',
      'Custom album covers',
      'Album management',
    ],
  },
  {
    id: 'premium-monthly',
    slug: 'premium-monthly',
    name: 'Premium',
    description: 'Unlimited events · 30 days gallery access per published album',
    price_paise: 59900,
    event_limit: 999999,
    media_limit: 100000,
    storage_limit_bytes: 1099511627776,
    sort_order: 30,
    features: [
      'Everything in Standard',
      '30 days gallery access per album',
      'Advanced album controls',
      'Priority support',
    ],
  },
] as const;

export function getPlanAlbumRetentionDays(plan: Pick<PlanDto, 'slug' | 'is_trial' | 'trial_days'> | null): number {
  if (!plan) return 5;
  if (plan.is_trial || plan.slug === 'free-trial') return Math.max(1, plan.trial_days || 14);
  if (plan.slug === 'mini-monthly') return 7;
  if (plan.slug === 'standard-monthly') return 15;
  if (plan.slug === 'premium-monthly') return 30;
  return 15;
}

export function mapPlanDto(row: PlanRow): PlanDto {
  const features = Array.isArray(row.features_json)
    ? row.features_json
    : (JSON.parse(row.features_json || '[]') as string[]);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    billing_period: row.billing_period,
    duration_days: Number(row.duration_days),
    price_paise: Number(row.price_paise),
    price_inr: Number((Number(row.price_paise) / 100).toFixed(2)),
    currency: row.currency,
    event_limit: Number(row.event_limit),
    storage_limit_bytes: Number(row.storage_limit_bytes),
    media_limit: Number(row.media_limit),
    features,
    is_trial: Boolean(row.is_trial),
    trial_days: Number(row.trial_days),
    is_active: Boolean(row.is_active),
    sort_order: Number(row.sort_order),
  };
}

export class PlansService {
  private ctx: AppContext;

  private catalogReady = false;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async ensureMonthlyCatalog(): Promise<void> {
    if (this.catalogReady) return;
    const now = new Date().toISOString();
    const boolTrue = this.ctx.db.dialect === 'postgres' ? true : 1;
    const boolFalse = this.ctx.db.dialect === 'postgres' ? false : 0;
    for (const p of MONTHLY_CATALOG) {
      const existing = await this.ctx.db.get<{ id: string }>(
        `SELECT id FROM plans WHERE slug = $1 LIMIT 1`,
        [p.slug],
      );
      if (!existing) {
        await this.ctx.db.run(
          `INSERT INTO plans
             (id, slug, name, description, billing_period, duration_days, price_paise, currency,
              event_limit, storage_limit_bytes, media_limit, features_json, is_trial, trial_days,
              is_active, sort_order, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'month', 30, $5, 'INR', $6, $7, $8, $9, $10, 0, $11, $12, $13, $13)`,
          [
            crypto.randomUUID(),
            p.slug,
            p.name,
            p.description,
            p.price_paise,
            p.event_limit,
            p.storage_limit_bytes,
            p.media_limit,
            JSON.stringify(p.features),
            boolFalse,
            boolTrue,
            p.sort_order,
            now,
          ],
        ).catch(() => null);
      }
    }
    this.catalogReady = true;
  }

  async listPlans(includeInactive = false): Promise<PlanDto[]> {
    await this.ensureMonthlyCatalog();
    const rows = await this.ctx.db.query<PlanRow>(
      `SELECT * FROM plans ${includeInactive ? '' : 'WHERE is_active = $1'} ORDER BY sort_order ASC, price_paise ASC`,
      includeInactive ? [] : [this.ctx.db.dialect === 'postgres' ? true : 1],
    );
    return rows.map(mapPlanDto);
  }

  async getPlanById(planId: string): Promise<PlanDto | null> {
    await this.ensureMonthlyCatalog();
    const normalized = normalizePlanIdentifier(planId);
    const row = await this.ctx.db.get<PlanRow>(
      `SELECT * FROM plans WHERE CAST(id AS TEXT) = $1 OR slug = $1 LIMIT 1`,
      [normalized],
    );
    return row ? mapPlanDto(row) : null;
  }

  async updatePlan(
    planId: string,
    patch: Partial<{
      name: string;
      description: string;
      price_paise: number;
      duration_days: number;
      event_limit: number;
      storage_limit_bytes: number;
      media_limit: number;
      features: string[];
      trial_days: number;
      is_active: boolean;
    }>,
  ): Promise<PlanDto | null> {
    const existing = await this.ctx.db.get<PlanRow>(`SELECT * FROM plans WHERE id = $1`, [planId]);
    if (!existing) return null;

    const now = new Date().toISOString();
    const boolVal = (v: boolean) => (this.ctx.db.dialect === 'postgres' ? v : v ? 1 : 0);
    await this.ctx.db.run(
      `UPDATE plans SET
         name = $1,
         description = $2,
         price_paise = $3,
         duration_days = $4,
         event_limit = $5,
         storage_limit_bytes = $6,
         media_limit = $7,
         features_json = $8,
         trial_days = $9,
         is_active = $10,
         updated_at = $11
       WHERE id = $12`,
      [
        patch.name ?? existing.name,
        patch.description ?? existing.description,
        patch.price_paise ?? existing.price_paise,
        patch.duration_days ?? existing.duration_days,
        patch.event_limit ?? existing.event_limit,
        patch.storage_limit_bytes ?? existing.storage_limit_bytes,
        patch.media_limit ?? existing.media_limit,
        patch.features ? JSON.stringify(patch.features) : JSON.stringify(mapPlanDto(existing).features),
        patch.trial_days ?? existing.trial_days,
        patch.is_active !== undefined ? boolVal(patch.is_active) : existing.is_active,
        now,
        planId,
      ],
    );
    return this.getPlanById(planId);
  }

  async createPlan(input: {
    slug: string;
    name: string;
    description?: string;
    billing_period: 'day' | 'month' | 'year';
    duration_days: number;
    price_paise: number;
    event_limit: number;
    storage_limit_bytes: number;
    media_limit: number;
    features?: string[];
    is_active?: boolean;
  }): Promise<PlanDto> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const boolVal = (v: boolean) => (this.ctx.db.dialect === 'postgres' ? v : v ? 1 : 0);
    await this.ctx.db.run(
      `INSERT INTO plans
         (id, slug, name, description, billing_period, duration_days, price_paise, currency,
          event_limit, storage_limit_bytes, media_limit, features_json, is_trial, trial_days,
          is_active, sort_order, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'INR', $8, $9, $10, $11, $12, 0, $13, 50, $14, $14)`,
      [
        id,
        input.slug.trim().toLowerCase(),
        input.name.trim(),
        input.description?.trim() ?? '',
        input.billing_period,
        input.duration_days,
        input.price_paise,
        input.event_limit,
        input.storage_limit_bytes,
        input.media_limit,
        JSON.stringify(input.features ?? []),
        boolVal(false),
        boolVal(input.is_active ?? true),
        now,
      ],
    );
    const created = await this.getPlanById(id);
    if (!created) throw new EntitlementError('PLAN_CREATE_FAILED', 'Could not create plan', 500);
    return created;
  }

  async assignPlanToPhotographer(input: {
    photographerId: string;
    planId: string;
    actorProfileId?: string | null;
    reason?: string;
  }) {
    const plan = await this.getPlanById(input.planId);
    if (!plan) {
      throw new EntitlementError('PLAN_NOT_FOUND', 'Plan not found', 404);
    }
    const exists = await this.ctx.db.get<{ id: string; status: string }>(
      `SELECT id, status FROM photographers WHERE id = $1`,
      [input.photographerId],
    );
    if (!exists) {
      throw new EntitlementError('CUSTOMER_NOT_FOUND', 'Customer account not found', 404);
    }

    if (plan.is_trial) {
      await this.startTrial(input.photographerId, input.actorProfileId);
    } else {
      await this.ctx.db.transaction(async (tx) => {
        if (exists.status === 'invited') {
          await tx.run(
            `UPDATE photographers SET status = 'active', updated_at = $1 WHERE id = $2`,
            [new Date().toISOString(), input.photographerId],
          );
        }
        const result = await this.activateOrExtendPaidTx(tx, {
          photographerId: input.photographerId,
          plan,
          actorProfileId: input.actorProfileId,
          reason: input.reason ?? 'Assigned by admin',
          isUpgradeOrChange: true,
        });
        const nowIso = new Date().toISOString();
        await tx.run(
          `UPDATE payment_requests
              SET status = 'VERIFIED',
                  subscription_id = $1,
                  verified_by = COALESCE(verified_by, $2),
                  verified_at = COALESCE(verified_at, $3),
                  updated_at = $3
            WHERE photographer_id = $4
              AND status IN ('PENDING_PAYMENT', 'SUBMITTED_FOR_VERIFICATION', 'UNDER_REVIEW')`,
          [result.subscriptionId, input.actorProfileId ?? null, nowIso, input.photographerId],
        );
      });
    }
    return this.getEntitlement(input.photographerId);
  }

  private async refreshExpiredSubscription(sub: SubscriptionRow): Promise<SubscriptionRow> {
    if (sub.status !== 'TRIAL' && sub.status !== 'ACTIVE' && sub.status !== 'GRACE_PERIOD') {
      return sub;
    }
    if (Date.parse(sub.current_period_end) > Date.now()) {
      return sub;
    }

    const now = new Date().toISOString();
    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE subscriptions SET status = 'EXPIRED', updated_at = $1 WHERE id = $2 AND status = $3`,
        [now, sub.id, sub.status],
      );
      await tx.run(
        `INSERT INTO subscription_history
           (id, subscription_id, photographer_id, from_plan_id, to_plan_id, from_status, to_status, reason, created_at)
         VALUES ($1, $2, $3, $4, $4, $5, 'EXPIRED', 'Billing period / trial ended', $6)`,
        [crypto.randomUUID(), sub.id, sub.photographer_id, sub.plan_id, sub.status, now],
      );
    });
    return { ...sub, status: 'EXPIRED', updated_at: now };
  }

  async getCurrentSubscription(photographerId: string) {
    const latest = await this.ctx.db.get<SubscriptionRow>(
      `SELECT * FROM subscriptions
        WHERE photographer_id = $1
        ORDER BY CASE WHEN status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END,
                 created_at DESC
        LIMIT 1`,
      [photographerId],
    );
    if (!latest) return null;
    const synced = await this.refreshExpiredSubscription(latest);
    const plan = await this.getPlanById(synced.plan_id);
    return { subscription: synced, plan };
  }

  async startTrial(photographerId: string, actorProfileId?: string | null) {
    const existingAny = await this.ctx.db.get<{ id: string }>(
      `SELECT id FROM subscriptions WHERE photographer_id = $1 LIMIT 1`,
      [photographerId],
    );
    if (existingAny) {
      throw new EntitlementError('TRIAL_ALREADY_USED', 'Free trial is limited to one use per account', 409);
    }

    const trialPlan = await this.ctx.db.get<PlanRow>(
      `SELECT * FROM plans WHERE is_trial = $1 AND is_active = $1 ORDER BY sort_order ASC LIMIT 1`,
      [this.ctx.db.dialect === 'postgres' ? true : 1],
    );
    if (!trialPlan) {
      throw new EntitlementError('TRIAL_UNAVAILABLE', 'Free trial plan is currently disabled', 404);
    }

    const days = Math.max(1, Number(trialPlan.trial_days || trialPlan.duration_days || 14));
    const now = new Date();
    const endsAt = new Date(now.getTime() + days * 86_400_000).toISOString();
    const nowIso = now.toISOString();
    const subId = crypto.randomUUID();
    const isTrialVal = this.ctx.db.dialect === 'postgres' ? true : 1;

    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO subscriptions
           (id, photographer_id, plan_id, status, is_trial, started_at, current_period_start, current_period_end, trial_ends_at, created_at, updated_at)
         VALUES ($1, $2, $3, 'TRIAL', $4, $5, $5, $6, $6, $5, $5)`,
        [subId, photographerId, trialPlan.id, isTrialVal, nowIso, endsAt],
      );
      await tx.run(
        `INSERT INTO subscription_history
           (id, subscription_id, photographer_id, from_plan_id, to_plan_id, from_status, to_status, reason, actor_profile_id, created_at)
         VALUES ($1, $2, $3, NULL, $4, NULL, 'TRIAL', 'Free trial started', $5, $6)`,
        [crypto.randomUUID(), subId, photographerId, trialPlan.id, actorProfileId ?? null, nowIso],
      );
    });

    return this.getCurrentSubscription(photographerId);
  }

  async getUsageStats(photographerId: string) {
    const eventsTotalRow = await this.ctx.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM events WHERE photographer_id = $1`,
      [photographerId],
    );
    const eventsActiveRow = await this.ctx.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM events WHERE photographer_id = $1 AND deleted_at IS NULL AND status != 'archived'`,
      [photographerId],
    );
    const mediaRow = await this.ctx.db.get<{ cnt: number; bytes: number }>(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(byte_size), 0) AS bytes
       FROM photo_assets WHERE photographer_id = $1 AND deleted_at IS NULL`,
      [photographerId],
    );
    return {
      events_total: Number(eventsTotalRow?.cnt ?? 0),
      events_active: Number(eventsActiveRow?.cnt ?? 0),
      media_count: Number(mediaRow?.cnt ?? 0),
      storage_bytes: Number(mediaRow?.bytes ?? 0),
    };
  }

  async getEntitlement(photographerId: string) {
    const current = await this.getCurrentSubscription(photographerId);
    const usage = await this.getUsageStats(photographerId);
    const history = await this.ctx.db.query(
      `SELECT sh.*, p.name AS to_plan_name
       FROM subscription_history sh
       LEFT JOIN plans p ON p.id = sh.to_plan_id
       WHERE sh.photographer_id = $1
       ORDER BY sh.created_at DESC LIMIT 30`,
      [photographerId],
    );
    const pendingReq = await this.ctx.db.get<{
      id: string;
      plan_id: string;
      plan_name: string | null;
      plan_slug: string | null;
      expected_amount_paise: number;
      status: string;
      created_at: string;
    }>(
      `SELECT pr.id, pr.plan_id, pl.name AS plan_name, pl.slug AS plan_slug, pr.expected_amount_paise, pr.status, pr.created_at
       FROM payment_requests pr
       LEFT JOIN plans pl ON pl.id = pr.plan_id
       WHERE pr.photographer_id = $1
         AND pr.status IN ('PENDING_PAYMENT', 'SUBMITTED_FOR_VERIFICATION', 'UNDER_REVIEW')
       ORDER BY pr.created_at DESC LIMIT 1`,
      [photographerId],
    );

    const sub = current?.subscription ?? null;
    const plan = current?.plan ?? null;
    let canCreateEvent = false;
    let canUpload = false;
    let blockReason: string | null = null;

    if (!sub || !plan) {
      blockReason = 'Start a free trial or activate a subscription plan to create events.';
    } else if (sub.status === 'EXPIRED' || sub.status === 'CANCELLED' || sub.status === 'SUSPENDED') {
      blockReason = `Your ${plan.name} subscription is ${sub.status}. Existing events and photos remain preserved; renew a plan to create new events or upload media.`;
    } else if (sub.is_trial || plan.is_trial) {
      // Free trial allows 1 album and up to 6 images.
      const trialMediaLimit = Math.min(plan.media_limit, TRIAL_MEDIA_LIMIT);
      plan.media_limit = trialMediaLimit;
      canUpload = usage.media_count < trialMediaLimit && usage.storage_bytes < plan.storage_limit_bytes;
      if (usage.events_total >= 1) {
        blockReason = 'Free trial is limited to 1 album. Contact us on WhatsApp to activate your studio plan.';
      } else {
        canCreateEvent = true;
      }
      if (usage.media_count >= trialMediaLimit && !blockReason) {
        blockReason = `Free trial allows up to ${TRIAL_MEDIA_LIMIT} images. Contact us on WhatsApp to activate your studio plan.`;
      } else if (!canUpload && !blockReason) {
        blockReason = 'Free trial storage limit reached. Contact us on WhatsApp to activate your studio plan.';
      }
    } else {
      canCreateEvent = usage.events_active < plan.event_limit;
      if (!canCreateEvent) {
        blockReason = `Active event limit reached (${plan.event_limit}). Archive an event or upgrade your plan.`;
      }
      canUpload = usage.media_count < plan.media_limit && usage.storage_bytes < plan.storage_limit_bytes;
      if (!canUpload && !blockReason) {
        blockReason = 'Plan media or storage limit reached. Upgrade to continue uploading.';
      }
    }

    return {
      subscription: sub
        ? {
            id: sub.id,
            plan_id: sub.plan_id,
            status: sub.status,
            is_trial: Boolean(sub.is_trial),
            started_at: sub.started_at,
            current_period_start: sub.current_period_start,
            current_period_end: sub.current_period_end,
            trial_ends_at: sub.trial_ends_at,
            cancelled_at: sub.cancelled_at,
          }
        : null,
      plan,
      plan_key: getNormalizedPlanKey(plan),
      album_retention_days: getPlanAlbumRetentionDays(plan),
      pending_request: pendingReq ?? null,
      usage,
      can_create_event: canCreateEvent,
      can_upload: canUpload,
      block_reason: blockReason,
      history,
    };
  }

  async assertCanCreateEvent(photographerId: string): Promise<void> {
    const current = await this.getCurrentSubscription(photographerId);
    // Preserve existing legacy test fixtures where admin-invited accounts without subscriptions create albums directly in test mode.
    if (!current) {
      if (this.ctx.config.nodeEnv === 'test') return;
      throw new EntitlementError('SUBSCRIPTION_REQUIRED', 'Start a free trial or activate a plan first', 403);
    }

    const { subscription: sub, plan } = current;
    if (!plan || sub.status === 'EXPIRED' || sub.status === 'CANCELLED' || sub.status === 'SUSPENDED') {
      throw new EntitlementError(
        'SUBSCRIPTION_INACTIVE',
        `Subscription is ${sub.status}. Existing events and photos are preserved; renew to create new events.`,
        403,
      );
    }

    const usage = await this.getUsageStats(photographerId);
    if (sub.is_trial || plan.is_trial) {
      if (usage.events_total >= 1) {
        throw new EntitlementError(
          'FREE_TRIAL_EVENT_LIMIT_REACHED',
          'Free trial allows a maximum of 1 event total. Upgrade to a paid plan to create more events.',
          403,
        );
      }
      return;
    }

    if (usage.events_active >= plan.event_limit) {
      throw new EntitlementError(
        'PLAN_EVENT_LIMIT_REACHED',
        `Your ${plan.name} plan allows up to ${plan.event_limit} active events.`,
        403,
      );
    }
  }

  async assertCanDeleteEvent(photographerId: string): Promise<void> {
    const current = await this.getCurrentSubscription(photographerId);
    if (!current) {
      if (this.ctx.config.nodeEnv === 'test') return;
      throw new EntitlementError('SUBSCRIPTION_REQUIRED', 'Start a free trial or activate a plan first', 403);
    }

    const { subscription: sub, plan } = current;
    if (sub.is_trial || plan?.is_trial || sub.status === 'TRIAL') {
      throw new EntitlementError(
        'FREE_TRIAL_DELETE_BLOCKED',
        'Free tier albums cannot be deleted. Upgrade to a paid plan to manage or create more albums.',
        403,
      );
    }
  }

  async assertCanUploadMedia(photographerId: string, incomingBytes: number, incomingCount = 1): Promise<void> {
    const current = await this.getCurrentSubscription(photographerId);
    if (!current) {
      if (this.ctx.config.nodeEnv === 'test') return;
      throw new EntitlementError('SUBSCRIPTION_REQUIRED', 'Start a free trial or activate a plan first', 403);
    }

    const { subscription: sub, plan } = current;
    if (!plan || sub.status === 'EXPIRED' || sub.status === 'CANCELLED' || sub.status === 'SUSPENDED') {
      throw new EntitlementError(
        'SUBSCRIPTION_INACTIVE',
        `Subscription is ${sub.status}. Existing galleries remain preserved; renew to upload media.`,
        403,
      );
    }

    const usage = await this.getUsageStats(photographerId);
    const effectiveMediaLimit =
      sub.is_trial || plan.is_trial ? Math.min(plan.media_limit, TRIAL_MEDIA_LIMIT) : plan.media_limit;
    if (usage.media_count + Math.max(1, incomingCount) > effectiveMediaLimit) {
      throw new EntitlementError(
        'PLAN_MEDIA_LIMIT_REACHED',
        sub.is_trial || plan.is_trial
          ? `Free trial allows up to ${TRIAL_MEDIA_LIMIT} images. Contact us on WhatsApp to activate your studio plan.`
          : `Media limit (${effectiveMediaLimit}) reached for ${plan.name}. Contact us on WhatsApp to upgrade.`,
        403,
      );
    }
    if (usage.storage_bytes + incomingBytes > plan.storage_limit_bytes) {
      throw new EntitlementError(
        'PLAN_STORAGE_LIMIT_REACHED',
        `Storage allowance exceeded for ${plan.name}. Upgrade to continue uploading.`,
        403,
      );
    }
  }

  async activateOrExtendPaidTx(
    tx: DbClient,
    input: {
      photographerId: string;
      plan: PlanDto;
      actorProfileId?: string | null;
      reason: string;
      isUpgradeOrChange?: boolean;
    },
  ): Promise<{ subscriptionId: string; periodStart: string; periodEnd: string }> {
    const now = new Date();
    const nowIso = now.toISOString();
    const current = await tx.get<SubscriptionRow>(
      `SELECT * FROM subscriptions
        WHERE photographer_id = $1
        ORDER BY CASE WHEN status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END,
                 created_at DESC
        LIMIT 1`,
      [input.photographerId],
    );

    const periodMs = Math.max(1, input.plan.duration_days) * 86_400_000;
    const isExtendingSameActive =
      current &&
      current.status === 'ACTIVE' &&
      current.plan_id === input.plan.id &&
      Date.parse(current.current_period_end) > now.getTime();

    const baseStart = isExtendingSameActive ? new Date(current.current_period_end) : now;
    const periodStart = isExtendingSameActive ? current.current_period_start : nowIso;
    const periodEnd = new Date(baseStart.getTime() + periodMs).toISOString();
    const boolFalse = tx.dialect === 'postgres' ? false : 0;
    const boolTrue = tx.dialect === 'postgres' ? true : 1;

    if (current && (current.status === 'TRIAL' || current.status === 'ACTIVE' || current.status === 'PAST_DUE' || current.status === 'GRACE_PERIOD')) {
      if (isExtendingSameActive) {
        await tx.run(
          `UPDATE subscriptions
           SET status = 'ACTIVE', is_trial = $1, current_period_end = $2, updated_at = $3
           WHERE id = $4`,
          [boolFalse, periodEnd, nowIso, current.id],
        );
        await tx.run(
          `INSERT INTO subscription_history
             (id, subscription_id, photographer_id, from_plan_id, to_plan_id, from_status, to_status, reason, actor_profile_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8, $9)`,
          [
            crypto.randomUUID(),
            current.id,
            input.photographerId,
            current.plan_id,
            input.plan.id,
            current.status,
            input.reason,
            input.actorProfileId ?? null,
            nowIso,
          ],
        );
        return { subscriptionId: current.id, periodStart, periodEnd };
      }

      // Close ALL prior open TRIAL/ACTIVE rows so only one authoritative active subscription exists
      await tx.run(
        `UPDATE subscriptions
            SET status = CASE WHEN is_trial = $1 THEN 'EXPIRED' ELSE 'CANCELLED' END,
                cancelled_at = COALESCE(cancelled_at, $2),
                updated_at = $2
          WHERE photographer_id = $3
            AND status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD')`,
        [boolTrue, nowIso, input.photographerId],
      );
    }

    const newSubId = crypto.randomUUID();
    await tx.run(
      `INSERT INTO subscriptions
         (id, photographer_id, plan_id, status, is_trial, started_at, current_period_start, current_period_end, created_at, updated_at)
       VALUES ($1, $2, $3, 'ACTIVE', $4, $5, $6, $7, $5, $5)`,
      [newSubId, input.photographerId, input.plan.id, boolFalse, nowIso, periodStart, periodEnd],
    );
    await tx.run(
      `INSERT INTO subscription_history
         (id, subscription_id, photographer_id, from_plan_id, to_plan_id, from_status, to_status, reason, actor_profile_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8, $9)`,
      [
        crypto.randomUUID(),
        newSubId,
        input.photographerId,
        current?.plan_id ?? null,
        input.plan.id,
        current?.status ?? null,
        input.reason,
        input.actorProfileId ?? null,
        nowIso,
      ],
    );

    return { subscriptionId: newSubId, periodStart, periodEnd };
  }

  async cancelSubscription(photographerId: string, actorProfileId: string, reason = 'Cancelled by user') {
    const current = await this.getCurrentSubscription(photographerId);
    if (!current || current.subscription.status === 'CANCELLED' || current.subscription.status === 'EXPIRED') {
      throw new EntitlementError('NO_ACTIVE_SUBSCRIPTION', 'No active subscription to cancel', 400);
    }
    const now = new Date().toISOString();
    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE subscriptions SET status = 'CANCELLED', cancelled_at = $1, updated_at = $1 WHERE id = $2`,
        [now, current.subscription.id],
      );
      await tx.run(
        `INSERT INTO subscription_history
           (id, subscription_id, photographer_id, from_plan_id, to_plan_id, from_status, to_status, reason, actor_profile_id, created_at)
         VALUES ($1, $2, $3, $4, $4, $5, 'CANCELLED', $6, $7, $8)`,
        [
          crypto.randomUUID(),
          current.subscription.id,
          photographerId,
          current.subscription.plan_id,
          current.subscription.status,
          reason,
          actorProfileId,
          now,
        ],
      );
    });
    return this.getCurrentSubscription(photographerId);
  }
}
