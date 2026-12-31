import { describe, expect, it, vi } from 'vitest';

import {
    RustPlaybackPort,
    RustPlaybackSession,
} from '/@/renderer/features/player/audio-player/rust-playback-session';
import { BackendRestartedError } from '/@/renderer/features/player/audio-player/rust-playback-session';
import { AudioCommand, AudioSettings, AudioSnapshot } from '/@/shared/backend/audio';

const settings: AudioSettings = {
    compressor: {
        attack: 10,
        enabled: false,
        knee: 6,
        makeup: 0,
        ratio: 4,
        release: 100,
        threshold: -24,
    },
    deviceId: null,
    equalizer: { bands: [], enabled: false, preamp: 0 },
    fadeOnPause: false,
    muted: false,
    preservePitch: true,
    speed: 1,
    volume: 50,
};

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((accept) => {
        resolve = accept;
    });
    return { promise, resolve };
}

function fixture() {
    const commands: AudioCommand[] = [];
    const pendingSnapshot = deferred<AudioSnapshot>();
    const port: RustPlaybackPort = {
        command: vi.fn(async (command) => {
            commands.push(command);
        }),
        snapshot: vi.fn(() => pendingSnapshot.promise),
    };
    return { commands, pendingSnapshot, port, session: new RustPlaybackSession(port) };
}

function snapshot(track: { instanceId: string; queueRevision: number }): AudioSnapshot {
    return {
        ...track,
        buffering: false,
        duration: 100,
        ended: false,
        error: null,
        outputLatencyMs: 10,
        paused: false,
        position: 1,
        sampleRate: 48000,
        underruns: 0,
    };
}

