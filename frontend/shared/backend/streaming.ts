export interface BilibiliPage {
    cid: number;
    durationSecs: number;
    page: number;
    part: string;
}

export interface BilibiliPlayUrl {
    backupUrls: string[];
    bandwidth: number;
    cid: number;
    codec: string;
    durationSecs: null | number;
    mimeType: string;
    qualityId: number;
    qualityLabel: string;
    url: string;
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
    genresChecked?: boolean;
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
    getCachedGenres(params: MetadataCachedGenresRequest): Promise<MetadataCachedGenresResponse>;
}

export interface MetadataCachedGenresItem {
    artist?: null | string;
    durationMs?: null | number;
    enabledPlatforms: string[];
    name: string;
}

export interface MetadataCachedGenresRequest {
    items: MetadataCachedGenresItem[];
}

export interface MetadataCachedGenresResponse {
    items: string[][];
}

export interface MetadataEnrichRequest {
    album?: null | string;
    artist?: null | string;
    durationMs?: null | number;
    embeddedGenres?: string[];
    enabledPlatforms: string[];
    entityType: 'album' | 'artist' | 'song';
    forceRefresh?: boolean;
    lastfmApiKey?: null | string;
    libraryId?: null | string;
    missingFields?: string[];
    name: string;
    sampleSongs?: SongAnchorHint[];
    trackId?: null | string;
}

export interface ResolvedStreamUrl {
    backupUrls: string[];
    codec?: null | string;
    headers: Record<string, string>;
    isTrial: boolean;
    mimeType?: null | string;
    quality: string;
    source: string;
    trialDurationMs?: null | number;
    url: string;
}

