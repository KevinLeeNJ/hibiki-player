// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';

import { AutoDJHook } from '/@/renderer/features/player/hooks/use-auto-dj';
import { ServerType } from '/@/shared/types/domain-types';

const mocks = vi.hoisted(() => ({
    add: vi.fn(),
    albums: vi.fn(),
    emit: vi.fn(),
    list: vi.fn(),
    random: vi.fn(),
    serverId: 'library',
    settings: {
        allowDuplicates: false,
        enabled: true,
        itemCount: 1,
        mode: 'songs',
        onlySimilar: true,
        songStrategy: undefined as string | undefined,
        timing: 2,
    },
}));

const server = { musicFolderId: ['folder'] };
const player = { addToQueueByData: mocks.add };
type QueueTrack = ReturnType<typeof song>;
const empty = { player: { index: 0 }, queue: { default: [] as QueueTrack[] } };
const store = createStore(subscribeWithSelector(() => empty));

vi.mock('/@/renderer/store/settings.store', () => ({
    AUTO_DJ_STRATEGY: { LIBRARY_RANDOM: 'library_random', SIMILAR: 'similar' },
}));
vi.mock('/@/renderer/store', () => ({
    AUTO_DJ_STRATEGY: { LIBRARY_RANDOM: 'library_random', SIMILAR: 'similar' },
    getSongAtQueueIndex: (queue: typeof empty.queue, index: number) => queue.default[index],
    isShuffleEnabled: () => false,
    resolveQueueIndex: () => 0,
    useAutoDJSettings: () => mocks.settings,
    useCurrentServer: () => server,
    useCurrentServerId: () => mocks.serverId,
    usePlayerStore: {
        getState: () => ({ getQueue: () => ({ items: store.getState().queue.default }) }),
    },
    get usePlayerStoreBase() {
        return store;
    },
    useSettingsStore: () => mocks.settings.enabled,
}));
vi.mock('/@/renderer/events/event-emitter', () => ({ eventEmitter: { emit: mocks.emit } }));
vi.mock('/@/renderer/features/player/context/player-context', () => ({ usePlayer: () => player }));
vi.mock('/@/renderer/features/player/utils', () => ({ getAlbumSongsById: mocks.albums }));
vi.mock('/@/renderer/features/albums/api/album-api', () => ({ albumQueries: {} }));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: {
        list: (args: unknown) => ({ queryFn: mocks.list, queryKey: ['list', args] }),
        random: (args: unknown) => ({ queryFn: mocks.random, queryKey: ['random', args] }),
    },
}));

function mount() {
    const client = new QueryClient();
    const view = () => (
        <QueryClientProvider client={client}>
            <AutoDJHook />
        </QueryClientProvider>
    );
    const ui = render(view());
    return () => ui.rerender(view());
}

function queue(...items: QueueTrack[]) {
    store.setState({ queue: { default: items } });
}

function song(id: string, serverId = 'library') {
    return {
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        _uniqueId: id,
        albumArtists: [{ id: 'artist', name: 'Artist' }],
        albumId: id,
        artistName: 'Artist',
        artists: [],
        genres: [{ name: 'Jazz' }],
        id,
    };
}

describe('Auto DJ subscription', () => {
    beforeEach(() => {
        mocks.serverId = 'library';
        mocks.settings.mode = 'songs';
        mocks.settings.songStrategy = undefined;
        mocks.settings.allowDuplicates = false;
        mocks.random.mockResolvedValue({ items: [] });
        mocks.list.mockResolvedValue({ items: [] });
    });

    afterEach(() => {
        cleanup();
        queue();
        vi.resetAllMocks();
    });

    it('defaults to local ranking within the selected folders when below the queue threshold', async () => {
        mocks.list.mockResolvedValue({ items: [song('queued'), song('next'), song('extra')] });
        mount();
        queue(song('seed'), song('queued'), song('extra'));
        expect(mocks.random).not.toHaveBeenCalled();
        queue(song('seed'), song('queued'));
        await waitFor(() => expect(mocks.add).toHaveBeenCalledTimes(1));
        expect(mocks.add.mock.calls[0][0]).toEqual([song('next')]);
        const queries = mocks.list.mock.calls.map(([context]) => context.queryKey[1].query);
        expect(queries).toEqual([
            expect.objectContaining({ genreIds: ['Jazz'], musicFolderId: ['folder'] }),
            expect.objectContaining({ albumArtistIds: ['artist'], musicFolderId: ['folder'] }),
        ]);
    });

    it('honors explicit random selection and permits queued tracks when enabled', async () => {
        mocks.settings.songStrategy = 'library_random';
        mocks.settings.allowDuplicates = true;
        mocks.random.mockResolvedValue({ items: [song('queued')] });
        mount();
        queue(song('seed'), song('queued'));
        await waitFor(() => expect(mocks.add).toHaveBeenCalledTimes(1));
        expect(mocks.add.mock.calls[0][0]).toEqual([song('queued')]);
        expect(mocks.list).not.toHaveBeenCalled();
    });

    it('skips foreign libraries and online songs, including a matching virtual server', () => {
        const update = mount();
        queue(song('foreign', 'other'));
        mocks.serverId = 'online:other';
        update();
        queue(song('online', 'online:other'));
        expect(mocks.random).not.toHaveBeenCalled();
        expect(mocks.list).not.toHaveBeenCalled();
    });

    it.each(['switch', 'replace', 'clear'])('drops stale candidates on %s', async (action) => {
        mocks.random.mockResolvedValue({ items: [song('next')] });
        const update = mount();
        queue(song('seed'), song('queued'));
        expect(mocks.random).toHaveBeenCalledTimes(1);
        if (action === 'switch') {
            mocks.serverId = 'other';
            update();
        } else if (action === 'replace') {
            queue(song('seed'), song('next'));
        } else queue();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(mocks.add).not.toHaveBeenCalled();
        expect(mocks.emit).not.toHaveBeenCalled();
    });

    it('queues only the chosen album in track order and emits the actual number of tracks', async () => {
        mocks.settings.mode = 'albums';
        mocks.random.mockResolvedValue({ items: [song('next')] });
        const first = { ...song('one'), albumId: 'next', trackNumber: 1 };
        const second = { ...song('two'), albumId: 'next', trackNumber: 2 };
        mocks.albums.mockResolvedValue({ items: [second, song('wrong'), first] });
        mount();
        queue(song('seed'));
        await waitFor(() => expect(mocks.add).toHaveBeenCalledTimes(1));
        expect(mocks.add.mock.calls[0][0]).toEqual([first, second]);
        expect(mocks.emit).toHaveBeenCalledWith('AUTODJ_QUEUE_ADDED', { songCount: 2 });
    });

    it('discards loaded album tracks if the queue was cleared during the album request', async () => {
        mocks.settings.mode = 'albums';
        mocks.random.mockResolvedValue({ items: [song('next')] });
        mocks.albums.mockImplementation(async () => {
            queue();
            return { items: [song('next')] };
        });
        mount();
        queue(song('seed'));
        await waitFor(() => expect(mocks.albums).toHaveBeenCalledTimes(1));
        expect(mocks.add).not.toHaveBeenCalled();
        expect(mocks.emit).not.toHaveBeenCalled();
    });
});
