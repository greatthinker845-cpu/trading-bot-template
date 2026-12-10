import { findSymbol } from './catalogue';
import type { TActiveSymbol } from './types';

const STORAGE_KEY = 'valpro.selected_market';

type TStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type TListener = () => void;

export type TSelectionState =
    | { kind: 'none' }
    | { kind: 'ok'; symbol: TActiveSymbol }
    | { kind: 'removed'; code: string };

const defaultStorage = (): TStorage | null => (typeof localStorage === 'undefined' ? null : localStorage);

/**
 * The one market selection shared by every module. It is saved to localStorage,
 * so it survives a reload. A symbol that Deriv no longer offers is reported as
 * 'removed' and is not changed silently.
 */
export class SelectedMarketStore {
    private code: string | null = null;
    private listeners = new Set<TListener>();

    constructor(private readonly storage: TStorage | null = defaultStorage()) {
        try {
            this.code = storage?.getItem(STORAGE_KEY) || null;
        } catch {
            this.code = null;
        }
    }

    getCode(): string | null {
        return this.code;
    }

    select(code: string): void {
        this.code = code;
        this.persist();
        this.emit();
    }

    clear(): void {
        this.code = null;
        try {
            this.storage?.removeItem(STORAGE_KEY);
        } catch {
            // Storage can be blocked. The in-memory selection is still cleared.
        }
        this.emit();
    }

    subscribe(listener: TListener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    /** Works out what the saved selection means against the current list. */
    resolve(symbols: TActiveSymbol[]): TSelectionState {
        if (!this.code) return { kind: 'none' };

        const symbol = findSymbol(symbols, this.code);
        if (symbol) return { kind: 'ok', symbol };

        return { kind: 'removed', code: this.code };
    }

    private persist(): void {
        try {
            if (this.code) this.storage?.setItem(STORAGE_KEY, this.code);
        } catch {
            // Storage can be full or blocked. The in-memory selection still works.
        }
    }

    private emit(): void {
        this.listeners.forEach(listener => listener());
    }
}