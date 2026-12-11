import { sendRequest } from '../api/request';
import { listenToStreamMessages, liveStreamKey, streamRegistry } from '../api/shared-streams';

type TApi = Parameters<typeof sendRequest>[0];

export type TTick = {
    symbol: string;
    quote: number;
    epoch: number;
    pip_size: number;
};

/**
 * The same request the charts send for a tick stream. Deriv rejects a second tick subscription
 * for one symbol, so the watchlist must use this shape to share the chart's stream.
 */
const tickRequest = (symbol: string) => ({
    ticks_history: symbol,
    style: 'ticks',
    end: 'latest',
    count: 1,
});

/**
 * Subscribes to one symbol's ticks through the shared registry. If the chart already has this
 * stream open, the watchlist joins it instead of opening a second one. Resolves to a release
 * function. Releasing removes this listener and drops this reference. The stream is forgotten by
 * subscription id only when no one else needs it.
 */
export const watchTicks = async (
    symbol: string,
    getApi: () => TApi | null,
    onTick: (tick: TTick) => void
): Promise<() => void> => {
    const request = tickRequest(symbol);
    const key = liveStreamKey(request);

    const start = async (): Promise<string> => {
        const api = getApi();
        if (!api) throw new Error('Not connected to Deriv');

        const response = (await sendRequest(api, { ...request, subscribe: 1 })) as any;
        const id = response?.subscription?.id;
        if (!id) throw new Error('Tick subscribe response has no subscription id');

        return String(id);
    };

    const stop = async (subscription_id: string): Promise<void> => {
        const api = getApi();
        if (!api) return;

        await sendRequest(api, { forget: subscription_id });
    };

    const listener = listenToStreamMessages(data => {
        if (data?.msg_type !== 'tick' || data?.tick?.symbol !== symbol) return;

        onTick({
            symbol,
            quote: Number(data.tick.quote),
            epoch: Number(data.tick.epoch),
            pip_size: Number(data.tick.pip_size),
        });
    });

    try {
        const release = await streamRegistry.acquire(key, start, stop);
        return () => {
            listener.unsubscribe();
            release().catch(error => console.warn('[Watchlist] Could not release tick stream:', error));
        };
    } catch (error) {
        listener.unsubscribe();
        throw error;
    }
};