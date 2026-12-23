import type { StreamingTrack } from '/@/shared/backend/streaming';

import { beforeEach, expect, it, vi } from 'vitest';

import { getSongUrl } from '/@/renderer/features/player/audio-player/hooks/use-stream-url';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';

const bridge = vi.hoisted(() => ({ biliPlayUrl: vi.fn(), resolveUrl: vi.fn() }));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ hostBridge: { streaming: bridge } }),
}));
vi.mock('/@/renderer/api', () => ({ api: {} }));

const track: StreamingTrack = {
    album: 'Record',
    albumId: 'album',
    artists: ['Artist'],
    cleanTitle: 'Song',
    coverUrl: null,
    durationMs: 182000,
    extra: {},
    id: '123',
    pageCount: null,
    platform: 'wy',
    qualities: [],
    title: 'Song',
    trackNumber: null,
    webUrl: null,
    year: null,
};

beforeEach(() => {
    vi.clearAllMocks();
    bridge.resolveUrl.mockResolvedValue({ url: 'https://example.org/audio' });
});

it.each([
    ['wy', {}, { songmid: '123' }],
    ['kw', { rid: '123' }, { songmid: '123' }],
    ['mg', { copyrightId: 'CP5' }, { copyrightId: 'CP5', songmid: '123' }],
    ['tx', { mediaMid: 'abc', songId: 42 }, { mediaId: 'abc', songId: '42', songmid: '123' }],
    [
        'kg',
        { albumAudioId: 5, hashes: { flac: 'SQ' } },
        {
            _types: { flac: { hash: 'SQ' } },
            hash: '123',
            songmid: '5',
        },
    ],
] as const)('resolves %s on demand after queue serialization', async (platform, extra, info) => {
    const song = streamingTrackToSong({ ...track, extra, platform });
    const restored = JSON.parse(JSON.stringify({ ...song, _uniqueId: 'queue-1' }));
    expect(await getSongUrl(restored, {})).toBe('https://example.org/audio');
    expect(bridge.resolveUrl.mock.calls[0][0]).toMatchObject({
        musicInfo: { ...info, interval: '03:02', name: 'Song', singer: 'Artist', source: platform },
        platform,
        quality: 'flac24bit',
    });
    expect(bridge.biliPlayUrl).not.toHaveBeenCalled();
});

it('keeps Bilibili playback independent of imported scripts', async () => {
    bridge.biliPlayUrl.mockResolvedValue({ url: 'https://example.org/bili' });
    const song = streamingTrackToSong({ ...track, id: 'BV123', platform: 'bili' });
    expect(await getSongUrl({ ...song, _uniqueId: 'b' }, {})).toBe('https://example.org/bili');
    expect(bridge.resolveUrl).not.toHaveBeenCalled();
});
