import { liveStreamKey, openSharedStream } from '../shared-streams';
import { SubscriptionRegistry } from '../subscription-registry';

const fakeApi = () => {
    const sent: Record<string, unknown>[] = [];
    const forgets: string[] = [];
    let next = 0;
    return {
        sent,
        forgets,
        send: async (request: Record<string, unknown>) => {
            sent.push(request);
            if (request.subscribe) {
                next += 1;
                return { history: [], subscription: { id: `sub-${next}` } };
            }
            return { history: [] };
        },
        forget: async (id: string) => {
            forgets.push(id);
            return { forget: 1 };
        },
    };
};

const ticks = { ticks_history: 'R_100', style: 'ticks', end: 'latest', count: 1000 };

describe('liveStreamKey', () => {
    it('ignores count and end, which only change the history', () => {
        expect(liveStreamKey({ ...ticks, count: 1 })).toBe(liveStreamKey({ ...ticks, count: 500 }));
    });
});

describe('openSharedStream', () => {
    it('opens one stream for two callers and gives the joiner its own history', async () => {
        const registry = new SubscriptionRegistry();
        const api = fakeApi();

        const first = await openSharedStream(registry, api, ticks);
        const second = await openSharedStream(registry, api, { ...ticks, count: 500 });

        expect(first.subscription_id).toBe('sub-1');
        expect(second.subscription_id).toBe('sub-1');
        expect(api.sent.filter(r => r.subscribe === 1)).toHaveLength(1);
        expect(api.sent[api.sent.length - 1].subscribe).toBeUndefined();
        expect(second.response).toEqual({ history: [] });
    });

    it('forgets the stream by id only after the last caller releases', async () => {
        const registry = new SubscriptionRegistry();
        const api = fakeApi();

        const first = await openSharedStream(registry, api, ticks);
        const second = await openSharedStream(registry, api, ticks);

        await first.release();
        expect(api.forgets).toEqual([]);

        await second.release();
        expect(api.forgets).toEqual(['sub-1']);
    });

    it('keeps streams with different granularity apart', async () => {
        const registry = new SubscriptionRegistry();
        const api = fakeApi();

        const oneMinute = await openSharedStream(registry, api, {
            ticks_history: 'R_100',
            style: 'candles',
            granularity: 60,
            end: 'latest',
            count: 100,
        });
        const fiveMinutes = await openSharedStream(registry, api, {
            ticks_history: 'R_100',
            style: 'candles',
            granularity: 300,
            end: 'latest',
            count: 100,
        });

        expect(oneMinute.subscription_id).not.toBe(fiveMinutes.subscription_id);
    });
});