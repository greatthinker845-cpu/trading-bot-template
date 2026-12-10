import { reserveCallSlot } from './rate-limiter';

export type TRequestErrorCode = 'TIMEOUT' | 'SOCKET_CLOSED' | 'API_ERROR' | 'UNKNOWN';

export class RequestError extends Error {
    code: TRequestErrorCode;
    apiCode?: string;

    constructor(code: TRequestErrorCode, message: string, apiCode?: string) {
        super(message);
        this.name = 'RequestError';
        this.code = code;
        this.apiCode = apiCode;
        Object.setPrototypeOf(this, RequestError.prototype);
    }
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15000;

type TSendable = {
    send: (payload: Record<string, unknown>) => Promise<any>;
};

type TPending = {
    reject: (error: RequestError) => void;
    timer: ReturnType<typeof setTimeout> | undefined;
};

const pending = new Set<TPending>();

const toRequestError = (value: unknown): RequestError => {
    if (value instanceof RequestError) return value;

    const apiError = (value as { error?: { code?: string; message?: string } })?.error;
    if (apiError?.code) {
        return new RequestError('API_ERROR', apiError.message ?? 'API error', apiError.code);
    }

    const message = value instanceof Error ? value.message : 'Unknown request error';
    return new RequestError('UNKNOWN', message);
};

const sendWithTimeout = <T>(
    api: TSendable,
    payload: Record<string, unknown>,
    name: string,
    timeoutMs: number
): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        const entry: TPending = { reject: () => undefined, timer: undefined };

        const settle = () => {
            if (entry.timer !== undefined) clearTimeout(entry.timer);
            pending.delete(entry);
        };

        entry.reject = (error: RequestError) => {
            settle();
            reject(error);
        };

        entry.timer = setTimeout(() => {
            pending.delete(entry);
            reject(new RequestError('TIMEOUT', `${name} timed out after ${timeoutMs} ms`));
        }, timeoutMs);

        pending.add(entry);

        let request: Promise<any>;
        try {
            request = api.send(payload);
        } catch (error) {
            entry.reject(toRequestError(error));
            return;
        }

        request.then(
            response => {
                if (response?.error) {
                    entry.reject(toRequestError(response));
                    return;
                }
                settle();
                resolve(response as T);
            },
            error => entry.reject(toRequestError(error))
        );
    });

/**
 * Sends a one-shot request (not a subscription), respecting Deriv's per-minute call limits.
 * Rejects on timeout, on a Deriv error response, or when the socket closes first.
 * Never call forget_all from here.
 */
export const sendRequest = <T = any>(
    api: TSendable,
    payload: Record<string, unknown>,
    timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<T> => {
    const name = Object.keys(payload)[0] ?? 'request';
    const wait = reserveCallSlot(name);

    if (wait === 0) return sendWithTimeout<T>(api, payload, name, timeoutMs);

    return new Promise<void>(resolve => setTimeout(resolve, wait)).then(() =>
        sendWithTimeout<T>(api, payload, name, timeoutMs)
    );
};

/** Call from the socket close handler so no request waits forever on a dead socket. */
export const rejectAllPendingRequests = (reason = 'Socket closed') => {
    pending.forEach(entry => {
        if (entry.timer !== undefined) clearTimeout(entry.timer);
        entry.reject(new RequestError('SOCKET_CLOSED', reason));
    });
    pending.clear();
};

export const pendingRequestCount = () => pending.size;