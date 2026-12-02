import { createHash } from 'crypto';
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'fs/promises';
import http from 'http';
import https from 'https';
import path from 'path';

import { parseLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

export interface CachedCoverEntry {
    buffer: Buffer;
    contentType: string;
}

export interface CoverArtCacheOptions {
    cacheDir: string;
    directFetch?: (url: string) => Promise<CachedCoverEntry>;
    ignoreSsl?: boolean;
    maxDiskBytes?: number;
    maxMemoryBytes?: number;
    maxMemoryEntries?: number;
    maxSockets?: number;
    proxyFetch?: (url: string, signal?: AbortSignal) => Promise<Response>;
    pruneIntervalMs?: number;
    resolveProxy?: (url: string) => Promise<string>;
}

const CACHE_FILE_MAGIC = Buffer.from('HBC1');
const DEFAULT_MAX_DISK_BYTES = 512 * 1024 * 1024;
const DEFAULT_MAX_MEMORY_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_MEMORY_ENTRIES = 500;
const DEFAULT_MAX_SOCKETS = 16;
const DEFAULT_PRUNE_INTERVAL_MS = 60_000;
const MAX_REDIRECTS = 3;
const MAX_SINGLE_FILE_BYTES = 16 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;

class UpstreamHttpError extends Error {
    constructor(
        readonly status: number,
        message: string,
    ) {
        super(message);
    }
}

export class CoverArtCache {
    private readonly cacheDir: string;
    private readonly directFetch?: (url: string) => Promise<CachedCoverEntry>;
    private dirEnsured = false;
    private readonly httpAgent: http.Agent;
    private readonly httpsAgent: https.Agent;
    private readonly inFlight = new Map<string, Promise<CachedCoverEntry>>();
    private lastPruneAt = 0;
    private readonly maxDiskBytes: number;
    private readonly maxMemoryBytes: number;
    private readonly maxMemoryEntries: number;
    private readonly memory = new Map<string, CachedCoverEntry>();
    private memoryBytes = 0;
    private readonly proxyFetch?: (url: string, signal?: AbortSignal) => Promise<Response>;
    private readonly pruneIntervalMs: number;
    private pruningPromise: null | Promise<void> = null;
    private readonly resolveProxy?: (url: string) => Promise<string>;

    constructor(options: CoverArtCacheOptions) {
        this.cacheDir = options.cacheDir;
        this.directFetch = options.directFetch;
        this.maxDiskBytes = options.maxDiskBytes ?? DEFAULT_MAX_DISK_BYTES;
        this.maxMemoryBytes = options.maxMemoryBytes ?? DEFAULT_MAX_MEMORY_BYTES;
        this.maxMemoryEntries = options.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES;
        this.pruneIntervalMs = options.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS;
        this.proxyFetch = options.proxyFetch;
        this.resolveProxy = options.resolveProxy;

        const maxSockets = options.maxSockets ?? DEFAULT_MAX_SOCKETS;
        this.httpAgent = new http.Agent({ keepAlive: true, maxSockets });
        this.httpsAgent = new https.Agent({
            keepAlive: true,
            maxSockets,
            rejectUnauthorized: !options.ignoreSsl,
        });
    }

    async clear(): Promise<void> {
        this.clearMemory();
        this.dirEnsured = false;
        await rm(this.cacheDir, { force: true, recursive: true });
    }

    clearMemory(): void {
        this.memory.clear();
        this.memoryBytes = 0;
    }

    destroy(): void {
        this.httpAgent.destroy();
        this.httpsAgent.destroy();
    }

    async getCover(cacheKey: string, targetUrl: string): Promise<CachedCoverEntry> {
        const memHit = this.getMemoryEntry(cacheKey);
        if (memHit) {
            return memHit;
        }

        const diskHit = await this.readDiskEntry(cacheKey);
        if (diskHit) {
            this.setMemoryEntry(cacheKey, diskHit);
            return diskHit;
        }

        const existing = this.inFlight.get(cacheKey);
        if (existing) {
            return existing;
        }

        const pending = this.fetchUpstream(targetUrl)
            .then((entry) => {
                this.setMemoryEntry(cacheKey, entry);
                void this.writeDiskEntry(cacheKey, entry);
                return entry;
            })
            .finally(() => {
                if (this.inFlight.get(cacheKey) === pending) {
                    this.inFlight.delete(cacheKey);
                }
            });

        this.inFlight.set(cacheKey, pending);
        return pending;
    }

    async handleProtocolRequest(request: Request): Promise<Response> {
        const parsed = parseLocalCoverCacheUrl(request.url);
        if (!parsed) {
            return new Response('Invalid cover cache URL', { status: 400 });
        }

        try {
            const entry = await this.getCover(parsed.cacheKey, parsed.targetUrl);
            return new Response(toArrayBuffer(entry.buffer), {
                headers: {
                    'Access-Control-Allow-Origin': '*',
                    'Cache-Control': 'public, max-age=31536000, immutable',
                    'Content-Type': entry.contentType,
                },
                status: 200,
            });
        } catch (error) {
            if (error instanceof UpstreamHttpError) {
                return new Response(error.message, { status: error.status });
            }
            return new Response('Failed to load cover art', { status: 502 });
        }
    }

    private diskPathForKey(cacheKey: string): string {
        const hash = createHash('sha256').update(cacheKey).digest('hex');
        return path.join(this.cacheDir, `${hash}.cache`);
    }

    private async ensureCacheDir(): Promise<void> {
        if (this.dirEnsured) {
            return;
        }
        await mkdir(this.cacheDir, { recursive: true });
        this.dirEnsured = true;
    }

    private async fetchDirect(
        targetUrl: string,
        redirectsLeft = MAX_REDIRECTS,
    ): Promise<CachedCoverEntry> {
        const parsed = new URL(targetUrl);
        const transport = parsed.protocol === 'https:' ? https : http;
        const agent = parsed.protocol === 'https:' ? this.httpsAgent : this.httpAgent;

        return new Promise<CachedCoverEntry>((resolve, reject) => {
            const req = transport.request(
                parsed,
                {
                    agent,
                    headers: {
                        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
                    },
                    method: 'GET',
                },
                (res) => {
                    const status = res.statusCode ?? 0;
                    const location = res.headers.location;
                    if (status >= 300 && status < 400 && location && redirectsLeft > 0) {
                        res.resume();
                        const nextUrl = new URL(location, parsed).toString();
                        void this.fetchDirect(nextUrl, redirectsLeft - 1).then(resolve, reject);
                        return;
                    }

                    if (status !== 200) {
                        res.resume();
                        reject(new UpstreamHttpError(status || 502, `Upstream status ${status}`));
                        return;
                    }

                    const rawType = res.headers['content-type'] ?? '';
                    const contentType = normalizeImageContentType(rawType);
                    if (!contentType) {
                        res.resume();
                        reject(new UpstreamHttpError(502, 'Upstream response is not an image'));
                        return;
                    }

                    const chunks: Buffer[] = [];
                    let totalBytes = 0;
                    res.on('data', (chunk: Buffer) => {
                        totalBytes += chunk.length;
                        if (totalBytes > MAX_SINGLE_FILE_BYTES) {
                            req.destroy(new UpstreamHttpError(502, 'Cover art exceeds size limit'));
                            return;
                        }
                        chunks.push(chunk);
                    });
                    res.on('end', () => {
                        resolve({ buffer: Buffer.concat(chunks), contentType });
                    });
                    res.on('error', reject);
                },
            );

            req.setTimeout(REQUEST_TIMEOUT_MS, () => {
                req.destroy(new UpstreamHttpError(504, 'Upstream cover request timed out'));
            });
            req.on('error', reject);
            req.end();
        });
    }

    private async fetchUpstream(targetUrl: string): Promise<CachedCoverEntry> {
        const proxySetting = this.resolveProxy ? await this.resolveProxy(targetUrl) : 'DIRECT';
        const trimmed = proxySetting.trim().toUpperCase();
        if (!trimmed || trimmed === 'DIRECT' || !this.proxyFetch) {
            return this.directFetch ? this.directFetch(targetUrl) : this.fetchDirect(targetUrl);
        }

        const response = await this.proxyFetch(targetUrl);
        if (response.status !== 200) {
            throw new UpstreamHttpError(response.status, `Upstream status ${response.status}`);
        }

        const contentType = normalizeImageContentType(response.headers.get('content-type') ?? '');
        if (!contentType) {
            throw new UpstreamHttpError(502, 'Upstream response is not an image');
        }

        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.byteLength > MAX_SINGLE_FILE_BYTES) {
            throw new UpstreamHttpError(502, 'Cover art exceeds size limit');
        }
        return { buffer, contentType };
    }

    private getMemoryEntry(cacheKey: string): CachedCoverEntry | undefined {
        const existing = this.memory.get(cacheKey);
        if (!existing) {
            return undefined;
        }
        this.memory.delete(cacheKey);
        this.memory.set(cacheKey, existing);
        return existing;
    }

    private maybeSchedulePrune(): void {
        const now = Date.now();
        if (this.pruningPromise || now - this.lastPruneAt < this.pruneIntervalMs) {
            return;
        }

        this.lastPruneAt = now;
        this.pruningPromise = this.pruneDiskCache().finally(() => {
            this.pruningPromise = null;
        });
    }

    private async pruneDiskCache(): Promise<void> {
        try {
            const entries = await readdir(this.cacheDir, { withFileTypes: true });
            const stats = await Promise.all(
                entries
                    .filter((entry) => entry.isFile() && entry.name.endsWith('.cache'))
                    .map(async (entry) => {
                        const filePath = path.join(this.cacheDir, entry.name);
                        const fileStat = await stat(filePath);
                        return { filePath, mtimeMs: fileStat.mtimeMs, size: fileStat.size };
                    }),
            );

            let totalSize = stats.reduce((sum, item) => sum + item.size, 0);
            if (totalSize <= this.maxDiskBytes) {
                return;
            }

            const targetSize = Math.floor(this.maxDiskBytes * 0.9);
            stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
            for (const item of stats) {
                if (totalSize <= targetSize) {
                    break;
                }
                await unlink(item.filePath).catch(() => {});
                totalSize -= item.size;
            }
        } catch {
            // Directory may not exist yet; ignore.
        }
    }

    private async readDiskEntry(cacheKey: string): Promise<CachedCoverEntry | undefined> {
        try {
            const raw = await readFile(this.diskPathForKey(cacheKey));
            return decodeCacheRecord(raw);
        } catch {
            return undefined;
        }
    }

    private setMemoryEntry(cacheKey: string, entry: CachedCoverEntry): void {
        const bytes = entry.buffer.byteLength;
        if (bytes > this.maxMemoryBytes) {
            return;
        }

        const existing = this.memory.get(cacheKey);
        if (existing) {
            this.memoryBytes = Math.max(0, this.memoryBytes - existing.buffer.byteLength);
            this.memory.delete(cacheKey);
        }

        while (
            this.memory.size > 0 &&
            (this.memory.size >= this.maxMemoryEntries ||
                this.memoryBytes + bytes > this.maxMemoryBytes)
        ) {
            const oldest = this.memory.entries().next().value;
            if (!oldest) break;
            const [oldKey, oldEntry] = oldest;
            this.memory.delete(oldKey);
            this.memoryBytes = Math.max(0, this.memoryBytes - oldEntry.buffer.byteLength);
        }

        this.memory.set(cacheKey, entry);
        this.memoryBytes += bytes;
    }

    private async writeDiskEntry(cacheKey: string, entry: CachedCoverEntry): Promise<void> {
        if (entry.buffer.byteLength > MAX_SINGLE_FILE_BYTES) {
            return;
        }

        try {
            await this.ensureCacheDir();
            const targetPath = this.diskPathForKey(cacheKey);
            const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
            const record = encodeCacheRecord(entry);
            await writeFile(tmpPath, record);
            await rename(tmpPath, targetPath);
            this.maybeSchedulePrune();
        } catch {
            // Disk persistence is best-effort; memory and HTTP caches still serve the image.
        }
    }
}

