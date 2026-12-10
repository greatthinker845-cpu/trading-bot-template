import { sendRequest } from '../../api/request';
import {
    CATALOGUE_TTL_MS,
    MarketCatalogue,
    findSymbol,
    getSymbolStatus,
    groupSymbols,
    searchSymbols,
} from '../catalogue';
import { SelectedMarketStore } from '../selected-market';
import type { TActiveSymbol } from '../types';

jest.mock('../../api/request', () => ({ sendRequest: jest.fn() }));

const mockSend = sendRequest as jest.MockedFunction<typeof sendRequest>;
const api = {} as Parameters<typeof sendRequest>[0];

// Rows copied from the real active_symbols response, plus one closed copy for the status test.
const oneSecond: TActiveSymbol = {
    underlying_symbol: '1HZ100V',
    underlying_symbol_name: 'Volatility 100 (1s) Index',
    market: 'synthetic_index',
    submarket: 'random_index',
    subgroup: 'synthetics',
    pip_size: 0.01,
    exchange_is_open: 1,
    is_trading_suspended: 0,
    trade_count: 6364287,
};

const r10: TActiveSymbol = {
    underlying_symbol: 'R_10',
    underlying_symbol_name: 'Volatility 10 Index',
    market: 'synthetic_index',
    submarket: 'random_index',
    subgroup: 'synthetics',
    pip_size: 0.001,
    exchange_is_open: 1,
    is_trading_suspended: 0,
    trade_count: 1,
};

const closedR10: TActiveSymbol = { ...r10, exchange_is_open: 0 };

const symbols = [oneSecond, r10];

describe('groupSymbols', () => {
    it('groups by market and submarket and keeps Deriv order', () => {
        const groups = groupSymbols(symbols);

        expect(groups).toHaveLength(1);
        expect(groups[0].market).toBe('synthetic_index');
        expect(groups[0].submarkets[0].submarket).toBe('random_index');
        expect(groups[0].submarkets[0].symbols.map(s => s.underlying_symbol)).toEqual(['1HZ100V', 'R_10']);
    });
});

describe('searchSymbols', () => {
    it('finds the 1-second indices by code or name, ignoring case', () => {
        expect(searchSymbols(symbols, '1hz100v').map(s => s.underlying_symbol)).toEqual(['1HZ100V']);
        expect(searchSymbols(symbols, 'volatility 10 index').map(s => s.underlying_symbol)).toEqual(['R_10']);
    });

    it('returns everything for an empty query', () => {
        expect(searchSymbols(symbols, '   ')).toHaveLength(2);
    });
});

describe('getSymbolStatus', () => {
    it('reports open, closed and suspended', () => {
        expect(getSymbolStatus(r10)).toBe('open');
        expect(getSymbolStatus(closedR10)).toBe('closed');
        expect(getSymbolStatus({ ...r10, is_trading_suspended: 1 })).toBe('suspended');
    });
});

describe('MarketCatalogue', () => {
    beforeEach(() => {
        mockSend.mockReset();
    });

    it('uses the cache within the TTL and refetches after it', async () => {
        let now = 0;
        const catalogue = new MarketCatalogue(CATALOGUE_TTL_MS, () => now);
        mockSend.mockResolvedValue({ msg_type: 'active_symbols', active_symbols: symbols } as never);

        await catalogue.load(api);
        await catalogue.load(api);
        expect(mockSend).toHaveBeenCalledTimes(1);

        now = CATALOGUE_TTL_MS + 1;
        await catalogue.load(api);
        expect(mockSend).toHaveBeenCalledTimes(2);
    });

    it('keeps the last good list when a refresh fails', async () => {
        const catalogue = new MarketCatalogue();
        mockSend.mockResolvedValueOnce({ msg_type: 'active_symbols', active_symbols: symbols } as never);
        await catalogue.load(api);

        mockSend.mockRejectedValueOnce(new Error('timeout'));
        const result = await catalogue.load(api, { force: true });

        expect(result).toEqual(symbols);
    });

    it('throws when there is no list yet and the fetch fails', async () => {
        const catalogue = new MarketCatalogue();
        mockSend.mockRejectedValueOnce(new Error('timeout'));

        await expect(catalogue.load(api)).rejects.toThrow('timeout');
    });
});

describe('SelectedMarketStore', () => {
    const makeStorage = () => {
        const data = new Map<string, string>();
        return {
            getItem: (key: string) => data.get(key) ?? null,
            setItem: (key: string, value: string) => data.set(key, value),
            removeItem: (key: string) => data.delete(key),
        };
    };

    it('remembers the selection across a new store instance', () => {
        const storage = makeStorage();
        new SelectedMarketStore(storage).select('R_10');

        expect(new SelectedMarketStore(storage).getCode()).toBe('R_10');
    });

    it('reports a symbol that is no longer offered as removed', () => {
        const store = new SelectedMarketStore(makeStorage());
        store.select('R_999');

        expect(store.resolve(symbols)).toEqual({ kind: 'removed', code: 'R_999' });
    });

    it('resolves a selected symbol that is still offered', () => {
        const store = new SelectedMarketStore(makeStorage());
        store.select('R_10');

        expect(store.resolve(symbols)).toEqual({ kind: 'ok', symbol: r10 });
        expect(findSymbol(symbols, 'R_10')).toBe(r10);
    });

    it('notifies subscribers on select and clear', () => {
        const store = new SelectedMarketStore(makeStorage());
        const listener = jest.fn();
        const unsubscribe = store.subscribe(listener);

        store.select('R_10');
        store.clear();
        unsubscribe();
        store.select('1HZ100V');

        expect(listener).toHaveBeenCalledTimes(2);
    });
});