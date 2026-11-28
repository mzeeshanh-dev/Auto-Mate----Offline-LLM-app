/** Fixed-window rate limiter (in memory, single instance). */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(key: string): boolean {
    const t = this.now();
    const w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      this.windows.set(key, { start: t, count: 1 });
      this.evict(t);
      return true;
    }
    if (w.count >= this.limit) {
      return false;
    }
    w.count++;
    return true;
  }

  private evict(t: number): void {
    if (this.windows.size < 10_000) {
      return;
    }
    for (const [k, w] of this.windows) {
      if (t - w.start >= this.windowMs) {
        this.windows.delete(k);
      }
    }
  }
}
