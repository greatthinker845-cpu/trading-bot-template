import { makeStreamKey, SubscriptionRegistry } from '../subscription-registry';

const fakeStream = () => {
    const stops: string[] = [];
    let starts = 0;
    return {
        start: async () => {
            starts += 1;
            return `sub-${starts}`;
        },
        stop: async (id: string) => {
            stops.push(id);
        },
        get starts() {
            return starts;
        },
        stops,
    };
};

describe('makeStreamKey', () => {
    it('ignores req_id and subscribe when building the key', () => {
        expect(makeStreamKey({ ticks: 'R_100', subscribe: 1, req_id: 5 })).toBe(
            makeStreamKey({ ticks: 'R_100', subscribe: 1, req_id: 9 })
        );
    });
});

describe('SubscriptionRegistry', () => {
    const key = 'ticks:R_100';

    it('shares one stream between two callers and stops it after the last release', async () => {
        const registry = new SubscriptionRegistry();
        const fake = fakeStream();

        const releaseA = await registry.acquire(key, fake.start, fake.stop);
        const releaseB = await registry.acquire(key, fake.start, fake.stop);
        expect(fake.starts).toBe(1);
        expect(registry.refCount(key)).toBe(2);

        await releaseA();
        expect(fake.stops).toEqual([]);

        await releaseB();
        expect(fake.stops).toEqual(['sub-1']);
        expect(registry.size).toBe(0);
    });

    it('ignores a second release from the same caller', async () => {
        const registry = new SubscriptionRegistry();
        const fake = fakeStream();

        const release = await registry.acquire(key, fake.start, fake.stop);
        await release();
        await release();

        expect(fake.stops).toEqual(['sub-1']);
    });

    it('starts the stream once when callers arrive before it opens', async () => {
        const registry = new SubscriptionRegistry();
        const fake = fakeStream();

        const [releaseA, releaseB] = await Promise.all([
            registry.acquire(key, fake.start, fake.stop),
            registry.acquire(key, fake.start, fake.stop),
        ]);
        expect(fake.starts).toBe(1);

        await releaseA();
        await releaseB();
        expect(fake.stops).toEqual(['sub-1']);
    });

    it('rejects when the stream fails to open and leaves nothing behind', async () => {
        const registry = new SubscriptionRegistry();
        let attempts = 0;
        const start = async () => {
            attempts += 1;
            if (attempts === 1) throw new Error('boom');
            return 'sub-2';
        };
        const stops: string[] = [];
        const stop = async (id: string) => {
            stops.push(id);
        };

        await expect(registry.acquire(key, start, stop)).rejects.toThrow('boom');
        expect(registry.size).toBe(0);

        const release = await registry.acquire(key, start, stop);
        await release();
        expect(stops).toEqual(['sub-2']);
    });

    it('keeps different request keys separate', async () => {
        const registry = new SubscriptionRegistry();
        const a = fakeStream();
        const b = fakeStream();

        const releaseA = await registry.acquire(makeStreamKey({ ticks: 'R_100' }), a.start, a.stop);
        const releaseB = await registry.acquire(makeStreamKey({ ticks: 'R_50' }), b.start, b.stop);
        expect(a.starts).toBe(1);
        expect(b.starts).toBe(1);

        await releaseA();
        expect(a.stops).toEqual(['sub-1']);
        expect(b.stops).toEqual([]);

        await releaseB();
        expect(b.stops).toEqual(['sub-1']);
    });

    it('reopens live streams after reconnect and stops the new id', async () => {
        const registry = new SubscriptionRegistry();
        const fake = fakeStream();

        const release = await registry.acquire(key, fake.start, fake.stop);
        registry.onDisconnect();
        await registry.restore();
        expect(fake.starts).toBe(2);

        await release();
        expect(fake.stops).toEqual(['sub-2']);
    });

    it('does not reopen streams that have no users left', async () => {
        const registry = new SubscriptionRegistry();
        const fake = fakeStream();

        const release = await registry.acquire(key, fake.start, fake.stop);
        await release();
        registry.onDisconnect();
        await registry.restore();

        expect(fake.starts).toBe(1);
    });
});
describe('SubscriptionRegistry disconnect handling', () => {
    it('ignores a stream opened before disconnect and reopens on restore', async () => {
        const registry = new SubscriptionRegistry();
        const starts: string[] = [];
        const stops: string[] = [];
        let nextId = 'sub-old';
        const start = async () => {
            starts.push(nextId);
            return nextId;
        };
        const stop = async (id: string) => {
            stops.push(id);
        };

        const release = await registry.acquire('ticks:R_100', start, stop);
        registry.onDisconnect();
        expect(registry.subscriptionId('ticks:R_100')).toBeNull();

        nextId = 'sub-new';
        await registry.restore();
        expect(registry.subscriptionId('ticks:R_100')).toBe('sub-new');

        await release();
        expect(stops).toEqual(['sub-new']);
    });
});

describe('makeStreamKey nested order', () => {
    it('produces the same key regardless of nested object key order', () => {
        const a = makeStreamKey({ ticks: 'R_100', style: { a: 1, b: 2 } });
        const b = makeStreamKey({ style: { b: 2, a: 1 }, ticks: 'R_100' });
        expect(a).toBe(b);
    });
});