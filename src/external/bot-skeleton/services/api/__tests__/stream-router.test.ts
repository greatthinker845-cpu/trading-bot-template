import { attachStreamMessageRouter, listenToStreamMessages } from '../shared-streams';

describe('stream message router', () => {
    it('delivers messages from the attached API to listeners', () => {
        let emit: (event: { data: unknown }) => void = () => undefined;
        const api = {
            onMessage: () => ({
                subscribe: (cb: (event: { data: unknown }) => void) => {
                    emit = cb;
                    return { unsubscribe: jest.fn() };
                },
            }),
        };

        attachStreamMessageRouter(api as any);
        const seen: unknown[] = [];
        const sub = listenToStreamMessages(data => seen.push(data));

        emit({ data: { tick: 1 } });
        expect(seen).toEqual([{ tick: 1 }]);
        sub.unsubscribe();
    });

    it('moves to a new API and stops listening to the old one', () => {
        const old_unsubscribe = jest.fn();
        const old_api = {
            onMessage: () => ({ subscribe: () => ({ unsubscribe: old_unsubscribe }) }),
        };
        let emit: (event: { data: unknown }) => void = () => undefined;
        const new_api = {
            onMessage: () => ({
                subscribe: (cb: (event: { data: unknown }) => void) => {
                    emit = cb;
                    return { unsubscribe: jest.fn() };
                },
            }),
        };

        attachStreamMessageRouter(old_api as any);
        attachStreamMessageRouter(new_api as any);
        expect(old_unsubscribe).toHaveBeenCalled();

        const seen: unknown[] = [];
        const sub = listenToStreamMessages(data => seen.push(data));
        emit({ data: { tick: 2 } });
        expect(seen).toEqual([{ tick: 2 }]);
        sub.unsubscribe();
    });
});