describe('Rust playback race isolation', () => {
    it.each([false, true])(
        'resyncs once after early state events, newer push: %s',
        async (newerPush) => {
            const { commands, pendingSnapshot, port, session } = fixture();
            await session.load(
                { duration: 100, gainDb: 0 },
                async () => 'https://music/audio',
                0,
                false,
                settings,
            );
            const load = commands.find((command) => command.method === 'load')!;
            const early = snapshot(load.params.track);
            const ack = deferred<void>();
            vi.mocked(port.command).mockImplementationOnce(() => ack.promise);
            const seeking = session.seek(45);
            expect(session.acceptSnapshot(early)).toBeUndefined();
            const recovery = session.recoverMissedState(early);
            await expect(session.recoverMissedState(early)).resolves.toBeUndefined();
            expect(port.snapshot).not.toHaveBeenCalled();
            ack.resolve();
            await seeking;
            expect(port.snapshot).toHaveBeenCalledOnce();
            if (newerPush) session.acceptSnapshot({ ...early, position: 47 });
            const fresh = { ...early, position: 45 };
            pendingSnapshot.resolve(fresh);
            expect(await recovery).toEqual(newerPush ? undefined : fresh);
        },
    );

    it('honors a pause requested while restart is seeking', async () => {
        const { commands, port, session } = fixture();
        await session.load(
            { duration: 100, gainDb: 0 },
            async () => 'https://music/audio',
            0,
            true,
            settings,
        );
        const seek = deferred<void>();
        vi.mocked(port.command).mockImplementationOnce(() => seek.promise);
        const restarting = session.restart(0, false);
        await session.pause(true);
        seek.resolve();
        await restarting;
        expect(commands.at(-1)).toEqual({ method: 'setPaused', params: { paused: true } });
    });

    it('dispatches pause immediately while a new track load is still resolving its URL', async () => {
        const { commands, session } = fixture();
        await session.load(
            { duration: 100, gainDb: 0 },
            async () => 'https://bilibili/audio',
            0,
            false,
            settings,
        );
        commands.length = 0;

        const nextUrl = deferred<string>();
        const loading = session.load(
            { duration: 120, gainDb: 0 },
            () => nextUrl.promise,
            0,
            false,
            settings,
        );

        await session.pause(true);
        expect(commands).toEqual([{ method: 'setPaused', params: { paused: true } }]);

        nextUrl.resolve('https://server/audio');
        await loading;
        const loadCmd = commands.find((command) => command.method === 'load');
        expect(loadCmd?.params.paused).toBe(true);
    });

    it('restarts a stopped track without resolving its URL or loading again', async () => {
        const { commands, pendingSnapshot, session } = fixture();
        const resolveUrl = vi.fn(async () => 'https://music/audio');
        await session.load({ duration: 100, gainDb: 0 }, resolveUrl, 0, false, settings);
        const load = commands.find((command) => command.method === 'load');
        if (!load) throw new Error('Expected load');
        await session.seek(0);
        await session.pause(true);
        const poll = session.poll();
        commands.length = 0;
        await session.restart(0, false);
        pendingSnapshot.resolve({ ...snapshot(load.params.track), ended: true });
        expect(await poll).toBeUndefined();
        expect(resolveUrl).toHaveBeenCalledOnce();
        expect(commands).toEqual([
            { method: 'seek', params: { position: 0 } },
            { method: 'setPaused', params: { paused: false } },
        ]);
    });

    it('restarts while the initial URL is pending without duplicating the load', async () => {
        const { commands, session } = fixture();
        const url = deferred<string>();
        const loading = session.load(
            { duration: 100, gainDb: 0 },
            () => url.promise,
            5,
            true,
            settings,
        );
        await session.restart(0, false);
        url.resolve('https://music/audio');
        await loading;
        const loads = commands.filter((command) => command.method === 'load');
        expect(loads).toHaveLength(1);
        expect(loads[0].params.start).toBe(0);
        expect(loads[0].params.paused).toBe(false);
    });

    it('does not load a late URL from the previous track', async () => {
        const { commands, session } = fixture();
        const late = deferred<string>();
        const first = session.load(
            { duration: 100, gainDb: 0 },
            () => late.promise,
            0,
            false,
            settings,
        );
        await session.load(
            { duration: 100, gainDb: 0 },
            async () => 'https://b/audio',
            0,
            false,
            settings,
        );
        late.resolve('https://a/audio');
        await first;
        const loads = commands.filter((command) => command.method === 'load');
        expect(loads).toHaveLength(1);
        expect(loads[0].params.track.url).toBe('https://b/audio');
    });

    it('applies seeks, pause and settings received while resolving the URL', async () => {
        const { commands, session } = fixture();
        const url = deferred<string>();
        const loading = session.load(
            { duration: 100, gainDb: 0 },
            () => url.promise,
            0,
            false,
            settings,
        );
        await session.seek(42);
        await session.pause(true);
        await session.configure({ ...settings, volume: 20 });
        url.resolve('https://music/audio');
        await loading;
        const load = commands.find((command) => command.method === 'load');
        expect(load?.params.start).toBe(42);
        expect(load?.params.paused).toBe(true);
        expect(load?.params.settings.volume).toBe(20);
    });

    it('discards a snapshot requested before a seek', async () => {
        const { commands, pendingSnapshot, session } = fixture();
        await session.load(
            { duration: 100, gainDb: 0 },
            async () => 'https://music/audio',
            0,
            false,
            settings,
        );
        const load = commands.find((command) => command.method === 'load');
        if (!load) {
            throw new Error('Expected load');
        }
        const poll = session.poll();
        await session.seek(20);
        pendingSnapshot.resolve(snapshot(load.params.track));
        expect(await poll).toBeUndefined();
    });

    it('drops stale in-flight state snapshots during seek while still honoring ended and error', async () => {
        const { commands, port, session } = fixture();
        await session.load(
            { duration: 100, gainDb: 0 },
            async () => 'https://music/audio',
            0,
            false,
            settings,
        );
        const load = commands.find((command) => command.method === 'load');
        if (!load) throw new Error('Expected load');

        const pendingSeek = deferred<void>();
        vi.mocked(port.command).mockImplementationOnce(() => pendingSeek.promise);
        const seeking = session.seek(45);

        const staleState = { ...snapshot(load.params.track), position: 10 };
        expect(session.acceptSnapshot(staleState, 'state')).toBeUndefined();

        const endedState = { ...snapshot(load.params.track), ended: true, position: 100 };
        expect(session.acceptSnapshot(endedState, 'state')).toEqual(endedState);

        const errorState = { ...snapshot(load.params.track), error: 'decode failed' };
        expect(session.acceptSnapshot(errorState, 'state')).toEqual(errorState);

        pendingSeek.resolve();
        await seeking;

        const postSeekState = { ...snapshot(load.params.track), position: 45 };
        expect(session.acceptSnapshot(postSeekState, 'state')).toEqual(postSeekState);
    });

    it.each([{ sampleRate: 96000 }, { exclusive: true }])(
        'discards snapshots pending an output change: %o',
        async (change) => {
            const { commands, pendingSnapshot, session } = fixture();
            await session.load(
                { duration: 100, gainDb: 0 },
                async () => 'https://music/audio',
                0,
                false,
                settings,
            );
            const load = commands.find((command) => command.method === 'load');
            if (!load) throw new Error('Expected load');
            const poll = session.poll();
            await session.configure({ ...settings, ...change });
            pendingSnapshot.resolve(snapshot(load.params.track));
            expect(await poll).toBeUndefined();
        },
    );

    it('rejects stale instances and queue revisions', async () => {
        const { pendingSnapshot, session } = fixture();
        await session.load(
            { duration: 100, gainDb: 0 },
            async () => 'https://music/audio',
            0,
            false,
            settings,
        );
        const poll = session.poll();
        pendingSnapshot.resolve(snapshot({ instanceId: 'previous-session', queueRevision: 99 }));
        expect(await poll).toBeUndefined();
    });

    it('does not resurrect a player disposed while its URL is pending', async () => {
        const { commands, session } = fixture();
        const url = deferred<string>();
        const loading = session.load(
            { duration: 100, gainDb: 0 },
            () => url.promise,
            0,
            false,
            settings,
        );
        await session.dispose();
        url.resolve('https://music/audio');
        await loading;
        expect(commands).toEqual([{ method: 'stop' }]);
    });
});

