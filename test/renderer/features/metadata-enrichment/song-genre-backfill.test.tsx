// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    enrich: vi.fn(),
    getCachedGenres: vi.fn(),
    localLibraryQuery: vi.fn(),
    writeTags: vi.fn(),
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            localLibrary: {
                query: mocks.localLibraryQuery,
                writeTags: mocks.writeTags,
            },
            metadata: {
                enrich: mocks.enrich,
                getCachedGenres: mocks.getCachedGenres,
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: true },
    }),
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list-column', () => ({
    ColumnNullFallback: () => <span data-testid="null-fallback" />,
    ColumnSkeletonVariable: () => <span data-testid="skeleton" />,
    TableColumnContainer: ({ children }: { children: ReactNode }) => (
        <div data-testid="table-cell">{children}</div>
    ),
}));

vi.mock('/@/shared/components/text/text', () => ({
    Text: ({
        children,
        component,
        to,
    }: {
        children: ReactNode;
        component?: unknown;
        to?: string;
    }) =>
        to ? (
            <a data-component={String(component)} href={to}>
                {children}
            </a>
        ) : (
            <span>{children}</span>
        ),
}));

vi.mock('/@/shared/components/badge/badge', () => ({
    Badge: ({ children, to }: { children: ReactNode; to?: string }) =>
        to ? <a href={to}>{children}</a> : <span>{children}</span>,
}));

vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import { GenreBadgeColumn as DetailGenreBadgeColumn } from '/@/renderer/components/item-list/item-detail-list/columns/genre-badge-column';
import { GenreColumn as DetailGenreColumn } from '/@/renderer/components/item-list/item-detail-list/columns/genre-column';
import { GenreBadgeColumn as TableGenreBadgeColumn } from '/@/renderer/components/item-list/item-table-list/columns/genre-badge-column';
import { GenreColumn as TableGenreColumn } from '/@/renderer/components/item-list/item-table-list/columns/genre-column';
import { ItemTableListInnerColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import {
    clearSongGenreCache,
    getCachedSongGenres,
    hydrateCachedGenres,
    scheduleBatchSongGenreEnrichment,
    setCachedSongGenres,
    useSongGenres,
} from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { Genre, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';
import { TableColumn } from '/@/shared/types/types';

function makeGenre(name: string, id = name, serverType = ServerType.LOCAL): Genre {
    return {
        _itemType: LibraryItem.GENRE,
        _serverId: serverType === ServerType.LOCAL ? 'local-1' : 'remote-1',
        _serverType: serverType,
        albumCount: null,
        id,
        imageId: null,
        imageUrl: null,
        name,
        songCount: null,
    };
}

function makeSong(overrides: Partial<Song> & { id: string; name: string }): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'local-1',
        _serverType: ServerType.LOCAL,
        album: 'Test Album',
        albumArtistName: 'Test Artist',
        albumArtists: [
            {
                id: 'ar-1',
                imageId: null,
                imageUrl: null,
                name: 'Test Artist',
                userFavorite: false,
                userRating: null,
            },
        ],
        albumId: 'al-1',
        artistName: 'Test Artist',
        artists: [
            {
                id: 'ar-1',
                imageId: null,
                imageUrl: null,
                name: 'Test Artist',
                userFavorite: false,
                userRating: null,
            },
        ],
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
        duration: 240_000,
        explicitStatus: null,
        folderId: null,
        gain: null,
        genres: [],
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
        originalDate: null,
        originalYear: null,
        participants: null,
        path: '/music/test.flac',
        peak: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: 2022,
        sampleRate: 44100,
        size: 1000,
        sortName: overrides.name,
        tags: null,
        thumbHash: null,
        trackNumber: 1,
        trackSubtitle: null,
        updatedAt: '2026-01-01T00:00:00Z',
        userFavorite: false,
        userRating: null,
        year: 2022,
        ...overrides,
    };
}

function makeTableColumnProps(song: Song): ItemTableListInnerColumn {
    return {
        columnIndex: 0,
        columns: [{ align: 'start', id: TableColumn.GENRE, width: 150 }],
        controls: {} as ItemTableListInnerColumn['controls'],
        data: [song],
        rowIndex: 0,
        style: {},
        type: TableColumn.GENRE,
    } as unknown as ItemTableListInnerColumn;
}

