/** One entry from the active_symbols response. Field names match the live Deriv response. */
export type TActiveSymbol = {
    underlying_symbol: string;
    underlying_symbol_name: string;
    market: string;
    submarket: string;
    subgroup: string;
    pip_size: number;
    exchange_is_open: 0 | 1;
    is_trading_suspended: 0 | 1;
    trade_count: number;
};

export type TActiveSymbolsResponse = {
    msg_type: 'active_symbols';
    active_symbols: TActiveSymbol[];
    req_id?: number;
};

export type TSymbolStatus = 'open' | 'closed' | 'suspended';