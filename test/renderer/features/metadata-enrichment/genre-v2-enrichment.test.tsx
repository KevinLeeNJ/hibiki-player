// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    resolveGenres: vi.fn(),
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            recommendation: {
                resolveGenres: mocks.resolveGenres,
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: false },
    }),
    isDesktop: () => true,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useExternalLinks: () => ({ externalLinks: false }),
    useLastfmApiKey: () => '',
    useSettingsStore: {
        getState: () => ({
            general: { externalLinks: false },
        }),
    },
}));

import {
    enrichSongGenreOnDemand,
    useBatchSongGenreEnrichment,
} from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import {
    clearClassificationsForTest,
    CURRENT_GENRE_MODEL_VERSION,
    getTrackClassification,
    isTrackGenreUpToDate,
    setManualClassificationsOptimistic,
    setOnlineClassificationOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import { buildRemoteTrackClipInput } from '/@/renderer/features/recommendation/remote-clap-analyzer';
import { LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

function makeSong(id: string, overrides: Partial<Song> = {}): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'srv-1',
        _serverType: ServerType.NAVIDROME,
        album: '瓦合',
        albumId: 'alb-1',
        artistName: '草东没有派对',
        artists: [{ id: 'art-1', name: '草东没有派对' }],
        duration: 210_000,
        genres: [{ id: 'rock', name: '摇滚' }],
        id,
        imageId: null,
        imageUrl: null,
        name: '但',
        ...overrides,
    } as unknown as Song;
}

describe('genre-v2 frontend integration', () => {
    beforeEach(() => {
        clearClassificationsForTest();
        mocks.resolveGenres.mockReset();
    });

    it('resolves on-demand genres via recommendation.resolveGenres even when externalLinks is off', async () => {
        mocks.resolveGenres.mockResolvedValue({
            items: [
                {
                    cached: false,
                    language: 'zh',
                    primaryGenre: 'rock',
                    source: 'online',
                    trackId: 's1',
                },
            ],
        });

        await enrichSongGenreOnDemand(makeSong('s1'));

        expect(mocks.resolveGenres).toHaveBeenCalledWith({
            concurrent: true,
            libraryId: 'srv-1',
            tracks: [
                {
                    album: '瓦合',
                    artist: '草东没有派对',
                    durationMs: 210_000,
                    embeddedGenres: ['摇滚'],
                    title: '但',
                    trackId: 's1',
                },
            ],
        });
        expect(getTrackClassification('srv-1', 's1')?.primaryGenre).toBe('rock');
        expect(isTrackGenreUpToDate('srv-1', 's1')).toBe(true);
    });

    it('skips already-locked and genre-v2 tracks without re-fetching', async () => {
        setManualClassificationsOptimistic('srv-1', ['s-lock'], 'jazz');
        setOnlineClassificationOptimistic('srv-1', 's-v2', 'mandopop');
        expect(getTrackClassification('srv-1', 's-v2')?.modelVersion).toBe(
            CURRENT_GENRE_MODEL_VERSION,
        );

        await enrichSongGenreOnDemand(makeSong('s-lock'));
        await enrichSongGenreOnDemand(makeSong('s-v2'));
        expect(mocks.resolveGenres).not.toHaveBeenCalled();
    });

    it('batches unclassified visible songs in one non-concurrent resolveGenres call', async () => {
        mocks.resolveGenres.mockResolvedValue({
            items: [
                { cached: false, primaryGenre: 'rock', source: 'online', trackId: 'b1' },
                { cached: false, primaryGenre: 'mandopop', source: 'online', trackId: 'b2' },
            ],
        });
        const songs = [
            undefined,
            makeSong('b1'),
            null,
            makeSong('b2', { artistName: '周杰伦', name: '七里香' }),
        ];

        renderHook(() => useBatchSongGenreEnrichment(songs, true));

        await waitFor(() => {
            expect(mocks.resolveGenres).toHaveBeenCalledTimes(1);
        });
        expect(mocks.resolveGenres).toHaveBeenCalledWith(
            expect.objectContaining({
                concurrent: false,
                libraryId: 'srv-1',
            }),
        );
        expect(getTrackClassification('srv-1', 'b1')?.primaryGenre).toBe('rock');
        expect(getTrackClassification('srv-1', 'b2')?.primaryGenre).toBe('mandopop');
    });

    it('includes albumName when building remote track clip inputs', () => {
        const input = buildRemoteTrackClipInput(
            {
                credential: 'u=a&t=b&s=c',
                id: 'srv-1',
                name: 'Navidrome',
                type: ServerType.NAVIDROME,
                url: 'https://music.example.com',
                userId: null,
                username: 'u',
            },
            makeSong('r1', { album: '瓦合' }),
        );
        expect(input?.albumName).toBe('瓦合');
    });
});
