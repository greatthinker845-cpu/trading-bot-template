import { reserveCallSlot } from './rate-limiter';

export type TRequestErrorCode = 'TIMEOUT' | 'SOCKET_CLOSED' | 'API_ERROR' | 'UNKNOWN';

export type TRequestErrorDetail = {
    code: string;
    message?: string;
    details?: Record<string, unknown>;
};

/**
 * The code the retry helpers see for each wrapper error.
 * DisconnectError is ignored by the retry helpers, so the request is retried as before.
 * TIMEOUT is thrown without a retry, so a timed-out request is never repeated automatically.
 */
const DETAIL_CODE_FOR: Record<Exclude<TRequestErrorCode, 'API_ERROR'>, string> = {
    TIMEOUT: 'TIMEOUT',
    SOCKET_CLOSED: 'DisconnectError',
    UNKNOWN: 'DisconnectError',
};

/**
 * Call names that have their own per-minute limit.
 * Keep in sync with CALL_LIMITS_PER_MINUTE in rate-limiter.ts.
 */
const KNOWN_CALL_NAMES = ['proposal', 'balance', 'statement', 'portfolio', 'profit_table'];

type TRequestErrorOptions = {
    apiCode?: string;
    detail?: TRequestErrorDetail;
    msg_type?: string;
    echo_req?: Record<string, unknown>;
};

export class RequestError extends Error {
    code: TRequestErrorCode;
    apiCode?: string;
    // Same shape as a Deriv error response, so the retry helpers keep working.
    error: TRequestErrorDetail;
    msg_type: string;
    echo_req: Record<string, unknown>;

    constructor(code: TRequestErrorCode, message: string, options: TRequestErrorOptions = {}) {
        super(message);
        this.name = 'RequestError';
        this.code = code;
        this.apiCode = options.apiCode;
        this.error = options.detail ?? {
            code: DETAIL_CODE_FOR[code as Exclude<TRequestErrorCode, 'API_ERROR'>],
            message,
        };
        this.msg_type = options.msg_type ?? '';
        this.echo_req = options.echo_req ?? {};
        Object.setPrototypeOf(this, RequestError.prototype);
    }
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15000;

// Accepts any socket-like object. The Deriv client types send() differently in different places,
// so this stays loose and the wrapper handles both promise and non-promise returns.
type TSendable = {
    send: (payload: any) => unknown;
};

type TPending = {
    name: string;
    reject: (error: RequestError) => void;
    timer: ReturnType<typeof setTimeout> | undefined;
};

const pending = new Set<TPending>();

const callNameOf = (payload: Record<string, unknown>): string =>
    Object.keys(payload).find(key => KNOWN_CALL_NAMES.includes(key)) ?? Object.keys(payload)[0] ?? 'request';

const toRequestError = (value: unknown, msg_type: string): RequestError => {
    if (value instanceof RequestError) return value;

    const response = value as
        | { error?: TRequestErrorDetail; msg_type?: string; echo_req?: Record<string, unknown> }
        | undefined;

    if (response?.error?.code) {
        return new RequestError('API_ERROR', response.error.message ?? 'API error', {
            apiCode: response.error.code,
            detail: response.error,
            msg_type: response.msg_type ?? msg_type,
            echo_req: response.echo_req,
        });
    }

    const message = value instanceof Error ? value.message : 'Unknown request error';
    return new RequestError('UNKNOWN', message, { msg_type });
};

const sendWithTimeout = <T>(
    api: TSendable,
    payload: Record<string, unknown>,
    name: string,
    timeoutMs: number
): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        const entry: TPending = { name, reject: () => undefined, timer: undefined };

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
            reject(
                new RequestError('TIMEOUT', `${name} timed out after ${timeoutMs} ms`, {
                    msg_type: name,
                    echo_req: payload,
                })
            );
        }, timeoutMs);

        pending.add(entry);

        let request: Promise<any>;
        try {
            // Promise.resolve lets a send() that returns void or a plain value behave the same as one that returns a promise.
            request = Promise.resolve(api.send(payload));
        } catch (error) {
            entry.reject(toRequestError(error, name));
            return;
        }

        request.then(
            response => {
                if (response?.error) {
                    entry.reject(toRequestError(response, name));
                    return;
                }
                settle();
                resolve(response as T);
            },
            error => entry.reject(toRequestError(error, name))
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
    const name = callNameOf(payload);
    const wait = reserveCallSlot(name);

    if (wait === 0) return sendWithTimeout<T>(api, payload, name, timeoutMs);

    return new Promise<void>(resolve => setTimeout(resolve, wait)).then(() =>
        sendWithTimeout<T>(api, payload, name, timeoutMs)
    );
};

/**
 * Call from the socket close handler so no request waits forever on a dead socket.
 * A buy that was in flight is thrown, not retried, because it may already have been placed.
 */
export const rejectAllPendingRequests = (reason = 'Socket closed') => {
    pending.forEach(entry => {
        if (entry.timer !== undefined) clearTimeout(entry.timer);

        const is_buy = entry.name === 'buy';
        const detail: TRequestErrorDetail = is_buy
            ? {
                  code: 'BuyInterrupted',
                  message: 'Connection lost during a buy. Check your open contracts before retrying.',
              }
            : { code: 'DisconnectError', message: reason };

        entry.reject(new RequestError('SOCKET_CLOSED', reason, { detail, msg_type: entry.name }));
    });
    pending.clear();
};

export const pendingRequestCount = () => pending.size;