describe('song-genre-backfill', () => {
    beforeEach(() => {
        clearSongGenreCache();
        mocks.enrich.mockReset();
        mocks.getCachedGenres.mockReset();
        mocks.localLibraryQuery.mockReset();
        mocks.localLibraryQuery.mockResolvedValue({ updatedCount: 1 });
        mocks.writeTags.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('hydrates cached genres with zero network I/O, displays them immediately in columns, and backfills only empty local tracks', async () => {
        const existingLocal = makeSong({
            genres: [makeGenre('Jazz')],
            id: 'local-existing',
            name: 'Existing Track',
        });
        const cachedLocal = makeSong({
            genres: [],
            id: 'local-cached',
            name: 'Cached Local Track',
        });
        const onlineTrack = makeSong({
            _serverId: 'online:wy',
            _serverType: ServerType.LOCAL,
            genres: [],
            id: 'online:wy:123',
            name: 'Online Track',
        });
        const remoteTrack = makeSong({
            _serverId: 'navidrome-1',
            _serverType: ServerType.NAVIDROME,
            genres: [],
            id: 'nd-1',
            name: 'Navidrome Track',
        });

        mocks.getCachedGenres.mockResolvedValue({
            items: [['Mandopop', 'Pop'], ['Electronic'], ['Indie']],
        });

        render(
            <MemoryRouter>
                <TableGenreColumn {...makeTableColumnProps(existingLocal)} />
                <TableGenreColumn {...makeTableColumnProps(cachedLocal)} />
                <TableGenreBadgeColumn {...makeTableColumnProps(onlineTrack)} />
                <DetailGenreColumn isRowHovered song={remoteTrack} />
                <DetailGenreBadgeColumn song={cachedLocal} />
            </MemoryRouter>,
        );

        expect(screen.getByText('Jazz')).toBeTruthy();

        await hydrateCachedGenres(
            [existingLocal, cachedLocal, onlineTrack, remoteTrack],
            ['wy', 'tx'],
        );

        await waitFor(() => {
            expect(screen.getAllByText('Mandopop').length).toBeGreaterThanOrEqual(2);
            expect(screen.getByText('Electronic')).toBeTruthy();
            expect(screen.getByText('Indie')).toBeTruthy();
        });

        // No network enrichment needed for hydrated tracks.
        expect(mocks.enrich).not.toHaveBeenCalled();

        // Local track uses id === name for link navigation; online/remote tracks without genre IDs render without broken links.
        const mandopopLink = screen
            .getAllByText('Mandopop')
            .find((el) => el.closest('a'))
            ?.closest('a');
        expect(mandopopLink?.getAttribute('href')).toBe('/library/genres/Mandopop');

        const electronicBadge = screen.getByText('Electronic');
        expect(electronicBadge.closest('a')).toBeNull();
        const indieText = screen.getByText('Indie');
        expect(indieText.closest('a')).toBeNull();

        // Only local non-online empty-genre track was backfilled to SQLite, never existing/online/remote or audio files.
        expect(mocks.localLibraryQuery).toHaveBeenCalledTimes(1);
        expect(mocks.localLibraryQuery).toHaveBeenCalledWith('local-1', 'backfillGenresBatch', {
            items: [{ genres: ['Mandopop', 'Pop'], trackId: 'local-cached' }],
        });
        expect(mocks.writeTags).not.toHaveBeenCalled();
    });

    it('runs bounded batch enrichment, updates GenreColumn live, and stops on abort', async () => {
        let active = 0;
        let maxActive = 0;
        const resolvers: Array<() => void> = [];

        const canonicalByTitle: Record<string, string> = {
            Song0: 'Pop',
            Song1: 'Rock',
            Song2: 'Jazz',
            Song3: 'Folk',
            Song4: 'Electronic',
            Song5: 'Indie',
        };
        mocks.enrich.mockImplementation(
            (req: { name: string }) =>
                new Promise((resolve) => {
                    active += 1;
                    maxActive = Math.max(maxActive, active);
                    resolvers.push(() => {
                        active -= 1;
                        resolve({
                            description: null,
                            discNumber: null,
                            fieldSources: { genres: 'wy+musicbrainz' },
                            fromCache: false,
                            genres: [canonicalByTitle[req.name] ?? 'Pop'],
                            imageUrl: null,
                            mbzId: null,
                            platformIds: {},
                            recordLabel: null,
                            releaseDate: null,
                            sourcePlatform: 'wy',
                            trackCount: null,
                            trackNumber: null,
                            trackNumbers: {},
                            year: null,
                        });
                    });
                }),
        );

        const songs = Array.from({ length: 6 }, (_, i) =>
            makeSong({
                genres: [],
                id: `track-${i}`,
                name: `Song${i}`,
            }),
        );

        render(
            <MemoryRouter>
                <TableGenreColumn {...makeTableColumnProps(songs[0])} />
            </MemoryRouter>,
        );

        const controller = new AbortController();
        const abortedPromise = scheduleBatchSongGenreEnrichment(songs, {
            concurrency: 2,
            enabledPlatforms: ['wy', 'musicbrainz'],
            signal: controller.signal,
        });

        await waitFor(() => {
            expect(mocks.enrich).toHaveBeenCalledTimes(2);
        });
        expect(maxActive).toBe(2);

        // Abort cancels in-flight requests and prevents remaining 4 from starting.
        controller.abort();
        await abortedPromise;
        resolvers[0]();
        resolvers[1]();
        expect(mocks.enrich).toHaveBeenCalledTimes(2);
        expect(mocks.localLibraryQuery).not.toHaveBeenCalled();

        // Aborted songs are not permanently marked attempted and succeed on retry.
        mocks.enrich.mockClear();
        resolvers.length = 0;
        const retryPromise = scheduleBatchSongGenreEnrichment(songs.slice(0, 2), {
            concurrency: 2,
            enabledPlatforms: ['wy', 'musicbrainz'],
        });
        await waitFor(() => {
            expect(mocks.enrich).toHaveBeenCalledTimes(2);
        });
        resolvers[0]();
        resolvers[1]();
        await retryPromise;

        await waitFor(() => {
            expect(screen.getByText('Pop')).toBeTruthy();
        });
        expect(getCachedSongGenres(songs[1]).map((g) => g.name)).toEqual(['Rock']);
        expect(mocks.localLibraryQuery).toHaveBeenCalledWith('local-1', 'backfillGenresBatch', {
            items: expect.arrayContaining([
                { genres: ['Pop'], trackId: 'track-0' },
                { genres: ['Rock'], trackId: 'track-1' },
            ]),
        });
        expect(mocks.writeTags).not.toHaveBeenCalled();
    });

    it('guards generatePath safely when song.genres contains an empty genre id', () => {
        const songWithEmptyGenreId = makeSong({
            _serverId: 'navidrome-1',
            _serverType: ServerType.NAVIDROME,
            genres: [makeGenre('City Pop', '', ServerType.NAVIDROME)],
            id: 'nd-empty-genre-id',
            name: 'City Track',
        });

        render(
            <MemoryRouter>
                <TableGenreColumn {...makeTableColumnProps(songWithEmptyGenreId)} />
                <TableGenreBadgeColumn {...makeTableColumnProps(songWithEmptyGenreId)} />
                <DetailGenreColumn isRowHovered song={songWithEmptyGenreId} />
                <DetailGenreBadgeColumn song={songWithEmptyGenreId} />
            </MemoryRouter>,
        );

        const matches = screen.getAllByText('City Pop');
        expect(matches).toHaveLength(4);
        for (const el of matches) {
            expect(el.closest('a')).toBeNull();
        }
    });

    it('coalesces burst genre updates into a single batched microtask notification', async () => {
        const song = makeSong({ genres: [], id: 'batch-1', name: 'Batch Song' });
        let renderCount = 0;

        function Probe() {
            renderCount += 1;
            const genres = useSongGenres(song);
            return <span data-testid="probe">{genres.map((g) => g.name).join(',')}</span>;
        }

        render(<Probe />);
        const initialRenders = renderCount;

        // Multiple updates within the same synchronous burst (id + content + repeated writes).
        setCachedSongGenres(song, ['Pop']);
        setCachedSongGenres(song, ['Pop', 'Rock']);
        setCachedSongGenres(song, ['Pop', 'Rock', 'Indie']);

        await waitFor(() => {
            expect(screen.getByTestId('probe').textContent).toBe('Pop,Rock,Indie');
        });
        expect(renderCount - initialRenders).toBe(1);
    });

    it('evicts oldest entries FIFO when exceeding MAX_ENTRIES (2000)', () => {
        const songs = Array.from({ length: 2005 }, (_, i) =>
            makeSong({ genres: [], id: `evict-${i}`, name: `Evict Song ${i}` }),
        );
        for (const song of songs) {
            setCachedSongGenres(song, ['Pop']);
        }

        expect(getCachedSongGenres(songs[0])).toEqual([]);
        expect(getCachedSongGenres(songs[4])).toEqual([]);
        expect(getCachedSongGenres(songs[5]).map((g) => g.name)).toEqual(['Pop']);
        expect(getCachedSongGenres(songs[2004]).map((g) => g.name)).toEqual(['Pop']);
    });
});