describe('Rust queue prefetch and commit', () => {
    async function loaded() {
        const fix = fixture();
        await fix.session.load(
            { duration: 100, gainDb: 0 },
            async () => 'https://music/audio',
            0,
            false,
            settings,
        );
        return fix;
    }

    function preparedTrack(commands: AudioCommand[]) {
        const prepare = commands.find((command) => command.method === 'prepareNext');
        if (!prepare || !('params' in prepare) || !prepare.params.track) {
            throw new Error('Expected prepareNext');
        }
        return prepare.params.track;
    }

    it('defers prepareNext until the current load completes, sharing its revision', async () => {
        const { commands, session } = fixture();
        const url = deferred<string>();
        const loading = session.load(
            { duration: 100, gainDb: 0 },
            () => url.promise,
            0,
            false,
            settings,
        );
        await session.prepareNext({ duration: 80, gainDb: 0 }, async () => 'https://music/next');
        expect(commands.filter((command) => command.method === 'prepareNext')).toHaveLength(0);
        url.resolve('https://music/audio');
        await loading;
        const track = preparedTrack(commands);
        const load = commands.find((command) => command.method === 'load');
        if (!load) throw new Error('Expected load');
        expect(track.url).toBe('https://music/next');
        expect(track.queueRevision).toBe(load.params.track.queueRevision);
        expect(track.instanceId).not.toBe(load.params.track.instanceId);
    });

    it('accepts the prepared instance at the audible commit and adopts it', async () => {
        const { commands, pendingSnapshot, session } = await loaded();
        await session.prepareNext({ duration: 80, gainDb: 0 }, async () => 'https://music/next');
        const committed = snapshot(preparedTrack(commands));
        const poll = session.poll();
        pendingSnapshot.resolve(committed);
        expect(await poll).toEqual(committed);
        expect(session.activeInstanceId).not.toBe(committed.instanceId);
        session.adoptCommit();
        expect(session.activeInstanceId).toBe(committed.instanceId);
    });

    it('cancels a prepared next track and rejects its snapshots', async () => {
        const { commands, pendingSnapshot, session } = await loaded();
        await session.prepareNext({ duration: 80, gainDb: 0 }, async () => 'https://music/next');
        const track = preparedTrack(commands);
        await session.prepareNext(null, async () => '');
        expect(commands.at(-1)).toEqual({ method: 'prepareNext', params: { track: null } });
        const poll = session.poll();
        pendingSnapshot.resolve(snapshot(track));
        expect(await poll).toBeUndefined();
    });

    it('only prepares the most recent next track when URLs resolve out of order', async () => {
        const { commands, session } = await loaded();
        const slow = deferred<string>();
        const first = session.prepareNext({ duration: 80, gainDb: 0 }, () => slow.promise);
        const second = session.prepareNext(
            { duration: 60, gainDb: 0 },
            async () => 'https://music/c',
        );
        await second;
        slow.resolve('https://music/b');
        await first;
        const prepares = commands.filter((command) => command.method === 'prepareNext');
        expect(prepares).toHaveLength(1);
        expect(preparedTrack(commands).url).toBe('https://music/c');
    });

    it('forgets the prepared instance when a new track loads', async () => {
        const { commands, pendingSnapshot, session } = await loaded();
        await session.prepareNext({ duration: 80, gainDb: 0 }, async () => 'https://music/next');
        const track = preparedTrack(commands);
        await session.load(
            { duration: 50, gainDb: 0 },
            async () => 'https://music/c',
            0,
            false,
            settings,
        );
        const poll = session.poll();
        pendingSnapshot.resolve(snapshot(track));
        expect(await poll).toBeUndefined();
    });

    it('detects unexpected sidecar restart and discards pre-pause snapshots', async () => {
        const { commands, pendingSnapshot, session } = await loaded();
        const load = commands.find((command) => command.method === 'load');
        if (!load) throw new Error('Expected load');

        const prePausePoll = session.poll();
        await session.pause(true);
        pendingSnapshot.resolve(snapshot(load.params.track));
        expect(await prePausePoll).toBeUndefined();

        const restartedSession = new RustPlaybackSession({
            command: async () => {},
            snapshot: async () => ({
                buffering: false,
                duration: 0,
                ended: false,
                error: null,
                instanceId: null,
                outputLatencyMs: 0,
                paused: true,
                position: 0,
                queueRevision: 0,
                sampleRate: 0,
                underruns: 0,
            }),
        });
        await restartedSession.load(
            { duration: 100, gainDb: 0 },
            async () => 'https://music/audio',
            0,
            false,
            settings,
        );
        await expect(restartedSession.poll()).rejects.toBeInstanceOf(BackendRestartedError);
    });
});

it('enables uncached previews without serializing cache identities or promises', async () => {
    const { commands, session } = fixture();
    const track = { duration: 240, gainDb: 0 };
    await session.load(
        {
            ...track,
            waveform: {
                key: 'local:a',
                preview: Promise.resolve({ analysis: 'lyrics', waveformPreview: true }),
            },
        },
        async () => 'file:///a.flac',
        0,
        false,
        settings,
    );
    await session.prepareNext(
        { ...track, waveform: { key: 'local:b', preview: Promise.resolve({}) } },
        async () => 'file:///b.flac',
    );
    const load = commands.find((c) => c.method === 'load');
    const next = commands.find((c) => c.method === 'prepareNext');
    expect(load?.params.track.waveformPreview).toBe(true);
    expect(load?.params.track.analysis).toBe('lyrics');
    expect(load?.params.track).not.toHaveProperty('waveform');
    expect(next?.params.track).not.toHaveProperty('waveformPreview');
    expect(next?.params.track).not.toHaveProperty('waveform');
});
