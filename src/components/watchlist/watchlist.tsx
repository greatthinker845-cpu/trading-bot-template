import React from 'react';
import { api_base } from '@/external/bot-skeleton';
import { getSymbolStatus, groupSymbols, searchSymbols } from '@/external/bot-skeleton/services/market-catalogue/catalogue';
import { formatEpochTime, formatPrice } from '@/external/bot-skeleton/services/market-catalogue/format';
import { selectedMarket, watchlist } from '@/external/bot-skeleton/services/market-catalogue/stores';
import { type TTick, watchTicks } from '@/external/bot-skeleton/services/market-catalogue/tick-streams';
import type { TActiveSymbol } from '@/external/bot-skeleton/services/market-catalogue/types';
import './watchlist.scss';
const getApi = () => api_base.api;
const removeCode = (code: string) => watchlist.remove(code);

const useWatchlistCodes = (): string[] => {
    const [codes, setCodes] = React.useState<string[]>(() => watchlist.getCodes());
    React.useEffect(() => watchlist.subscribe(() => setCodes([...watchlist.getCodes()])), []);
    return codes;
};

export const useSelectedCode = (): string | null => {
    const [code, setCode] = React.useState<string | null>(() => selectedMarket.getCode());
    React.useEffect(() => selectedMarket.subscribe(() => setCode(selectedMarket.getCode())), []);
    return code;
};

export const useMarketSymbols = (): TActiveSymbol[] => {
    const [symbols, setSymbols] = React.useState<TActiveSymbol[]>(() => api_base.market_catalogue.getSymbols());

    React.useEffect(() => {
        const api = api_base.api;
        if (symbols.length > 0 || !api) return;

        api_base.market_catalogue
            .load(api)
            .then(setSymbols)
            .catch(error => console.warn('[Watchlist] Could not load markets:', error));
    }, [symbols.length]);

    return symbols;
};

type TRowProps = {
    symbol: string;
    info: TActiveSymbol | undefined;
};

/** One watched symbol. It re-renders only when its own tick arrives. */
const WatchlistRow = React.memo(({ symbol, info }: TRowProps) => {
    const [tick, setTick] = React.useState<TTick | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const tradable = !!info && !info.is_trading_suspended;

    React.useEffect(() => {
        if (!tradable) return undefined;

        let cancelled = false;
        let release: (() => void) | null = null;

        watchTicks(symbol, getApi, next => {
            if (!cancelled) setTick(next);
        })
            .then(stop => {
                if (cancelled) stop();
                else release = stop;
            })
            .catch(err => {
                if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load price');
            });

        return () => {
            cancelled = true;
            release?.();
        };
    }, [symbol, tradable]);

    const pip_size = info?.pip_size ?? tick?.pip_size ?? 0.01;
    const status = info ? getSymbolStatus(info) : null;

    return (
        <div className='watchlist__row'>
            <div className='watchlist__name'>
                <strong>{info?.underlying_symbol_name ?? symbol}</strong>
                <small>{symbol}</small>
            </div>
            <div className='watchlist__status'>
                {!info && <span>No longer offered</span>}
                {status && status !== 'open' && <span>{status === 'suspended' ? 'Suspended' : 'Market closed'}</span>}
                {error && <span>{error}</span>}
            </div>
            <div className='watchlist__price'>{tick ? formatPrice(tick.quote, pip_size) : '—'}</div>
            <div className='watchlist__time'>{tick ? formatEpochTime(tick.epoch) : ''}</div>
            <button type='button' onClick={() => removeCode(symbol)}>
                Remove
            </button>
        </div>
    );
});

export const MarketSelector = ({ symbols, selected_code }: { symbols: TActiveSymbol[]; selected_code: string | null }) => {
    const [query, setQuery] = React.useState('');
    const groups = groupSymbols(searchSymbols(symbols, query));

    return (
        <div className='watchlist__selector'>
            <input
                type='search'
                placeholder='Search by name or code'
                value={query}
                onChange={e => setQuery(e.target.value)}
            />
            <div className='watchlist__options'>
                {groups.map(group => (
                    <div key={group.market}>
                        <h4>{group.market}</h4>
                        {group.submarkets.map(sub => (
                            <div key={sub.submarket}>
                                <h5>{sub.submarket}</h5>
                                {sub.symbols.map(s => (
                                    <button
                                        key={s.underlying_symbol}
                                        type='button'
                                        aria-pressed={selected_code === s.underlying_symbol}
                                        onClick={() => selectedMarket.select(s.underlying_symbol)}
                                    >
                                        {s.underlying_symbol_name} <small>{s.underlying_symbol}</small>
                                    </button>
                                ))}
                            </div>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
};

const Watchlist = () => {
    const codes = useWatchlistCodes();
    const selected_code = useSelectedCode();
    const symbols = useMarketSymbols();
    const selection = selectedMarket.resolve(symbols);
    const by_code = new Map(symbols.map(s => [s.underlying_symbol, s] as const));

    const addSelected = () => {
        if (selection.kind === 'ok') watchlist.add(selection.symbol.underlying_symbol);
    };

    return (
        <div className='watchlist'>
            {!api_base.api && <p>Connecting to Deriv…</p>}

            <h3>Market</h3>
            {selection.kind === 'removed' && (
                <p>
                    {selection.code} is no longer offered. Pick another market, or{' '}
                    <button type='button' onClick={() => selectedMarket.clear()}>
                        clear the selection
                    </button>
                    .
                </p>
            )}
            {selection.kind === 'ok' && (
                <p>
                    {selection.symbol.underlying_symbol_name} ({getSymbolStatus(selection.symbol)})
                </p>
            )}
            <MarketSelector symbols={symbols} selected_code={selected_code} />
            <button type='button' disabled={selection.kind !== 'ok'} onClick={addSelected}>
                Add to watchlist
            </button>

            <h3>Watchlist</h3>
            {codes.length === 0 && <p>No markets yet. Select one above and add it.</p>}
            {codes.map(code => (
                <WatchlistRow key={code} symbol={code} info={by_code.get(code)} />
            ))}
        </div>
    );
};

export default Watchlist;