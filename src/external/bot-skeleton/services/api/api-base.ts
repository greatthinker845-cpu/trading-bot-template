/* [AI] - Analytics removed - utility functions moved to @/utils/account-helpers */
import { getAccountId, getAccountType, isDemoAccount, removeUrlParameter } from '@/utils/account-helpers';
/* [/AI] */
import CommonStore from '@/stores/common-store';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { TAuthData } from '@/types/api-types';
import { clearAuthData } from '@/utils/auth-utils';
import { handleBackendError, isBackendError } from '@/utils/error-handler';
import { activeSymbolsProcessorService } from '../../../../services/active-symbols-processor.service';
import { observer as globalObserver } from '../../utils/observer';
import { doUntilDone, socket_state } from '../tradeEngine/utils/helpers';
import { rejectAllPendingRequests, sendRequest } from './request';
import {
    CONNECTION_STATUS,
    setAccountList,
    setAuthData,
    setConnectionStatus,
    setIsAuthorized,
    setIsAuthorizing,
} from './observables/connection-status-stream';
import ApiHelpers from './api-helpers';
import { generateDerivApiInstance, V2GetActiveAccountId } from './appId';
import chart_api from './chart-api';
import { attachStreamMessageRouter, streamRegistry } from './shared-streams';
import { makeStreamKey } from './subscription-registry';

type CurrentSubscription = {
    id: string;
    unsubscribe: () => void;
};

type TApiBaseApi = {
    connection: {
        readyState: keyof typeof socket_state;
        addEventListener: (event: string, callback: () => void) => void;
        removeEventListener: (event: string, callback: () => void) => void;
    };
    send: (data: unknown) => void;
    disconnect: () => void;
    authorize: (token: string) => Promise<{ authorize: TAuthData; error: unknown }>;

    onMessage: () => {
        subscribe: (callback: (message: unknown) => void) => {
            unsubscribe: () => void;
        };
    };
} & ReturnType<typeof generateDerivApiInstance>;

class APIBase {
    api: TApiBaseApi | null = null;
    token: string = '';
    account_id: string = '';
    pip_sizes = {};
    account_info = {};
    is_running = false;
    subscriptions: CurrentSubscription[] = [];
    time_interval: ReturnType<typeof setInterval> | null = null;
    has_active_symbols = false;
    is_stopping = false;
    active_symbols: any[] = [];
    // Release functions for the account streams (balance, transaction, open contracts).
    current_auth_subscriptions: Array<() => Promise<void>> = [];
    is_authorized = false;
    active_symbols_promise: Promise<any[] | undefined> | null = null;
    common_store: CommonStore | undefined;
    reconnection_attempts: number = 0;
    private reconnect_timer: ReturnType<typeof setTimeout> | null = null;
    private keep_alive_timer: ReturnType<typeof setInterval> | null = null;
    private listened_connection: TApiBaseApi['connection'] | null = null;
    private socket_open_handler = () => this.onsocketopen();
    private socket_close_handler = () => this.onsocketclose();

    // Constants for timeouts - extracted magic numbers for better maintainability
    private readonly ACTIVE_SYMBOLS_TIMEOUT_MS = 10000; // 10 seconds
    private readonly ENRICHMENT_TIMEOUT_MS = 10000; // 10 seconds
    private readonly MAX_RECONNECTION_ATTEMPTS = 5; // Automatic retries before waiting for online or focus
    private readonly BASE_RECONNECT_DELAY_MS = 1000; // 1s, then 2s, 4s, 8s
    private readonly MAX_RECONNECT_DELAY_MS = 8000;
    private readonly RECONNECT_JITTER_MS = 500;
    private readonly KEEP_ALIVE_INTERVAL_MS = 30000; // Deriv closes idle sessions after 2 minutes

    /**
     * Releases the account streams. The registry only sends forget when the last user lets go,
     * so this never forgets a stream that something else still needs.
     */
    unsubscribeAllSubscriptions = () => {
        const releases = this.current_auth_subscriptions;
        this.current_auth_subscriptions = [];

        releases.forEach(release => {
            release().catch(error => console.warn('[APIBase] Could not release an account stream:', error));
        });
    };

    onsocketopen() {
        setConnectionStatus(CONNECTION_STATUS.OPENED);

        // Reset reconnection attempts on successful connection
        this.reconnection_attempts = 0;

        this.startKeepAlive();
        // Reopen the live streams that bots and charts were using before the drop
        streamRegistry.restore().catch(error => console.warn('[APIBase] Could not restore streams:', error));

        const currentClientStore = globalObserver.getState('client.store');
        if (currentClientStore) {
            currentClientStore.setIsAccountRegenerating(false);
        }

        this.handleTokenExchangeIfNeeded();
    }

