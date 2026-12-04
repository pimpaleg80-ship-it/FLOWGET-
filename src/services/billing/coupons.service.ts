import crypto from 'node:crypto';
import type { AppContext } from '../../context.ts';
import { EntitlementError } from './plans.service.ts';

export interface CouponRow {
  id: string;
  code: string;
  description: string;
  discount_type: 'percent' | 'fixed_paise';
  discount_value: number;
  max_discount_paise: number | null;
  plan_id: string | null;
  max_redemptions: number | null;
  per_customer_limit: number;
  redemptions_count: number;
  expires_at: string | null;
  is_active: number | boolean;
  created_at: string;
  updated_at: string;
}

export class CouponsService {
  private ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async listCoupons(): Promise<CouponRow[]> {
    return this.ctx.db.query<CouponRow>(`SELECT * FROM coupons ORDER BY created_at DESC LIMIT 100`);
  }

  async createCoupon(input: {
    code: string;
    description?: string;
    discount_type: 'percent' | 'fixed_paise';
    discount_value: number;
    max_discount_paise?: number | null;
    plan_id?: string | null;
    max_redemptions?: number | null;
    per_customer_limit?: number;
    expires_at?: string | null;
    is_active?: boolean;
  }): Promise<CouponRow> {
    const code = input.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
      throw new EntitlementError('INVALID_COUPON_CODE', 'Coupon code must be 3-32 alphanumeric characters', 400);
    }
    if (input.discount_type === 'percent' && (input.discount_value <= 0 || input.discount_value > 95)) {
      throw new EntitlementError('INVALID_DISCOUNT', 'Percentage discount must be between 1 and 95', 400);
    }
    const dup = await this.ctx.db.get<{ id: string }>(`SELECT id FROM coupons WHERE UPPER(code) = $1`, [code]);
    if (dup) {
      throw new EntitlementError('COUPON_EXISTS', 'Coupon code already exists', 409);
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const isActiveVal = this.ctx.db.dialect === 'postgres' ? (input.is_active ?? true) : (input.is_active ?? true) ? 1 : 0;
    await this.ctx.db.run(
      `INSERT INTO coupons
         (id, code, description, discount_type, discount_value, max_discount_paise, plan_id, max_redemptions, per_customer_limit, redemptions_count, expires_at, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, $10, $11, $12, $12)`,
      [
        id,
        code,
        input.description ?? '',
        input.discount_type,
        input.discount_value,
        input.max_discount_paise ?? null,
        input.plan_id ?? null,
        input.max_redemptions ?? null,
        Math.max(1, input.per_customer_limit ?? 1),
        input.expires_at ?? null,
        isActiveVal,
        now,
      ],
    );
    const created = await this.ctx.db.get<CouponRow>(`SELECT * FROM coupons WHERE id = $1`, [id]);
    if (!created) throw new Error('Failed to insert coupon');
    return created;
  }

  async toggleCoupon(couponId: string, isActive: boolean): Promise<CouponRow | null> {
    const now = new Date().toISOString();
    const val = this.ctx.db.dialect === 'postgres' ? isActive : isActive ? 1 : 0;
    await this.ctx.db.run(`UPDATE coupons SET is_active = $1, updated_at = $2 WHERE id = $3`, [val, now, couponId]);
    return (await this.ctx.db.get<CouponRow>(`SELECT * FROM coupons WHERE id = $1`, [couponId])) ?? null;
  }

  async validateForPlan(input: {
    code: string;
    planId: string;
    baseAmountPaise: number;
    photographerId: string;
  }): Promise<{ coupon: CouponRow; discountPaise: number; finalAmountPaise: number }> {
    const code = input.code.trim().toUpperCase();
    const coupon = await this.ctx.db.get<CouponRow>(`SELECT * FROM coupons WHERE UPPER(code) = $1`, [code]);
    if (!coupon || !Boolean(coupon.is_active)) {
      throw new EntitlementError('INVALID_COUPON', 'Coupon code is invalid or inactive', 400);
    }
    if (coupon.expires_at && Date.parse(coupon.expires_at) <= Date.now()) {
      throw new EntitlementError('COUPON_EXPIRED', 'Coupon code has expired', 400);
    }
    if (coupon.plan_id && coupon.plan_id !== input.planId) {
      throw new EntitlementError('COUPON_PLAN_MISMATCH', 'Coupon is not valid for this plan', 400);
    }
    if (coupon.max_redemptions !== null && Number(coupon.redemptions_count) >= Number(coupon.max_redemptions)) {
      throw new EntitlementError('COUPON_EXHAUSTED', 'Coupon redemption limit reached', 400);
    }

    const usedByCustomer = await this.ctx.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM coupon_redemptions cr
       JOIN payment_requests pr ON pr.id = cr.payment_request_id
       WHERE cr.coupon_id = $1 AND cr.photographer_id = $2
         AND pr.status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED')`,
      [coupon.id, input.photographerId],
    );
    if (Number(usedByCustomer?.cnt ?? 0) >= Number(coupon.per_customer_limit)) {
      throw new EntitlementError('COUPON_ALREADY_USED', 'You have already redeemed this coupon', 409);
    }

    let discountPaise =
      coupon.discount_type === 'percent'
        ? Math.floor((input.baseAmountPaise * Number(coupon.discount_value)) / 100)
        : Number(coupon.discount_value);

    if (coupon.max_discount_paise !== null) {
      discountPaise = Math.min(discountPaise, Number(coupon.max_discount_paise));
    }
    // Keep minimum ₹1.00 (100 paise) payable when paying via UPI deep link
    discountPaise = Math.max(0, Math.min(discountPaise, Math.max(0, input.baseAmountPaise - 100)));
    return {
      coupon,
      discountPaise,
      finalAmountPaise: input.baseAmountPaise - discountPaise,
    };
  }
}