function decodeCacheRecord(raw: Buffer): CachedCoverEntry | undefined {
    if (raw.byteLength < 5 || !raw.subarray(0, 4).equals(CACHE_FILE_MAGIC)) {
        return undefined;
    }

    const mimeLength = raw.readUInt8(4);
    const payloadOffset = 5 + mimeLength;
    if (mimeLength === 0 || payloadOffset > raw.byteLength) {
        return undefined;
    }

    const contentType = raw.subarray(5, payloadOffset).toString('utf8');
    if (!contentType.startsWith('image/')) {
        return undefined;
    }

    return {
        buffer: raw.subarray(payloadOffset),
        contentType,
    };
}

function encodeCacheRecord(entry: CachedCoverEntry): Buffer {
    const mimeBytes = Buffer.from(entry.contentType, 'utf8');
    if (mimeBytes.byteLength === 0 || mimeBytes.byteLength > 255) {
        throw new Error('Invalid image content-type length');
    }

    const header = Buffer.allocUnsafe(5 + mimeBytes.byteLength);
    CACHE_FILE_MAGIC.copy(header, 0);
    header.writeUInt8(mimeBytes.byteLength, 4);
    mimeBytes.copy(header, 5);
    return Buffer.concat([header, entry.buffer]);
}

function normalizeImageContentType(rawHeader: string): string | undefined {
    const mediaType = rawHeader.split(';')[0]?.trim().toLowerCase();
    if (!mediaType || !mediaType.startsWith('image/')) {
        return undefined;
    }
    return mediaType;
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
    const copy = new ArrayBuffer(buffer.byteLength);
    new Uint8Array(copy).set(buffer);
    return copy;
}
