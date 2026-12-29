import { z } from 'zod';

export const recommendProfileSchema = z.enum(['auto_dj', 'related', 'home_hero']);
export type RecommendProfile = z.infer<typeof recommendProfileSchema>;

export const recommendWeightsAndConstraintsSchema = z
    .object({
        artistCooldown: z.number().int().nonnegative(),
        clapWeight: z.number().nonnegative(),
        exploreRatio: z.number().min(0).max(0.3),
        item2vecWeight: z.number().nonnegative(),
        maxPerAlbum: z.number().int().positive(),
        metaWeight: z.number().nonnegative(),
        mmrLambda: z.number().min(0).max(1),
        recentCooldownHours: z.number().int().nonnegative(),
        rediscoveryWeight: z.number().nonnegative(),
    })
    .strict();

export type RecommendWeightsAndConstraints = z.infer<typeof recommendWeightsAndConstraintsSchema>;

export const recommendRequestSchema = z
    .object({
        excludeTrackIds: z.array(z.string()).optional(),
        genreFilter: z.array(z.string()).optional(),
        languageFilter: z.array(z.string()).optional(),
        libraryId: z.string().min(1),
        limit: z.number().int().positive(),
        onlySimilar: z.boolean().optional(),
        overrides: recommendWeightsAndConstraintsSchema.partial().optional(),
        profile: recommendProfileSchema,
        seedTrackIds: z.array(z.string()).optional(),
    })
    .strict();

export type RecommendRequest = z.infer<typeof recommendRequestSchema>;

export const recommendDebugReasonSchema = z.enum([
    'clap',
    'item2vec',
    'meta',
    'rediscovery',
    'fallback_dsp',
    'remote_api',
]);
export type RecommendDebugReason = z.infer<typeof recommendDebugReasonSchema>;

export const recommendTrackItemSchema = z
    .object({
        reasons: z.array(recommendDebugReasonSchema),
        score: z.number(),
        trackId: z.string(),
    })
    .strict();
export type RecommendTrackItem = z.infer<typeof recommendTrackItemSchema>;

export const recommendAlbumItemSchema = z
    .object({
        albumId: z.string(),
        reasons: z.array(recommendDebugReasonSchema),
        representativeTrackIds: z.array(z.string()),
        score: z.number(),
    })
    .strict();
export type RecommendAlbumItem = z.infer<typeof recommendAlbumItemSchema>;

export const playbackEventTypeSchema = z.enum(['complete', 'skip_early', 'skip', 'repeat']);
export type PlaybackEventType = z.infer<typeof playbackEventTypeSchema>;

export const playbackEventInputSchema = z
    .object({
        createdAt: z.number().int().nonnegative().optional(),
        durationMs: z.number().int().nonnegative(),
        eventType: playbackEventTypeSchema,
        libraryId: z.string().min(1),
        playedMs: z.number().int().nonnegative(),
        sessionId: z.string().min(1),
        trackId: z.string().min(1),
    })
    .strict();
export type PlaybackEventInput = z.infer<typeof playbackEventInputSchema>;

export const recommendationModelDownloadStateSchema = z.enum([
    'missing',
    'downloading',
    'paused',
    'ready',
    'error',
]);
export type RecommendationModelDownloadState = z.infer<
    typeof recommendationModelDownloadStateSchema
>;

export const recommendationModelStateSchema = z
    .object({
        backend: z.string().optional(),
        downloadedBytes: z.number().int().nonnegative(),
        lastError: z.string().nullable().optional(),
        modelPath: z.string().nullable().optional(),
        stage: z.string().optional(),
        state: recommendationModelDownloadStateSchema,
        totalBytes: z.number().int().nonnegative().nullable().optional(),
        version: z.string(),
    })
    .strict();
export type RecommendationModelDownloadStatus = RecommendationModelState;
export type RecommendationModelState = z.infer<typeof recommendationModelStateSchema>;

export const recommendationClapStateSchema = z.enum([
    'idle',
    'running',
    'paused',
    'completed',
    'error',
]);
export type RecommendationClapState = z.infer<typeof recommendationClapStateSchema>;

export const recommendationClapStatusSchema = z
    .object({
        backend: z.string().optional(),
        failed: z.number().int().nonnegative().optional(),
        lastError: z.string().nullable().optional(),
        modelVersion: z.string().optional(),
        processed: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative().optional(),
        state: recommendationClapStateSchema,
        total: z.number().int().nonnegative(),
    })
    .strict();
export type RecommendationClapStatus = z.infer<typeof recommendationClapStatusSchema>;

export const recommendationModelStatusSchema = z
    .object({
        clap: recommendationClapStatusSchema,
        classificationCount: z.number().int().nonnegative(),
        embeddingCount: z.number().int().nonnegative(),
        item2vecCount: z.number().int().nonnegative(),
        model: recommendationModelStateSchema,
    })
    .strict();
export type RecommendationModelStatus = z.infer<typeof recommendationModelStatusSchema>;

