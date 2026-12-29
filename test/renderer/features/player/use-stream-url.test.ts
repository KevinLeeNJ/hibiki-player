import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    resolveUrl: vi.fn(),
    toastInfo: vi.fn(),
}));

vi.mock('i18next', () => ({
    default: { t: (_k: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _k },
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: { streaming: { resolveUrl: mocks.resolveUrl } },
    }),
}));

vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { info: mocks.toastInfo },
}));

vi.mock('/@/renderer/api', () => ({
    api: { controller: { getStreamUrl: vi.fn(async () => 'https://local/stream') } },
}));

import type { QueueSong } from '/@/shared/types/domain-types';

import { getSongUrl } from '/@/renderer/features/player/audio-player/hooks/use-stream-url';

describe('getSongUrl online resolution', () => {
    beforeEach(() => {
        mocks.resolveUrl.mockReset();
        mocks.toastInfo.mockReset();
    });

    it('resolves wy track and notifies when response is a trial preview', async () => {
        mocks.resolveUrl.mockResolvedValue({
            backupUrls: [],
            headers: {},
            isTrial: true,
            quality: 'exhigh',
            source: 'netease',
            trialDurationMs: 30_000,
            url: 'https://music.126.net/trial.mp3',
        });
        const song = {
            _onlineSource: { id: '123', platform: 'wy' },
            _serverId: 'online:wy',
            id: 'online:wy:123',
        } as unknown as QueueSong;

        await expect(getSongUrl(song, {})).resolves.toBe('https://music.126.net/trial.mp3');
        expect(mocks.resolveUrl).toHaveBeenCalledWith({ id: '123', platform: 'wy' });
        expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
    });

    it('resolves bilibili track with bvid and cid without trial toast', async () => {
        mocks.resolveUrl.mockResolvedValue({
            backupUrls: [],
            headers: {},
            isTrial: false,
            quality: 'AAC',
            source: 'bilibili',
            url: 'https://upos.bilivideo.com/audio.m4s',
        });
        const song = {
            _serverId: 'online:bili',
            id: 'bili:BV1xx411c7mD:42',
        } as unknown as QueueSong;

        await expect(getSongUrl(song, {})).resolves.toBe('https://upos.bilivideo.com/audio.m4s');
        expect(mocks.resolveUrl).toHaveBeenCalledWith({
            bvid: 'BV1xx411c7mD',
            cid: 42,
            id: 'BV1xx411c7mD',
            platform: 'bili',
        });
        expect(mocks.toastInfo).not.toHaveBeenCalled();
    });

    it('rejects unsupported online track ids without calling resolveUrl', async () => {
        const song = {
            _serverId: 'online:kw',
            id: 'online:kw:999',
        } as unknown as QueueSong;

        await expect(getSongUrl(song, {})).rejects.toThrow('Unsupported online track id');
        expect(mocks.resolveUrl).not.toHaveBeenCalled();
    });
});
