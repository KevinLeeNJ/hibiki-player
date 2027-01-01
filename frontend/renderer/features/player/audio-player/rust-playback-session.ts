import type { AudioCommand, AudioSettings, AudioSnapshot } from '/@/shared/backend/audio';

import {
    bindTrack,
    ResolveSource,
    sourceInfo,
    TrackAnalysis,
    TrackInput,
} from './rust-playback-source';

export interface RustPlaybackPort {
    command(command: AudioCommand): Promise<void>;
    snapshot(): Promise<AudioSnapshot>;
}

export class BackendRestartedError extends Error {
    constructor() {
        super('Audio backend restarted unexpectedly');
        this.name = 'BackendRestartedError';
    }
}

export class RustPlaybackSession {
    get activeInstanceId(): string | undefined {
        return this.instanceId;
    }
    get nextInstanceId(): string | undefined {
        return this.preparedInstanceId;
    }
    private activeTrial = false;
    private disposed = false;
    private epoch = 0;
    private generation = 0;
    private instanceId: string | undefined;
    private loaded = false;
    private paused = true;
    private pendingCommands = 0;
    private pendingPrepare:
        | undefined
        | {
              resolveUrl: ResolveSource;
              sequence: number;
              track: TrackInput;
          };
    private pendingResync?: () => void;
    private position = 0;
    private preparedInstanceId: string | undefined;
    private preparedTrial = false;
    private prepareSeq = 0;
    private revision = 0;
    private settings: AudioSettings | undefined;

    private snapshotVersion = 0;

    constructor(private port: RustPlaybackPort) {}

    acceptSnapshot(
        snapshot: AudioSnapshot,
        source: 'heartbeat' | 'state' = 'state',
    ): AudioSnapshot | undefined {
        if (!this.loaded || this.disposed) {
            return;
        }
        if (
            snapshot.instanceId === null &&
            snapshot.queueRevision === 0 &&
            snapshot.paused === true &&
            snapshot.ended === false
        ) {
            this.loaded = false;
            this.instanceId = undefined;
            this.preparedInstanceId = undefined;
            throw new BackendRestartedError();
        }
        if (this.pendingCommands > 0) {
            if (source === 'heartbeat' || (!snapshot.ended && !snapshot.error)) {
                return;
            }
        }
        const matchesPrepared =
            this.preparedInstanceId !== undefined &&
            snapshot.instanceId === this.preparedInstanceId &&
            snapshot.queueRevision === this.revision;
        if (
            (snapshot.instanceId !== this.instanceId && !matchesPrepared) ||
            snapshot.queueRevision !== this.revision
        ) {
            return;
        }
        this.snapshotVersion++;
        return snapshot;
    }

    adoptCommit(): void {
        if (this.preparedInstanceId !== undefined) {
            this.instanceId = this.preparedInstanceId;
            this.activeTrial = this.preparedTrial;
            this.preparedInstanceId = undefined;
        }
    }

    async configure(settings: AudioSettings): Promise<void> {
        if (
            this.settings?.deviceId !== settings.deviceId ||
            this.settings?.sampleRate !== settings.sampleRate ||
            this.settings?.exclusive !== settings.exclusive
        ) {
            this.epoch++;
        }
        this.settings = settings;
        if (this.loaded && !this.disposed) {
            await this.runControlCommand(() =>
                this.port.command({ method: 'configure', params: settings }),
            );
        }
    }

    async dispose(): Promise<void> {
        this.disposed = true;
        await this.stop();
    }

    async load(
        track: TrackInput,
        resolveUrl: ResolveSource,
        position: number,
        paused: boolean,
        settings: AudioSettings,
    ): Promise<void> {
        const generation = ++this.generation;
        this.loaded = false;
        this.position = position;
        this.paused = paused;
        this.settings = settings;
        this.preparedInstanceId = undefined;
        this.pendingPrepare = undefined;
        this.prepareSeq++;
        try {
            const { isTrial, url } = sourceInfo(await resolveUrl());
            const preview = track.waveform?.preview && (await track.waveform.preview);
            if (this.disposed || generation !== this.generation) {
                return;
            }
            this.activeTrial = isTrial;
            await this.commitLoad(track, url, generation, preview);
        } catch (error) {
            if (this.disposed || generation !== this.generation) {
                return;
            }
            throw error;
        }
    }

    async pause(paused: boolean): Promise<void> {
        this.epoch++;
        this.paused = paused;
        if (!this.disposed && (this.loaded || (paused && this.instanceId !== undefined))) {
            await this.runControlCommand(() =>
                this.port.command({ method: 'setPaused', params: { paused } }),
            );
        }
    }

