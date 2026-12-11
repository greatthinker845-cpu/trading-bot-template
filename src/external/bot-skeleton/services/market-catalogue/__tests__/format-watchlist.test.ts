import { decimalsForPip, formatPrice } from '../format';
import { WatchlistStore } from '../watchlist';

const makeStorage = (initial?: string) => {
    const data = new Map<string, string>();
    if (initial !== undefined) data.set('valpro.watchlist', initial);

    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => {
            data.set(key, value);
        },
    };
};

describe('price formatting', () => {
    it('uses the decimals the pip size needs', () => {
        expect(decimalsForPip(0.01)).toBe(2);
        expect(decimalsForPip(0.001)).toBe(3);
        expect(decimalsForPip(0.0001)).toBe(4);
    });

    it('formats a quote with the pip size', () => {
        expect(formatPrice(1234.5, 0.001)).toBe('1234.500');
        expect(formatPrice(100.1, 0.01)).toBe('100.10');
    });
});

describe('WatchlistStore', () => {
    it('adds each symbol once and removes it', () => {
        const store = new WatchlistStore(makeStorage());
        store.add('R_10');
        store.add('R_10');
        store.add('1HZ100V');
        store.remove('R_10');

        expect(store.getCodes()).toEqual(['1HZ100V']);
    });

    it('remembers the list across a new store instance', () => {
        const storage = makeStorage();
        new WatchlistStore(storage).add('R_10');

        expect(new WatchlistStore(storage).getCodes()).toEqual(['R_10']);
    });

    it('starts empty when stored data is corrupt', () => {
        expect(new WatchlistStore(makeStorage('not json')).getCodes()).toEqual([]);
    });

    it('notifies subscribers when the list changes', () => {
        const store = new WatchlistStore(makeStorage());
        const listener = jest.fn();
        store.subscribe(listener);

        store.add('R_10');

        expect(listener).toHaveBeenCalledTimes(1);
    });
});