    private async handleTokenExchangeIfNeeded() {
        const urlParams = new URLSearchParams(window.location.search);
        const account_id = urlParams.get('account_id');
        const accountType = urlParams.get('account_type');

        if (account_id) {
            localStorage.setItem('active_loginid', account_id);
            // Remove account_id from URL after storing
            removeUrlParameter('account_id');
        }
        if (accountType) {
            localStorage.setItem('account_type', accountType);
            // Remove account_type from URL after storing
            removeUrlParameter('account_type');
        }

        // Check if we have an account_id from URL or localStorage
        let activeAccountId: string | null = getAccountId();

        // If no account_id in localStorage, check sessionStorage for accounts
        if (!activeAccountId) {
            try {
                const storedAccounts = sessionStorage.getItem('deriv_accounts');
                if (storedAccounts) {
                    const accounts = JSON.parse(storedAccounts);
                    if (accounts && accounts.length > 0 && accounts[0].account_id) {
                        // Use the first account as default
                        const accountId = accounts[0].account_id as string;
                        activeAccountId = accountId;
                        localStorage.setItem('active_loginid', accountId);

                        // Set account type based on account_id prefix
                        const isDemo = accountId.startsWith('VRT') || accountId.startsWith('VRTC');
                        localStorage.setItem('account_type', isDemo ? 'demo' : 'real');
                    }
                }
            } catch (error) {
                console.error('[APIBase] Error reading accounts from sessionStorage:', error);
            }
        }

        // Now proceed with normal authorization if we have an account_id
        if (activeAccountId) {
            setIsAuthorizing(true);
            await this.authorizeAndSubscribe();
        }
    }

    onsocketclose() {
        // Fail any request still waiting on the dead socket, so nothing hangs forever
        rejectAllPendingRequests('Socket closed');
        setConnectionStatus(CONNECTION_STATUS.CLOSED);
        this.stopKeepAlive();
        // The old stream IDs are gone with the socket, so the registry must forget them
        streamRegistry.onDisconnect();
        this.scheduleAutomaticReconnect();
    }

    async init(force_create_connection = false) {
        this.toggleRunButton(true);
        this.clearReconnectTimer();

        if (this.api) {
            this.unsubscribeAllSubscriptions();
        }

        // Reset reconnection attempts counter on successful connection initialization
        if (!force_create_connection) {
            this.reconnection_attempts = 0;
        }

        if (!this.api || this.api?.connection.readyState !== 1 || force_create_connection) {
            if (this.api?.connection) {
                ApiHelpers.disposeInstance();
                setConnectionStatus(CONNECTION_STATUS.CLOSED);
                this.stopKeepAlive();
                streamRegistry.onDisconnect();
                this.api.disconnect();
                this.detachSocketListeners();
            }

            this.api = await generateDerivApiInstance();

            this.attachSocketListeners();
            attachStreamMessageRouter(this.api);

            // Store the current account ID used for this WebSocket connection
            // This will be used to check if we need to regenerate the connection when the tab becomes active
            const currentClientStore = globalObserver.getState('client.store');
            if (currentClientStore) {
                const active_login_id = getAccountId();
                if (active_login_id) {
                    currentClientStore.setWebSocketLoginId(active_login_id);
                }
            }
        }

        const hasAccountID = V2GetActiveAccountId();

        if (!this.has_active_symbols && !hasAccountID) {
            this.active_symbols_promise = this.getActiveSymbols().then(() => undefined);
        }

        this.initEventListeners();

        if (this.time_interval) clearInterval(this.time_interval);
        this.time_interval = null;

        chart_api.init();
    }

    getConnectionStatus() {
        if (this.api?.connection) {
            const ready_state = this.api.connection.readyState;
            return socket_state[ready_state as keyof typeof socket_state] || 'Unknown';
        }
        return 'Socket not initialized';
    }

    terminate() {
        this.clearReconnectTimer();
        this.stopKeepAlive();
        // eslint-disable-next-line no-console
        if (this.api) this.api.disconnect();
    }

    initEventListeners() {
        if (window) {
            window.addEventListener('online', this.reconnectIfNotConnected);
            window.addEventListener('focus', this.reconnectIfNotConnected);
        }
    }

    async createNewInstance(account_id: string) {
        if (this.account_id !== account_id) {
            await this.init();
        }
    }

    /**
     * Called by the online and focus events. Tries again now and gives a fresh retry budget,
     * because the user is back and the network is likely to be up.
     */
    reconnectIfNotConnected = () => {
        const ready_state = this.api?.connection?.readyState;
        // 0 = connecting, 1 = open: nothing to do
        if (!ready_state || ready_state <= 1) return;

        this.reconnection_attempts = 0;
        this.clearReconnectTimer();
        this.init(true);
    };

