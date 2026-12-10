import { makeStreamKey, SubscriptionRegistry } from './subscription-registry';

export type TSharedApi = {
    send: (request: Record<string, unknown>) => Promise<any>;
    forget: (subscription_id: string) => Promise<unknown>;
};

export type TSharedStream = {
    subscription_id: string;
    response: any;
    release: () => Promise<void>;
};

/** One registry for the whole app, so the bot and Charts share streams. */
export const streamRegistry = new SubscriptionRegistry();

const LIVE_FIELDS = ['ticks', 'ticks_history', 'style', 'granularity'];

/**
 * Key for the live stream only. count and end change the history returned,
 * not the ticks that follow, so they are left out of the key.
 */
export const liveStreamKey = (request: Record<string, unknown>): string => {
    const live: Record<string, unknown> = {};
    LIVE_FIELDS.forEach(field => {
        if (request[field] !== undefined) live[field] = request[field];
    });
    return makeStreamKey(live);
};

/**
 * Opens or joins the live stream for this request.
 * The first caller sends subscribe: 1, and its response carries the subscription id.
 * Later callers reuse that stream and fetch their own history without subscribe.
 */
export const openSharedStream = async (
    registry: SubscriptionRegistry,
    api: TSharedApi,
    request: Record<string, unknown>
): Promise<TSharedStream> => {
    const key = liveStreamKey(request);
    let owner_response: any = null;

    const start = async () => {
        const response = await api.send({ ...request, subscribe: 1 });
        const id = response?.subscription?.id;
        if (!id) throw new Error('Subscribe response has no subscription id');
        owner_response = response;
        return String(id);
    };
    const stop = async (subscription_id: string) => {
        await api.forget(subscription_id);
    };

    const release = await registry.acquire(key, start, stop);
    const subscription_id = registry.subscriptionId(key);
    if (subscription_id === null) {
        await release();
        throw new Error('Shared stream has no subscription id');
    }

    if (owner_response) {
        return { subscription_id, response: owner_response, release };
    }

    try {
        const { subscribe: _subscribe, ...history_request } = request;
        const response = await api.send(history_request);
        return { subscription_id, response, release };
    } catch (error) {
        await release();
        throw error;
    }
};
type TStreamListener = (data: any) => void;

const stream_listeners = new Set<TStreamListener>();
let routed_api: unknown = null;
let routed_subscription: { unsubscribe: () => void } | null = null;

/** Points the shared message listener at the current socket. Call after every new API instance. */
export const attachStreamMessageRouter = (api: { onMessage: () => any } | null | undefined): void => {
    if (!api || api === routed_api) return;
    routed_subscription?.unsubscribe();
    routed_api = api;
    routed_subscription =
        api.onMessage()?.subscribe(({ data }: { data: any }) => {
            stream_listeners.forEach(listener => listener(data));
        }) ?? null;
};

/** Receives every message from the current socket. Call unsubscribe() to stop. */
export const listenToStreamMessages = (listener: TStreamListener): { unsubscribe: () => void } => {
    stream_listeners.add(listener);
    return {
        unsubscribe: () => {
            stream_listeners.delete(listener);
        },
    };
};