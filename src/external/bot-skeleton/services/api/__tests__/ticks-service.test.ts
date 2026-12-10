jest.mock('../api-base', () => ({
    api_base: { api: null, pip_sizes: {}, toggleRunButton: jest.fn(), pushSubscription: jest.fn() },
}));
jest.mock('../../../utils/observer', () => ({ observer: { emit: jest.fn() } }));
jest.mock('../../tradeEngine/utils/helpers', () => ({
    doUntilDone: (fn: () => Promise<unknown>) => fn(),
    getUUID: () => 'listener-1',
}));
jest.mock('../../../utils/binary-utils', () => ({
    getLast: (items: any[]) => items[items.length - 1],
    historyToTicks: () => [{ epoch: 1, quote: 1 }],
}));

import { api_base } from '../api-base';
import TicksService from '../ticks_service';
import { openSharedStream, streamRegistry } from '../shared-streams';
import type { TSharedApi } from '../shared-streams';

const makeFakeApi = () => {
    const listeners: Array<(message: { data: any }) => void> = [];
    let next_id = 1;
    return {
        send: jest.fn(async (request: Record<string, unknown>) => {
            if (request.subscribe === 1) {
                return { subscription: { id: `sub-${next_id++}` }, history: {} };
            }
            return { history: {} };
        }),
        forget: jest.fn(async () => ({})),
        forgetAll: jest.fn(),
        onMessage: () => ({
            subscribe: (next: (message: { data: any }) => void) => {
                listeners.push(next);
                return {
                    unsubscribe: () => {
                        const index = listeners.indexOf(next);
                        if (index >= 0) listeners.splice(index, 1);
                    },
                };
            },
        }),
    };
};

type TFakeApi = ReturnType<typeof makeFakeApi>;

let api: TFakeApi;

const subscribeCalls = () => api.send.mock.calls.filter(([request]) => request.subscribe === 1).length;

beforeEach(() => {
    jest.clearAllMocks();
    api = makeFakeApi();
    api_base.api = api as any;
});

describe('TicksService shared streams', () => {
    it('opens one stream and forgets only that stream on stop, never with forgetAll', async () => {
        const service = new TicksService();

        await service.request({ symbol: 'R_100' });
        await service.unsubscribeFromTicksService();

        expect(subscribeCalls()).toBe(1);
        expect(api.forget).toHaveBeenCalledWith('sub-1');
        expect(api.forgetAll).not.toHaveBeenCalled();
    });

    it('keeps the stream open for a chart that still uses the same ticks', async () => {
        const service = new TicksService();

        await service.request({ symbol: 'R_100' });
        const chart = await openSharedStream(streamRegistry, api as unknown as TSharedApi, {
            ticks_history: 'R_100',
            style: 'ticks',
            end: 'latest',
            count: 1000,
        });

        expect(chart.subscription_id).toBe('sub-1');
        await service.unsubscribeFromTicksService();
        expect(api.forget).not.toHaveBeenCalled();

        await chart.release();
        expect(api.forget).toHaveBeenCalledWith('sub-1');
    });

    it('releases the stream when the last tick listener stops', async () => {
        const service = new TicksService();

        const key = await service.monitor({ symbol: 'R_100', callback: jest.fn() });
        await service.stopMonitor({ symbol: 'R_100', granularity: undefined, key });

        expect(api.forget).toHaveBeenCalledWith('sub-1');
        expect(api.forgetAll).not.toHaveBeenCalled();
    });
});