export interface BilibiliPage {
    cid: number;
    durationSecs: number;
    page: number;
    part: string;
}

export interface CoverArtFetchResult {
    contentType?: string;
    dataBase64?: string;
    error?: string;
    status: number;
}

export interface CoverCacheBridge {
    get(
        cacheKey: string,
        targetUrl: string,
        headers?: Record<string, string>,
    ): Promise<CoverArtFetchResult>;
    getStats(): Promise<CoverCacheStats>;
    setMaxSize(maxDiskBytes: number): Promise<number>;
}

export interface CoverCacheStats {
    diskBytes: number;
    fileCount: number;
    lyricsCacheEntries?: number;
    maxDiskBytes: number;
    metadataBytes: number;
    metadataEntries: number;
    serverCacheBytes?: number;
    serverCacheEntries?: number;
    waveformEntries?: number;
}

export interface EnrichedMetadata {
    albumName?: null | string;
    artists?: string[];
    description: null | string;
    discNumber: null | number;
    fieldSources: Record<string, string>;
    fromCache: boolean;
    genres: string[];
    imageUrl: null | string;
    mbzId: null | string;
    platformIds: Record<string, string>;
    queriedPlatforms?: string[];
    recordLabel: null | string;
    releaseDate: null | string;
    sourcePlatform: null | string;
    trackCount: null | number;
    trackNumber: null | number;
    trackNumbers: Record<string, number>;
    year: null | number;
}

export interface EntityMetadataRefInput {
    album?: string;
    artist?: string;
    entityId: string;
    entityType: 'album' | 'artist' | 'song';
    imageId?: string;
    name: string;
}

export interface MetadataBridge {
    clearCache(): Promise<void>;
    enrich(params: MetadataEnrichRequest): Promise<EnrichedMetadata>;
}

export interface MetadataEnrichRequest {
    album?: null | string;
    artist?: null | string;
    durationMs?: null | number;
    enabledPlatforms: string[];
    entityType: 'album' | 'artist' | 'song';
    forceRefresh?: boolean;
    lastfmApiKey?: null | string;
    missingFields?: string[];
    name: string;
    sampleSongs?: SongAnchorHint[];
}

export interface ServerApiCacheRecord {
    category: string;
    entityId: null | string;
    expiresAt: number;
    fetchedAt: number;
    generation: number;
    isStale: boolean;
    payloadJson: string;
}

export interface ServerCacheBridge {
    clear(serverId?: string): Promise<void>;
    get(
        serverId: string,
        cacheKey: string,
        allowStale?: boolean,
    ): Promise<null | ServerApiCacheRecord>;
    getServerLyrics(params: {
        accountId: string;
        mediaRevision: string;
        serverId: string;
        songId: string;
    }): Promise<null | ServerLyricsCacheRecord>;
    invalidate(
        serverId: string,
        categories?: string[],
        entityId?: string,
    ): Promise<number>;
    purgeServer(serverId: string, isLocal: boolean): Promise<void>;
    put(params: {
        cacheKey: string;
        category: string;
        entityId?: null | string;
        payloadJson: string;
        serverId: string;
        ttlMs: number;
    }): Promise<void>;
    putServerLyrics(params: {
        accountId: string;
        hasLyrics: boolean;
        mediaRevision: string;
        payloadJson: string;
        serverId: string;
        songId: string;
        ttlMs: number;
    }): Promise<void>;
    reconcileEntities(serverId: string, refs: EntityMetadataRefInput[]): Promise<void>;
    syncWatermark(serverId: string, watermark: string): Promise<ServerSyncResult>;
}

export interface ServerLyricsCacheRecord {
    expiresAt: number;
    fetchedAt: number;
    hasLyrics: boolean;
    payloadJson: string;
}

export interface ServerSyncResult {
    changed: boolean;
    generation: number;
    watermark: string;
}

export interface SongAnchorHint {
    album?: null | string;
    artist?: null | string;
    durationMs?: null | number;
    title: string;
}

export interface StreamingBridge {
    biliPages(bvid: string): Promise<BilibiliPage[]>;
    search(params: StreamingSearchRequest): Promise<StreamingSearchResponse>;
}

export type StreamingPlatform = 'bili' | 'kg' | 'kw' | 'mg' | 'tx' | 'wy';

export interface StreamingPlatformError {
    message: string;
    platform: StreamingPlatform;
}

export interface StreamingQuality {
    bitrateKbps: null | number;
    format: null | string;
    label: string;
}

export interface StreamingSearchRequest {
    limit?: number;
    musicOnly?: boolean;
    page?: number;
    platform?: 'all' | StreamingPlatform;
    query: string;
}

export interface StreamingSearchResponse {
    errors: StreamingPlatformError[];
    hasMore: boolean;
    items: StreamingTrack[];
    page: number;
}

export interface StreamingTrack {
    album: null | string;
    albumId: null | string;
    artistIds?: string[];
    artists: string[];
    cleanTitle: string;
    coverUrl: null | string;
    durationMs: null | number;
    extra: Record<string, unknown>;
    id: string;
    pageCount: null | number;
    platform: StreamingPlatform;
    qualities: StreamingQuality[];
    score?: number;
    title: string;
    trackNumber: null | number;
    webUrl: null | string;
    year: null | number;
}
