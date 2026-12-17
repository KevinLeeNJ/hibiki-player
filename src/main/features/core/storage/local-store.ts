import { BackendMethod, BackendResult } from '/@/shared/backend/protocol';
import { LyricsBinding, LyricsBindingRecord, LyricsCacheRecord } from '/@/shared/backend/storage';
import { LyricsScope } from '/@/shared/types/domain-types';

const PAGE_SIZE = 100;

export interface StoreClient {
    request<M extends BackendMethod>(
        method: M,
        params?: unknown,
    ): Promise<Extract<BackendResult, { method: M }>>;
}

/** Local data kept by the Rust backend. Every backend process opens the database once. */
export class LocalStore {
    private opened = new WeakMap<StoreClient, Promise<unknown>>();

    constructor(
        private getClient: () => Promise<StoreClient>,
        private databasePath: () => string,
    ) {}

    async clearLyricsCache(): Promise<void> {
        await (await this.open()).request('lyricsCacheClear');
    }

    async ensureOpen(): Promise<void> {
        await this.open();
    }

    async getLyricsBinding(scope: LyricsScope): Promise<LyricsBinding | null> {
        return (await (await this.open()).request('lyricsBindingGet', { scope })).binding;
    }

    async getLyricsCache(scope: LyricsScope): Promise<LyricsCacheRecord | null> {
        return (await (await this.open()).request('lyricsCacheGet', { scope })).entry;
    }

    async getWaveformPeaks(cacheKey: string): Promise<null | number[]> {
        return (await (await this.open()).request('waveformGet', { cacheKey })).peaks;
    }

    async listLyricsBindings(): Promise<LyricsBindingRecord[]> {
        const client = await this.open();
        const all: LyricsBindingRecord[] = [];
        for (;;) {
            const page = { limit: PAGE_SIZE, offset: all.length };
            const { bindings } = await client.request('lyricsBindingList', page);
            all.push(...bindings);
            if (bindings.length < PAGE_SIZE) return all;
        }
    }

    async putLyricsCache(scope: LyricsScope, entry: LyricsCacheRecord): Promise<void> {
        await (await this.open()).request('lyricsCachePut', { entry, scope });
    }

    async putWaveformPeaks(cacheKey: string, peaks: number[]): Promise<void> {
        await (await this.open()).request('waveformPut', { cacheKey, peaks });
    }

    async recordCascadeFailure(scope: LyricsScope): Promise<void> {
        await (await this.open()).request('lyricsCacheFail', { scope });
    }

    async setLyricsBinding(scope: LyricsScope, binding: LyricsBinding): Promise<void> {
        await (await this.open()).request('lyricsBindingPut', { binding, scope });
    }

    private async open(): Promise<StoreClient> {
        const client = await this.getClient();
        let opening = this.opened.get(client);
        if (!opening) {
            opening = client.request('storeOpen', { path: this.databasePath() });
            this.opened.set(client, opening);
            // A failed open is retried by the next caller.
            opening.catch(() => this.opened.delete(client));
        }
        await opening;
        return client;
    }
}
