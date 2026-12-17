import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { VisualizerStreamManager } from '/@/main/features/core/backend/visualizer-stream';
import { VISUALIZER_PORT_CHANNEL } from '/@/shared/backend/constants';
import { decodeVisualizerPacket } from '/@/shared/backend/visualizer-packet';

vi.mock('electron', () => ({
    ipcMain: { on: vi.fn() },
    MessageChannelMain: vi.fn(),
}));

vi.mock('/@/main/logger', () => ({
    default: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

class FakePort extends EventEmitter {
    closed = false;
    posted: unknown[] = [];
    started = false;

    close(): void {
        if (this.closed) return;
        this.closed = true;
        this.emit('close');
    }

    postMessage(message: unknown): void {
        this.posted.push(message);
    }

    start(): void {
        this.started = true;
    }
}

function createFakeContents() {
    const emitter = new EventEmitter();
    return Object.assign(emitter, {
        isDestroyed: () => false,
        postMessage: vi.fn(),
    });
}

afterEach(() => {
    vi.useRealTimers();
});

describe('VisualizerStreamManager', () => {
    it('transfers a MessagePort and streams binary PCM ArrayBuffers', async () => {
        vi.useFakeTimers();
        const port1 = new FakePort();
        const port2 = new FakePort();
        const contents = createFakeContents();
        const request = vi.fn().mockResolvedValue({
            method: 'visualizerSamples',
            samples: { generation: 7, pcm: 'AIAAQA==', sampleRate: 48000 },
        });

        const manager = new VisualizerStreamManager(
            () => Promise.resolve({ request }),
            {
                create: () => ({
                    port1: port1 as unknown as Electron.MessagePortMain,
                    port2: port2 as unknown as Electron.MessagePortMain,
                }),
            },
            30,
        );

        manager.start(contents as unknown as Electron.WebContents, 'sess-1');
        expect(port1.started).toBe(true);
        expect(contents.postMessage).toHaveBeenCalledWith(
            VISUALIZER_PORT_CHANNEL,
            { sessionId: 'sess-1' },
            [port2],
        );

        await vi.advanceTimersByTimeAsync(0);
        expect(port1.posted).toHaveLength(1);
        const packet = port1.posted[0] as ArrayBuffer;
        expect(packet).toBeInstanceOf(ArrayBuffer);
        const decoded = decodeVisualizerPacket(packet);
        expect(decoded.generation).toBe(7);
        expect(decoded.sampleRate).toBe(48000);
        expect(Array.from(decoded.pcm)).toEqual([-32768, 16384]);

        await vi.advanceTimersByTimeAsync(30);
        expect(port1.posted).toHaveLength(2);

        manager.stop(contents as unknown as Electron.WebContents, 'sess-1');
        expect(port1.closed).toBe(true);
        await vi.advanceTimersByTimeAsync(100);
        expect(port1.posted).toHaveLength(2);
    });

    it('stops streaming when WebContents is destroyed', async () => {
        vi.useFakeTimers();
        const port1 = new FakePort();
        const port2 = new FakePort();
        const contents = createFakeContents();
        const request = vi.fn().mockResolvedValue({
            method: 'visualizerSamples',
            samples: null,
        });

        const manager = new VisualizerStreamManager(
            () => Promise.resolve({ request }),
            {
                create: () => ({
                    port1: port1 as unknown as Electron.MessagePortMain,
                    port2: port2 as unknown as Electron.MessagePortMain,
                }),
            },
            30,
        );

        manager.start(contents as unknown as Electron.WebContents, 'sess-2');
        await vi.advanceTimersByTimeAsync(0);
        contents.emit('destroyed');
        expect(port1.closed).toBe(true);
    });
});
