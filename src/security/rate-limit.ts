interface Bucket {
  timestamps: number[];
}

export class SlidingRateLimiter {
  private buckets = new Map<string, Bucket>();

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
}
