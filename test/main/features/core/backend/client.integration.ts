import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

import { BackendClient } from '/@/main/features/core/backend/client';
import { backendExecutablePath } from '/@/main/features/core/backend/executable';

const executable =
    process.env.FEISHIN_TEST_SIDECAR ??
    backendExecutablePath(fileURLToPath(new URL('../../../../../target/debug/', import.meta.url)));

it('uses the real Rust sidecar for handshake, health, device enumeration and shutdown', async () => {
    const diagnostic = vi.fn();
    const client = await BackendClient.start(executable, diagnostic);
    try {
        const [health, devices, visualizer] = await Promise.all([
            client.request('health'),
            client.request('listOutputDevices'),
            client.request('visualizerSamples'),
        ]);
        expect(health.uptimeMs).toBeGreaterThanOrEqual(0);
        expect(devices.devices.every((device) => device.id.length > 0)).toBe(true);
        expect(visualizer.samples).toBeNull();
        await client.request('setSuspended', true);
        await client.request('setSuspended', false);
        expect((await client.request('syncMediaSession', null)).actions).toEqual([]);
        expect(diagnostic).not.toHaveBeenCalled();
    } finally {
        await client.stop();
    }
}, 15000);

it.skipIf(process.platform !== 'win32' && process.platform !== 'darwin')(
    'registers native transport controls after device enumeration without audio',
    async () => {
        const diagnostic = vi.fn();
        const client = await BackendClient.start(executable, diagnostic);
        try {
            // CPAL initializes the protocol thread's COM apartment on Windows.
            await client.request('listOutputDevices');
            const state = {
                album: 'Test album',
                artist: 'Test artist',
                duration: 120,
                id: 'system-media-test',
                position: 25,
                status: 'paused',
                title: 'Hibiki media session test',
            };
            expect((await client.request('syncMediaSession', state)).actions).toEqual([]);
            // One-pixel JPEG. Cover updates run through the native artwork adapter.
            const artwork =
                '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKASA7//2Q==';
            expect(
                (await client.request('syncMediaSession', { ...state, artwork, position: 40 }))
                    .actions,
            ).toEqual([]);
            // Switching to a track without artwork should clear cleanly.
            expect(
                (
                    await client.request('syncMediaSession', {
                        ...state,
                        id: 'system-media-test-no-art',
                        position: 0,
                        title: 'Track without artwork',
                    })
                ).actions,
            ).toEqual([]);
            expect((await client.request('syncMediaSession', null)).actions).toEqual([]);
            expect(
                (await client.request('syncMediaSession', { ...state, status: 'playing' })).actions,
            ).toEqual([]);
            expect(
                (await client.request('syncMediaSession', { ...state, status: 'stopped' })).actions,
            ).toEqual([]);
            expect((await client.request('syncMediaSession', state)).actions).toEqual([]);
        } finally {
            await client.stop();
        }
        expect(diagnostic).not.toHaveBeenCalled();
    },
    15000,
);

it('pushes audioStateChanged on stop and emits zero positionHeartbeat events while idle', async () => {
    const diagnostic = vi.fn();
    const client = await BackendClient.start(executable, diagnostic);
    const events: Array<{ type: string }> = [];
    const unsubscribe = client.onEvent((event) => events.push(event));
    try {
        await client.request('stop');
        await vi.waitFor(() =>
            expect(events.some((event) => event.type === 'audioStateChanged')).toBe(true),
        );
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(events.some((event) => event.type === 'positionHeartbeat')).toBe(false);
        expect(diagnostic).not.toHaveBeenCalled();
    } finally {
        unsubscribe();
        await client.stop();
    }
}, 15000);
