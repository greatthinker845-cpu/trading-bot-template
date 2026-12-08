/**
 * Reference-counted registry of real-time streams.
 * Callers share one stream per request key. The stream is stopped with
 * `forget <subscription id>` only when its last user releases it.
 */

export type TStreamStart = () => Promise<string>;
export type TStreamStop = (subscription_id: string) => Promise<void>;

type TEntry = {
    refs: number;
    start: TStreamStart;
    stop: TStreamStop;
    id: string | null;
    pending: Promise<string | null> | null;
};

/** Builds a stable key from request parameters, ignoring req_id and subscribe. */
export const makeStreamKey = (request: Record<string, unknown>): string => {
    const { req_id: _req_id, subscribe: _subscribe, ...params } = request;
    // Sort object keys at every depth, so nested parameter order does not matter.
    return JSON.stringify(params, (_name, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(
                  Object.keys(value)
                      .sort()
                      .map(name => [name, (value as Record<string, unknown>)[name]])
              )
            : value
    );
};

export class SubscriptionRegistry {
    private entries = new Map<string, TEntry>();
    /** Incremented on every disconnect, to recognise results from a dead socket. */
    private epoch = 0;

    get size(): number {
        return this.entries.size;
    }

    refCount(key: string): number {
        return this.entries.get(key)?.refs ?? 0;
    }

    /** Registers a user of the stream. Resolves with a release function. */
    async acquire(key: string, start: TStreamStart, stop: TStreamStop): Promise<() => Promise<void>> {
        let entry = this.entries.get(key);
        if (!entry) {
            entry = { refs: 0, start, stop, id: null, pending: null };
            this.entries.set(key, entry);
        }
        const owned = entry;
        owned.refs += 1;

        try {
            await this.ensureOpen(owned);
        } catch (error) {
            owned.refs -= 1;
            if (owned.refs === 0 && this.entries.get(key) === owned) {
                this.entries.delete(key);
            }
            throw error;
        }

        let released = false;
        return () => {
            if (released) return Promise.resolve();
            released = true;
            return this.release(key, owned);
        };
    }

    /** Call when the socket drops. Server-side streams are gone, so their ids are no longer valid. */
    onDisconnect(): void {
        this.epoch += 1;
        this.entries.forEach(entry => {
            entry.id = null;
            entry.pending = null;
        });
    }

    /** Re-opens every stream that still has users. Call after the socket reconnects. */
    async restore(): Promise<void> {
        const live = [...this.entries.values()].filter(entry => entry.refs > 0);
        const results = await Promise.allSettled(live.map(entry => this.ensureOpen(entry)));
        const failed = results.filter(result => result.status === 'rejected').length;
        if (failed > 0) {
            throw new Error(`Failed to restore ${failed} subscription(s)`);
        }
    }

    /** The stream's subscription id once it is open, or null. */
    subscriptionId(key: string): string | null {
        return this.entries.get(key)?.id ?? null;
    }

    /** Resolves with the stream id, or null if a disconnect left nothing open yet. */
    private ensureOpen(entry: TEntry): Promise<string | null> {
        if (entry.id !== null) return Promise.resolve(entry.id);
        if (entry.pending) return entry.pending;

        const epoch = this.epoch;
        // A result from before a disconnect is ignored. Follow any newer attempt instead.
        const current = () => entry.id ?? (entry.pending === pending ? null : entry.pending);

        const pending: Promise<string | null> = entry.start().then(
            id => {
                if (epoch !== this.epoch) return current();
                entry.id = id;
                entry.pending = null;
                return id;
            },
            error => {
                if (epoch !== this.epoch) return current();
                entry.pending = null;
                throw error;
            }
        );
        entry.pending = pending;
        return pending;
    }

    private async release(key: string, entry: TEntry): Promise<void> {
        entry.refs -= 1;
        if (entry.refs > 0) return;

        // Remove first, so a new caller starts a fresh stream instead of sharing this one.
        if (this.entries.get(key) === entry) {
            this.entries.delete(key);
        }

        let id = entry.id;
        if (id === null && entry.pending) {
            try {
                id = await entry.pending;
            } catch {
                return; // The stream never opened, so there is nothing to stop.
            }
        }
        if (id !== null) {
            await entry.stop(id);
        }
    }
}