export const recommendationGenreItemSchema = z
    .object({
        albumCount: z.number().int().nonnegative().nullable().optional(),
        genreId: z.string().min(1).optional(),
        id: z.string().min(1).optional(),
        name: z.string().optional(),
        songCount: z.number().int().nonnegative().nullable().optional(),
        source: z.string().optional(),
        trackCount: z.number().int().nonnegative().optional(),
    })
    .strict();
export const remoteTrackClipInputSchema = z
    .object({
        albumId: z.string().optional(),
        albumName: z.string().optional(),
        artistId: z.string().optional(),
        artistName: z.string().optional(),
        clipUrls: z.array(z.string().min(1)).min(1),
        durationMs: z.number().int().nonnegative().optional(),
        fallbackStreamUrl: z.string().min(1).optional(),
        fingerprint: z.string().min(1),
        genres: z.array(z.string()).optional(),
        headers: z.record(z.string(), z.string()).optional(),
        title: z.string().optional(),
        trackId: z.string().min(1),
        year: z.number().int().optional(),
    })
    .strict();
export interface GenreBackfillStartResponse {
    ok: boolean;
    queued: number;
    started: boolean;
}

export interface GenreBackfillStatus {
    libraryId: null | string;
    processed: number;
    resolved: number;
    running: boolean;
    total: number;
}

export interface GenreResolveOutcome {
    cached: boolean;
    language?: null | string;
    primaryGenre?: null | string;
    source: string;
    trackId: string;
}

export interface GenreResolveTrackInput {
    album?: null | string;
    artist?: null | string;
    durationMs?: null | number;
    embeddedGenres?: string[];
    title: string;
    trackId: string;
}

export type RecommendAlbumsResponse = {
    albums: unknown[];
    items: RecommendAlbumItem[];
};

export type RecommendationAnalyzeRemoteParams = {
    clearFirst?: boolean;
    libraryId: string;
    mode: 'batch' | 'single';
    tracks: RemoteTrackClipInput[];
};

export type RecommendationAnalyzeRemoteResponse = {
    ok: boolean;
    queued: number;
};

export interface RecommendationBridge {
    analyzeRemoteTracks(
        params: RecommendationAnalyzeRemoteParams,
    ): Promise<RecommendationAnalyzeRemoteResponse>;
    clearTrackGenres(params: {
        libraryId: string;
        trackIds: string[];
    }): Promise<{ cleared: number; ok: boolean }>;
    genreBackfillStatus(): Promise<GenreBackfillStatus>;
    genres(params: {
        libraryId: string;
        limit?: number;
    }): Promise<{ items: RecommendationGenreItem[] }>;
    getClassifications(params: {
        libraryId: string;
    }): Promise<{ items: TrackClassificationItem[] }>;
    modelControl(params: RecommendationModelControlParams): Promise<{ ok: boolean }>;
    modelStatus(params?: { libraryId?: string }): Promise<RecommendationModelStatus>;
    recommendAlbums(request: RecommendRequest): Promise<RecommendAlbumsResponse>;
    recommendSongs(request: RecommendRequest): Promise<RecommendSongsResponse>;
    recordPlaybackEvent(event: PlaybackEventInput): Promise<RecordPlaybackEventResponse>;
    resolveGenres(params: {
        concurrent?: boolean;
        libraryId: string;
        tracks: GenreResolveTrackInput[];
    }): Promise<{ items: GenreResolveOutcome[] }>;
    setTrackGenres(params: {
        libraryId: string;
        primaryGenre: string;
        trackIds: string[];
    }): Promise<{ ok: boolean; updated: number }>;
    startGenreBackfill(params: {
        libraryId: string;
        tracks?: GenreResolveTrackInput[];
    }): Promise<GenreBackfillStartResponse>;
}

export type RecommendationGenreItem = z.infer<typeof recommendationGenreItemSchema>;

export type RecommendationModelControlAction =
    | 'cancelDownload'
    | 'deleteModel'
    | 'download'
    | 'pause'
    | 'pauseDownload'
    | 'rebuild'
    | 'retrainItem2Vec'
    | 'start';

export type RecommendationModelControlParams = {
    action: RecommendationModelControlAction;
    libraryId?: string;
    mirrorBaseUrl?: string;
    regionPreset?: 'china' | 'global';
};

export type RecommendSongsResponse = {
    items: RecommendTrackItem[];
    tracks: unknown[];
};

export type RecordPlaybackEventResponse = {
    ok: boolean;
    retrainTriggered: boolean;
};

export type RemoteTrackClipInput = z.infer<typeof remoteTrackClipInputSchema>;

export interface TrackClassificationItem {
    isLocked: boolean;
    language?: null | string;
    languageSource?: null | string;
    libraryId: string;
    modelVersion: string;
    primaryGenre: string;
    primaryScore: number;
    source: 'model' | 'online' | 'tag' | 'user';
    subGenres: Array<{ id: string; score: number }>;
    trackId: string;
    updatedAt: number;
}
