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

import {
    getPlaybackSource,
    getSongUrl,
    showTrialNotice,
} from '/@/renderer/features/player/audio-player/hooks/use-stream-url';
import { RustPlaybackSession } from '/@/renderer/features/player/audio-player/rust-playback-session';
import { AudioCommand, AudioSettings, AudioSnapshot } from '/@/shared/backend/audio';

describe('getSongUrl online resolution', () => {
    beforeEach(() => {
        mocks.resolveUrl.mockReset();
        mocks.toastInfo.mockReset();
    });

    it.each(['wy', 'tx', 'kg', 'bili'] as const)(
        'sends pause and resume without waiting for a pending %s audio snapshot',
        async (platform) => {
            const id = platform === 'bili' ? 'BV1xx411c7mD' : '123';
            const song = {
                _onlineSource: { id, platform },
                _serverId: `online:${platform}`,
                id: platform === 'bili' ? `bili:${id}:42` : `online:${platform}:${id}`,
            } as unknown as QueueSong;
            mocks.resolveUrl.mockResolvedValue({ url: 'https://example.invalid/test' });
            const commands: AudioCommand[] = [];
            let finish!: (snapshot: AudioSnapshot) => void;
            const pending = new Promise<AudioSnapshot>((resolve) => {
                finish = resolve;
            });
            const session = new RustPlaybackSession({
                command: async (cmd) => {
                    commands.push(cmd);
                },
                snapshot: () => pending,
            });
            const settings = {
                replayGain: { clip: true, mode: 'auto', preampDb: 0 },
            } as AudioSettings;
            await session.load(
                { duration: 100, gainDb: 0, loudnessKey: song.id },
                () => getSongUrl(song, {}),
                0,
                false,
                settings,
            );
            expect(mocks.resolveUrl).toHaveBeenCalledWith(
                expect.objectContaining({ id, platform }),
            );
            const load = commands.find((cmd) => cmd.method === 'load')!;
            const poll = session.poll();
            commands.length = 0;
            await session.pause(true);
            await session.pause(false);
            expect(commands).toEqual([
                { method: 'setPaused', params: { paused: true } },
                { method: 'setPaused', params: { paused: false } },
            ]);
            expect(mocks.resolveUrl).toHaveBeenCalledOnce();
            finish({
                buffering: false,
                duration: 100,
                ended: false,
                error: null,
                instanceId: load.params.track.instanceId,
                outputLatencyMs: 10,
                paused: true,
                position: 1,
                queueRevision: load.params.track.queueRevision,
                sampleRate: 48000,
                underruns: 0,
            });
            await expect(poll).resolves.toBeUndefined();
        },
    );

    it('only notifies once per active trial, never for URL probes, prefetch or resume', async () => {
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
        expect(mocks.toastInfo).not.toHaveBeenCalled();
        const session = new RustPlaybackSession({ command: vi.fn(), snapshot: vi.fn() });
        const track = { duration: 30, gainDb: 0 };
        const resolve = () => getPlaybackSource(song, {});
        await session.load(track, resolve, 0, false, {} as AudioSettings);
        await session.prepareNext(track, resolve);
        await session.prepareNext(track, resolve);
        expect(mocks.toastInfo).not.toHaveBeenCalled();
        const report = (extra: Partial<AudioSnapshot> = {}) => {
            const snapshot = session.acceptSnapshot({
                instanceId: session.activeInstanceId,
                paused: false,
                queueRevision: 1,
                ...extra,
            } as AudioSnapshot);
            if (snapshot && session.takeTrialNotice(snapshot)) showTrialNotice();
        };
        report({ buffering: true });
        report({ paused: true });
        report({ instanceId: 'obsolete' });
        expect(mocks.toastInfo).not.toHaveBeenCalled();
        report();
        report();
        await session.pause(true);
        await session.pause(false);
        report();
        expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
        session.adoptCommit();
        report();
        report();
        expect(mocks.toastInfo).toHaveBeenCalledTimes(2);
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
