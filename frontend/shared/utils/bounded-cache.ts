/** Writes refresh recency. Use peek for caches that evict by write order. */
export class BoundedCache<T> {
    private readonly entries = new Map<string, T>();

    constructor(private readonly capacity: number) {}

    clear() {
        this.entries.clear();
    }

    get(key: string) {
        const value = this.peek(key);
        if (value !== undefined) this.set(key, value);
        return value;
    }

    peek(key: string) {
        return this.entries.get(key);
    }

    set(key: string, value: T) {
        this.entries.delete(key);
        this.entries.set(key, value);
        if (this.entries.size > this.capacity) {
            const oldest = this.entries.keys().next();
            if (!oldest.done) this.entries.delete(oldest.value);
        }
    }
}
