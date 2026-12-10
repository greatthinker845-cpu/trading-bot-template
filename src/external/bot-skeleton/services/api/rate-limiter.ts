export const CALL_LIMITS_PER_MINUTE: Record<string, number> = {
    proposal: 360,
    balance: 100,
    statement: 100,
    portfolio: 30,
    profit_table: 30,
};

export const DEFAULT_CALL_LIMIT_PER_MINUTE = 220;

const MINUTE_MS = 60000;

/** Sliding-window limiter. Calls over the limit are scheduled for the next free slot. */
export class RateLimiter {
    private sent_at: number[] = [];

    constructor(
        private readonly limit: number,
        private readonly windowMs: number = MINUTE_MS,
        private readonly now: () => number = () => Date.now()
    ) { }

    /** Returns the wait in ms before this call may be sent (0 = now) and records the slot. */
    reserve(): number {
        const now = this.now();
        while (this.sent_at.length && this.sent_at[0] <= now - this.windowMs) {
            this.sent_at.shift();
        }

        if (this.sent_at.length < this.limit) {
            this.sent_at.push(now);
            return 0;
        }

        const slot = this.sent_at[this.sent_at.length - this.limit] + this.windowMs;
        this.sent_at.push(slot);
        return Math.max(0, slot - now);
    }
}

const limiters = new Map<string, RateLimiter>();

/** One limiter per Deriv call type, using the per-minute limits above. */
export const reserveCallSlot = (call_type: string): number => {
    let limiter = limiters.get(call_type);
    if (!limiter) {
        limiter = new RateLimiter(CALL_LIMITS_PER_MINUTE[call_type] ?? DEFAULT_CALL_LIMIT_PER_MINUTE);
        limiters.set(call_type, limiter);
    }
    return limiter.reserve();
};