export interface ResolveStreamUrlRequest {
    bvid?: string;
    cid?: number;
    id?: string;
    platform: StreamingPlatform;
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

export type StreamingAccountPlatform = 'bili' | 'kg' | 'tx' | 'wy';

export interface StreamingAccountStatus {
    avatarUrl: null | string;
    isVip: boolean;
    loggedIn: boolean;
    platform: StreamingAccountPlatform;
    userId: null | string;
    username: null | string;
    vipLabel: null | string;
}

export interface StreamingAlbum {
    artistIds?: string[];
    artists: string[];
    coverUrl: null | string;
    description: null | string;
    durationMs: null | number;
    genres?: string[];
    id: string;
    name: string;
    platform: StreamingPlatform;
    recordLabel: null | string;
    releaseDate: null | string;
    releaseType: null | string;
    songCount: null | number;
    webUrl: null | string;
    year: null | number;
}

export interface StreamingAlbumDetailRequest {
    albumId: string;
    artist?: null | string;
    lastfmApiKey?: null | string;
    name?: null | string;
    platform: StreamingPlatform;
    platforms?: StreamingPlatform[];
}

export interface StreamingAlbumDetailResponse {
    album: StreamingAlbum;
    errors: StreamingPlatformError[];
    songs: StreamingTrack[];
}

export interface StreamingAlbumsResponse {
    errors: StreamingPlatformError[];
    items: StreamingAlbum[];
}

export interface StreamingArtist {
    id: string;
    imageUrl: null | string;
    name: string;
    platform: StreamingPlatform;
    source?: null | string;
    webUrl: null | string;
}

export interface StreamingArtistAlbumsRequest {
    artistId?: null | string;
    limit?: number;
    name: string;
    platform?: null | StreamingPlatform;
    platforms?: StreamingPlatform[];
}

export interface StreamingArtistDetailRequest {
    artistId?: null | string;
    lastfmApiKey?: null | string;
    limit?: number;
    name: string;
    platform?: null | StreamingPlatform;
    platforms?: StreamingPlatform[];
}

export interface StreamingArtistDetailResponse {
    albumCount: null | number;
    albums: StreamingAlbum[];
    artist: StreamingArtist;
    description: null | string;
    errors: StreamingPlatformError[];
    genres: string[];
    platformAlbumCount?: null | number;
    platformIds: Record<string, string>;
    platformSongCount?: null | number;
    relatedArtists: StreamingArtist[];
    songCount: null | number;
    topSongs: StreamingTrack[];
}

export interface StreamingArtistRequest {
    lastfmApiKey?: null | string;
    limit?: number;
    name: string;
    platforms?: StreamingPlatform[];
}

export interface StreamingArtistsResponse {
    errors: StreamingPlatformError[];
    items: StreamingArtist[];
}

export interface StreamingBridge {
    accountPlaylists(platform: StreamingPlaylistPlatform): Promise<StreamingPlaylist[]>;
    albumDetail(params: StreamingAlbumDetailRequest): Promise<StreamingAlbumDetailResponse>;
    artistAlbums(params: StreamingArtistAlbumsRequest): Promise<StreamingAlbumsResponse>;
    artistDetail(params: StreamingArtistDetailRequest): Promise<StreamingArtistDetailResponse>;
    artistTopSongs(params: StreamingArtistRequest): Promise<StreamingTracksResponse>;
    authLogout(platform: StreamingAccountPlatform): Promise<void>;
    authStatus(
        platform?: StreamingAccountPlatform,
        refresh?: boolean,
    ): Promise<Record<string, StreamingAccountStatus>>;
    biliPages(bvid: string): Promise<BilibiliPage[]>;
    biliPlayUrl(bvid: string, cid?: number): Promise<BilibiliPlayUrl>;
    biliRelated(bvid: string): Promise<StreamingTrack[]>;
    dailyRecommend(platforms?: StreamingAccountPlatform[]): Promise<StreamingTracksResponse>;
    playlistAddTracks(
        platform: StreamingPlaylistPlatform,
        playlistId: string,
        trackIds: string[],
    ): Promise<void>;
    playlistCreate(platform: StreamingPlaylistPlatform, name: string): Promise<StreamingPlaylist>;
    playlistDelete(platform: StreamingPlaylistPlatform, playlistId: string): Promise<void>;
    playlistRemoveTracks(
        platform: StreamingPlaylistPlatform,
        playlistId: string,
        trackIds: string[],
    ): Promise<void>;
    playlistRename(
        platform: StreamingPlaylistPlatform,
        playlistId: string,
        name: string,
    ): Promise<void>;
    playlistTracks(
        platform: StreamingPlaylistPlatform,
        playlistId: string,
    ): Promise<StreamingPlaylistDetail>;
    qrGenerate(
        platform: StreamingAccountPlatform,
        channel?: 'qq' | 'wechat',
    ): Promise<StreamingQrCode>;
    qrPoll(platform: StreamingAccountPlatform, qrcodeKey: string): Promise<StreamingQrPollResult>;
    relatedArtists(params: StreamingArtistRequest): Promise<StreamingArtistsResponse>;
    resolveUrl(params: ResolveStreamUrlRequest): Promise<ResolvedStreamUrl>;
    scrobble(params: StreamingScrobbleRequest): Promise<StreamingScrobbleResult[]>;
    search(params: StreamingSearchRequest): Promise<StreamingSearchResponse>;
    similarSongs(params: StreamingSimilarRequest): Promise<StreamingTracksResponse>;
    trackLike(
        platform: StreamingPlaylistPlatform,
        trackId: string,
        like: boolean,
    ): Promise<void>;
}

export type StreamingPlatform = 'bili' | 'kg' | 'tx' | 'wy';

export interface StreamingPlatformError {
    message: string;
    platform: StreamingPlatform;
}

export interface StreamingPlaylist {
    coverUrl: null | string;
    creator: null | string;
    id: string;
    isLiked: boolean;
    name: string;
    platform: StreamingPlaylistPlatform;
    trackCount: number;
}

export interface StreamingPlaylistDetail {
    playlist: StreamingPlaylist;
    tracks: StreamingTrack[];
}

export type StreamingPlaylistPlatform = 'kg' | 'tx' | 'wy';

export interface StreamingQrCode {
    imageBase64?: null | string;
    platform: StreamingAccountPlatform;
    qrcodeKey: string;
    url: string;
}

export interface StreamingQrPollResult {
    auth: null | StreamingAccountStatus;
    message: string;
    status: StreamingQrPollStatus;
}

export type StreamingQrPollStatus = 'confirmed' | 'expired' | 'scanned' | 'waiting';

export interface StreamingQuality {
    bitrateKbps: null | number;
    format: null | string;
    label: string;
}

export interface StreamingScrobbleRequest {
    album?: null | string;
    artist?: null | string;
    bvid?: null | string;
    cid?: null | number;
    durationMs?: null | number;
    playedSecs: number;
    sourceId?: null | string;
    sourcePlatform?: null | StreamingPlatform;
    title: string;
}

export interface StreamingScrobbleResult {
    error?: null | string;
    matchedId?: null | string;
    ok: boolean;
    platform: StreamingPlatform;
    unmatched?: boolean;
}

export interface StreamingSearchRequest {
    limit?: number;
    musicOnly?: boolean;
    page?: number;
    platform?: 'all' | StreamingPlatform;
    platforms?: StreamingPlatform[];
    query: string;
}

export interface StreamingSearchResponse {
    errors: StreamingPlatformError[];
    hasMore: boolean;
    items: StreamingTrack[];
    page: number;
}

export interface StreamingSimilarRequest {
    album?: null | string;
    artist?: null | string;
    durationMs?: null | number;
    limit?: number;
    platform?: null | string;
    platforms?: StreamingPlatform[];
    title: string;
    trackId?: null | string;
}

export interface StreamingTrack {
    album: null | string;
    albumId: null | string;
    aliases?: string[];
    artistIds?: string[];
    artists: string[];
    cleanTitle: string;
    coverUrl: null | string;
    description?: null | string;
    durationMs: null | number;
    extra: Record<string, unknown>;
    genres?: string[];
    id: string;
    pageCount: null | number;
    platform: StreamingPlatform;
    qualities: StreamingQuality[];
    releaseDate?: null | string;
    score?: number;
    title: string;
    trackNumber: null | number;
    webUrl: null | string;
    year: null | number;
}

export interface StreamingTracksResponse {
    errors: StreamingPlatformError[];
    items: StreamingTrack[];
}
