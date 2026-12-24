// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    enrich: vi.fn(),
    links: {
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
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: { metadata: { enrich: mocks.enrich } },
        runtimeInfo: { host: 'tauri', isWindows: true },
    }),
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useExternalLinks: () => mocks.links,
    useLastfmApiKey: () => '',
}));

import {
    getEnabledEnrichmentPlatforms,
    normalizeTrackTitleKey,
    resizeEnrichedImageUrl,
    shortUrlHash,
    wrapEnrichedImageUrl,
} from '/@/renderer/features/metadata-enrichment/metadata-enrichment-service';
import {
    clearSongGenreCache,
    getCachedSongGenres,
    setCachedSongGenres,
} from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import {
    useEnrichedAlbum,
    useEnrichedArtist,
    useEnrichedArtistAvatar,
    useEnrichedEntityImage,
    useEnrichedSong,
} from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { Album, AlbumArtist, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

const wrapper = ({ children }: { children: ReactNode }) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
};

describe('metadata-enrichment', () => {
    beforeEach(() => {
        clearSongGenreCache();
        mocks.enrich.mockReset();
        mocks.links.externalLinks = true;
    });

    it('maps enabled external link flags to ordered platform codes', () => {
        expect(getEnabledEnrichmentPlatforms(mocks.links)).toEqual(['wy', 'tx', 'musicbrainz']);
        expect(getEnabledEnrichmentPlatforms({ ...mocks.links, bilibili: true })).toEqual([
            'wy',
            'tx',
            'musicbrainz',
        ]);
        expect(getEnabledEnrichmentPlatforms({ ...mocks.links, externalLinks: false })).toEqual([]);
        expect(normalizeTrackTitleKey('热河 (Live)')).toBe('热河live');
    });

    it('resizes NetEase and QQ CDN image URLs and defaults priority to normal', () => {
        expect(
            resizeEnrichedImageUrl('https://p1.music.126.net/abc/123.jpg?param=500y500', 240),
        ).toBe('https://p1.music.126.net/abc/123.jpg?param=240y240');
        expect(
            resizeEnrichedImageUrl(
                'https://y.gtimg.cn/music/photo_new/T001R500x500M000abc.jpg',
                240,
            ),
        ).toBe('https://y.gtimg.cn/music/photo_new/T001R300x300M000abc.jpg');
        expect(resizeEnrichedImageUrl('https://example.com/other.jpg', 240)).toBe(
            'https://example.com/other.jpg',
        );

        const thumb = wrapEnrichedImageUrl(
            'https://p1.music.126.net/abc/123.jpg?param=500y500',
            'meta:v4:artist:test',
            'normal',
            240,
        )!;
        expect(thumb).not.toContain('p=l');
        expect(thumb).not.toContain('p=h');
        expect(thumb).toContain('param%3D240y240');
        expect(thumb).toContain('meta%3Av4%3Aartist%3Atest%3A240');

        const detail = wrapEnrichedImageUrl(
            'https://p1.music.126.net/abc/123.jpg?param=500y500',
            'meta:v4:artist:test',
            'high',
            500,
        )!;
        expect(detail).toContain('p=h');
        expect(detail).toContain('param%3D500y500');

        const upgraded = wrapEnrichedImageUrl(
            'https://p1.music.126.net/abc/999.jpg?param=500y500',
            'meta:v4:artist:test',
            'normal',
            240,
        )!;
        expect(thumb).toContain(shortUrlHash('https://p1.music.126.net/abc/123.jpg?param=240y240'));
        expect(upgraded).toContain(
            shortUrlHash('https://p1.music.126.net/abc/999.jpg?param=240y240'),
        );
        expect(thumb).not.toBe(upgraded);
    });

    it('fetches and wraps enriched artist avatar at normal priority and thumbnail size', async () => {
        mocks.enrich.mockResolvedValue({
            description: null,
            discNumber: null,
            fieldSources: { imageUrl: 'wy' },
            fromCache: false,
            genres: [],
            imageUrl: 'https://p1.music.126.net/artist.jpg?param=500y500',
            mbzId: null,
            platformIds: { wy: '3681' },
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: 'wy',
            trackCount: null,
            trackNumber: null,
            trackNumbers: {},
            year: null,
        });

        const { result } = renderHook(() => useEnrichedArtistAvatar('迈克尔·杰克逊', true), {
            wrapper,
        });
        expect('shouldDeferPrimary' in result.current).toBe(false);
        await waitFor(() => {
            expect(result.current.avatarUrl).toContain('hibiki-cover.localhost');
        });
        expect(result.current.avatarUrl).not.toContain('p=l');
        expect(result.current.avatarUrl).toContain('param%3D240y240');
        expect(mocks.enrich).toHaveBeenCalledWith(
            expect.objectContaining({
                enabledPlatforms: ['wy', 'tx', 'musicbrainz'],
                entityType: 'artist',
                missingFields: ['imageUrl'],
                name: '迈克尔·杰克逊',
            }),
        );
    });

    it('prioritizes external artist photos once resolved without deferring primary images', async () => {
        let resolveEnrich!: (value: unknown) => void;
        mocks.enrich.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveEnrich = resolve;
                }),
        );

        const { rerender, result } = renderHook(
            ({ enabled }) =>
                useEnrichedEntityImage({
                    enabled,
                    hasPrimaryImage: true,
                    itemType: LibraryItem.ALBUM_ARTIST,
                    name: 'A-39;沙包P',
                }),
            { initialProps: { enabled: false }, wrapper },
        );
        expect(result.current.isExternalFirst).toBe(true);
        expect('shouldDeferPrimary' in result.current).toBe(false);
        expect(mocks.enrich).not.toHaveBeenCalled();

        rerender({ enabled: true });
        await waitFor(() => {
            expect(mocks.enrich).toHaveBeenCalledWith(
                expect.objectContaining({
                    entityType: 'artist',
                    missingFields: ['imageUrl'],
                    name: 'A-39;沙包P',
                }),
            );
        });

        resolveEnrich({
            description: null,
            discNumber: null,
            fieldSources: {},
            fromCache: false,
            genres: [],
            imageUrl: null,
            mbzId: null,
            platformIds: {},
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: null,
            trackCount: null,
            trackNumber: null,
            trackNumbers: {},
            year: null,
        });
        await waitFor(() => {
            expect(result.current.enrichedImageUrl).toBeUndefined();
        });

        mocks.enrich.mockClear();
        const { result: uploadedRes } = renderHook(
            () =>
                useEnrichedEntityImage({
                    hasPrimaryImage: true,
                    itemType: LibraryItem.ALBUM_ARTIST,
                    name: '李志',
                    uploadedImage: true,
                }),
            { wrapper },
        );
        expect(uploadedRes.current.isExternalFirst).toBe(false);
        expect('shouldDeferPrimary' in uploadedRes.current).toBe(false);
        expect(mocks.enrich).not.toHaveBeenCalled();

        mocks.links.externalLinks = false;
        const { result: disabledRes } = renderHook(
            () =>
                useEnrichedEntityImage({
                    hasPrimaryImage: true,
                    itemType: LibraryItem.ALBUM_ARTIST,
                    name: '李志',
                }),
            { wrapper },
        );
        expect('shouldDeferPrimary' in disabledRes.current).toBe(false);
        expect(mocks.enrich).not.toHaveBeenCalled();
    });

    it('uses high priority detail size for artist, album, and song detail hooks', async () => {
        mocks.enrich.mockResolvedValue({
            description: null,
            discNumber: null,
            fieldSources: { imageUrl: 'wy' },
            fromCache: false,
            genres: [],
            imageUrl: 'https://p1.music.126.net/ext-artist.jpg?param=500y500',
            mbzId: null,
            platformIds: { wy: '123' },
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: 'wy',
            trackCount: null,
            trackNumber: null,
            trackNumbers: {},
            year: null,
        });

        const localArtist: AlbumArtist = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: 'local-1',
            _serverType: ServerType.LOCAL,
            albumCount: 1,
            biography: 'existing bio',
            blurHash: null,
            dominantColor: null,
            duration: 1000,
            genres: [],
            id: 'ar-1',
            imageId: 'cv-local-cover',
            imageUrl: null,
            lastPlayedAt: null,
            mbz: null,
            missing: false,
            name: '李志',
            playCount: 0,
            ratedAt: null,
            similarArtists: [],
            songCount: 1,
            starredAt: null,
            thumbHash: null,
            userFavorite: false,
            userRating: null,
        };

        const { result } = renderHook(() => useEnrichedArtist(localArtist), { wrapper });
        await waitFor(() => {
            expect(result.current.imageUrl).toContain('p=h');
        });
        expect(result.current.imageUrl).toContain('param%3D500y500');
    });

    it('sends durationMs and full artist hint for songs', async () => {
        mocks.enrich.mockResolvedValue({
            albumName: '依然范特西',
            artists: ['周杰伦', '费玉清'],
            description: null,
            discNumber: null,
            fieldSources: { imageUrl: 'wy' },
            fromCache: false,
            genres: [],
            imageUrl: 'https://p1.music.126.net/song.jpg',
            mbzId: null,
            platformIds: { wy: '123' },
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: 'wy',
            trackCount: null,
            trackNumber: 3,
            trackNumbers: {},
            year: 2006,
        });

        const song = {
            _itemType: LibraryItem.SONG,
            _serverId: 's1',
            _serverType: ServerType.NAVIDROME,
            album: '依然范特西',
            artistName: '周杰伦;费玉清',
            artists: [{ id: 'a1', name: '周杰伦;费玉清' }],
            duration: 256000,
            id: 'song-1',
            imageId: null,
            imageUrl: null,
            name: '千里之外',
            releaseYear: null,
            trackNumber: 0,
        } as unknown as Song;

        const { result } = renderHook(() => useEnrichedSong(song), { wrapper });
        await waitFor(() => {
            expect(result.current.imageUrl).toContain('hibiki-cover.localhost');
        });
        expect(result.current.imageUrl).toContain('p=h');
        expect(mocks.enrich).toHaveBeenCalledWith(
            expect.objectContaining({
                album: '依然范特西',
                artist: '周杰伦;费玉清',
                durationMs: 256000,
                entityType: 'song',
                name: '千里之外',
            }),
        );
    });

    it('sends sampleSongs for albums and skips empty unknown albums', async () => {
        const unknownEmpty = {
            _itemType: LibraryItem.ALBUM,
            _serverId: 's1',
            _serverType: ServerType.NAVIDROME,
            albumArtistName: 'A',
            albumArtists: [{ id: 'a1', name: 'A' }],
            id: 'al-u',
            imageId: null,
            imageUrl: null,
            name: '[Unknown Album]',
            songs: [],
        } as unknown as Album;
        renderHook(() => useEnrichedAlbum(unknownEmpty), { wrapper });
        expect(mocks.enrich).not.toHaveBeenCalled();

        mocks.enrich.mockResolvedValue({
            description: 'Classic',
            discNumber: null,
            fieldSources: { imageUrl: 'wy' },
            fromCache: false,
            genres: [],
            imageUrl: 'https://p1.music.126.net/al.jpg',
            mbzId: null,
            platformIds: { wy: 'al1' },
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: 'wy',
            trackCount: 10,
            trackNumber: null,
            trackNumbers: {},
            year: 2006,
        });
        const album = {
            ...unknownEmpty,
            id: 'al-1',
            name: '依然范特西',
            songs: [
                {
                    album: '依然范特西',
                    artistName: '周杰伦;费玉清',
                    duration: 256000,
                    name: '千里之外',
                },
            ],
        } as unknown as Album;

        const { result } = renderHook(() => useEnrichedAlbum(album), { wrapper });
        await waitFor(() => {
            expect(result.current.data?.year).toBe(2006);
        });
        expect(result.current.imageUrl).toContain('p=h');
        expect(mocks.enrich).toHaveBeenCalledWith(
            expect.objectContaining({
                entityType: 'album',
                name: '依然范特西',
                sampleSongs: [
                    {
                        album: '依然范特西',
                        artist: '周杰伦;费玉清',
                        durationMs: 256000,
                        title: '千里之外',
                    },
                ],
            }),
        );
    });

    it('waits for sampleSongsReady before enriching an artist', async () => {
        const artist = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: 's1',
            _serverType: ServerType.NAVIDROME,
            id: 'ar-1',
            imageId: null,
            imageUrl: null,
            name: '丢火车乐队',
        } as unknown as AlbumArtist;
        const samples = [{ durationMs: 270000, title: '白兰鸽巡游记' }];

        const { rerender, result } = renderHook(
            ({ ready }) => useEnrichedArtist(artist, false, samples, ready),
            { initialProps: { ready: false }, wrapper },
        );
        expect('shouldDeferPrimary' in result.current).toBe(false);
        expect(mocks.enrich).not.toHaveBeenCalled();

        mocks.enrich.mockResolvedValue({
            description: null,
            discNumber: null,
            fieldSources: { imageUrl: 'wy' },
            fromCache: false,
            genres: [],
            imageUrl: 'https://p1.music.126.net/ar.jpg',
            mbzId: null,
            platformIds: { wy: 'ar1' },
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: 'wy',
            trackCount: null,
            trackNumber: null,
            trackNumbers: {},
            year: null,
        });
        rerender({ ready: true });
        await waitFor(() => {
            expect(mocks.enrich).toHaveBeenCalledWith(
                expect.objectContaining({
                    entityType: 'artist',
                    name: '丢火车乐队',
                    sampleSongs: samples,
                }),
            );
        });
        await waitFor(() => {
            expect(result.current.imageUrl).toContain('hibiki-cover.localhost');
        });
    });

    it('uses cached grid artist metadata as placeholder so detail header does not defer', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const customWrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={qc}>{children}</QueryClientProvider>
        );
        const cachedMeta = {
            description: null,
            discNumber: null,
            fieldSources: { imageUrl: 'wy' },
            fromCache: true,
            genres: [],
            imageUrl: 'https://p1.music.126.net/cached-artist.jpg?param=500y500',
            mbzId: null,
            platformIds: { wy: '1' },
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: 'wy',
            trackCount: null,
            trackNumber: null,
            trackNumbers: {},
            year: null,
        };
        qc.setQueryData(
            ['metadata-enrich', 'artist', 'ゆーり', '', 0, '', 'wy,tx,musicbrainz'],
            cachedMeta,
        );
        mocks.enrich.mockImplementation(() => new Promise(() => {}));

        const artist = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: 's1',
            _serverType: ServerType.NAVIDROME,
            id: 'ar-yuri',
            imageId: 'ar-yuri',
            imageUrl: null,
            name: 'ゆーり',
        } as unknown as AlbumArtist;
        const samples = [{ durationMs: 210000, title: 'Song' }];

        const { result } = renderHook(() => useEnrichedArtist(artist, false, samples, true), {
            wrapper: customWrapper,
        });
        expect('shouldDeferPrimary' in result.current).toBe(false);
        expect(result.current.imageUrl).toContain('hibiki-cover.localhost');
    });

    it('publishes resolved song genres to shared song-genre-cache and skips duplicate genre requests when cached', async () => {
        mocks.enrich.mockResolvedValue({
            description: null,
            discNumber: null,
            fieldSources: { genres: 'wy+tx' },
            fromCache: false,
            genres: ['Mandopop', 'Pop'],
            imageUrl: 'https://p1.music.126.net/song.jpg',
            mbzId: null,
            platformIds: { wy: '123' },
            recordLabel: null,
            releaseDate: null,
            sourcePlatform: 'wy',
            trackCount: null,
            trackNumber: 2,
            trackNumbers: {},
            year: 2020,
        });

        const localSong = {
            _itemType: LibraryItem.SONG,
            _serverId: 'local-lib-1',
            _serverType: ServerType.LOCAL,
            album: 'Album A',
            artistName: 'Artist A',
            artists: [{ id: 'a1', name: 'Artist A' }],
            duration: 210_000,
            genres: [],
            id: 'track-1',
            imageId: null,
            imageUrl: null,
            name: 'Track One',
            releaseYear: null,
            trackNumber: 0,
        } as unknown as Song;

        const { result } = renderHook(() => useEnrichedSong(localSong), { wrapper });
        await waitFor(() => {
            expect(result.current.data?.genres).toEqual(['Mandopop', 'Pop']);
        });

        expect(getCachedSongGenres(localSong).map((g) => ({ id: g.id, name: g.name }))).toEqual([
            { id: 'Mandopop', name: 'Mandopop' },
            { id: 'Pop', name: 'Pop' },
        ]);

        // Second song with genres already seeded in cache omits 'genres' from missingFields.
        mocks.enrich.mockClear();
        const cachedSong = {
            ...localSong,
            id: 'track-2',
            imageId: 'img-2',
            name: 'Track Two',
            releaseYear: 2021,
            trackNumber: 1,
        } as unknown as Song;
        setCachedSongGenres(cachedSong, ['Rock']);
        renderHook(() => useEnrichedSong(cachedSong), { wrapper });
        expect(mocks.enrich).not.toHaveBeenCalled();
    });
});
