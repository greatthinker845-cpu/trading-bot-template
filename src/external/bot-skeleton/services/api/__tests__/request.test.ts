import {
    RequestError,
    pendingRequestCount,
    rejectAllPendingRequests,
    sendRequest,
} from '../request';

const makeApi = (impl: (payload: Record<string, unknown>) => Promise<any>) => ({
    send: jest.fn(impl),
});

describe('sendRequest', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        rejectAllPendingRequests('test reset');
        jest.useRealTimers();
    });

    it('resolves with the response and clears its timer', async () => {
        const api = makeApi(async () => ({ time: 123 }));

        await expect(sendRequest(api, { time: 1 })).resolves.toEqual({ time: 123 });
        expect(pendingRequestCount()).toBe(0);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('maps a Deriv error response to API_ERROR with the Deriv code', async () => {
        const api = makeApi(() =>
            Promise.reject({
                error: { code: 'InvalidSymbol', message: 'Symbol not found' },
                msg_type: 'ticks',
            })
        );

        const result = sendRequest(api, { ticks: 'XYZ' });
        await expect(result).rejects.toBeInstanceOf(RequestError);
        await expect(result).rejects.toMatchObject({
            code: 'API_ERROR',
            apiCode: 'InvalidSymbol',
        });
    });

    it('rejects with TIMEOUT when no response arrives in time', async () => {
        const api = makeApi(() => new Promise(() => undefined));

        const result = sendRequest(api, { time: 1 }, 5000);
        jest.advanceTimersByTime(5000);

        await expect(result).rejects.toMatchObject({ code: 'TIMEOUT' });
        expect(pendingRequestCount()).toBe(0);
    });

    it('rejects every pending request with SOCKET_CLOSED when the socket closes', async () => {
        const api = makeApi(() => new Promise(() => undefined));

        const first = sendRequest(api, { ping: 1 }, 60000);
        const second = sendRequest(api, { time: 1 }, 60000);
        expect(pendingRequestCount()).toBe(2);

        rejectAllPendingRequests();

        await expect(first).rejects.toMatchObject({ code: 'SOCKET_CLOSED' });
        await expect(second).rejects.toMatchObject({ code: 'SOCKET_CLOSED' });
        expect(pendingRequestCount()).toBe(0);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('maps a synchronous send failure to UNKNOWN', async () => {
        const api = {
            send: () => {
                throw new Error('socket not open');
            },
        };

        await expect(sendRequest(api, { time: 1 })).rejects.toMatchObject({
            code: 'UNKNOWN',
            message: 'socket not open',
        });
        expect(pendingRequestCount()).toBe(0);
    });
});