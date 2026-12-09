// A fair-use guard, not a plan limit: one runaway site must not monopolise SQLite's single writer
export class IngestRateLimit {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private readonly perSecond: number;
  private readonly burst: number;

  constructor(perSecond: number, burst: number) {
    this.perSecond = perSecond;
    this.burst = burst;
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): IngestRateLimit {
    return new IngestRateLimit(Number(env.AGENTPULSE_INGEST_RATE_PER_SEC || '200'), Number(env.AGENTPULSE_INGEST_BURST || '2000'));
  }

  // Seconds to wait before these events fit, or 0 if they were admitted
  take(siteId: string, events: number, now = Date.now()): number {
    const bucket = this.buckets.get(siteId) ?? { tokens: this.burst, at: now };
    bucket.tokens = Math.min(this.burst, bucket.tokens + ((now - bucket.at) / 1000) * this.perSecond);
    bucket.at = now;
    this.buckets.set(siteId, bucket);
    if (bucket.tokens >= events) {
      bucket.tokens -= events;
      return 0;
    }
    return Math.max(1, Math.ceil((events - bucket.tokens) / this.perSecond));
  }
}
