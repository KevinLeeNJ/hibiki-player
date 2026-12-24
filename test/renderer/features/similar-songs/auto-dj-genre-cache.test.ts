// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    features: vi.fn(async () => new Map()),
    getCachedGenres: vi.fn(),
    list: vi.fn(),
    random: vi.fn(),
    similarQueryFn: vi.fn(),
    similarSongs: vi.fn(),
    sourceStatus: vi.fn(),
    waitForSeed: vi.fn(),
}));

vi.mock('/@/renderer/features/player/audio-player/audio-features', () => ({
    readSongFeatures: mocks.features,
    useSongFeatures: vi.fn(),
    waitForSongFeatures: mocks.waitForSeed,
}));

vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: {
        list: (args: unknown) => ({ queryFn: mocks.list, queryKey: ['list', args] }),
        random: (args: unknown) => ({ queryFn: mocks.random, queryKey: ['random', args] }),
        similar: (args: { options?: { enabled?: boolean } }) => ({
            ...args.options,
            queryFn: mocks.similarQueryFn,
            queryKey: ['songs', 'similar'],
        }),
    },
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            metadata: {
                getCachedGenres: mocks.getCachedGenres,
            },
            streaming: {
                similarSongs: mocks.similarSongs,
                userSources: { status: mocks.sourceStatus },
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: true },
    }),
    isDesktop: () => true,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    AUTO_DJ_STRATEGY: { LIBRARY_RANDOM: 'library_random', SIMILAR: 'similar' },
    useSettingsStore: {
        getState: () => ({
            general: {
                bilibili: false,
                externalLinks: true,
                kugou: false,
                kuwo: false,
                lastFM: false,
                listenBrainz: false,
                migu: false,
                musicBrainz: true,
                nativeSpotify: false,
                netease: true,
                qobuz: false,
                qqMusic: true,
                spotify: false,
            },
            onlineSearch: {
                enabled: true,
                platforms: ['wy', 'tx'],
            },
        }),
    },
}));

import {
    clearSongGenreCache,
    setCachedSongGenres,
} from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { runAutoDjSongs } from '/@/renderer/features/player/auto-dj/auto-dj-songs';
import { rerankRemoteCandidates } from '/@/renderer/features/recommendation/remote-rerank';
import { fullScreenRecommendations } from '/@/renderer/features/similar-songs/local-recommendations';
import { LibraryItem, QueueSong, ServerType, Song } from '/@/shared/types/domain-types';

function makeSong(id: string, name: string, artistName = `Artist-${id}`): QueueSong {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'local-1',
        _serverType: ServerType.LOCAL,
        _uniqueId: id,
        album: 'Album',
        albumArtistName: artistName,
        albumArtists: [],
        albumId: `al-${id}`,
        artistName,
        artists: [],
        bitDepth: null,
        bitRate: 320,
        blurHash: null,
        bpm: null,
        channels: 2,
        codec: 'flac',
        comment: null,
        compilation: false,
        container: 'flac',
        createdAt: '2026-01-01T00:00:00Z',
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration: 210_000,
        explicitStatus: null,
        folderId: null,
        gain: null,
        genres: [],
        id,
        imageId: null,
        imageUrl: null,
        lastPlayedAt: null,
        libraryId: null,
        libraryName: null,
        lyrics: null,
        mbzAlbumId: null,
        mbzAlbumType: null,
        mbzRecordingId: null,
        mbzReleaseGroupId: null,
        mbzTrackId: null,
        missing: false,
        name,
        originalDate: null,
        originalYear: null,
        participants: null,
        path: `/music/${id}.flac`,
        peak: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: 2020,
        sampleRate: 44100,
        size: 1000,
        sortName: name,
        tags: null,
        thumbHash: null,
        trackNumber: 1,
        trackSubtitle: null,
        updatedAt: '2026-01-01T00:00:00Z',
        userFavorite: false,
        userRating: null,
        year: 2020,
    };
}

describe('Auto-DJ cached genre matching', () => {
    beforeEach(() => {
        clearSongGenreCache();
        mocks.features.mockResolvedValue(new Map());
        mocks.getCachedGenres.mockReset();
        mocks.list.mockReset();
        mocks.random.mockReset();
        mocks.similarQueryFn.mockReset();
        mocks.similarSongs.mockResolvedValue({ errors: [], items: [] });
        mocks.sourceStatus.mockResolvedValue(undefined);
    });

    it('matches rerankRemoteCandidates using canonicalGenreKey when song.genres is empty and populated via song-genre-cache', () => {
        const seed = makeSong('seed', '晴天', '周杰伦');
        const match = makeSong('match', '七里香', '周杰伦以外');
        const unrelated = makeSong('unrelated', 'Symphony No. 9', 'Beethoven');

        setCachedSongGenres(seed, ['华语流行']);
        setCachedSongGenres(match, ['Mandopop']);
        setCachedSongGenres(unrelated, ['Classical']);

        const ranked = rerankRemoteCandidates(seed, [unrelated, match], { onlySimilar: true });
        expect(ranked.map((s) => s.id)).toEqual(['match']);
    });

    it('hydrates cached genres on seed and recommendation pool during fullScreenRecommendations and runAutoDjSongs', async () => {
        const seed = makeSong('seed', 'Seed Track', 'Artist S');
        const candidateMatch = makeSong('c1', 'Candidate Match', 'Artist A');
        const candidateOther = makeSong('c2', 'Candidate Other', 'Artist B');

        mocks.getCachedGenres.mockImplementation(
            async ({ items }: { items: Array<{ name: string }> }) => ({
                items: items.map((item) => {
                    if (item.name === 'Seed Track') return ['摇滚'];
                    if (item.name === 'Candidate Match') return ['Rock'];
                    return ['Jazz'];
                }),
            }),
        );
        mocks.random.mockResolvedValue({ items: [candidateOther, candidateMatch] });
        mocks.list.mockResolvedValue({ items: [] });

        const recs = await fullScreenRecommendations({
            currentSong: seed as Song,
            onlySimilar: true,
            queryClient: new QueryClient(),
        });
        expect(recs.map((s) => s.id)).toEqual(['c1']);
        expect(mocks.list).toHaveBeenCalledWith(
            expect.objectContaining({
                queryKey: expect.arrayContaining([
                    expect.objectContaining({
                        query: expect.objectContaining({
                            genreIds: ['Rock'],
                        }),
                    }),
                ]),
            }),
        );

        clearSongGenreCache();
        const autoDj = await runAutoDjSongs({
            allowDuplicates: false,
            currentSong: seed,
            itemCount: 5,
            musicFolderId: undefined,
            onlySimilar: true,
            queryClient: new QueryClient(),
            queueSongIdSet: new Set<string>(),
            serverId: 'local-1',
            songStrategy: 'similar',
        });
        expect(autoDj.map((s) => s.id)).toEqual(['c1']);
    });
});
