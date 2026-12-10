/**
 * Transport layer wrapper for SmartCharts Champion Adapter.
 * Charts takes shared live streams from the app-wide registry. Closing a chart
 * releases only its own references, so a bot using the same ticks keeps running.
 */

import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import {
    listenToStreamMessages,
    liveStreamKey,
    openSharedStream,
    streamRegistry,
    TSharedApi,
} from '../../external/bot-skeleton/services/api/shared-streams';
import type { SubscriptionRegistry } from '../../external/bot-skeleton/services/api/subscription-registry';
import type { TTransport } from './types';

// Logger utility for transport layer
const logger = {
    log: () => { }, // Disabled in production
    warn: console.warn.bind(console, '[SmartCharts Transport]'),
    error: console.error.bind(console, '[SmartCharts Transport]'),
};

export type TChartApi = TSharedApi & {
    onMessage: () =>
        | { subscribe: (next: (message: { data: any }) => void) => { unsubscribe: () => void } }
        | undefined;
};

export type TTransportDeps = {
    getApi: () => TChartApi | null;
    init: () => Promise<void>;
    registry: SubscriptionRegistry;
};

type TEntry = {
    request: Record<string, unknown>;
    closed: boolean;
    realSubscriptionId: string | null;
    messageSubscription: { unsubscribe: () => void } | null;
    release: (() => Promise<void>) | null;
};

/**
 * Builds the transport on top of an injected API and registry.
 * createTransport() below supplies the app's real chart_api and streamRegistry.
 */
export function createTransportWith({ getApi, init, registry }: TTransportDeps): TTransport {
    const entries = new Map<string, TEntry>();

    const requireApi = (): TChartApi => {
        const api = getApi();
        if (!api) throw new Error('Chart API not initialized');
        return api;
    };

    const sharedApi: TSharedApi = {
        send: request => requireApi().send(request),
        forget: subscription_id => requireApi().forget(subscription_id),
    };

    const releaseQuietly = (release: () => Promise<void>) => {
        release().catch(error => logger.error('Release failed:', error));
    };

    /** Stops this transport's listener and gives back its single reference. */
    const dropEntry = (tempId: string) => {
        const entry = entries.get(tempId);
        if (!entry) return;
        entries.delete(tempId);
        entry.closed = true;
        entry.messageSubscription?.unsubscribe();
        entry.messageSubscription = null;
        if (entry.release) {
            releaseQuietly(entry.release);
            entry.release = null;
        }
    };

    return {
        /**
         * Send one-shot API request
         */
        async send(request: any): Promise<any> {
            let api = getApi();
            if (!api) {
                await init();
                api = requireApi();
            }
            return api.send(request);
        },

        /**
         * Subscribe to streaming data through the shared registry.
         * @param request - API request; subscribe is added when the stream is opened
         * @param callback - Called with the initial response, then with each message of this stream
         * @returns temporary subscription ID used for unsubscribe
         */
        subscribe(request: any, callback: (response: any) => void): string {
            requireApi();
            const tempId = `temp-${Date.now()}-${Math.random()}`;

            const entry: TEntry = {
                request,
                closed: false,
                realSubscriptionId: null,
                messageSubscription: null,
                release: null,
            };
            entries.set(tempId, entry);

            openSharedStream(registry, sharedApi, request)
                .then(stream => {
                    // Unsubscribed while the stream was opening: give the reference back at once.
                    if (entry.closed) {
                        releaseQuietly(stream.release);
                        return;
                    }

                    entry.release = stream.release;
                    entry.realSubscriptionId = stream.subscription_id;
                    entry.messageSubscription = listenToStreamMessages(data => {
                        const id = data?.subscription?.id;
                        const current_id = registry.subscriptionId(liveStreamKey(request));
                        if (!entry.closed && id != null && current_id !== null && String(id) === current_id) {
                            callback(data);
                        }
                    });
                    callback(stream.response);
                })
                .catch(error => {
                    logger.error('Subscription failed:', error);
                    dropEntry(tempId);
                });

            return tempId;
        },

        /**
         * Stop this subscription. Only this transport's reference is released;
         * the server stream is forgotten only if no other module still uses it.
         * @param subscriptionId - Temporary subscription ID from subscribe()
         */
        unsubscribe(subscriptionId: string): void {
            if (!entries.has(subscriptionId)) {
                logger.warn('No subscription found for ID:', subscriptionId);
                return;
            }
            dropEntry(subscriptionId);
        },

        /**
         * Release every subscription this transport holds, or only those whose
         * request contains msgType. Never calls forgetAll, so other modules keep their streams.
         * @param msgType - Request field to match, e.g. 'ticks' (optional)
         */
        unsubscribeAll(msgType?: string): void {
            for (const [tempId, entry] of Array.from(entries.entries())) {
                if (!msgType || entry.request[msgType] !== undefined) {
                    dropEntry(tempId);
                }
            }
        },
    };
}

/**
 * Production transport: the app's chart_api socket and the app-wide stream registry.
 * @returns TTransport implementation
 */
export function createTransport(): TTransport {
    return createTransportWith({
        getApi: () => chart_api.api ?? null,
        init: () => chart_api.init(),
        registry: streamRegistry,
    });
}