    async poll(): Promise<AudioSnapshot | undefined> {
        if (!this.loaded || this.disposed) {
            return;
        }
        const generation = this.generation;
        const epoch = this.epoch;
        const version = this.snapshotVersion;
        const snapshot = await this.port.snapshot();
        if (this.disposed || generation !== this.generation || version !== this.snapshotVersion) {
            return;
        }
        if (
            snapshot.instanceId === null &&
            snapshot.queueRevision === 0 &&
            snapshot.paused === true &&
            snapshot.ended === false
        ) {
            this.loaded = false;
            this.instanceId = undefined;
            this.preparedInstanceId = undefined;
            throw new BackendRestartedError();
        }
        if (epoch !== this.epoch) {
            return;
        }
        return this.acceptSnapshot(snapshot, 'state');
    }

    async prepareNext(track: null | TrackInput, resolveUrl: ResolveSource): Promise<void> {
        const sequence = ++this.prepareSeq;
        if (this.disposed) {
            return;
        }
        if (!track) {
            const armed =
                this.preparedInstanceId !== undefined || this.pendingPrepare !== undefined;
            this.preparedInstanceId = undefined;
            this.pendingPrepare = undefined;
            if (this.loaded && armed) {
                await this.port.command({ method: 'prepareNext', params: { track: null } });
            }
            return;
        }
        this.pendingPrepare = { resolveUrl, sequence, track };
        if (this.loaded) {
            await this.flushPrepare(sequence);
        }
    }

    // WebView2 may deliver the state event before the command acknowledgement.
    // A pre-seek event is unsafe to replay. Coalesce missed states into one fresh read.
    async recoverMissedState(snapshot: AudioSnapshot): Promise<AudioSnapshot | undefined> {
        if (
            !this.pendingCommands ||
            this.pendingResync ||
            this.disposed ||
            snapshot.queueRevision !== this.revision ||
            (snapshot.instanceId !== this.instanceId &&
                snapshot.instanceId !== this.preparedInstanceId)
        )
            return;
        const generation = this.generation;
        const version = this.snapshotVersion;
        await new Promise<void>((resolve) => {
            this.pendingResync = resolve;
        });
        if (generation !== this.generation || version !== this.snapshotVersion) return;
        return this.poll();
    }

    async restart(position: number, paused: boolean): Promise<void> {
        this.paused = paused;
        await this.seek(position);
        await this.pause(this.paused);
    }

    async seek(position: number): Promise<void> {
        this.epoch++;
        this.position = position;
        if (this.loaded && !this.disposed) {
            await this.runControlCommand(() =>
                this.port.command({ method: 'seek', params: { position } }),
            );
        }
    }

    async stop(): Promise<void> {
        this.generation++;
        this.loaded = false;
        this.instanceId = undefined;
        this.preparedInstanceId = undefined;
        this.pendingPrepare = undefined;
        this.prepareSeq++;
        await this.port.command({ method: 'stop' });
    }

    takeTrialNotice(snapshot: AudioSnapshot): boolean {
        if (
            !this.activeTrial ||
            snapshot.instanceId !== this.instanceId ||
            this.paused ||
            snapshot.paused ||
            snapshot.buffering ||
            snapshot.ended ||
            snapshot.error
        )
            return false;
        this.activeTrial = false;
        return true;
    }

    private async commitLoad(
        track: TrackInput,
        url: string,
        generation: number,
        preview?: TrackAnalysis,
    ): Promise<void> {
        this.instanceId = crypto.randomUUID();
        const start = this.position;
        await this.port.command({
            method: 'load',
            params: {
                paused: this.paused,
                settings: this.settings!,
                start: this.position,
                track: bindTrack(track, this.instanceId, ++this.revision, url, preview),
            },
        });
        if (!this.disposed && generation === this.generation) {
            this.loaded = true;
            await this.configure(this.settings!);
            await this.pause(this.paused);
            if (start !== this.position) {
                await this.seek(this.position);
            }
            await this.flushPrepare(this.prepareSeq);
        }
    }

    private async flushPrepare(sequence: number): Promise<void> {
        const pending = this.pendingPrepare;
        if (!pending || pending.sequence !== sequence || !this.loaded || this.disposed) {
            return;
        }
        const generation = this.generation;
        const { isTrial, url } = sourceInfo(await pending.resolveUrl());
        const preview = pending.track.waveform?.preview && (await pending.track.waveform.preview);
        if (this.disposed || generation !== this.generation || sequence !== this.prepareSeq) {
            return;
        }
        const instanceId = crypto.randomUUID();
        await this.port.command({
            method: 'prepareNext',
            params: {
                track: bindTrack(pending.track, instanceId, this.revision, url, preview),
            },
        });
        if (!this.disposed && generation === this.generation && sequence === this.prepareSeq) {
            this.preparedInstanceId = instanceId;
            this.preparedTrial = isTrial;
            this.pendingPrepare = undefined;
        }
    }

    private async runControlCommand<T>(task: () => Promise<T>): Promise<T> {
        this.pendingCommands += 1;
        try {
            return await task();
        } finally {
            this.pendingCommands = Math.max(0, this.pendingCommands - 1);
            if (!this.pendingCommands) {
                this.pendingResync?.();
                this.pendingResync = undefined;
            }
        }
    }
}