    /**
     * Retries with exponential backoff: 1s, 2s, 4s, then 8s, plus jitter.
     * After MAX_RECONNECTION_ATTEMPTS it stops and waits for online or focus.
     * The login is kept, so a network drop never logs the user out.
     */
    private scheduleAutomaticReconnect() {
        if (this.reconnect_timer) return;

        if (this.reconnection_attempts >= this.MAX_RECONNECTION_ATTEMPTS) {
            console.warn('[APIBase] Reconnect limit reached; retrying on the next online or focus event');
            return;
        }

        const exponential = Math.min(
            this.BASE_RECONNECT_DELAY_MS * 2 ** this.reconnection_attempts,
            this.MAX_RECONNECT_DELAY_MS
        );
        const delay = exponential + Math.random() * this.RECONNECT_JITTER_MS;
        this.reconnection_attempts += 1;

        this.reconnect_timer = setTimeout(() => {
            this.reconnect_timer = null;
            this.init(true);
        }, delay);
    }

    /**
     * Attaches the open and close listeners only when the socket is a new one.
     * The same handler functions are kept, so they can be removed later.
     */
    private attachSocketListeners() {
        const connection = this.api?.connection;
        if (!connection || connection === this.listened_connection) return;

        this.detachSocketListeners();
        connection.addEventListener('open', this.socket_open_handler);
        connection.addEventListener('close', this.socket_close_handler);
        this.listened_connection = connection;
    }

    private detachSocketListeners() {
        const connection = this.listened_connection;
        if (!connection) return;

        connection.removeEventListener('open', this.socket_open_handler);
        connection.removeEventListener('close', this.socket_close_handler);
        this.listened_connection = null;
    }

    private clearReconnectTimer() {
        if (this.reconnect_timer) {
            clearTimeout(this.reconnect_timer);
            this.reconnect_timer = null;
        }
    }

    private startKeepAlive() {
        this.stopKeepAlive();
        this.keep_alive_timer = setInterval(() => {
            if (this.api?.connection?.readyState === 1) {
                this.api.send({ ping: 1 });
            }
        }, this.KEEP_ALIVE_INTERVAL_MS);
    }

    private stopKeepAlive() {
        if (this.keep_alive_timer) {
            clearInterval(this.keep_alive_timer);
            this.keep_alive_timer = null;
        }
    }

    async authorizeAndSubscribe() {
        if (!this.api) return;

        this.account_id = getAccountId() || '';
        setIsAuthorizing(true);

        try {
            const { balance, error } = await this.api.balance();

            if (error) {
                const errorMessage = isBackendError(error)
                    ? handleBackendError(error)
                    : error.message || 'Authorization failed';

                // Authorization error
                console.error('Authorization error:', errorMessage);

                setIsAuthorizing(false);
                return { ...error, localizedMessage: errorMessage };
            }

            this.account_info = {
                balance: balance?.balance,
                currency: balance?.currency,
                loginid: balance?.loginid,
            };
            this.token = balance?.loginid;

            const account_type = getAccountType(balance?.loginid);
            const currentAccount = balance?.loginid
                ? {
                    balance: balance.balance,
                    currency: balance.currency || 'USD',
                    is_virtual: account_type === 'real' ? 0 : 1,
                    loginid: balance.loginid,
                }
                : null;

            // Build full account list from sessionStorage (populated during OAuth flow)
            // Falls back to just the current account if sessionStorage has no data
            const storedAccounts = DerivWSAccountsService.getStoredAccounts();
            const accountList =
                storedAccounts && storedAccounts.length > 0
                    ? storedAccounts
                        .filter(a => !a.status || a.status === 'active')
                        .map(a => ({
                            balance: parseFloat(a.balance) || 0,
                            currency: a.currency || 'USD',
                            is_virtual: a.account_type === 'demo' ? 1 : 0,
                            loginid: a.account_id,
                        }))
                    : currentAccount
                        ? [currentAccount]
                        : [];

            setAccountList(accountList); // Observable stream
            setAuthData({
                balance: balance?.balance,
                currency: balance?.currency,
                loginid: balance?.loginid,
                is_virtual: account_type === 'real' ? 0 : 1,
                account_list: accountList,
            });

            // // Set account_type in localStorage based on loginid prefix using centralized utility
            const loginid = balance?.loginid || '';
            const isDemo = isDemoAccount(loginid);

            if (isDemo) {
                localStorage.setItem('account_type', 'demo');
            } else {
                localStorage.setItem('account_type', 'real');
            }

            globalObserver.emit('api.authorize', {
                account_list: accountList,
                current_account: {
                    loginid: balance?.loginid,
                    currency: balance?.currency || 'USD',
                    is_virtual: account_type === 'real' ? 0 : 1,
                    balance: typeof balance?.balance === 'number' ? balance.balance : undefined,
                },
            });

            // Update the WebSocket login ID in the client store
            const currentClientStore = globalObserver.getState('client.store');
            if (currentClientStore && balance?.loginid) {
                currentClientStore.setWebSocketLoginId(balance.loginid);
            }

            setIsAuthorized(true);
            this.is_authorized = true;
            localStorage.setItem('client_account_details', JSON.stringify(accountList));
            localStorage.setItem('client.country', balance?.country);

            if (balance?.loginid) {
                localStorage.setItem('active_loginid', balance.loginid);
            }

            if (this.has_active_symbols) {
                this.toggleRunButton(false);
            } else {
                this.active_symbols_promise = this.getActiveSymbols();
            }
            this.subscribe();
        } catch (e) {
            this.is_authorized = false;
            clearAuthData();
            setIsAuthorized(false);
            globalObserver.emit('Error', e);
        } finally {
            setIsAuthorizing(false);
        }
    }

