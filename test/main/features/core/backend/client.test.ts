import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BackendClient } from '/@/main/features/core/backend/client';
import { BackendFrameDecoder, encodeBackendFrame } from '/@/main/features/core/backend/frame';
import { BACKEND_PROTOCOL_VERSION, MAX_BACKEND_FRAME_BYTES } from '/@/shared/backend/constants';

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn }));

type Request = { method: string; requestId: string };

function createChild() {
    const child = Object.assign(new EventEmitter(), {
        kill: vi.fn(() => {
            queueMicrotask(() => child.emit('close', 0));
            return true;
        }),
        stderr: new PassThrough(),
        stdin: new PassThrough(),
        stdout: new PassThrough(),
    });
    return child;
}

function fakeBackend(
    handle?: (request: Request, child: ReturnType<typeof createChild>) => boolean,
) {
    const child = createChild();
    const decoder = new BackendFrameDecoder();
    child.stdin.on('data', (chunk: Buffer) =>
        decoder.push(chunk, (value) => {
            const request = value as Request;
            queueMicrotask(() => {
                if (handle?.(request, child)) {
                    return;
                }
                child.stdout.write(
                    encodeBackendFrame({
                        protocolVersion: BACKEND_PROTOCOL_VERSION,
                        requestId: request.requestId,
                        result:
                            request.method === 'hello'
                                ? { capabilities: ['health', 'listOutputDevices'], method: 'hello' }
                                : {
                                      method: request.method,
                                      ...(request.method === 'health' ? { uptimeMs: 1 } : {}),
                                  },
                        sessionId: 'session',
                    }),
                );
                if (request.method === 'shutdown') {
                    child.kill();
                }
            });
        }),
    );
    spawn.mockReturnValue(child);
    return child;
}

afterEach(() => vi.clearAllMocks());

describe('backend process lifecycle', () => {
    it('rejects an oversized request without tracking it or stopping the backend', async () => {
        fakeBackend();
        const client = await BackendClient.start('backend', vi.fn(), 50);
        await expect(
            client.request('lyricsCachePut', 'x'.repeat(MAX_BACKEND_FRAME_BYTES)),
        ).rejects.toThrow('Invalid backend frame length');
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(client.isRunning).toBe(true);
        await client.stop();
    });

    it('handshakes once, correlates concurrent requests, and shuts down', async () => {
        const child = fakeBackend();
        const client = await BackendClient.start('backend', vi.fn());
        const results = await Promise.all([client.request('health'), client.request('health')]);
        expect(results).toEqual([
            { method: 'health', uptimeMs: 1 },
            { method: 'health', uptimeMs: 1 },
        ]);
        await client.stop();
        expect(child.kill).toHaveBeenCalled();
        await expect(client.request('health')).rejects.toThrow();
    });

    it('rejects pending commands when the process exits', async () => {
        fakeBackend((request, child) => {
            if (request.method !== 'health') {
                return false;
            }
            child.kill();
            return true;
        });
        const client = await BackendClient.start('backend', vi.fn());
        await expect(client.request('health')).rejects.toThrow('closed');
        await client.stop();
    });

    it('kills an unresponsive backend after its request deadline', async () => {
        const child = fakeBackend((request) => request.method === 'health');
        const client = await BackendClient.start('backend', vi.fn(), 30);
        await expect(client.request('health')).rejects.toThrow('timed out');
        expect(child.kill).toHaveBeenCalled();
        await client.stop();
    });

    it('rejects stale sessions and malformed responses', async () => {
        for (const invalid of [
            {},
            {
                protocolVersion: BACKEND_PROTOCOL_VERSION,
                requestId: 'unknown',
                result: { method: 'health', uptimeMs: 1 },
                sessionId: 'stale',
            },
        ]) {
            fakeBackend((request, child) => {
                if (request.method !== 'health') {
                    return false;
                }
                child.stdout.write(encodeBackendFrame(invalid));
                return true;
            });
            const client = await BackendClient.start('backend', vi.fn());
            await expect(client.request('health')).rejects.toThrow('Invalid');
            await client.stop();
        }
    });

    it('cleans up spawn errors without leaving an unhandled pipe error', async () => {
        const child = fakeBackend(() => true);
        child.stdin = new Writable({
            write(_chunk, _encoding, callback) {
                callback(new Error('EPIPE'));
            },
        }) as PassThrough;
        await expect(BackendClient.start('missing', vi.fn())).rejects.toThrow('input closed');
        expect(child.kill).toHaveBeenCalled();
    });

    it('resolves closed and stop when child emits error without close', async () => {
        const child = createChild();
        child.kill = vi.fn(() => true);
        spawn.mockReturnValue(child);
        const startPromise = BackendClient.start('missing', vi.fn(), 5000);
        queueMicrotask(() => child.emit('error', new Error('ENOENT')));
        await expect(startPromise).rejects.toThrow('failed to start');
    });

    it('forwards sanitized stderr diagnostic lines and redacts stream URLs', async () => {
        const child = fakeBackend();
        const diagnostics = vi.fn();
        const client = await BackendClient.start('backend', diagnostics);
        child.stderr.write('Audio prefetch failed: https://navidrome.local/stream?t=secret\n');
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(diagnostics).toHaveBeenCalledWith('Audio prefetch failed: [redacted URL]');
        await client.stop();
    });

    it('routes unsolicited push events to listeners without disrupting pending requests', async () => {
        const child = fakeBackend();
        const client = await BackendClient.start('backend', vi.fn());
        const received: unknown[] = [];
        const unsubscribe = client.onEvent((event) => received.push(event));

        const healthPromise = client.request('health');
        child.stdout.write(
            encodeBackendFrame({
                event: { action: { type: 'pause' }, type: 'mediaRemoteAction' },
                protocolVersion: BACKEND_PROTOCOL_VERSION,
                sessionId: 'session',
            }),
        );
        child.stdout.write(
            encodeBackendFrame({
                event: {
                    snapshot: {
                        buffering: false,
                        duration: 120,
                        ended: false,
                        error: null,
                        instanceId: 'track-1',
                        outputLatencyMs: 10,
                        paused: false,
                        position: 5,
                        queueRevision: 1,
                        sampleRate: 48000,
                        underruns: 0,
                    },
                    type: 'positionHeartbeat',
                },
                protocolVersion: BACKEND_PROTOCOL_VERSION,
                sessionId: 'session',
            }),
        );

        await expect(healthPromise).resolves.toEqual({ method: 'health', uptimeMs: 1 });
        expect(received).toHaveLength(2);
        expect(received[0]).toEqual({ action: { type: 'pause' }, type: 'mediaRemoteAction' });
        expect(received[1]).toMatchObject({ type: 'positionHeartbeat' });

        unsubscribe();
        await client.stop();
    });

    it('rejects push events from a mismatched sessionId', async () => {
        const child = fakeBackend();
        const client = await BackendClient.start('backend', vi.fn());
        const onClose = vi.fn();
        client.onClose(onClose);

        child.stdout.write(
            encodeBackendFrame({
                event: { action: { type: 'play' }, type: 'mediaRemoteAction' },
                protocolVersion: BACKEND_PROTOCOL_VERSION,
                sessionId: 'wrong-session',
            }),
        );

        await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
        expect(client.isRunning).toBe(false);
        await client.stop();
    });
});
