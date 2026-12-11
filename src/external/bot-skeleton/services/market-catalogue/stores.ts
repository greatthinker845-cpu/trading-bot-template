import { SelectedMarketStore } from './selected-market';
import { WatchlistStore } from './watchlist';

/** Single app-wide instances, so every module shares the same selection and watchlist. */
export const selectedMarket = new SelectedMarketStore();
export const watchlist = new WatchlistStore();