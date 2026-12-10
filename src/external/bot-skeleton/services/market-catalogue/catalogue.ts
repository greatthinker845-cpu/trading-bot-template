import { sendRequest } from '../api/request';
import type { TActiveSymbol, TActiveSymbolsResponse, TSymbolStatus } from './types';

type TRequestApi = Parameters<typeof sendRequest>[0];

export const CATALOGUE_TTL_MS = 5 * 60 * 1000;
export const CATALOGUE_TIMEOUT_MS = 10000;

export type TSubmarketGroup = { submarket: string; symbols: TActiveSymbol[] };
export type TMarketGroup = { market: string; submarkets: TSubmarketGroup[] };

export const getSymbolStatus = (symbol: TActiveSymbol): TSymbolStatus => {
    if (symbol.is_trading_suspended) return 'suspended';
    if (!symbol.exchange_is_open) return 'closed';
    return 'open';
};

/** Groups symbols by market, then by submarket. Keeps the order Deriv returns. */
export const groupSymbols = (symbols: TActiveSymbol[]): TMarketGroup[] => {
    const markets = new Map<string, Map<string, TActiveSymbol[]>>();

    symbols.forEach(symbol => {
        let submarkets = markets.get(symbol.market);
        if (!submarkets) {
            submarkets = new Map();
            markets.set(symbol.market, submarkets);
        }
        const list = submarkets.get(symbol.submarket) ?? [];
        list.push(symbol);
        submarkets.set(symbol.submarket, list);
    });

    return Array.from(markets, ([market, submarkets]) => ({
        market,
        submarkets: Array.from(submarkets, ([submarket, list]) => ({ submarket, symbols: list })),
    }));
};

/** Matches the symbol code or the display name, ignoring case. An empty query returns everything. */
export const searchSymbols = (symbols: TActiveSymbol[], query: string): TActiveSymbol[] => {
    const q = query.trim().toLowerCase();
    if (!q) return symbols;

    return symbols.filter(
        s =>
            s.underlying_symbol.toLowerCase().includes(q) ||
            s.underlying_symbol_name.toLowerCase().includes(q)
    );
};

export const findSymbol = (symbols: TActiveSymbol[], code: string): TActiveSymbol | undefined =>
    symbols.find(s => s.underlying_symbol === code);

export class MarketCatalogue {
    private symbols: TActiveSymbol[] = [];
    private fetchedAt = 0;
    private inFlight: Promise<TActiveSymbol[]> | null = null;

    constructor(
        private readonly ttlMs: number = CATALOGUE_TTL_MS,
        private readonly now: () => number = Date.now
    ) {}

    getSymbols(): TActiveSymbol[] {
        return this.symbols;
    }

    isFresh(): boolean {
        return this.symbols.length > 0 && this.now() - this.fetchedAt < this.ttlMs;
    }

    /**
     * Returns the cached list while it is fresh, otherwise fetches it again.
     * If a refresh fails and a list is already cached, the last good list is returned.
     */
    async load(api: TRequestApi, { force = false } = {}): Promise<TActiveSymbol[]> {
        if (!force && this.isFresh()) return this.symbols;

        if (!this.inFlight) {
            this.inFlight = this.fetch(api).finally(() => {
                this.inFlight = null;
            });
        }

        try {
            return await this.inFlight;
        } catch (error) {
            if (this.symbols.length > 0) {
                console.warn('[MarketCatalogue] Refresh failed, keeping the last list:', error);
                return this.symbols;
            }
            throw error;
        }
    }

    private async fetch(api: TRequestApi): Promise<TActiveSymbol[]> {
        const response = (await sendRequest(
            api,
            { active_symbols: 'brief' },
            CATALOGUE_TIMEOUT_MS
        )) as TActiveSymbolsResponse;

        const list = response?.active_symbols;
        if (!Array.isArray(list) || list.length === 0) {
            throw new Error('active_symbols returned no symbols');
        }

        this.symbols = list;
        this.fetchedAt = this.now();
        return list;
    }
}