    /** Opens an account stream on the current socket. Reads this.api at call time, so reconnects use the new socket. */
    private async openAccountStream(request: Record<string, unknown>): Promise<string> {
        if (!this.api) throw new Error('API connection not available for account streams');

        const response = await sendRequest(this.api, { ...request, subscribe: 1 });
        const id = response?.subscription?.id;
        if (!id) throw new Error('Subscribe response has no subscription id');

        return String(id);
    }

    /** Stops an account stream on the current socket. Does nothing if there is no socket. */
    private async closeAccountStream(subscription_id: string): Promise<void> {
        if (!this.api) return;

        await sendRequest(this.api, { forget: subscription_id });
    }

    async subscribe() {
        const subscribeToStream = (streamName: string) => {
            const request = { [streamName]: 1 };

            return doUntilDone(
                async () => {
                    const release = await streamRegistry.acquire(
                        makeStreamKey(request),
                        () => this.openAccountStream(request),
                        subscription_id => this.closeAccountStream(subscription_id)
                    );

                    this.current_auth_subscriptions.push(release);
                    return release;
                },
                [],
                this
            );
        };

        const streamsToSubscribe = ['balance', 'transaction', 'proposal_open_contract'];

        await Promise.all(streamsToSubscribe.map(subscribeToStream));
    }

    getActiveSymbols = async () => {
        if (!this.api) {
            throw new Error('API connection not available for fetching active symbols');
        }

        try {
            const api = this.api;

            // The request wrapper enforces the timeout, so no separate race is needed.
            const activeSymbolsPromise = doUntilDone(
                () => sendRequest(api, { active_symbols: 'brief' }, this.ACTIVE_SYMBOLS_TIMEOUT_MS),
                [],
                this
            );

            const apiResult = await activeSymbolsPromise;

            const { active_symbols = [], error = {} } = apiResult as any;

            if (error && Object.keys(error).length > 0) {
                throw new Error(`Active symbols API error: ${error.message || 'Unknown error'}`);
            }

            if (!active_symbols.length) {
                throw new Error('No active symbols received from API');
            }

            this.has_active_symbols = true;

            // Process active symbols using the dedicated service with fallback
            try {
                const enrichmentTimeout = new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error('Enrichment timeout')), this.ENRICHMENT_TIMEOUT_MS)
                );

                const enrichmentPromise = activeSymbolsProcessorService.processActiveSymbols(active_symbols);
                const processedResult = await Promise.race([enrichmentPromise, enrichmentTimeout]);

                this.active_symbols = processedResult.enrichedSymbols;
                this.pip_sizes = processedResult.pipSizes;
            } catch (enrichmentError) {
                console.warn('Symbol enrichment failed, using raw symbols:', enrichmentError);
                // Fallback to raw symbols if enrichment fails
                this.active_symbols = active_symbols;
                this.pip_sizes = {};
            }

            this.toggleRunButton(false);
            return this.active_symbols;
        } catch (error) {
            console.error('Failed to fetch and process active symbols:', error);
            throw error;
        }
    };

    toggleRunButton = (toggle: boolean) => {
        const run_button = document.querySelector('#db-animation__run-button');
        if (!run_button) return;
        (run_button as HTMLButtonElement).disabled = toggle;
    };

    setIsRunning(toggle = false) {
        this.is_running = toggle;
    }

    pushSubscription(subscription: CurrentSubscription) {
        this.subscriptions.push(subscription);
    }

    clearSubscriptions() {
        this.subscriptions.forEach(s => s.unsubscribe());
        this.subscriptions = [];

        // Resetting timeout resolvers
        const global_timeouts = globalObserver.getState('global_timeouts') ?? [];

        global_timeouts.forEach((_: unknown, i: number) => {
            clearTimeout(i);
        });
    }
}

export const api_base = new APIBase();