import crypto from 'node:crypto';

interface Bucket {
  timestamps: number[];
}

export interface RateLimitOptions {
  upstashUrl?: string;
  upstashToken?: string;
}

export class SlidingRateLimiter {
  private buckets = new Map<string, Bucket>();
  private upstashUrl: string;
  private upstashToken: string;

  constructor(options: RateLimitOptions = {}) {
    this.upstashUrl = (options.upstashUrl ?? '').replace(/\/$/, '');
    this.upstashToken = options.upstashToken ?? '';
  }

  check(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const entry = this.buckets.get(key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

    if (entry.timestamps.length >= limit) {
      const oldest = entry.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, entry);
      return { allowed: false, retryAfterSec };
    }

    entry.timestamps.push(now);
    this.buckets.set(key, entry);

    // Prevent unbounded growth across long-lived runs.
    if (this.buckets.size > 20_000) {
      for (const [k, b] of this.buckets) {
        if (b.timestamps.every((t) => t <= cutoff)) this.buckets.delete(k);
      }
    }

    return { allowed: true, retryAfterSec: 0 };
  }

  async checkDistributed(key: string, limit: number, windowMs: number): Promise<{ allowed: boolean; retryAfterSec: number }> {
    if (!this.upstashUrl || !this.upstashToken) {
      return this.check(key, limit, windowMs);
    }

    const now = Date.now();
    const cutoff = now - windowMs;
    const member = `${now}:${crypto.randomUUID()}`;
    const redisKey = `rl:${key}`;

    try {
      const res = await fetch(`${this.upstashUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.upstashToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['ZREMRANGEBYSCORE', redisKey, 0, cutoff],
          ['ZCARD', redisKey],
          ['ZADD', redisKey, now, member],
          ['PEXPIRE', redisKey, windowMs],
        ]),
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) {
        return this.check(key, limit, windowMs);
      }
      const results = (await res.json()) as Array<{ result?: number }>;
      const countBefore = Number(results?.[1]?.result ?? 0);
      if (countBefore >= limit) {
        // Remove the optimistic member if over limit
        void fetch(`${this.upstashUrl}/zrem/${encodeURIComponent(redisKey)}/${encodeURIComponent(member)}`, {
          headers: { Authorization: `Bearer ${this.upstashToken}` },
          signal: AbortSignal.timeout(1500),
        }).catch(() => null);
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)) };
      }
      return { allowed: true, retryAfterSec: 0 };
    } catch {
      return this.check(key, limit, windowMs);
    }
  }
}
