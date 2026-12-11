const STORAGE_KEY = 'valpro.watchlist';

type TStorage = Pick<Storage, 'getItem' | 'setItem'>;
type TListener = () => void;

const defaultStorage = (): TStorage | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** Symbol codes the user is watching. Saved to localStorage, so it survives a reload. */
export class WatchlistStore {
    private codes: string[] = [];
    private listeners = new Set<TListener>();

    constructor(private readonly storage: TStorage | null = defaultStorage()) {
        try {
            const parsed: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '[]');
            if (Array.isArray(parsed)) {
                this.codes = parsed.filter((code): code is string => typeof code === 'string');
            }
        } catch {
            // Corrupt or blocked storage: start with an empty watchlist.
            this.codes = [];
        }
    }

    getCodes(): string[] {
        return this.codes;
    }

    add(code: string): void {
        if (!code || this.codes.includes(code)) return;
        this.codes = [...this.codes, code];
        this.save();
    }

    remove(code: string): void {
        if (!this.codes.includes(code)) return;
        this.codes = this.codes.filter(c => c !== code);
        this.save();
    }

    subscribe(listener: TListener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    private save(): void {
        try {
            this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.codes));
        } catch {
            // Storage full or blocked: the in-memory list still works.
        }
        this.listeners.forEach(listener => listener());
    }
}