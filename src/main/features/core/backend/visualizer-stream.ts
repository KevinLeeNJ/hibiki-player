import { ipcMain, MessageChannelMain, MessagePortMain, WebContents } from 'electron';

import type { BackendClient } from './client';

import { assertTrustedSender } from './trusted-sender';

import log from '/@/main/logger';
import { VISUALIZER_PORT_CHANNEL, VISUALIZER_STREAM_CHANNEL } from '/@/shared/backend/constants';
import { encodeVisualizerPacket } from '/@/shared/backend/visualizer-packet';

const STREAM_INTERVAL_MS = 30;

export interface VisualizerChannelFactory {
    create(): { port1: MessagePortMain; port2: MessagePortMain };
}

interface ActiveStream {
    port: MessagePortMain;
    sessionId: string;
    stop: () => void;
}

interface StreamCommand {
    action: 'start' | 'stop';
    sessionId: string;
}

const defaultChannelFactory: VisualizerChannelFactory = {
    create: () => new MessageChannelMain(),
};

export class VisualizerStreamManager {
    private streams = new Map<WebContents, ActiveStream>();
    private watchedContents = new WeakSet<WebContents>();

    constructor(
        private getBackend: () => Promise<Pick<BackendClient, 'request'>>,
        private channelFactory: VisualizerChannelFactory = defaultChannelFactory,
        private intervalMs = STREAM_INTERVAL_MS,
    ) {}

    start(contents: WebContents, sessionId: string): void {
        if (contents.isDestroyed()) return;
        this.stopForContents(contents);
        this.watchContents(contents);

        const { port1, port2 } = this.channelFactory.create();
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const stop = () => {
            if (stopped) return;
            stopped = true;
            if (timer) {
                clearTimeout(timer);
                timer = undefined;
            }
            const current = this.streams.get(contents);
            if (current?.sessionId === sessionId) {
                this.streams.delete(contents);
            }
            port1.close();
        };

        const active: ActiveStream = { port: port1, sessionId, stop };
        this.streams.set(contents, active);
        port1.once('close', stop);
        port1.start();
        contents.postMessage(VISUALIZER_PORT_CHANNEL, { sessionId }, [port2]);

        const pump = async () => {
            if (stopped || contents.isDestroyed()) {
                stop();
                return;
            }
            try {
                const client = await this.getBackend();
                if (stopped) return;
                const { samples } = await client.request('visualizerSamples');
                if (stopped) return;
                if (samples) {
                    const pcmBytes = Buffer.from(samples.pcm, 'base64');
                    if (pcmBytes.byteLength >= 4 && pcmBytes.byteLength % 4 === 0) {
                        const packet = encodeVisualizerPacket(
                            samples.generation,
                            samples.sampleRate,
                            pcmBytes,
                        );
                        port1.postMessage(packet);
                    }
                }
                if (!stopped) {
                    timer = setTimeout(() => void pump(), this.intervalMs);
                }
            } catch (error) {
                if (stopped) return;
                log.warn('Visualizer binary stream failed', { error });
                try {
                    port1.postMessage({
                        error: error instanceof Error ? error.message : 'Visualizer stream failed',
                    });
                } catch {
                    // Port may already be closed.
                }
                stop();
            }
        };

        void pump();
    }

    stop(contents: WebContents, sessionId?: string): void {
        const current = this.streams.get(contents);
        if (!current) return;
        if (sessionId && current.sessionId !== sessionId) return;
        current.stop();
    }

    stopAll(): void {
        for (const active of [...this.streams.values()]) {
            active.stop();
        }
        this.streams.clear();
    }

    private stopForContents(contents: WebContents): void {
        this.streams.get(contents)?.stop();
    }

    private watchContents(contents: WebContents): void {
        if (this.watchedContents.has(contents)) return;
        this.watchedContents.add(contents);
        const clear = () => this.stopForContents(contents);
        contents.once('destroyed', clear);
        contents.on('render-process-gone', clear);
        contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
            if (isMainFrame && !isSameDocument) clear();
        });
    }
}

export function registerVisualizerStreamIpc(
    getBackend: () => Promise<BackendClient>,
): VisualizerStreamManager {
    const manager = new VisualizerStreamManager(getBackend);
    ipcMain.on(VISUALIZER_STREAM_CHANNEL, (event, input: unknown) => {
        try {
            assertTrustedSender(event);
        } catch (error) {
            log.warn('Rejected untrusted visualizer stream command', { error });
            return;
        }
        const command = parseStreamCommand(input);
        if (!command) return;
        if (command.action === 'start') {
            manager.start(event.sender, command.sessionId);
        } else {
            manager.stop(event.sender, command.sessionId);
        }
    });
    return manager;
}

function parseStreamCommand(input: unknown): null | StreamCommand {
    if (typeof input !== 'object' || input === null) return null;
    const candidate = input as Record<string, unknown>;
    const action = candidate.action;
    const sessionId = candidate.sessionId;
    if (
        (action === 'start' || action === 'stop') &&
        typeof sessionId === 'string' &&
        sessionId.length > 0 &&
        sessionId.length <= 128
    ) {
        return { action, sessionId };
    }
    return null;
}
