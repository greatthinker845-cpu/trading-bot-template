import { SubscriptionRegistry } from '../../../external/bot-skeleton/services/api/subscription-registry';
import {
    attachStreamMessageRouter,
    openSharedStream,
    TSharedApi,
} from '../../../external/bot-skeleton/services/api/shared-streams';
import { createTransportWith, TChartApi } from '../transport';

jest.mock('@/external/bot-skeleton/services/api/chart-api', () => ({
    __esModule: true,
    default: { api: null, init: jest.fn() },
}));

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const makeFakeApi = () => {
    const listeners: Array<(message: { data: any }) => void> = [];
    let next_id = 1;
    return {
        send: jest.fn(async (request: Record<string, unknown>) => {
            if (request.subscribe === 1) {
                return { subscription: { id: `sub-${next_id++}` }, ticks: request.ticks };
            }
            return { history: true };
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
        emit: (data: any) => listeners.slice().forEach(listener => listener({ data })),
    };
};

type TFakeApi = ReturnType<typeof makeFakeApi>;

const makeTransport = (api: TFakeApi) => {
    const registry = new SubscriptionRegistry();
    const transport = createTransportWith({
        getApi: () => api as unknown as TChartApi,
        init: async () => { },
        registry,
    });
    return { transport, registry };
};

const asSharedApi = (api: TFakeApi) => api as unknown as TSharedApi;

const subscribeCalls = (api: TFakeApi) => api.send.mock.calls.filter(([request]) => request.subscribe === 1).length;

describe('createTransportWith shared streams', () => {
    it('shares one server stream between a chart and a bot', async () => {
        const api = makeFakeApi();
        const { transport, registry } = makeTransport(api);

        transport.subscribe({ ticks: 'R_100' }, jest.fn());
        await flush();
        const bot = await openSharedStream(registry, asSharedApi(api), { ticks: 'R_100' });

        expect(subscribeCalls(api)).toBe(1);
        expect(bot.subscription_id).toBe('sub-1');
        await bot.release();
    });

    it('closing a chart does not stop a bot using the same ticks', async () => {
        const api = makeFakeApi();
        const { transport, registry } = makeTransport(api);

        const chartId = transport.subscribe({ ticks: 'R_100' }, jest.fn());
        await flush();
        const bot = await openSharedStream(registry, asSharedApi(api), { ticks: 'R_100' });

        transport.unsubscribe(chartId);
        await flush();
        expect(api.forget).not.toHaveBeenCalled();
        expect(api.forgetAll).not.toHaveBeenCalled();

        await bot.release();
        expect(api.forget).toHaveBeenCalledTimes(1);
        expect(api.forget).toHaveBeenCalledWith('sub-1');
    });

    it('unsubscribeAll releases only its own references and never calls forgetAll', async () => {
        const api = makeFakeApi();
        const { transport } = makeTransport(api);

        transport.subscribe({ ticks: 'R_100' }, jest.fn());
        await flush();
        transport.unsubscribeAll();
        await flush();

        expect(api.forgetAll).not.toHaveBeenCalled();
        expect(api.forget).toHaveBeenCalledWith('sub-1');
    });

    it('releases a subscription that is cancelled before its stream opens', async () => {
        const api = makeFakeApi();
        const { transport } = makeTransport(api);

        const id = transport.subscribe({ ticks: 'R_100' }, jest.fn());
        transport.unsubscribe(id);
        await flush();

        expect(api.forget).toHaveBeenCalledTimes(1);
        expect(api.forget).toHaveBeenCalledWith('sub-1');
    });

    it('delivers only messages from its own stream', async () => {
        const api = makeFakeApi();
        const { transport } = makeTransport(api);
        const onTick = jest.fn();
        attachStreamMessageRouter(api as unknown as Parameters<typeof attachStreamMessageRouter>[0]);

        transport.subscribe({ ticks: 'R_100' }, onTick);
        await flush();
        api.emit({ subscription: { id: 'sub-1' }, tick: 1 });
        api.emit({ subscription: { id: 'sub-9' }, tick: 2 });

        // initial response, plus the one message from sub-1
        expect(onTick).toHaveBeenCalledTimes(2);
        expect(onTick).toHaveBeenLastCalledWith(expect.objectContaining({ tick: 1 }));
    });
});
describe('send and not-initialized behaviour', () => {
    it('sends one-shot requests through the API', async () => {
        const api = makeFakeApi();
        const { transport } = makeTransport(api);

        const result = await transport.send({ ticks: 'R_50' });

        expect(api.send).toHaveBeenCalledWith({ ticks: 'R_50' });
        expect(result).toEqual({ history: true });
    });

    it('throws when subscribing before the API is ready', () => {
        const transport = createTransportWith({
            getApi: () => null,
            init: async () => { },
            registry: new SubscriptionRegistry(),
        });

        expect(() => transport.subscribe({ ticks: 'R_50' }, jest.fn())).toThrow('Chart API not initialized');
    });
});