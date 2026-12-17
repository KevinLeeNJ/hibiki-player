import { parseLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

export interface CachedCoverEntry {
    buffer: Buffer;
    contentType: string;
}

export interface CoverArtCacheOptions {
    cacheDir: string;
    ignoreSsl?: boolean;
    requestBackend?: typeof requestCoverBackend;
}

/** Thin Electron protocol adapter delegating cover LRU caching & fetching to Rust `desktop-core`. */
export class CoverArtCache {
    private readonly cacheDir: string;
    private configured: null | Promise<void> = null;
    private readonly ignoreSsl: boolean;
    private readonly req: typeof requestCoverBackend;

    constructor(options: CoverArtCacheOptions) {
        this.cacheDir = options.cacheDir;
        this.ignoreSsl = Boolean(options.ignoreSsl);
        this.req = options.requestBackend ?? requestCoverBackend;
    }

    async clear(): Promise<void> {
        await this.ensureConfigured();
        await this.req('coverArtClear');
    }

    clearMemory(): void {
        if (!this.configured) return;
        void this.req('coverArtClearMemory').catch(() => {});
    }

    destroy(): void {
        this.configured = null;
    }

    async getCover(cacheKey: string, targetUrl: string): Promise<CachedCoverEntry> {
        await this.ensureConfigured();
        const res = await this.req('coverArtGet', { cacheKey, targetUrl });
        if (res.status !== 200 || !res.dataBase64 || !res.contentType) {
            const err = new Error(res.error ?? `Upstream status ${res.status}`) as Error & {
                status?: number;
            };
            err.status = res.status;
            throw err;
        }
        return {
            buffer: Buffer.from(res.dataBase64, 'base64'),
            contentType: res.contentType,
        };
    }

    async handleProtocolRequest(request: Request): Promise<Response> {
        const parsed = parseLocalCoverCacheUrl(request.url);
        if (!parsed) {
            return new Response('Invalid cover cache URL', { status: 400 });
        }
        try {
            const entry = await this.getCover(parsed.cacheKey, parsed.targetUrl);
            const body = new ArrayBuffer(entry.buffer.byteLength);
            new Uint8Array(body).set(entry.buffer);
            return new Response(body, {
                headers: {
                    'Access-Control-Allow-Origin': '*',
                    'Cache-Control': 'public, max-age=31536000, immutable',
                    'Content-Type': entry.contentType,
                },
                status: 200,
            });
        } catch (error) {
            const status = (error as { status?: number })?.status ?? 502;
            const message = error instanceof Error ? error.message : 'Failed to load cover art';
            return new Response(message, { status });
        }
    }

    private ensureConfigured(): Promise<void> {
        this.configured ??= this.req('coverArtConfigure', {
            cacheDir: this.cacheDir,
            ignoreSsl: this.ignoreSsl,
        })
            .then(() => undefined)
            .catch((err) => {
                this.configured = null;
                throw err;
            });
        return this.configured;
    }
}

async function requestCoverBackend<
    M extends 'coverArtClear' | 'coverArtClearMemory' | 'coverArtConfigure' | 'coverArtGet',
>(method: M, params?: unknown) {
    const { getBackend } = await import('/@/main/features/core/backend');
    const client = await getBackend();
    return client.request(method, params, 25_000);
}
