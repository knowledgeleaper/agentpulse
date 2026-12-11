const DAY_MS = 86_400_000;

// Held in memory only: the address is never stored, and a restart simply forgets it
export class TrialLimit {
  private readonly byAddress = new Map<string, number>();
  private recent: number[] = [];

  private readonly perDay: number;

  constructor(perDay: number) {
    this.perDay = perDay;
  }

  // Returns why a trial can't start now, or null
  refusal(address: string, now = Date.now()): string | null {
    this.recent = this.recent.filter((t) => now - t < DAY_MS);
    for (const [key, at] of this.byAddress) if (now - at >= DAY_MS) this.byAddress.delete(key);
    if (address && this.byAddress.has(address)) return 'A trial was already started from this network today. Try again tomorrow, or buy a plan.';
    if (this.recent.length >= this.perDay) return 'Too many trials were started today. Try again tomorrow, or buy a plan.';
    return null;
  }

  record(address: string, now = Date.now()): void {
    if (address) this.byAddress.set(address, now);
    this.recent.push(now);
  }
}

export const trialLimit = new TrialLimit(Number(process.env.AGENTPULSE_TRIALS_PER_DAY) || 50);
